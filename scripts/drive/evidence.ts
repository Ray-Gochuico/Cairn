import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, statSync, writeFileSync, type Stats } from 'node:fs';
import path from 'node:path';
import type { Profile, RunOptions } from './args';
import { DEFAULT_OPTIONS } from './args';
import { isAlive } from './leases';
import { DriveEnvironmentError } from './server';
import { quoteArg, staysInside, type Step } from './steps';
import { DRIVE_TREE } from './tree';

export const EVIDENCE_FOLDER = 'evidence.local';
export const RUN_MARKER = 'drive-run.json';
export const REPLAY_FILE = 'replay.steps';
export const COMMAND_FILE = 'command.txt';
export const REPORT_FILE = 'index.html';
export const FILES_FOLDER = 'files';
export const TRANSCRIPT_FILE = 'transcript.txt';
export const CONSOLE_FILE = 'console.txt';
export const VIDEO_FILE = 'run.webm';
export const VIDEO_FOLDER = '.video';
export const DRIVER_MARK = 'cairn drive';
export const COMPARE_FILE = 'compare.html';

const DRIVER_FILES: ReadonlySet<string> = new Set([RUN_MARKER, REPORT_FILE, REPLAY_FILE, COMMAND_FILE, TRANSCRIPT_FILE, CONSOLE_FILE, VIDEO_FILE, COMPARE_FILE]);
const DRIVER_FOLDERS: ReadonlySet<string> = new Set([FILES_FOLDER, VIDEO_FOLDER]);
const NUMBERED_FILE = /^(\d{2,}-(snapshot\.txt|db\.json|console\.txt)|failure-step-\d{2,}\.(png|txt))$/;

export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function runNameFor(lines: readonly string[], profile: Profile, files: readonly string[]): string {
  const file = [...files].reverse().find((f) => f !== '-');
  if (file !== undefined) {
    const named = slug(path.basename(file, path.extname(file)));
    if (named !== '') return `${profile}-${named}`;
  }
  const open = lines.find((line) => /^open\s/.test(line));
  if (open === undefined) return `${profile}-run`;
  const target = open.replace(/^open\s+/, '').replace(/^["']|["']$/g, '');
  return `${profile}-${slug(target) || 'home'}`;
}

export function defaultOutFor(name: string): string {
  return path.join(DRIVE_TREE, EVIDENCE_FOLDER, name);
}

export type OutPrep = { ok: true; dir: string; left: string[] } | { ok: false; error: string };

interface DriverRecord {
  result?: unknown;
  pid?: unknown;
  replay?: unknown;
  video?: unknown;
  steps?: Array<{ files?: Array<{ path?: unknown }>; failure?: { screenshot?: { path?: unknown } | null; snapshot?: unknown } }>;
}

export type MarkerRead = { kind: 'none' } | { kind: 'foreign' } | { kind: 'driver'; record: DriverRecord };

export function readMarker(dir: string): MarkerRead {
  const file = path.join(dir, RUN_MARKER);
  if (!existsSync(file)) return { kind: 'none' };
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { kind: 'foreign' };
    const record = parsed as Record<string, unknown>;
    const ours = record.driver === DRIVER_MARK || (typeof record.command === 'string' && Array.isArray(record.steps));
    return ours ? { kind: 'driver', record: record as DriverRecord } : { kind: 'foreign' };
  } catch {
    return { kind: 'foreign' };
  }
}

function listedFiles(record: DriverRecord): string[] {
  const listed: unknown[] = [record.replay, record.video];
  for (const step of Array.isArray(record.steps) ? record.steps : []) {
    for (const file of Array.isArray(step?.files) ? step.files : []) listed.push(file?.path);
    listed.push(step?.failure?.screenshot?.path, step?.failure?.snapshot);
  }
  return listed.filter((p): p is string => typeof p === 'string' && staysInside(p));
}

function sameFile(a: Stats, b: Stats): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

function liesInside(folder: Stats, file: string): boolean {
  let current: string;
  try {
    current = path.dirname(realpathSync(file));
  } catch {
    current = path.dirname(path.resolve(file));
  }
  for (;;) {
    try {
      if (sameFile(statSync(current), folder)) return true;
    } catch {
      return false;
    }
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

export function checkOut(dir: string, reads: readonly string[] = []): OutPrep {
  if (!existsSync(dir)) return { ok: true, dir, left: [] };
  const folder = statSync(dir);
  if (!folder.isDirectory()) {
    return { ok: false, error: `The evidence path ${dir} is a file, not a folder. Choose a folder with --out.` };
  }
  const inside = reads.filter((file) => liesInside(folder, file));
  if (inside.length > 0) {
    return {
      ok: false,
      error: `The evidence folder ${dir} holds files this run reads (${inside.map((f) => path.basename(f)).join(', ')}), and a run empties its folder first. Choose another folder with --out.`,
    };
  }
  const entries = readdirSync(dir);
  if (entries.length === 0) return { ok: true, dir, left: [] };
  const marker = readMarker(dir);
  if (marker.kind === 'none') {
    return { ok: false, error: `The folder ${dir} holds files the driver did not write, so it will not empty it. Choose another folder with --out.` };
  }
  if (marker.kind === 'foreign') {
    return {
      ok: false,
      error: `The folder ${dir} has a ${RUN_MARKER} that is not a record the driver wrote, so the driver will not empty it. Choose another folder with --out.`,
    };
  }
  const { record } = marker;
  if (record.result === 'running' && typeof record.pid === 'number' && record.pid !== process.pid && isAlive(record.pid)) {
    return {
      ok: false,
      error: `Another drive run (pid ${record.pid}) is writing to it now. Wait for that run to end, or choose another folder with --out.`,
    };
  }
  return { ok: true, dir, left: [] };
}

function removeListed(dir: string, relative: string): void {
  const target = path.join(dir, relative);
  rmSync(target, { force: true });
  let parent = path.dirname(target);
  while (parent !== dir && parent.startsWith(dir)) {
    try {
      rmdirSync(parent);
    } catch {
      return;
    }
    parent = path.dirname(parent);
  }
}

export function prepareOut(dir: string, reads: readonly string[] = []): OutPrep {
  const checked = checkOut(dir, reads);
  if (!checked.ok) return checked;
  if (existsSync(dir)) {
    const marker = readMarker(dir);
    if (marker.kind === 'driver') for (const listed of listedFiles(marker.record)) removeListed(dir, listed);
    for (const entry of readdirSync(dir)) {
      if (DRIVER_FILES.has(entry) || DRIVER_FOLDERS.has(entry) || NUMBERED_FILE.test(entry)) rmSync(path.join(dir, entry), { recursive: true, force: true });
    }
  }
  mkdirSync(dir, { recursive: true });
  const left = readdirSync(dir).sort();
  writeFileSync(path.join(dir, RUN_MARKER), `${JSON.stringify({ driver: DRIVER_MARK, result: 'running', pid: process.pid })}\n`);
  return { ok: true, dir, left };
}

export function shellQuote(arg: string): string {
  return /^[A-Za-z0-9_\-./:=@%+,#]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function commandLine(argv: readonly string[], env: { DRIVE_PORT_BASE?: string }): string {
  const prefix = env.DRIVE_PORT_BASE ? `DRIVE_PORT_BASE=${shellQuote(env.DRIVE_PORT_BASE)} ` : '';
  return `${prefix}npm run drive -- ${argv.map(shellQuote).join(' ')}`;
}

export function copyDroppedFiles(out: string, files: readonly string[]): Map<string, string> {
  const copies = new Map<string, string>();
  const taken = new Set<string>();
  for (const file of files) {
    if (copies.has(file)) continue;
    const base = path.basename(file);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${n}-${base}`;
    taken.add(name);
    mkdirSync(path.join(out, FILES_FOLDER), { recursive: true });
    try {
      copyFileSync(file, path.join(out, FILES_FOLDER, name));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error));
      throw new DriveEnvironmentError(
        `The file ${file} could not be copied into the evidence folder (${code}), so the run stopped before any step. Check that it can be read with: ls -l '${file}', then run again.`,
      );
    }
    copies.set(file, `${FILES_FOLDER}/${name}`);
  }
  return copies;
}

export function stepLine(step: Step): string | null {
  if (step.kind !== 'drop') return null;
  const parts = ['drop'];
  if (step.drag) parts.push('--drag');
  parts.push(quoteArg(step.label));
  if (step.nth !== undefined) parts.push(`#${step.nth}`);
  parts.push(...step.files.map(quoteArg));
  if (step.region !== undefined) parts.push(`in "${step.region.replace(/["\\]/g, '\\$&')}"`);
  return parts.join(' ');
}

export interface ReplayStep {
  line: string;
  step: Step;
  base: string;
}

export function replayFlags(options: RunOptions): string[] {
  const flags: string[] = [];
  if (options.profile !== DEFAULT_OPTIONS.profile) flags.push('--profile', options.profile);
  if (options.clock !== null) flags.push('--clock', options.clock);
  if (options.timeoutSeconds !== DEFAULT_OPTIONS.timeoutSeconds) flags.push('--timeout', String(options.timeoutSeconds));
  if (options.keepGoing) flags.push('--keep-going');
  if (options.allowNetwork) flags.push('--allow-network');
  if (options.claim !== null) flags.push('--claim', options.claim);
  return flags;
}

export function replayText(steps: readonly ReplayStep[], copies: ReadonlyMap<string, string>, options: RunOptions, out: string): string {
  const flags = replayFlags(options).map(shellQuote).join(' ');
  const header = [
    '# The steps of a drive run, written so the run can be replayed.',
    '# Files handed to drop are copied beside this file under files/, and paths in a steps file are read from its own folder.',
    `# Replay it with: npm run drive -- ${flags !== '' ? `${flags} ` : ''}--file ${shellQuote(path.join(out, REPLAY_FILE))} --out <another folder>`,
    '',
  ];
  const body = steps.map(({ line, step, base }) => {
    if (step.kind !== 'drop') return line;
    const files = step.files.map((file) => copies.get(path.resolve(base, file)) ?? path.resolve(base, file));
    return stepLine({ ...step, files }) ?? line;
  });
  return `${[...header, ...body].join('\n')}\n`;
}

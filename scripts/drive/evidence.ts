import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Profile, RunOptions } from './args';
import { DEFAULT_OPTIONS } from './args';
import { quoteArg, type Step } from './steps';
import { DRIVE_TREE } from './tree';

export const EVIDENCE_FOLDER = 'evidence.local';
export const RUN_MARKER = 'drive-run.json';
export const REPLAY_FILE = 'replay.steps';
export const COMMAND_FILE = 'command.txt';
export const REPORT_FILE = 'index.html';
export const FILES_FOLDER = 'files';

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

export type OutPrep = { ok: true; dir: string } | { ok: false; error: string };

export function checkOut(dir: string, reads: readonly string[] = []): OutPrep {
  if (existsSync(dir) && !statSync(dir).isDirectory()) {
    return { ok: false, error: `The evidence path ${dir} is a file, not a folder. Choose a folder with --out.` };
  }
  const inside = reads.filter((file) => {
    const relative = path.relative(dir, file);
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  });
  if (inside.length > 0) {
    return {
      ok: false,
      error: `The evidence folder ${dir} holds files this run reads (${inside.map((f) => path.relative(dir, f)).join(', ')}), and a run empties its folder first. Choose another folder with --out.`,
    };
  }
  if (existsSync(dir)) {
    const entries = readdirSync(dir);
    if (entries.length > 0 && !entries.includes(RUN_MARKER)) {
      return {
        ok: false,
        error: `The folder ${dir} holds files the driver did not write, so it will not empty it. Choose another folder with --out.`,
      };
    }
  }
  return { ok: true, dir };
}

export function prepareOut(dir: string, reads: readonly string[] = []): OutPrep {
  const checked = checkOut(dir, reads);
  if (!checked.ok) return checked;
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir)) rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, RUN_MARKER), `${JSON.stringify({ result: 'running' })}\n`);
  return { ok: true, dir };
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
    copyFileSync(file, path.join(out, FILES_FOLDER, name));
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

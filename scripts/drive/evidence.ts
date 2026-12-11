import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Profile } from './args';
import { DRIVE_TREE } from './tree';

export const EVIDENCE_FOLDER = 'evidence.local';
export const RUN_MARKER = 'drive-run.json';

export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function runNameFor(lines: readonly string[], profile: Profile, file: string | null): string {
  if (file !== null && file !== '-') {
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

export function checkOut(dir: string): OutPrep {
  if (existsSync(dir) && !statSync(dir).isDirectory()) {
    return { ok: false, error: `The evidence path ${dir} is a file, not a folder. Choose a folder with --out.` };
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

export function prepareOut(dir: string): OutPrep {
  const checked = checkOut(dir);
  if (!checked.ok) return checked;
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir)) rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, RUN_MARKER), `${JSON.stringify({ result: 'running' })}\n`);
  return { ok: true, dir };
}

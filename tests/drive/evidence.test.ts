import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RUN_MARKER, checkOut, prepareOut, runNameFor, slug } from '../../scripts/drive/evidence';

describe('runNameFor', () => {
  it('names a run after its profile and first open target, with no timestamp', () => {
    expect(runNameFor(['open spending', 'snapshot'], 'seed', null)).toBe('seed-spending');
    expect(runNameFor(['snapshot', 'open /investments?manage=accounts'], 'seed', null)).toBe('seed-investments-manage-accounts');
    expect(runNameFor(['open /'], 'empty', null)).toBe('empty-home');
    expect(runNameFor(['snapshot'], 'empty', null)).toBe('empty-run');
  });

  it('names a run from a steps file after the file', () => {
    expect(runNameFor(['open spending'], 'seed', 'scenarios/Import Review.steps')).toBe('seed-import-review');
    expect(runNameFor(['open spending'], 'seed', '-')).toBe('seed-spending');
  });
});

describe('slug', () => {
  it('keeps letters and digits and joins the rest with single dashes', () => {
    expect(slug('/calculators/paycheck')).toBe('calculators-paycheck');
    expect(slug('  What-If: levers!  ')).toBe('what-if-levers');
    expect(slug('///')).toBe('');
  });
});

describe('prepareOut', () => {
  let root = '';
  afterEach(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true });
    root = '';
  });

  it('creates a missing folder and leaves the run marker in it', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    const dir = path.join(root, 'a', 'b');
    expect(prepareOut(dir)).toEqual({ ok: true, dir });
    expect(readdirSync(dir)).toEqual([RUN_MARKER]);
  });

  it('empties a folder an earlier run wrote', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    writeFileSync(path.join(root, RUN_MARKER), '{}');
    writeFileSync(path.join(root, 'old.png'), 'x');
    mkdirSync(path.join(root, '.video'));
    expect(prepareOut(root).ok).toBe(true);
    expect(readdirSync(root)).toEqual([RUN_MARKER]);
  });

  it('refuses a folder that holds files the driver did not write', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    writeFileSync(path.join(root, 'notes.txt'), 'mine');
    const result = prepareOut(root);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/did not write[\s\S]*--out/);
    expect(existsSync(path.join(root, 'notes.txt'))).toBe(true);
  });

  it('checks a folder before the run without emptying it', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    writeFileSync(path.join(root, RUN_MARKER), '{}');
    writeFileSync(path.join(root, 'old.png'), 'x');
    expect(checkOut(root)).toEqual({ ok: true, dir: root });
    expect(readdirSync(root).sort()).toEqual([RUN_MARKER, 'old.png'].sort());
  });

  it('refuses a path that is a file', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    const file = path.join(root, 'taken');
    writeFileSync(file, 'x');
    const result = prepareOut(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/--out/);
  });
});

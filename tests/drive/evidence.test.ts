import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_OPTIONS } from '../../scripts/drive/args';
import {
  DRIVER_MARK,
  RUN_MARKER,
  checkOut,
  commandLine,
  copyDroppedFiles,
  prepareOut,
  replayText,
  runNameFor,
  shellQuote,
  slug,
} from '../../scripts/drive/evidence';
import { DriveEnvironmentError } from '../../scripts/drive/server';
import { parseStep, type Step } from '../../scripts/drive/steps';

describe('runNameFor', () => {
  it('names a run after its profile and first open target, with no timestamp', () => {
    expect(runNameFor(['open spending', 'snapshot'], 'seed', [])).toBe('seed-spending');
    expect(runNameFor(['snapshot', 'open /investments?manage=accounts'], 'seed', [])).toBe('seed-investments-manage-accounts');
    expect(runNameFor(['open /'], 'empty', [])).toBe('empty-home');
    expect(runNameFor(['snapshot'], 'empty', [])).toBe('empty-run');
  });

  it('names a run from steps files after the last one, the check', () => {
    expect(runNameFor(['open spending'], 'seed', ['scenarios/Import Review.steps'])).toBe('seed-import-review');
    expect(runNameFor(['open spending'], 'seed', ['setup.steps', 'double-save.steps'])).toBe('seed-double-save');
    expect(runNameFor(['open spending'], 'seed', ['-'])).toBe('seed-spending');
  });
});

describe('slug', () => {
  it('keeps letters and digits and joins the rest with single dashes', () => {
    expect(slug('/calculators/paycheck')).toBe('calculators-paycheck');
    expect(slug('  What-If: levers!  ')).toBe('what-if-levers');
    expect(slug('///')).toBe('');
  });
});

const marker = (extra: Record<string, unknown> = {}) => JSON.stringify({ driver: DRIVER_MARK, result: 'passed', command: 'npm run drive -- open spending', steps: [], ...extra });

const DEAD_PID = 2 ** 22 + 12_345;

describe('prepareOut', () => {
  let root = '';
  afterEach(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true });
    root = '';
  });

  it('creates a missing folder and leaves the run marker in it', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    const dir = path.join(root, 'a', 'b');
    expect(prepareOut(dir)).toEqual({ ok: true, dir, left: [] });
    expect(readdirSync(dir)).toEqual([RUN_MARKER]);
  });

  it('empties a folder an earlier run wrote', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    writeFileSync(path.join(root, RUN_MARKER), marker({ steps: [{ files: [{ path: 'old.png' }] }] }));
    writeFileSync(path.join(root, 'old.png'), 'x');
    writeFileSync(path.join(root, '03-snapshot.txt'), 'x');
    writeFileSync(path.join(root, 'failure-step-04.png'), 'x');
    mkdirSync(path.join(root, '.video'));
    expect(prepareOut(root).ok).toBe(true);
    expect(readdirSync(root)).toEqual([RUN_MARKER]);
  });

  it('removes only what the driver wrote, its listed screenshots in sub-folders included, and names what it left', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    mkdirSync(path.join(root, 'shots'));
    mkdirSync(path.join(root, 'sub'));
    writeFileSync(path.join(root, RUN_MARKER), marker({ steps: [{ files: [{ path: 'shots/monthly.png' }] }] }));
    writeFileSync(path.join(root, 'shots', 'monthly.png'), 'x');
    writeFileSync(path.join(root, 'notes.txt'), 'mine');
    writeFileSync(path.join(root, 'sub', 'notes.txt'), 'mine too');
    const result = prepareOut(root);
    expect(result).toMatchObject({ ok: true, left: ['notes.txt', 'sub'] });
    expect(readdirSync(root).sort()).toEqual([RUN_MARKER, 'notes.txt', 'sub'].sort());
    expect(readFileSync(path.join(root, 'sub', 'notes.txt'), 'utf8')).toBe('mine too');
  });

  it('refuses a folder whose drive-run.json is not a record the driver wrote, and deletes nothing', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    writeFileSync(path.join(root, RUN_MARKER), '{}');
    writeFileSync(path.join(root, 'old.png'), 'x');
    const result = prepareOut(root);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/not a record the driver wrote[\s\S]*--out/);
    expect(readdirSync(root).sort()).toEqual([RUN_MARKER, 'old.png'].sort());
    writeFileSync(path.join(root, RUN_MARKER), 'not json');
    expect(prepareOut(root).ok).toBe(false);
  });

  it('refuses a folder another drive run is writing to now, and takes one a finished or dead run left', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    writeFileSync(path.join(root, RUN_MARKER), JSON.stringify({ driver: DRIVER_MARK, result: 'running', pid: process.ppid }));
    const busy = checkOut(root);
    expect(busy.ok).toBe(false);
    if (!busy.ok) expect(busy.error).toMatch(new RegExp(`Another drive run \\(pid ${process.ppid}\\) is writing to it now[\\s\\S]*--out`));
    writeFileSync(path.join(root, RUN_MARKER), JSON.stringify({ driver: DRIVER_MARK, result: 'running', pid: DEAD_PID }));
    expect(checkOut(root).ok).toBe(true);
  });

  it('marks the folder as being written by this run', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    expect(prepareOut(root).ok).toBe(true);
    expect(JSON.parse(readFileSync(path.join(root, RUN_MARKER), 'utf8'))).toEqual({ driver: DRIVER_MARK, result: 'running', pid: process.pid });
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
    writeFileSync(path.join(root, RUN_MARKER), marker());
    writeFileSync(path.join(root, 'old.png'), 'x');
    expect(checkOut(root)).toEqual({ ok: true, dir: root, left: [] });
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

describe('checkOut, guarding what a run reads', () => {
  let root = '';
  afterEach(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true });
    root = '';
  });

  it('refuses an evidence folder that holds the steps file or a dropped file the run reads', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    writeFileSync(path.join(root, RUN_MARKER), marker());
    writeFileSync(path.join(root, 'replay.steps'), 'open spending\n');
    const elsewhere = path.join(os.tmpdir(), `drive-elsewhere-${process.pid}.csv`);
    writeFileSync(elsewhere, 'a\n');
    const result = checkOut(root, [path.join(root, 'replay.steps'), elsewhere]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/holds files this run reads \(replay\.steps\)[\s\S]*--out/);
    expect(checkOut(root, [elsewhere]).ok).toBe(true);
    rmSync(elsewhere, { force: true });
  });

  it('sees through a symlink to the folder, and through other letter case on a case-insensitive disk, and deletes nothing', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    const real = path.join(root, 'real');
    mkdirSync(path.join(real, 'sub'), { recursive: true });
    writeFileSync(path.join(real, RUN_MARKER), marker());
    writeFileSync(path.join(real, 'check.steps'), 'open spending\n');
    writeFileSync(path.join(real, 'sub', 'notes.txt'), 'mine');
    const link = path.join(root, 'link');
    symlinkSync(real, link);
    const reads = [path.join(real, 'check.steps')];
    expect(checkOut(link, reads).ok).toBe(false);
    expect(prepareOut(link, reads).ok).toBe(false);
    expect(checkOut(real, [path.join(link, 'check.steps')]).ok).toBe(false);
    const upper = path.join(root, 'REAL');
    if (existsSync(upper)) expect(checkOut(upper, reads).ok).toBe(false);
    expect(readdirSync(real).sort()).toEqual([RUN_MARKER, 'check.steps', 'sub'].sort());
    expect(existsSync(path.join(real, 'sub', 'notes.txt'))).toBe(true);
  });
});

describe('copyDroppedFiles on a file it cannot read', () => {
  let root = '';
  afterEach(() => {
    if (root !== '') {
      chmodSync(path.join(root, 'locked.csv'), 0o644);
      rmSync(root, { recursive: true, force: true });
    }
    root = '';
  });

  it('stops with a plain environment error that says what to do', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-copy-'));
    const locked = path.join(root, 'locked.csv');
    writeFileSync(locked, 'a,b\n');
    chmodSync(locked, 0o000);
    const out = path.join(root, 'out');
    mkdirSync(out);
    expect(() => copyDroppedFiles(out, [locked])).toThrow(DriveEnvironmentError);
    expect(() => copyDroppedFiles(out, [locked])).toThrow(/could not be copied into the evidence folder[\s\S]*ls -l/);
  });
});

describe('commandLine and shellQuote', () => {
  it('writes the command so it can be pasted back into a shell', () => {
    expect(shellQuote('open')).toBe('open');
    expect(shellQuote('Enter a number')).toBe(`'Enter a number'`);
    expect(shellQuote("Ray's")).toBe(`'Ray'\\''s'`);
    expect(commandLine(['--clock', '2026-12-11T09:00', 'expect-text', 'Enter a number'], {})).toBe(
      `npm run drive -- --clock 2026-12-11T09:00 expect-text 'Enter a number'`,
    );
    expect(commandLine(['stop'], { DRIVE_PORT_BASE: '1862' })).toBe('DRIVE_PORT_BASE=1862 npm run drive -- stop');
  });
});

describe('copyDroppedFiles and replayText', () => {
  let root = '';
  afterEach(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true });
    root = '';
  });

  const parsed = (line: string): Step => {
    const result = parseStep(line);
    if (!result.ok) throw new Error(result.error);
    return result.step;
  };

  it('copies each dropped file once under files/, keeping names apart, and replays the drop from the copy', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-replay-'));
    const a = path.join(root, 'in', 'a');
    const b = path.join(root, 'in', 'b');
    mkdirSync(a, { recursive: true });
    mkdirSync(b, { recursive: true });
    writeFileSync(path.join(a, 'statement.pdf'), 'one');
    writeFileSync(path.join(b, 'statement.pdf'), 'two');
    const out = path.join(root, 'out');
    mkdirSync(out);
    const copies = copyDroppedFiles(out, [path.join(a, 'statement.pdf'), path.join(b, 'statement.pdf'), path.join(a, 'statement.pdf')]);
    expect([...copies.values()]).toEqual(['files/statement.pdf', 'files/2-statement.pdf']);
    expect(readdirSync(path.join(out, 'files')).sort()).toEqual(['2-statement.pdf', 'statement.pdf']);
    const steps = [
      { line: 'open spending', step: parsed('open spending'), base: a },
      { line: 'drop --drag "Import transactions" statement.pdf in "Spending"', step: parsed('drop --drag "Import transactions" statement.pdf in "Spending"'), base: a },
      { line: 'drop Import ../b/statement.pdf', step: parsed('drop Import ../b/statement.pdf'), base: a },
    ];
    const text = replayText(steps, copies, { ...DEFAULT_OPTIONS, clock: '2026-12-11T09:00', keepGoing: true }, out);
    const body = text.split('\n').filter((line) => line !== '' && !line.startsWith('#'));
    expect(body).toEqual([
      'open spending',
      'drop --drag "Import transactions" files/statement.pdf in "Spending"',
      'drop Import files/2-statement.pdf',
    ]);
    expect(text).toMatch(/# Replay it with: npm run drive -- --clock 2026-12-11T09:00 --keep-going --file .*replay\.steps --out <another folder>/);
  });
});


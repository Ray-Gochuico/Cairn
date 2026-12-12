import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_OPTIONS } from '../../scripts/drive/args';
import {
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

describe('checkOut, guarding what a run reads', () => {
  let root = '';
  afterEach(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true });
    root = '';
  });

  it('refuses an evidence folder that holds the steps file or a dropped file the run reads', () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'drive-out-'));
    writeFileSync(path.join(root, RUN_MARKER), '{}');
    const result = checkOut(root, [path.join(root, 'replay.steps'), path.join(os.tmpdir(), 'elsewhere.csv')]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/holds files this run reads \(replay\.steps\)[\s\S]*--out/);
    expect(checkOut(root, [path.join(os.tmpdir(), 'elsewhere.csv')]).ok).toBe(true);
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


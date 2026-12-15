import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { otherRun, preflight } from '../../scripts/drive/run';

const plan = (...lines: string[]) => preflight(lines.map((line) => ({ line, base: '/tmp', source: 'command line' })));

describe('preflight of named evidence and row comparisons', () => {
  it('accepts a comparison with an earlier db step by name or by number', () => {
    expect(plan('db as before SELECT 1', 'expect-same-rows before', 'expect-same-rows 1').problems).toEqual([]);
  });

  it('refuses a name used twice, a comparison with a later or missing step, and one with a snapshot', () => {
    expect(plan('db as a SELECT 1', 'snapshot as a').problems[0]).toMatch(/step 2 .*The name a is already used by step 1/);
    expect(plan('expect-same-rows 2', 'db SELECT 1').problems[0]).toMatch(/needs a db step before it, and step 2 comes later/);
    expect(plan('snapshot', 'expect-same-rows 1').problems[0]).toMatch(/needs a db step, and step 1 is snapshot/);
    expect(plan('db SELECT 1', 'expect-same-rows 5').problems[0]).toMatch(/expect-same-rows 5 needs a db step before it, and this run has only 2 steps\./);
    expect(plan('db SELECT 1', 'expect-same-rows 5').problems[0]).not.toMatch(/comes later/);
    expect(plan('db SELECT 1', 'expect-same-rows 2').problems[0]).toMatch(/needs a db step before it, and step 2 is this step itself\./);
    expect(plan('db SELECT 1', 'expect-same-rows 0').problems[0]).toMatch(/needs a db step before it, and there is no step 0; steps are counted from 1\./);
    expect(plan('expect-same-rows before').problems[0]).toMatch(/No db step before this one is named before\. Name one with: db as before SELECT/);
    expect(plan('snapshot as shot', 'expect-same-rows shot').problems[0]).toMatch(/shot names a snapshot \(step 1\)/);
  });
});

describe('preflight of dropped files with spaces in their path', () => {
  it('says to quote a path when its words read together name a file that exists', () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'drive-preflight-'));
    try {
      writeFileSync(path.join(folder, 'november statement.csv'), 'date,amount\n');
      const read = preflight([{ line: 'drop "Import transactions" november statement.csv', base: folder, source: 'check.steps' }]);
      expect(read.problems).toHaveLength(1);
      expect(read.problems[0]).toMatch(/november statement\.csv read as two files, but read together they name .*november statement\.csv, which exists\. Quote a path that has spaces, such as: drop "Import transactions" "november statement\.csv"/);
      const missing = preflight([{ line: 'drop "Import transactions" gone.csv', base: folder, source: 'check.steps' }]);
      expect(missing.problems[0]).toMatch(/gone\.csv does not exist\. Paths are read from .*\. If the path has spaces, quote it\./);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('otherRun for --compare-with', () => {
  it('reads the record of an earlier run and gives its folder relative to this one', () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'drive-compare-'));
    try {
      const before = path.join(folder, 'my runs', 'before');
      mkdirSync(before, { recursive: true });
      writeFileSync(path.join(before, 'drive-run.json'), JSON.stringify({ driver: 'cairn drive', command: 'npm run drive', result: 'failed', steps: [] }));
      const read = otherRun(before, path.join(folder, 'my runs', 'after'));
      expect(read.ok && read.relative).toBe('../before');
      expect(read.ok && read.record.result).toBe('failed');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('refuses a missing folder, the folder this run writes to, and a folder with no run record', () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'drive-compare-'));
    try {
      const missing = otherRun(path.join(folder, 'nope'), path.join(folder, 'after'));
      expect(!missing.ok && missing.error).toMatch(/is not a folder\. Give the evidence folder of the other run; if the path has spaces, quote it/);
      const same = otherRun(folder, folder);
      expect(!same.ok && same.error).toMatch(/names the folder this run writes to/);
      const empty = otherRun(folder, path.join(folder, 'after'));
      expect(!empty.ok && empty.error).toMatch(/holds no record of a drive run/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

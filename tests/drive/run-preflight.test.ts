import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { preflight } from '../../scripts/drive/run';

const plan = (...lines: string[]) => preflight(lines.map((line) => ({ line, base: '/tmp', source: 'command line' })));

describe('preflight of named evidence and row comparisons', () => {
  it('accepts a comparison with an earlier db step by name or by number', () => {
    expect(plan('db as before SELECT 1', 'expect-same-rows before', 'expect-same-rows 1').problems).toEqual([]);
  });

  it('refuses a name used twice, a comparison with a later or missing step, and one with a snapshot', () => {
    expect(plan('db as a SELECT 1', 'snapshot as a').problems[0]).toMatch(/step 2 .*The name a is already used by step 1/);
    expect(plan('expect-same-rows 2', 'db SELECT 1').problems[0]).toMatch(/needs a db step before it, and step 2 comes later/);
    expect(plan('snapshot', 'expect-same-rows 1').problems[0]).toMatch(/needs a db step, and step 1 is snapshot/);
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

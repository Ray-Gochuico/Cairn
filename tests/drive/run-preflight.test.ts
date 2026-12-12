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

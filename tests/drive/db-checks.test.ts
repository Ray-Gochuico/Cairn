import { describe, expect, it } from 'vitest';
import { oneValue, rowsDifference, sameValue, showExpected, showValue } from '../../scripts/drive/db-checks';

describe('expect-db values', () => {
  it('needs exactly one row with one column', () => {
    expect(oneValue(['n'], [{ n: 4 }])).toEqual({ ok: true, value: 4 });
    expect(oneValue(['n'], [])).toEqual({ ok: false, problem: 'gave 0 rows, not one' });
    expect(oneValue(['a', 'b'], [{ a: 1, b: 2 }])).toEqual({ ok: false, problem: 'gave 2 columns (a, b), not one' });
  });

  it('compares numbers as numbers, text exactly, and null only with null', () => {
    expect(sameValue(12000, '12000')).toBe(true);
    expect(sameValue(12000, '12000.0')).toBe(true);
    expect(sameValue(0, '12000')).toBe(false);
    expect(sameValue(12000, 'twelve thousand')).toBe(false);
    expect(sameValue('MANUAL', 'MANUAL')).toBe(true);
    expect(sameValue('MANUAL', 'manual')).toBe(false);
    expect(sameValue('12000', '12000')).toBe(true);
    expect(sameValue(null, null)).toBe(true);
    expect(sameValue(null, '0')).toBe(false);
    expect(sameValue(0, null)).toBe(false);
  });

  it('prints text in quotes and numbers and null bare', () => {
    expect(showValue('Joint Checking')).toBe('"Joint Checking"');
    expect(showValue(4)).toBe('4');
    expect(showValue(null)).toBe('null');
    expect(showExpected('4')).toBe('4');
    expect(showExpected('MANUAL')).toBe('"MANUAL"');
    expect(showExpected(null)).toBe('null');
  });
});

describe('expect-same-rows differences', () => {
  it('finds nothing when the rows match in order', () => {
    expect(rowsDifference([{ a: 1 }, { a: 2 }], [{ a: 1 }, { a: 2 }])).toEqual([]);
  });

  it('names the rows that are new and the rows that are gone', () => {
    expect(rowsDifference([{ a: 1 }, { a: 3 }, { a: 3 }], [{ a: 1 }, { a: 2 }])).toEqual(['3 rows now, 2 then', 'new: {"a":3}', 'new: {"a":3}', 'gone: {"a":2}']);
  });

  it('says when only the order changed', () => {
    expect(rowsDifference([{ a: 2 }, { a: 1 }], [{ a: 1 }, { a: 2 }])).toEqual(['2 rows now, 2 then', 'the same rows in a different order']);
  });
});

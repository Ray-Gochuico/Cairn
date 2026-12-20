import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseStatement } from '@/pdf/parse-statement';
import { answerTo, BANKS, draw, spending, textItems, type AnswerRow } from './made-up-statements';
import { LAYOUTS, mixedLayout, type Layout } from './statement-layouts';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 1, 20, 12));
});
afterEach(() => {
  vi.useRealTimers();
});

function read({ rows, style }: Pick<Layout, 'rows' | 'style'>): { issuer: string; rows: AnswerRow[] } {
  const { issuer, transactions } = parseStatement(textItems(draw(rows, style)));
  return { issuer, rows: transactions.map(({ date, merchantRaw, merchant, amount }) => ({ date, merchantRaw, merchant, amount })) };
}

describe('made-up statements of seven banks and one the app does not know', () => {
  it.each(LAYOUTS.map((layout) => [layout.name, layout] as const))('%s', (_name, layout) => {
    const result = read(layout);
    expect(result.rows).toEqual(answerTo(layout.rows, layout.style));
    expect(result.issuer).toBe(BANKS[layout.style.bank].issuer);
    expect(spending(result.rows)).toBe(spending(layout.rows));
    expect(layout.rows.length).toBeGreaterThanOrEqual(12);
  });
});

const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);

describe('seeded mixes of every way a statement is printed', () => {
  it('are read right', () => {
    for (const seed of SEEDS) {
      const layout = mixedLayout(seed);
      const answer = answerTo(layout.rows, layout.style);
      const { issuer, rows } = read(layout);
      const same = (i: number) => JSON.stringify(rows[i]) === JSON.stringify(answer[i]);
      const first = Array.from({ length: Math.max(rows.length, answer.length) }, (_, i) => i).find((i) => !same(i)) ?? -1;
      expect({ seed, row: first, read: rows[first] }, JSON.stringify(layout.style)).toEqual({ seed, row: -1, read: answer[first] });
      expect({ seed, issuer }).toEqual({ seed, issuer: BANKS[layout.style.bank].issuer });
    }
  });
});

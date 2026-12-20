import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseStatement } from '@/pdf/parse-statement';
import { answerTo, BANKS, draw, spending, textItems, type AnswerRow } from './made-up-statements';
import { LAYOUTS, type Layout } from './statement-layouts';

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

import { describe, it, expect } from 'vitest';
import { parseGeneric } from '@/pdf/parsers/generic';
import type { PdfTextItem } from '@/pdf/types';

const item = (str: string, x: number, y: number): PdfTextItem => ({
  page: 1, str, x, y, width: 10, height: 8,
});

describe('parseGeneric', () => {
  it('parses single-digit and full-year date formats', () => {
    const items = [
      item('Statement Year 2026', 50, 40),
      item('4/7', 50, 100),
      item('LOCAL HARDWARE', 100, 100),
      item('$31.99', 500, 100),
      item('4/9/2026', 50, 124),
      item('CITY PARKING', 100, 124),
      item('$12.00', 500, 124),
    ];
    expect(parseGeneric(items)).toEqual([
      { date: '2026-04-07', merchantRaw: 'LOCAL HARDWARE', merchant: 'LOCAL HARDWARE', amount: 31.99 },
      { date: '2026-04-09', merchantRaw: 'CITY PARKING', merchant: 'CITY PARKING', amount: 12 },
    ]);
  });

  it('reads dates printed with the name of the month, the year from the cycle', () => {
    const row = (y: number, date: string, merchant: string) => [item(date, 50, y), item(merchant, 120, y), item('$12.00', 500, y)];
    const items = [
      item('Statement closing date January 4, 2026', 50, 40),
      ...row(100, 'Dec 5', 'CORNER STORE'), ...row(112, 'DEC 08', 'RAVEN BOOKS'), ...row(124, 'Dec. 9', 'CITY PARKING'), ...row(136, 'December 12', 'PINE HARDWARE'),
      ...row(148, 'Jan 2, 2026', 'BLUE KETTLE'), ...row(160, 'Jan 3', '2216 OAKMERE GRILL'),
    ];
    expect(parseGeneric(items).map((t) => `${t.date} ${t.merchant}`)).toEqual([
      '2025-12-05 CORNER STORE', '2025-12-08 RAVEN BOOKS', '2025-12-09 CITY PARKING', '2025-12-12 PINE HARDWARE',
      '2026-01-02 BLUE KETTLE', '2026-01-03 2216 OAKMERE GRILL',
    ]);
  });

  it('leaves a merchant that starts with the name of a month as it is', () => {
    const row = (y: number, merchant: string) => [item('3/14/2026', 50, y), item(merchant, 120, y), item('$12.00', 500, y)];
    const merchants = ['MAY DAY BAKERY', 'MARCH OF DIMES', 'MAY 5 CANTINA'];
    expect(parseGeneric(merchants.flatMap((m, i) => row(100 + 12 * i, m))).map((t) => t.merchant)).toEqual(merchants);
  });
});

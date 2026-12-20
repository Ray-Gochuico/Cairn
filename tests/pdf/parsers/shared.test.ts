import { describe, it, expect } from 'vitest';
import { extractRowsByShape } from '@/pdf/parsers/shared';
import type { PdfTextItem } from '@/pdf/types';
import { textItems } from '../made-up-statements';

const item = (str: string, x: number, y: number): PdfTextItem => ({
  page: 1, str, x, y, width: 10, height: 8,
});

// MM/DD config used across these tests.
const config = {
  dateRe: /^(\d{2})\/(\d{2})$/,
  toIso: (m: RegExpExecArray) => `2026-${m[1]}-${m[2]}`,
};

describe('extractRowsByShape', () => {
  it('extracts a date + merchant + amount row', () => {
    const items = [
      item('03/14', 50, 100),
      item('AMAZON MARKETPLACE', 100, 100),
      item('$54.23', 500, 100),
    ];
    expect(extractRowsByShape(items, config)).toEqual([
      { date: '2026-03-14', merchantRaw: 'AMAZON MARKETPLACE', merchant: 'AMAZON MARKETPLACE', amount: 54.23 },
    ]);
  });

  it('skips rows with no leading date', () => {
    const items = [item('Previous Balance', 50, 100), item('$0.00', 500, 100)];
    expect(extractRowsByShape(items, config)).toEqual([]);
  });

  it('folds a continuation row (no date, no amount) into the previous merchant', () => {
    const items = [
      item('03/14', 50, 100),
      item('SQ *COFFEE', 100, 100),
      item('$4.50', 500, 100),
      item('SAN FRANCISCO CA', 100, 130), // continuation
    ];
    const result = extractRowsByShape(items, config);
    expect(result).toHaveLength(1);
    expect(result[0].merchantRaw).toBe('SQ *COFFEE SAN FRANCISCO CA');
  });

  it('keeps a negative amount as a credit', () => {
    const items = [
      item('03/02', 50, 100),
      item('PAYMENT THANK YOU', 100, 100),
      item('-$200.00', 500, 100),
    ];
    expect(extractRowsByShape(items, config)[0].amount).toBe(-200);
  });

  it('extracts transactions spanning multiple pages and folds a page-2 continuation', () => {
    const items: PdfTextItem[] = [
      { page: 1, str: '03/05', x: 50, y: 700, width: 32, height: 8 },
      { page: 1, str: 'PAGE ONE STORE', x: 95, y: 700, width: 150, height: 8 },
      { page: 1, str: '$10.00', x: 505, y: 700, width: 40, height: 8 },
      { page: 2, str: '03/07', x: 50, y: 100, width: 32, height: 8 },
      { page: 2, str: 'PAGE TWO STORE', x: 95, y: 100, width: 150, height: 8 },
      { page: 2, str: '$20.00', x: 505, y: 100, width: 40, height: 8 },
      { page: 2, str: 'WRAPPED DETAIL', x: 95, y: 124, width: 150, height: 8 },
    ];
    const result = extractRowsByShape(items, config);
    expect(result).toHaveLength(2);
    expect(result[0].merchantRaw).toBe('PAGE ONE STORE');
    expect(result[1].merchantRaw).toBe('PAGE TWO STORE WRAPPED DETAIL');
  });
});

type Cell = [x: number, text: string];
type PrintedLine = [y: number, ...cells: Cell[]];

const on = (page: number, ...lines: PrintedLine[]) =>
  textItems(lines.flatMap(([y, ...cells]) => cells.map(([x, text]) => ({ page, x, y, size: 9, text }))));
const row = (y: number, date: string, text: string, amount: string, at = 500): PrintedLine => [y, [50, date], [100, text], [at, amount]];
const read = (...pages: PdfTextItem[][]) => extractRowsByShape(pages.flat(), config).map((t) => [t.merchant, t.amount]);

describe('a row is the words its line prints, however the PDF cuts the line', () => {
  it.each<[string, ...Cell[]]>([
    ['the date and the description', [50, '03/14 CORNER STORE'], [500, '$54.23']],
    ['the description and the amount', [50, '03/14'], [100, 'CORNER STORE $54.23']],
    ['the whole line', [50, '03/14 CORNER STORE $54.23']],
  ])('%s in one piece', (_name, ...cells) => {
    expect(read(on(1, [100, ...cells]))).toEqual([['CORNER STORE', 54.23]]);
  });

  it('a second line that starts with a date and ends in an amount is part of the description', () => {
    const items = on(
      1, [100, [50, '03/18 HOTEL MARISOL'], [500, '$1,412.80']], [111, [75, '03/16 CHECKIN 2 NIGHTS AT 690.00']],
      row(126, '03/19', 'CORNER STORE', '$9.99'),
    );
    expect(read(items)).toEqual([['HOTEL MARISOL 03/16 CHECKIN 2 NIGHTS AT 690.00', 1412.8], ['CORNER STORE', 9.99]]);
  });

  it.each([
    '03/28 is the last day to dispute a charge of more than $50.00', '03/28 Minimum Payment Due $35.00', '03/28 Closing Balance $2,444.18',
  ])('a line of words is not a purchase: %s', (words) => {
    const items = on(1, [60, [50, words]], [100, [50, '03/14 CORNER STORE'], [500, '$9.99']], [112, [50, '03/15 RAVEN BOOKS'], [500, '$18.00']]);
    expect(read(items)).toEqual([['CORNER STORE', 9.99], ['RAVEN BOOKS', 18]]);
  });

  it('a dated balance line is not a purchase; one at the shop NEW BALANCE is', () => {
    const items = on(1, row(100, '03/01', 'Previous Balance', '1,204.11'), row(112, '03/14', 'NEW BALANCE', '120.00'), row(124, '03/31', 'New Balance', '1,324.11'));
    expect(read(items)).toEqual([['NEW BALANCE', 120]]);
  });
});

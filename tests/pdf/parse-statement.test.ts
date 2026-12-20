import { describe, it, expect } from 'vitest';
import { parseStatement } from '@/pdf/parse-statement';
import { Issuer } from '@/types/enums';
import type { PdfTextItem } from '@/pdf/types';
import { textItems } from './made-up-statements';
import chaseFixture from '../fixtures/pdf/chase-sample.json';
import citiFixture from '../fixtures/pdf/citi-sample.json';

describe('parseStatement', () => {
  it('detects the issuer and routes to its parser', () => {
    const items = [
      { page: 1, str: 'JPMorgan Chase', x: 0, y: 0, width: 10, height: 8 },
      ...(chaseFixture as PdfTextItem[]),
    ];
    const result = parseStatement(items);
    expect(result.issuer).toBe(Issuer.CHASE);
    expect(result.transactions.length).toBe(3);
  });

  it('falls back to the generic parser for an unknown issuer', () => {
    const items: PdfTextItem[] = [
      { page: 1, str: 'Local Credit Union 2026', x: 0, y: 0, width: 10, height: 8 },
      { page: 1, str: '5/1', x: 50, y: 100, width: 20, height: 8 },
      { page: 1, str: 'CORNER STORE', x: 100, y: 100, width: 90, height: 8 },
      { page: 1, str: '$9.99', x: 500, y: 100, width: 40, height: 8 },
    ];
    const result = parseStatement(items);
    expect(result.issuer).toBe(Issuer.UNKNOWN);
    expect(result.transactions).toHaveLength(1);
  });

  it('falls back to generic when a known-issuer parser yields nothing', () => {
    // Chase signature, but no MM/DD rows — generic still finds the M/D row.
    const items: PdfTextItem[] = [
      { page: 1, str: 'JPMorgan Chase', x: 0, y: 0, width: 10, height: 8 },
      { page: 1, str: '6/3', x: 50, y: 100, width: 20, height: 8 },
      { page: 1, str: 'BOOKSHOP', x: 100, y: 100, width: 70, height: 8 },
      { page: 1, str: '$22.00', x: 500, y: 100, width: 40, height: 8 },
    ];
    expect(parseStatement(items).transactions).toHaveLength(1);
  });

  it('routes a Citi statement to parseCiti and returns 2 transactions', () => {
    const items: PdfTextItem[] = [
      { page: 1, str: 'Citi', x: 0, y: 0, width: 10, height: 8 },
      ...(citiFixture as PdfTextItem[]),
    ];
    const result = parseStatement(items);
    expect(result.issuer).toBe(Issuer.CITI);
    expect(result.transactions).toHaveLength(2);
  });

  it('the fuller reading wins, with no row twice, when the bank\'s own parser finds only some rows', () => {
    const row = (y: number, date: string, str: string): PdfTextItem[] => [
      { page: 1, str: date, x: 50, y, width: 20, height: 8 },
      { page: 1, str, x: 100, y, width: 90, height: 8 },
      { page: 1, str: '$22.00', x: 500, y, width: 40, height: 8 },
    ];
    const items: PdfTextItem[] = [
      { page: 1, str: 'JPMorgan Chase', x: 0, y: 0, width: 10, height: 8 },
      ...row(100, '6/3', 'BOOKSHOP'), ...row(112, '6/9', 'CORNER STORE'), ...row(124, '06/14', 'BAKERY'),
    ];
    const result = parseStatement(items);
    expect(result.issuer).toBe(Issuer.CHASE);
    expect(result.transactions.map((t) => t.merchant)).toEqual(['BOOKSHOP', 'CORNER STORE', 'BAKERY']);
  });

  const line = (y: number, ...cells: [x: number, text: string][]) => cells.map(([x, text]) => ({ page: 1, x, y, size: 9, text }));

  it('says how a row used to be read, for a statement saved before', () => {
    const items = textItems([
      ...line(30, [50, 'Lakeshore Credit Union Visa']), ...line(42, [50, 'Billing Period 12/05/2025 - 01/04/2026']), ...line(54, [50, 'Your rate of 0.00% ends 03/31/2028']),
      ...line(100, [50, '12/19'], [90, '12/20'], [130, 'OAKMERE DEPARTMENT STORE'], [500, '120.00'], [540, 'CR']),
      ...line(130, [50, 'Page 1 of 2']),
      ...line(142, [50, '12/21 CORNER STORE'], [500, '9.99']),
    ]);
    expect(parseStatement(items).transactions).toEqual([
      {
        date: '2025-12-19', merchantRaw: '12/20 OAKMERE DEPARTMENT STORE', merchant: 'OAKMERE DEPARTMENT STORE', amount: -120,
        formerly: { date: '2027-12-19', merchantRaw: '12/20 OAKMERE DEPARTMENT STORE Page 1 of 2', amount: 120 },
      },
      { date: '2025-12-21', merchantRaw: 'CORNER STORE', merchant: 'CORNER STORE', amount: 9.99 },
    ]);
  });

  it('rows that the reader of the wrong bank used to miss have no former reading', () => {
    const items = textItems([
      ...line(30, [50, 'Wells Fargo Active Cash Visa Card']), ...line(42, [50, 'Statement Period 09/15/2025 to 10/14/2025']),
      ...line(100, [50, '10/3'], [100, 'RAVEN BOOKS'], [500, '18.00']),
      ...line(112, [50, '10/14'], [100, 'ONLINE PAYMENT TO CHASE CARD'], [500, '250.00']),
    ]);
    expect(parseStatement(items).transactions.map((t) => [t.merchant, t.formerly?.amount])).toEqual([['RAVEN BOOKS', undefined], ['ONLINE PAYMENT TO CHASE CARD', 250]]);
  });
});

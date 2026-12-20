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
      item('SAN FRANCISCO CA', 100, 110), // continuation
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
      { page: 2, str: 'WRAPPED DETAIL', x: 95, y: 110, width: 150, height: 8 },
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

describe('money back is negative however the statement prints it', () => {
  it.each<[string, ...Cell[]]>([
    ['CR joined to it', [500, '$120.00CR']],
    ['CR after a space', [500, '120.00 CR']],
    ['CR as the next item', [500, '120.00'], [540, 'CR']],
    ['a true minus', [496, '\u2212120.00']],
    ['an en dash', [496, '\u2013$120.00']],
    ['a minus and a space', [496, '- $120.00']],
    ['a minus as its own item', [486, '-'], [500, '120.00']],
    ['a space and a minus after it', [500, '120.00 -']],
  ])('%s', (_name, ...cells) => {
    expect(read(on(1, [100, [50, '03/14'], [100, 'CORNER STORE'], ...cells], row(112, '03/15', 'TACO BAR CR 2', '18.00')))).toEqual([['CORNER STORE', -120], ['TACO BAR CR 2', 18]]);
  });

  it.each([['Credits', 'Charges'], ['Payments', 'Purchases'], ['Payments and Credits', 'Debits']])('under %s, beside %s', (credits, charges) => {
    const items = on(
      1, [88, [50, 'Date'], [100, 'Description'], [400, credits], [500, charges]],
      row(100, '03/14', 'CORNER STORE', '120.00', 405), row(112, '03/15', 'RAVEN BOOKS', '18.00', 505), row(124, '03/16', 'LAKESIDE CREDIT UNION CAFE', '6.75', 511),
    );
    expect(read(items)).toEqual([['CORNER STORE', -120], ['RAVEN BOOKS', 18], ['LAKESIDE CREDIT UNION CAFE', 6.75]]);
  });

  it('under Credits, beside Charges, when the header names nothing else', () => {
    const items = on(1, [80, [400, 'Credits'], [500, 'Charges']], row(100, '03/14', 'CORNER STORE', '120.00', 405), row(112, '03/15', 'RAVEN BOOKS', '18.00', 505));
    expect(read(items)).toEqual([['CORNER STORE', -120], ['RAVEN BOOKS', 18]]);
  });

  it.each([
    'Payments and Credits', 'PAYMENTS AND OTHER CREDITS', 'Payments, Credits and Adjustments', 'Credits', 'Payments & Credits (continued)',
  ])('with no sign, in a section headed %s', (title) => {
    const items = on(1, [80, [50, title]], row(100, '03/14', 'CORNER STORE', '120.00'), [120, [50, 'Purchases']], row(140, '03/15', 'RAVEN BOOKS', '18.00'));
    expect(read(items)).toEqual([['CORNER STORE', -120], ['RAVEN BOOKS', 18]]);
  });
});

describe('a purchase is never turned into money back', () => {
  const REFUND = [[80, [50, 'Payments and Credits']], row(100, '03/14', 'CORNER STORE', '120.00')] as PrintedLine[];
  const amounts = (...pages: PdfTextItem[][]) => read(...pages).map(([, amount]) => amount);

  it.each<[string, PrintedLine]>([
    ['a title the reader does not know', [120, [50, 'Everyday spending']]],
    ['a title that carries its total', [120, [50, 'Purchases and Adjustments $18.00']]],
    ['a total', [120, [50, 'Total payments'], [500, '120.00']]],
    ['a second column header', [120, [50, 'Date'], [100, 'Description'], [500, 'Amount']]],
  ])('%s ends a section', (_name, line) => {
    expect(amounts(on(1, ...REFUND, line, row(140, '03/15', 'RAVEN BOOKS', '18.00')))).toEqual([-120, 18]);
  });

  it('a page that does not repeat the title ends a section', () => {
    expect(amounts(on(1, ...REFUND), on(2, row(60, '03/15', 'RAVEN BOOKS', '18.00')))).toEqual([-120, 18]);
  });

  it.each([28, 42])('a blank of %i points below money back, rows 14 points apart, with no title between, ends a section', (gap) => {
    const items = on(
      1, ...REFUND, row(114, '03/15', 'OAKMERE RETURN', '7.00'),
      row(114 + gap, '03/16', 'RAVEN BOOKS', '18.00'), row(128 + gap, '03/17', 'PINE STREET HARDWARE', '3.50'),
    );
    expect(amounts(items)).toEqual([-120, -7, 18, 3.5]);
  });

  it('the blank is measured from the last line of the money back', () => {
    const items = on(
      1, ...REFUND, [110.5, [100, 'MERCHANDISE RETURN']], row(124.5, '03/15', 'OAKMERE RETURN', '7.00'),
      row(152.5, '03/16', 'RAVEN BOOKS', '18.00'), row(166.5, '03/17', 'PINE STREET HARDWARE', '3.50'),
    );
    expect(amounts(items)).toEqual([-120, -7, 18, 3.5]);
  });

  it('money back a row apart, one of it with two lines, stays money back', () => {
    const items = on(
      1, ...REFUND, [110.5, [100, 'MERCHANDISE RETURN']], row(124.5, '03/15', 'OAKMERE RETURN', '7.00'), row(138.5, '03/16', 'HARBOR RETURN', '9.00'),
      [158.5, [50, 'Purchases']], row(178.5, '03/17', 'RAVEN BOOKS', '18.00'),
    );
    expect(amounts(items)).toEqual([-120, -7, -9, 18]);
  });

  it('an amount that carries its own sign keeps it, and beside signed amounts one without a sign is a purchase', () => {
    const items = on(1, [80, [50, 'Payments and Credits']], row(100, '03/14', 'CORNER STORE', '-120.00'), row(112, '03/15', 'REVERSED CREDIT', '7.00'));
    expect(amounts(items)).toEqual([-120, 7]);
  });

  it.each<[string, PrintedLine]>([
    ['with amounts under them', [72, [400, '$1,860.07'], [500, '$500.00']]],
    ['with words under them', [72, [50, 'Pay your bill on the web'], [400, 'and save the stamp']]],
  ])('the captions of a summary, %s, are not the columns of the rows below', (_name, line) => {
    expect(amounts(on(1, [60, [400, 'Purchases'], [500, 'Payments']], line, row(100, '03/15', 'RAVEN BOOKS', '18.00')))).toEqual([18]);
  });

  it('a dash that fills an empty Credits column is not its minus', () => {
    const items = on(1, [88, [50, 'Date'], [100, 'Description'], [400, 'Credits'], [500, 'Charges']], [100, [50, '03/15'], [100, 'RAVEN BOOKS'], [430, '-'], [500, '18.00']]);
    expect(amounts(items)).toEqual([18]);
  });
});

describe('a line joins the row above it only when it is the rest of the description', () => {
  const below = (...lines: PrintedLine[]) => read(on(1, row(100, '03/14', 'CORNER STORE', '120.00'), ...lines))[0];

  it('close below, starting where the description does', () => {
    expect(below([111, [100, 'LOWER LEVEL']], [122, [100, 'SAN JOSE CA']])).toEqual(['CORNER STORE LOWER LEVEL SAN JOSE', 120]);
  });

  it.each<[string, PrintedLine]>([
    ['at the margin', [111, [50, 'Please see the other side.']]],
    ['too far below', [130, [100, 'Please see the other side.']]],
    ['a page number', [111, [100, 'Page 1 of 3']]],
    ['a section title', [111, [100, 'FEES CHARGED']]],
    ['another section title', [111, [100, '2026 Totals Year-to-Date']]],
    ['a page title', [111, [100, 'ACCOUNT ACTIVITY (CONTINUED)']]],
    ['a column header', [111, [50, 'Date'], [100, 'Description'], [500, 'Amount']]],
  ])('not %s', (_name, line) => {
    expect(below(line)).toEqual(['CORNER STORE', 120]);
  });

  it('not the first line of the next page', () => {
    expect(read(on(1, row(700, '03/14', 'CORNER STORE', '120.00')), on(2, [40, [100, 'Harbor Card']]))).toEqual([['CORNER STORE', 120]]);
  });

  it.each<[string, ...string[]]>([
    ['two lines', '03/15 EURO', '95.00 X 1.087053 (EXCHG RATE)'],
    ['three lines', '\u20ac95.00', 'EUR', '1.087053 Exchange Rate'],
    ['one line', 'EURO 95.00 X 1.087053 (EXCHANGE RATE)'],
  ])('not an exchange rate of %s', (_name, ...lines) => {
    expect(below(...lines.map((words, i): PrintedLine => [111 + 11 * i, [100, words]]))).toEqual(['CORNER STORE', 120]);
  });

  it('a line that may be a title the reader does not know never turns the purchases below it', () => {
    const items = on(
      1, [88, [50, 'Payments and Credits']], row(100, '03/14', 'CORNER STORE', '120.00'), [112, [100, 'EVERYDAY SPENDING']],
      row(124, '03/15', 'RAVEN BOOKS', '18.00'), row(136, '03/16', 'PINE STREET HARDWARE', '3.50'),
    );
    expect(read(items).map(([, amount]) => amount)).toEqual([-120, 18, 3.5]);
  });

  it.each(['PAYMENTS', 'CREDITS', 'PAYMENTS AND CREDITS'])('a second line that reads %s stays in the merchant and turns no purchase', (words) => {
    const items = on(
      1, [80, [50, 'Purchases']], row(100, '03/14', 'ATT BILL', '80.00'), [110.5, [100, words]],
      row(124.5, '03/15', 'RAVEN BOOKS', '18.00'), row(138.5, '03/16', 'PINE STREET HARDWARE', '3.50'),
    );
    expect(read(items)).toEqual([[`ATT BILL ${words}`, 80], ['RAVEN BOOKS', 18], ['PINE STREET HARDWARE', 3.5]]);
  });

  it('under money back such a line stays in the merchant and the section goes on', () => {
    const items = on(
      1, [80, [50, 'Payments and Credits']], row(100, '03/14', 'OAKMERE STORE', '120.00'), [110.5, [100, 'CREDITS']],
      row(124.5, '03/15', 'OAKMERE RETURN', '7.00'), row(138.5, '03/15', 'HARBOR RETURN', '9.00'),
      [158.5, [50, 'Purchases']], row(178.5, '03/16', 'RAVEN BOOKS', '18.00'),
    );
    expect(read(items)).toEqual([['OAKMERE STORE CREDITS', -120], ['OAKMERE RETURN', -7], ['HARBOR RETURN', -9], ['RAVEN BOOKS', 18]]);
  });

  it('a title of money back at the margin, close below a purchase, still opens its section', () => {
    const items = on(1, row(100, '03/14', 'RAVEN BOOKS', '18.00'), [114, [50, 'Payments and Credits']], row(128, '03/15', 'OAKMERE RETURN', '7.00'));
    expect(read(items)).toEqual([['RAVEN BOOKS', 18], ['OAKMERE RETURN', -7]]);
  });

  it('a second line set tighter than the rows leaves the section open', () => {
    const items = on(
      1, [84, [50, 'Payments and Credits']], row(100, '03/14', 'CORNER STORE', '120.00'), [110, [100, 'MERCHANDISE RETURN']],
      row(126, '03/15', 'RAVEN BOOKS', '18.00'), row(142, '03/16', 'PINE STREET HARDWARE', '3.50'),
    );
    expect(read(items).map(([, amount]) => amount)).toEqual([-120, -18, -3.5]);
  });
});

describe('the merchant is the description alone', () => {
  const one = (...lines: PrintedLine[]) => extractRowsByShape(on(1, ...lines), config)[0];

  it.each<[string, ...Cell[]]>([
    ['in its own column', [50, '03/14'], [90, '03/16'], [130, 'CORNER STORE'], [500, '54.23']],
    ['close to the description', [50, '03/14 03/16 CORNER STORE'], [500, '54.23']],
  ])('a second date %s is left out of it and kept in merchantRaw', (_name, ...cells) => {
    expect(one([100, ...cells])).toMatchObject({ date: '2026-03-14', merchant: 'CORNER STORE', merchantRaw: '03/16 CORNER STORE' });
  });

  it('a date that is no post date stays', () => {
    expect(one([100, [50, '03/14'], [90, '07/11 CORNER STORE'], [500, '54.23']]).merchant).toBe('07/11 CORNER STORE');
    expect(one(row(100, '03/18', '03/16 CHECKIN', '54.23'), row(112, '03/19', 'CORNER STORE', '9.99'), row(124, '03/20', 'RAVEN BOOKS', '18.00')).merchant).toBe('03/16 CHECKIN');
  });

  const NUMBERED: Cell[] = [[50, '03/14'], [100, 'CORNER STORE 54'], [330, '8329'], [400, '1234'], [500, '54.23']];

  it('reference and account numbers are left out when the header names their columns', () => {
    const header: PrintedLine = [88, [50, 'Date'], [100, 'Description'], [320, 'Reference'], [390, 'Account'], [500, 'Amount']];
    expect(one(header, [100, ...NUMBERED])).toMatchObject({ merchant: 'CORNER STORE 54', merchantRaw: 'CORNER STORE 54 8329 1234' });
  });

  it('they stay when it does not', () => {
    expect(one([100, ...NUMBERED]).merchant).toBe('CORNER STORE 54 8329 1234');
  });
});

describe('a date and an amount a little above or below their description', () => {
  const ABOVE = row(88, '03/13', 'RAVEN BOOKS', '18.00');

  it('take the lines beside them, and the row above keeps its own words', () => {
    const items = on(1, ABOVE, [104, [100, 'BLUE KETTLE COFFEE']], [109, [50, '03/14'], [500, '6.75']], [114, [100, 'LOWER LEVEL']]);
    expect(read(items)).toEqual([['RAVEN BOOKS', 18], ['BLUE KETTLE COFFEE LOWER LEVEL', 6.75]]);
  });

  it.each([105, 113])('take one line at %i beside a date at 109', (y) => {
    expect(read(on(1, ABOVE, [109, [50, '03/14'], [500, '6.75']], [y, [100, 'BLUE KETTLE COFFEE']]))).toEqual([['RAVEN BOOKS', 18], ['BLUE KETTLE COFFEE', 6.75]]);
  });

  it('stay out when no line is beside them', () => {
    expect(read(on(1, ABOVE, [130, [50, '03/14'], [500, '6.75']], [160, [100, 'BLUE KETTLE COFFEE']]))).toEqual([['RAVEN BOOKS', 18]]);
  });
});

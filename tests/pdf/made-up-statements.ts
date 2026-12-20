import type { PdfTextItem } from '@/pdf/types';

export interface Run {
  page: number;
  x: number;
  y: number;
  size: number;
  text: string;
}

const GLYPH_WIDTHS: ReadonlyArray<[string, number]> = [
  ["'", 191], ['ijl', 222], ['|', 260], [' !,./:;[\\]ftI', 278], ['()-r', 333], ['"', 355], ['*', 389],
  ['cksvxyzJ', 500], ['#$?_–€£0123456789abdeghnopquL', 556], ['+<=>~−', 584], ['FTZ', 611],
  ['&ABEKPSVXY', 667], ['wCDHNRU', 722], ['®', 737], ['GOQ', 778], ['mM', 833], ['%', 889], ['W', 944], ['@', 1015],
];
const WIDTH_OF = new Map(GLYPH_WIDTHS.flatMap(([glyphs, width]) => [...glyphs].map((g) => [g, width] as const)));

export function textWidth(text: string, size: number): number {
  return [...text].reduce((sum, glyph) => {
    const width = WIDTH_OF.get(glyph);
    if (width === undefined) throw new Error(`no Helvetica width for ${JSON.stringify(glyph)}`);
    return sum + (width * size) / 1000;
  }, 0);
}

export function textItems(runs: Run[]): PdfTextItem[] {
  const out: PdfTextItem[] = [];
  for (const page of [...new Set(runs.map((r) => r.page))].sort((a, b) => a - b)) {
    let open: { str: string; x: number; y: number; width: number; size: number } | null = null;
    let last: { x: number; y: number } | null = null;
    let typeSize = 0;
    let lastTwo: [string, string] = [' ', ' '];
    const item = (str: string, x: number, y: number, width: number, height: number) =>
      out.push({ page, str, x, y, width, height });
    const close = () => {
      if (open) item(open.str, open.x, open.y, open.width, open.size);
      open = null;
    };
    const endLine = (x: number, y: number) => {
      lastTwo = [' ', ' '];
      if (open) close();
      else item('', x, y, 0, 0);
    };
    const remember = (glyph: string): boolean => {
      const spaceBetween = lastTwo[0] !== ' ' && lastTwo[1] === ' ';
      lastTwo = [lastTwo[1], glyph];
      return spaceBetween;
    };
    const moveTo = (x: number, y: number, size: number) => {
      if (!last || (last.x === x && last.y === y)) return;
      const along = x - last.x;
      const down = Math.abs(y - last.y);
      if (along < -0.2 * size) {
        if (down > 0.5 * size) endLine(x, y);
        else {
          lastTwo = [' ', ' '];
          close();
        }
        return;
      }
      if (down > size) {
        endLine(x, y);
        return;
      }
      if (along <= 0.03 * size) lastTwo = [' ', ' '];
      if (along <= 0.102 * size) {
        if (lastTwo[0] !== ' ' && lastTwo[1] === ' ') {
          lastTwo = [' ', ' '];
          close();
          item(' ', last.x, last.y, Math.abs(along), 0);
        } else if (open) open.width += along;
      } else {
        lastTwo = [' ', ' '];
        if (along <= 0.6 * size && open) {
          open.str += ' ';
          open.width += along;
        } else {
          close();
          item(' ', last.x, last.y, Math.abs(along), 0);
        }
      }
      if (down > 0.25 * size) close();
    };
    for (const run of runs.filter((r) => r.page === page)) {
      if (run.size !== typeSize) {
        close();
        typeSize = run.size;
      }
      let x = run.x;
      for (const glyph of run.text) {
        const width = textWidth(glyph, run.size);
        if (glyph === ' ') {
          remember(' ');
          x += width;
          continue;
        }
        moveTo(x, run.y, run.size);
        open ??= { str: '', x, y: run.y, width: 0, size: run.size };
        if (remember(glyph)) open.str += ' ';
        open.str += glyph;
        open.width += width;
        x += width;
        last = { x, y: run.y };
      }
    }
    close();
  }
  return out;
}

export interface StatementRow {
  date: string;
  posted: string;
  lines: string[];
  merchant: string;
  amount: number;
  reference: string;
  account: string;
  printsOnlyPosted?: boolean;
  foreign?: { currency: string; code: string; sign: string; amount: string; rate: string };
}

export interface AnswerRow {
  date: string;
  merchantRaw: string;
  merchant: string;
  amount: number;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const parts = (iso: string) => ({ y: iso.slice(0, 4), m: iso.slice(5, 7), d: iso.slice(8, 10) });
const month = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1];
const day = (iso: string) => String(Number(iso.slice(8, 10)));

export const DATE_FORMS = {
  'MM/DD': (iso: string) => `${parts(iso).m}/${parts(iso).d}`,
  'M/D': (iso: string) => `${Number(parts(iso).m)}/${day(iso)}`,
  'MM/DD/YY': (iso: string) => `${parts(iso).m}/${parts(iso).d}/${parts(iso).y.slice(2)}`,
  'MM/DD/YYYY': (iso: string) => `${parts(iso).m}/${parts(iso).d}/${parts(iso).y}`,
  'Mon D': (iso: string) => `${month(iso).slice(0, 3)} ${day(iso)}`,
  'MON DD': (iso: string) => `${month(iso).slice(0, 3).toUpperCase()} ${parts(iso).d}`,
  'Mon. D': (iso: string) => `${month(iso).slice(0, 3)}. ${day(iso)}`,
  'Mon D, YYYY': (iso: string) => `${month(iso).slice(0, 3)} ${day(iso)}, ${parts(iso).y}`,
  'Month D': (iso: string) => `${month(iso)} ${day(iso)}`,
} as const;
export type DateForm = keyof typeof DATE_FORMS;

const short = DATE_FORMS['MM/DD/YY'];
const full = DATE_FORMS['MM/DD/YYYY'];
const worded = (iso: string) => `${month(iso)} ${day(iso)}, ${parts(iso).y}`;
const worded2 = (iso: string) => `${month(iso)} ${parts(iso).d}, ${parts(iso).y}`;

export interface Cycle {
  opening: string;
  closing: string;
  due: string;
}

export const CYCLE_FORMS = {
  'opening/closing': (c: Cycle) => [[`Opening/Closing Date ${short(c.opening)} - ${short(c.closing)}`]],
  'closing, next closing': (c: Cycle) => [[`Closing Date ${short(c.closing)}`], [`Next Closing Date ${short(c.due)}`]],
  'billing period': (c: Cycle) => [[`Billing Period: ${short(c.opening)}-${short(c.closing)}`]],
  'open to close': (c: Cycle) => [[`Open to Close Date: ${full(c.opening)} - ${full(c.closing)}`]],
  'range, then the days': (c: Cycle) => [
    [`${DATE_FORMS['Mon D, YYYY'](c.opening)} - ${DATE_FORMS['Mon D, YYYY'](c.closing)}`, '31 days in Billing Cycle'],
  ],
  'label above its date': (c: Cycle) => [
    ['Payment Due Date', 'Statement Closing Date'],
    [full(c.due), full(c.closing)],
  ],
  'statement period to': (c: Cycle) => [[`Statement Period ${full(c.opening)} to ${full(c.closing)}`]],
  'closing date': (c: Cycle) => [[`Statement closing date ${full(c.closing)}`]],
  'worded closing date': (c: Cycle) => [[`Statement Closing Date ${worded(c.closing)}`]],
  'worded through': (c: Cycle) => [[`${worded2(c.opening)} through ${worded2(c.closing)}`]],
  'worded range, one year': (c: Cycle) => [[`${month(c.opening)} ${day(c.opening)} - ${worded(c.closing)}`]],
} as const;
export type CycleForm = keyof typeof CYCLE_FORMS;

interface Bank {
  issuer: string;
  letterhead: string[];
  payee: string;
  heading: { date: string[]; posted: string[]; text: string; reference: string[]; account: string[]; amount: string };
  titles: { credits: string; purchases: string };
  again: string;
  footer: string[];
}

export const BANKS = {
  chase: {
    issuer: 'CHASE',
    letterhead: ['Manage your account online at: www.chase.com/cardhelp', 'Customer Service 1-800-555-0100'],
    payee: 'Make your check payable to Chase Card Services',
    heading: {
      date: ['Date of', 'Transaction'], posted: ['Post', 'Date'], text: 'Merchant Name or Transaction Description',
      reference: ['Reference', 'Number'], account: ['Account', 'Number'], amount: '$ Amount',
    },
    titles: { credits: 'PAYMENTS AND OTHER CREDITS', purchases: 'PURCHASE' },
    again: 'ACCOUNT ACTIVITY (CONTINUED)',
    footer: ['Get the Chase Mobile app'],
  },
  amex: {
    issuer: 'AMEX',
    letterhead: ['Blue Harbor Card from American Express', 'Website: americanexpress.com'],
    payee: 'Make checks payable to American Express',
    heading: {
      date: ['Date'], posted: ['Posting', 'Date'], text: 'Description',
      reference: ['Reference', 'Number'], account: ['Account', 'Number'], amount: 'Amount',
    },
    titles: { credits: 'Payments and Credits', purchases: 'New Charges' },
    again: 'Detail Continued',
    footer: ['Continued on reverse'],
  },
  citi: {
    issuer: 'CITI',
    letterhead: ['Citi Lakeshore Card', 'www.citicards.com'],
    payee: 'Make check payable to Citi Cards',
    heading: {
      date: ['Sale', 'Date'], posted: ['Post', 'Date'], text: 'Description',
      reference: ['Reference', 'Number'], account: ['Account', 'Number'], amount: 'Amount',
    },
    titles: { credits: 'Payments, Credits and Adjustments', purchases: 'Standard Purchases' },
    again: 'Account Summary (continued)',
    footer: ['www.citicards.com   Customer Service 1-800-555-0101'],
  },
  discover: {
    issuer: 'DISCOVER',
    letterhead: ['Discover it Card', 'Visit Discover.com to pay'],
    payee: 'Make your check payable to Discover',
    heading: {
      date: ['TRANS.', 'DATE'], posted: ['POST', 'DATE'], text: 'DESCRIPTION',
      reference: ['REF', 'NUMBER'], account: ['ACCT', 'NUMBER'], amount: 'AMOUNT',
    },
    titles: { credits: 'PAYMENTS AND CREDITS', purchases: 'PURCHASES' },
    again: 'Transactions (continued)',
    footer: ['See the back of page one'],
  },
  capitalOne: {
    issuer: 'CAPITAL_ONE',
    letterhead: ['Capital One Lakeside Rewards', 'www.capitalone.com'],
    payee: 'Pay Capital One',
    heading: {
      date: ['Trans', 'Date'], posted: ['Post', 'Date'], text: 'Description',
      reference: ['Reference', 'Number'], account: ['Account', 'Number'], amount: 'Amount',
    },
    titles: { credits: 'Payments, Credits and Adjustments', purchases: 'Transactions' },
    again: 'Transactions (Continued)',
    footer: ['Additional Information on the next page'],
  },
  boa: {
    issuer: 'BOA',
    letterhead: ['Bank of America Harbor Visa Signature', 'www.bankofamerica.com'],
    payee: 'Mail this coupon to Bank of America, P.O. Box 100',
    heading: {
      date: ['Transaction', 'Date'], posted: ['Posting', 'Date'], text: 'Description',
      reference: ['Reference', 'Number'], account: ['Account', 'Number'], amount: 'Amount',
    },
    titles: { credits: 'Payments and Other Credits', purchases: 'Purchases and Adjustments' },
    again: 'Transactions Continued',
    footer: ['continued on next page...'],
  },
  wellsFargo: {
    issuer: 'WELLS_FARGO',
    letterhead: ['WELLS FARGO HARBOR VISA CARD', 'Customer Service: wellsfargo.com'],
    payee: 'Make checks payable to: Wells Fargo',
    heading: {
      date: ['Trans', 'Date'], posted: ['Post', 'Date'], text: 'Description',
      reference: ['Reference', 'Number'], account: ['Account', 'Number'], amount: 'Amount',
    },
    titles: { credits: 'Payments', purchases: 'Purchases, Balance Transfers & Other Charges' },
    again: 'Transactions',
    footer: ['5596 YTG 1 7 11 251104 0 PAGE'],
  },
  lakeshore: {
    issuer: 'UNKNOWN',
    letterhead: ['Lakeshore Credit Union Platinum Visa', 'Questions? Call 1-800-555-0102'],
    payee: 'Make checks payable to Lakeshore Credit Union',
    heading: {
      date: ['Date'], posted: ['Posted'], text: 'Transaction Description',
      reference: ['Ref #'], account: ['Acct #'], amount: 'Amount',
    },
    titles: { credits: 'Credits', purchases: 'New Charges' },
    again: 'Account Activity (continued)',
    footer: ['Member services are open 8 to 6'],
  },
} as const satisfies Record<string, Bank>;
export type BankName = keyof typeof BANKS;

export const CREDIT_FORMS = [
  'minus', 'minus after', 'brackets',
  'CR joined', 'CR after a space', 'CR by itself', 'true minus', 'en dash', 'minus and a space', 'minus by itself', 'space and a minus after',
  'column', 'section',
] as const;
export type CreditForm = (typeof CREDIT_FORMS)[number];

export interface Style {
  bank: BankName;
  size: number;
  cycle: Cycle;
  cycleForm: CycleForm;
  promotion: boolean;
  dateForm: DateForm;
  dates: 1 | 2;
  dateGap: number;
  gap: number;
  numbers: 'none' | 'before' | 'after';
  credit: CreditForm;
  columnNames: readonly [credits: string, charges: string];
  headed: 'every column' | 'amounts only';
  creditTitle: string | null;
  chargeTitle: string | null;
  blankLines: number;
  align: 'left' | 'right';
  dollar: boolean;
  amountGap: number | null;
  wrap: 'below' | 'centred';
  shift: number;
  indent: number;
  padding: number;
  rowsPerPage: number;
  titles: 'margin' | 'description' | 'none';
  titleSize: number;
  drawn: 'cell by cell' | 'column by column' | 'line by line';
  foreign: 'two lines' | 'three lines' | 'one line';
  totals: 'none' | 'margin' | 'description';
  balanceLine: boolean;
  coupon: boolean;
  notice: string[];
  legend: string[];
  footer: 'none' | 'at the foot' | 'right below';
}

export const AUTUMN: Cycle = { opening: '2025-10-05', closing: '2025-11-04', due: '2025-12-01' };
export const NEW_YEAR: Cycle = { opening: '2025-12-05', closing: '2026-01-04', due: '2026-02-01' };

export const PLAIN: Style = {
  bank: 'lakeshore',
  size: 9,
  cycle: AUTUMN,
  cycleForm: 'closing date',
  promotion: false,
  dateForm: 'MM/DD',
  dates: 1,
  dateGap: 12,
  gap: 14,
  numbers: 'none',
  credit: 'minus',
  columnNames: ['Credits', 'Charges'],
  headed: 'every column',
  creditTitle: null,
  chargeTitle: null,
  blankLines: 1,
  align: 'right',
  dollar: false,
  amountGap: null,
  wrap: 'below',
  shift: 0,
  indent: 0,
  padding: 6,
  rowsPerPage: 40,
  titles: 'none',
  titleSize: 9,
  drawn: 'cell by cell',
  foreign: 'two lines',
  totals: 'none',
  balanceLine: false,
  coupon: false,
  notice: [],
  legend: [],
  footer: 'none',
};

export function row(
  date: string,
  posted: string,
  description: string | string[],
  merchant: string,
  amount: number,
  more: Partial<StatementRow> = {},
): StatementRow {
  const lines = Array.isArray(description) ? description : [description];
  return { date, posted, lines, merchant, amount, reference: '8329', account: '1234', ...more };
}

const EURO = { currency: 'EURO', code: 'EUR', sign: '€', amount: '95.00', rate: '1.087053' };

export const ROWS: StatementRow[] = [
  row('2025-10-08', '2025-10-08', 'ONLINE PAYMENT THANK YOU', 'ONLINE PAYMENT THANK YOU', -500, { reference: '4410' }),
  row('2025-10-19', '2025-10-20', 'OAKMERE DEPARTMENT STORE', 'OAKMERE DEPARTMENT STORE', -120, { reference: '7003' }),
  row('2025-10-05', '2025-10-06', 'HARBORVIEW GROCER OAKMERE CA', 'HARBORVIEW GROCER OAKMERE', 52.1, { reference: '2216' }),
  row('2025-10-07', '2025-10-08', 'LA PALOMA TAQUERIA', 'LA PALOMA TAQUERIA', 18.45, { reference: '9041' }),
  row('2025-10-09', '2025-10-10', 'LAKESIDE CREDIT UNION CAFE', 'LAKESIDE CREDIT UNION CAFE', 6.75, { reference: '3380' }),
  row('2025-10-11', '2025-10-13', 'MAY DAY BAKERY', 'MAY DAY BAKERY', 12.3, { reference: '5127' }),
  row('2025-10-14', '2025-10-15', 'JUNIPER CORNER STORE', 'JUNIPER CORNER STORE', 61.08, { reference: '6604' }),
  row('2025-10-16', '2025-10-17', 'MARCH OF DIMES', 'MARCH OF DIMES', 40, { reference: '1178' }),
  row('2025-10-18', '2025-10-20', 'HOTEL MARISOL SAN DIEGO', 'HOTEL MARISOL SAN DIEGO', 1412.8, { reference: '9925' }),
  row('2025-10-23', '2025-10-24', 'PINE STREET HARDWARE', 'PINE STREET HARDWARE', 3.5, { reference: '4471' }),
  row('2025-10-27', '2025-10-28', '7-STAR OUTFITTERS 408-555-0137', '7-STAR OUTFITTERS', 86, { reference: '2040' }),
  row('2025-10-30', '2025-10-31', 'NORTHWIND ELECTRIC 00471182', 'NORTHWIND ELECTRIC', 74.19, { reference: '8856' }),
  row('2025-11-02', '2025-11-03', 'SUNRISE YOGA STUDIO', 'SUNRISE YOGA STUDIO', 28, { reference: '3092' }),
  row('2025-11-03', '2025-11-04', 'TARRAGON KITCHEN', 'TARRAGON KITCHEN', 64.9, { reference: '7718' }),
];

export const RIVAL_ROW = row('2025-10-12', '2025-10-14', 'ONLINE PAYMENT TO CHASE CARD 4412', 'ONLINE PAYMENT TO CHASE CARD 4412', 250, { reference: '6150' });

export const WRAPPED_ROWS: StatementRow[] = ROWS.map((r) => {
  switch (r.merchant) {
    case 'OAKMERE DEPARTMENT STORE':
      return { ...r, lines: ['OAKMERE DEPARTMENT STORE', 'MERCHANDISE RETURN'], merchant: 'OAKMERE DEPARTMENT STORE MERCHANDISE RETURN' };
    case 'LA PALOMA TAQUERIA':
      return { ...r, lines: ['LA PALOMA TAQUERIA', 'SAN JOSE CA'], merchant: 'LA PALOMA TAQUERIA SAN JOSE' };
    case 'JUNIPER CORNER STORE':
      return {
        ...r, lines: ['JUNIPER CORNER STORE 00012345', 'LOWER LEVEL', 'OAKMERE CA'],
        merchant: 'JUNIPER CORNER STORE 00012345 LOWER LEVEL OAKMERE',
      };
    case 'HOTEL MARISOL SAN DIEGO':
      return {
        ...r, lines: ['HOTEL MARISOL SAN DIEGO CA', '10/16 CHECKIN 2 NIGHTS AT 690.00', 'FOLIO 4471 TAX 32.80 INCLUDED'],
        merchant: 'HOTEL MARISOL SAN DIEGO CA 10/16 CHECKIN 2 NIGHTS AT 690.00 FOLIO 4471 TAX 32.80 INCLUDED',
      };
    case 'TARRAGON KITCHEN':
      return { ...r, lines: ['TARRAGON KITCHEN', 'OAKMERE CA'], merchant: 'TARRAGON KITCHEN OAKMERE' };
    default:
      return r;
  }
});

export const TITLE_LIKE_LINES = ['PAYMENTS', 'CREDITS', 'PAYMENTS AND CREDITS'] as const;

export const withTitleLikeLine = (r: StatementRow, words: string): StatementRow => ({
  ...r, lines: [r.lines[0], words], merchant: `${r.lines[0]} ${words}`,
});

export const TITLE_LIKE_ROWS: StatementRow[] = ROWS.map((r) => {
  switch (r.merchant) {
    case 'OAKMERE DEPARTMENT STORE': return withTitleLikeLine(r, 'CREDITS');
    case 'LAKESIDE CREDIT UNION CAFE': return withTitleLikeLine(r, 'PAYMENTS');
    case 'JUNIPER CORNER STORE': return withTitleLikeLine(r, 'PAYMENTS AND CREDITS');
    case 'SUNRISE YOGA STUDIO': return withTitleLikeLine(r, 'CREDITS');
    default: return r;
  }
});

export const FOREIGN_ROW = row('2025-10-21', '2025-10-22', 'CAFE MIRABELLE PARIS', 'CAFE MIRABELLE PARIS', 103.27, {
  reference: '5533', foreign: EURO,
});

export const byDate = (rows: StatementRow[]) => [...rows].sort((a, b) => a.date.localeCompare(b.date));

export function twoMonthsLater(rows: StatementRow[]): StatementRow[] {
  const shift = (iso: string) => {
    const moved = Number(iso.slice(5, 7)) + 2;
    const year = Number(iso.slice(0, 4)) + (moved > 12 ? 1 : 0);
    return `${year}-${String(((moved - 1) % 12) + 1).padStart(2, '0')}-${iso.slice(8)}`;
  };
  return rows.map((r) => ({ ...r, date: shift(r.date), posted: shift(r.posted) }));
}

const inCents = (amount: number) => {
  const [whole, cents] = Math.abs(amount).toFixed(2).split('.');
  return `${whole.replace(/\B(?=(\d{3})+$)/g, ',')}.${cents}`;
};

interface Cell {
  text: string;
  from: number;
}

function amountCells(amount: number, style: Style): { before: string; digits: string; after: string; apart: 'before' | 'after' | null } {
  const digits = `${style.dollar ? '$' : ''}${inCents(amount)}`;
  if (amount >= 0) return { before: '', digits, after: '', apart: null };
  switch (style.credit) {
    case 'minus': return { before: '-', digits, after: '', apart: null };
    case 'minus after': return { before: '', digits, after: '-', apart: null };
    case 'brackets': return { before: '(', digits, after: ')', apart: null };
    case 'CR joined': return { before: '', digits, after: 'CR', apart: null };
    case 'CR after a space': return { before: '', digits, after: ' CR', apart: null };
    case 'CR by itself': return { before: '', digits, after: 'CR', apart: 'after' };
    case 'true minus': return { before: '−', digits, after: '', apart: null };
    case 'en dash': return { before: '–', digits, after: '', apart: null };
    case 'minus and a space': return { before: '- ', digits, after: '', apart: null };
    case 'minus by itself': return { before: '-', digits, after: '', apart: 'before' };
    case 'space and a minus after': return { before: '', digits, after: ' -', apart: null };
    case 'column':
    case 'section': return { before: '', digits, after: '', apart: null };
  }
}

const APART = 12;
const LEFT = 50;

interface Columns {
  posted: number;
  before: number;
  text: number;
  reference: number;
  account: number;
  credits: number;
  amount: number;
}

function columnsFor(rows: StatementRow[], style: Style): Columns {
  const dateText = DATE_FORMS[style.dateForm];
  const dateWidth = Math.max(...rows.flatMap((r) => [r.date, r.posted]).map((d) => textWidth(dateText(d), style.size)));
  const posted = LEFT + dateWidth + style.dateGap;
  const before = (style.dates === 2 ? posted + dateWidth : LEFT + dateWidth) + style.gap;
  const text = style.numbers === 'before' ? before + textWidth('Reference', style.size) + 8 : before;
  const longest = (r: StatementRow) => Math.max(...r.lines.map((words) => textWidth(words, style.size)));
  const reach = (r: StatementRow) => {
    const { before: sign, digits, after } = amountCells(r.amount, style);
    const room = style.align === 'left' ? textWidth('$1,000.00', style.size) : textWidth(digits, style.size);
    return longest(r) + textWidth(sign, style.size) + room + Math.max(roomAfter(style), textWidth(after, style.size));
  };
  const wide = (words: string) => textWidth(words, style.size) + 8;
  const reference = Math.max(380, text + Math.max(...rows.map(longest)) + 10);
  const account = reference + wide('Reference');
  const credits = Math.max(500, style.numbers === 'after' ? account + wide('Account') + Math.max(wide(style.columnNames[0]), wide('$1,000.00')) : 0);
  const amount = style.amountGap === null
    ? credits + Math.max(66, ...(style.credit === 'column' ? style.columnNames.map(wide) : []))
    : text + Math.max(...rows.map(reach)) + style.amountGap;
  return { posted, before, text, reference, account, credits, amount };
}

function roomAfter({ credit, size }: Style): number {
  if (credit === 'CR by itself') return textWidth(' CR', size) + APART;
  return credit.startsWith('CR') || credit.endsWith('after') ? textWidth(' CR', size) : 0;
}

export function answerTo(rows: StatementRow[], style: Style): AnswerRow[] {
  const dateText = DATE_FORMS[style.dateForm];
  return printedOrder(rows, style).map((r) => {
    const centred = style.wrap === 'centred';
    const onTheLine = style.shift !== 0 || (centred && r.lines.length % 2 === 0) ? -1 : centred ? (r.lines.length - 1) / 2 : 0;
    const above = style.shift < 0 ? 1 : centred ? Math.floor(r.lines.length / 2) : 0;
    const dateLine = [
      style.dates === 2 && !r.printsOnlyPosted ? dateText(r.posted) : '',
      style.numbers === 'before' ? r.reference : '',
      onTheLine >= 0 ? r.lines[onTheLine] : '',
      style.numbers === 'after' ? `${r.reference} ${r.account}` : '',
    ];
    const below = r.lines.slice(onTheLine >= 0 ? onTheLine + 1 : above);
    return {
      date: r.printsOnlyPosted ? r.posted : r.date,
      merchantRaw: [...r.lines.slice(0, above), ...dateLine, ...below].filter(Boolean).join(' '),
      merchant: r.merchant,
      amount: r.amount,
    };
  });
}

export const spending = (rows: { amount: number }[]) =>
  Math.round(rows.filter((r) => r.amount > 0).reduce((sum, r) => sum + r.amount * 100, 0)) / 100;

function printedOrder(rows: StatementRow[], style: Style): StatementRow[] {
  return style.titles === 'none' ? rows : [...rows.filter((r) => r.amount < 0), ...rows.filter((r) => r.amount >= 0)];
}

function foreignLines(r: StatementRow, style: Style): string[] {
  if (!r.foreign) return [];
  const { currency, code, sign, amount, rate } = r.foreign;
  switch (style.foreign) {
    case 'two lines': return [`${DATE_FORMS['MM/DD'](r.posted)} ${currency}`, `${amount} X ${rate} (EXCHG RATE)`];
    case 'three lines': return [`${sign}${amount}`, code, `${rate} Exchange Rate`];
    case 'one line': return [`${currency} ${amount} X ${rate} (EXCHANGE RATE)`];
  }
}

const TEXT_COLUMNS = { posted: 7, text: 7, reference: 46, account: 52, amount: 72 };

function lineOfText(cells: { at: number; text: string }[]): string {
  return cells.reduce((line, c) => {
    const gap = line.length < c.at ? ' '.repeat(c.at - line.length) : line === '' ? '' : ' ';
    return c.text === '' ? line : line + gap + c.text;
  }, '');
}

export function draw(rows: StatementRow[], style: Style): Run[] {
  const bank: Bank = BANKS[style.bank];
  const s = style.size;
  const leading = Math.round(s * 12) / 10;
  const at = columnsFor(rows, style);
  const dateText = DATE_FORMS[style.dateForm];
  const runs: Run[] = [];
  let page = 1;
  let y = 40;
  const put = (x: number, text: string, size = s, baseline = y) => {
    if (text !== '') runs.push({ page, x, y: Math.round(baseline * 100) / 100, size, text });
  };
  const asText = style.drawn === 'line by line';
  const dateCols = style.dates === 2 ? 2 : 1;
  const dateChars = Math.max(...rows.map((r) => dateText(r.date).length)) + 2;
  const textChars = dateChars * dateCols + (style.numbers === 'before' ? 6 : 0);

  const putAmount = (amount: number, baseline: number) => {
    const { before, digits, after, apart } = amountCells(amount, style);
    const column = style.credit === 'column' && amount < 0 ? at.credits : at.amount;
    const room = roomAfter(style);
    const digitsFrom = style.align === 'right' ? column - room - textWidth(digits, s) : column - room - textWidth('$1,000.00', s);
    if (apart === 'before') {
      put(digitsFrom - APART - textWidth(before, s), before, s, baseline);
      put(digitsFrom, digits, s, baseline);
    } else if (apart === 'after') {
      put(digitsFrom, digits, s, baseline);
      put(digitsFrom + textWidth(digits, s) + APART, after, s, baseline);
    } else {
      put(digitsFrom - textWidth(before, s), `${before}${digits}${after}`, s, baseline);
    }
  };

  const heading = () => {
    const h = bank.heading;
    const numbers: [number, readonly string[]][] = style.numbers === 'none' ? []
      : style.numbers === 'before' ? [[at.before, h.reference]] : [[at.reference, h.reference], [at.account, h.account]];
    const money: [number, readonly string[]][] = style.credit === 'column'
      ? [[at.credits, [style.columnNames[0]]], [at.amount, [style.columnNames[1]]]] : [[at.amount, [h.amount]]];
    const before = style.numbers === 'before' ? at.before : at.text;
    const fitting = (words: readonly string[], narrow: string, room: number) =>
      Math.max(...words.map((w) => textWidth(w, s))) < room - 2 ? words : [narrow];
    const texts: [number, readonly string[]][] = [
      [LEFT, fitting(h.date, 'Date', (style.dates === 2 ? at.posted : before) - LEFT)],
      ...(style.dates === 2 ? [[at.posted, fitting(h.posted, 'Post', before - at.posted)] as [number, readonly string[]]] : []),
      ...(style.numbers === 'before' ? numbers : []), [at.text, [h.text]], ...(style.numbers === 'after' ? numbers : []),
    ];
    const cells: [number, readonly string[]][] = [
      ...(style.headed === 'amounts only' ? [] : texts),
      ...money.map(([edge, words]): [number, readonly string[]] => [
        style.align === 'right' ? edge - Math.max(...words.map((w) => textWidth(w, s))) : edge - textWidth('$1,000.00', s), words,
      ]),
    ];
    const deep = Math.max(...cells.map(([, words]) => words.length));
    for (let k = 0; k < deep; k++) {
      const words = cells.map(([x, w]) => ({ x, text: w[k - (deep - w.length)] ?? '' }));
      if (asText) {
        const places = [0, ...(style.dates === 2 ? [dateChars] : []), ...(style.numbers === 'before' ? [textChars - 6] : []), textChars,
          ...(style.numbers === 'after' ? [TEXT_COLUMNS.reference, TEXT_COLUMNS.account] : []), TEXT_COLUMNS.amount - h.amount.length];
        put(LEFT, lineOfText(words.map((w, i) => ({ at: places[i], text: w.text }))));
      } else for (const w of words) put(w.x, w.text);
      y += leading;
    }
    y += 4;
  };

  const title = (text: string, again = false) => {
    if (style.titles === 'none') return;
    if (text === '') {
      y += (leading + style.padding) * style.blankLines;
      return;
    }
    const words = again ? `${text} (continued)` : text;
    const x = style.titles === 'margin' ? LEFT : at.text;
    put(asText ? LEFT : x, asText && style.titles === 'description' ? ' '.repeat(textChars) + words : words, style.titleSize);
    y += leading + style.padding;
  };

  const footer = () => {
    if (style.footer === 'none') return;
    const foot = style.footer === 'at the foot' ? 748 : y;
    bank.footer.forEach((words, i) => put(LEFT, words, s, foot + i * leading));
    put(280, `Page ${page} of {pages}`, s, foot + bank.footer.length * leading);
  };

  bank.letterhead.forEach((words) => {
    put(LEFT, words, s + 1);
    y += leading + 2;
  });
  y += 6;
  for (const cells of CYCLE_FORMS[style.cycleForm](style.cycle)) {
    cells.forEach((words, i) => put(320 + i * 130, words));
    y += leading;
  }
  if (style.cycleForm !== 'label above its date') put(320, `Payment Due Date ${full(style.cycle.due)}`);
  y += leading + 4;
  if (style.promotion) {
    put(LEFT, 'Your promotional rate of 0.00% ends 03/31/2028. Balance on 03/31/2028: $0.00');
    y += leading + 4;
  }
  const credits = rows.filter((r) => r.amount < 0).reduce((sum, r) => sum + r.amount, 0);
  const balance = 1204.11 + credits + spending(rows);
  const summary: [string, string][] = [
    ['Previous Balance', `$${inCents(1204.11)}`], ['Payments and Credits', `-$${inCents(credits)}`],
    ['Purchases', `+$${inCents(spending(rows))}`], ['New Balance', `$${inCents(balance)}`], ['Minimum Payment Due', '$35.00'],
  ];
  for (const [label, amount] of summary) {
    put(LEFT, label);
    put(250 - textWidth(amount, s), amount);
    y += leading;
  }
  if (style.balanceLine) {
    put(LEFT, dateText(style.cycle.closing));
    put(at.text, 'New Balance');
    put(at.amount - textWidth(inCents(balance), s), inCents(balance));
    y += leading;
  }
  if (style.coupon) {
    put(LEFT, full(style.cycle.due));
    put(250 - textWidth('$35.00', s), '$35.00');
    put(at.amount - textWidth(inCents(balance), s), inCents(balance));
    y += leading;
  }
  put(LEFT, bank.payee);
  y += leading;
  for (const words of style.notice) {
    put(LEFT, words);
    y += leading;
  }
  y += leading;

  heading();
  const ordered = printedOrder(rows, style);
  const creditTitle = style.creditTitle ?? bank.titles.credits;
  const chargeTitle = style.chargeTitle ?? bank.titles.purchases;
  let section: string | null = null;
  let onPage = 0;
  const total = (name: string, amount: number) => {
    if (style.totals === 'none' || style.titles === 'none') return;
    const words = `TOTAL ${name.toUpperCase()} FOR THIS PERIOD`;
    const digits = `$${inCents(amount)}`;
    const fits = at.text + textWidth(`${words} ${digits}`, s) < at.amount;
    put(asText || style.totals === 'margin' || !fits ? LEFT : at.text, words);
    if (!asText) put(at.amount - textWidth(digits, s), digits);
    y += leading + style.padding;
  };

  ordered.forEach((r, i) => {
    const name = r.amount < 0 ? creditTitle : chargeTitle;
    const extra = foreignLines(r, style);
    const tall = (r.lines.length + extra.length) * leading + style.padding;
    if (onPage >= style.rowsPerPage || y + tall > 700) {
      footer();
      page += 1;
      onPage = 0;
      y = 40;
      put(LEFT, bank.again);
      y += leading;
      put(LEFT, bank.letterhead[0]);
      y += leading + 6;
      heading();
      if (section === name) title(name, true);
    }
    if (section !== name && style.titles !== 'none') {
      if (section !== null) total(creditTitle, credits);
      title(name);
    }
    section = name;
    onPage += 1;

    const centred = style.wrap === 'centred';
    const baseline = centred ? y + ((r.lines.length - 1) * leading) / 2 : y;
    const dates = [
      ...(r.printsOnlyPosted ? [] : [{ x: LEFT, at: 0, text: dateText(r.date) }]),
      ...(style.dates === 2 || r.printsOnlyPosted
        ? [{ x: style.dates === 2 ? at.posted : LEFT, at: style.dates === 2 ? dateChars : 0, text: dateText(r.posted) }] : []),
    ];
    if (asText) {
      const { before, digits, after, apart } = amountCells(r.amount, style);
      const money = `${before}${apart === 'before' ? '    ' : ''}${digits}${apart === 'after' ? '    ' : ''}${after}`;
      put(LEFT, lineOfText([
        ...dates,
        ...(style.numbers === 'before' ? [{ at: textChars - 6, text: r.reference }] : []),
        { at: textChars, text: r.lines[0] },
        ...(style.numbers === 'after' ? [{ at: TEXT_COLUMNS.reference, text: r.reference }, { at: TEXT_COLUMNS.account, text: r.account }] : []),
        { at: TEXT_COLUMNS.amount - money.length, text: money },
      ]));
      const spaces = textChars + Math.round(style.indent / textWidth(' ', s));
      r.lines.slice(1).forEach((words, k) => put(LEFT, ' '.repeat(spaces) + words, s, y + (k + 1) * leading));
      extra.forEach((words, k) => put(LEFT, ' '.repeat(textChars) + words, s, y + (r.lines.length + k) * leading));
    } else {
      const cells: Cell[] = dates.map((d) => ({ text: d.text, from: d.x }));
      if (style.numbers === 'before') cells.push({ text: r.reference, from: at.before });
      const lineAt = (k: number) => y + k * leading + style.shift;
      const drawLine = (k: number) => put(at.text + (k > 0 ? style.indent : 0), r.lines[k], s, lineAt(k));
      const lineHere = r.lines.findIndex((_, k) => Math.abs(lineAt(k) - baseline) < 0.01);
      for (let k = 0; k < r.lines.length; k++) if (lineAt(k) < baseline - 0.01) drawLine(k);
      for (const c of cells) put(c.from, c.text, s, baseline);
      if (lineHere >= 0) drawLine(lineHere);
      if (style.numbers === 'after') {
        put(at.reference, r.reference, s, baseline);
        put(at.account, r.account, s, baseline);
      }
      putAmount(r.amount, baseline);
      for (let k = 0; k < r.lines.length; k++) if (lineAt(k) > baseline + 0.01) drawLine(k);
      extra.forEach((words, k) => put(at.text, words, s, y + (r.lines.length + k) * leading));
    }
    y += tall;
    if (i === ordered.length - 1) total(chargeTitle, spending(rows));
  });
  y += 2;
  for (const words of style.legend) {
    put(LEFT, words);
    y += leading;
  }
  footer();

  const drawn = runs.map((r) => ({ ...r, text: r.text.replace('{pages}', String(page)) }));
  return style.drawn === 'column by column'
    ? drawn.map((r, i) => ({ r, i })).sort((a, b) => a.r.page - b.r.page || a.r.x - b.r.x || a.r.y - b.r.y || a.i - b.i).map(({ r }) => r)
    : drawn;
}

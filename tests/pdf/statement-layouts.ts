import {
  AUTUMN, BANKS, CREDIT_FORMS, CYCLE_FORMS, DATE_FORMS, FOREIGN_ROW, NEW_YEAR, PLAIN, RIVAL_ROW, ROWS, TITLE_LIKE_LINES, TITLE_LIKE_ROWS, WRAPPED_ROWS,
  byDate, row, twoMonthsLater, withTitleLikeLine,
  type BankName, type CreditForm, type CycleForm, type DateForm, type StatementRow, type Style,
} from './made-up-statements';

export interface Layout {
  name: string;
  rows: StatementRow[];
  style: Style;
}

const USUAL: Record<BankName, Partial<Style>> = {
  chase: { bank: 'chase', dateForm: 'MM/DD', cycleForm: 'opening/closing' },
  amex: { bank: 'amex', dateForm: 'MM/DD/YY', cycleForm: 'closing, next closing', dollar: true },
  citi: { bank: 'citi', dateForm: 'MM/DD', cycleForm: 'billing period', dollar: true },
  discover: { bank: 'discover', dateForm: 'MM/DD/YY', cycleForm: 'open to close', dollar: true },
  capitalOne: { bank: 'capitalOne', dateForm: 'MM/DD/YY', cycleForm: 'range, then the days', dollar: true },
  boa: { bank: 'boa', dateForm: 'MM/DD/YYYY', cycleForm: 'label above its date' },
  wellsFargo: { bank: 'wellsFargo', dateForm: 'MM/DD/YY', cycleForm: 'statement period to' },
  lakeshore: { bank: 'lakeshore', dateForm: 'MM/DD', cycleForm: 'closing date' },
};
const NAMES = Object.keys(BANKS) as BankName[];
const IN_ORDER = byDate(ROWS);
const WRAPPED = byDate(WRAPPED_ROWS);

const style = (bank: BankName, ...more: Partial<Style>[]): Style => Object.assign({}, PLAIN, USUAL[bank], ...more);

const LONG_ROWS = IN_ORDER.map((r) =>
  r.merchant === 'PINE STREET HARDWARE'
    ? { ...r, lines: ['PINE STREET HARDWARE AND GARDEN SUPPLY OF OAKMERE'], merchant: 'PINE STREET HARDWARE AND GARDEN SUPPLY OF OAKMERE' }
    : r);

const close: Layout[] = NAMES.map((bank) => ({
  name: `${bank}: the date stands close to the description`,
  rows: IN_ORDER, style: style(bank, { gap: 3 }),
}));

const oneRun: Layout[] = NAMES.map((bank) => ({
  name: `${bank}: every line is one run of text`,
  rows: IN_ORDER, style: style(bank, { drawn: 'line by line' }),
}));

const NOTICES = [
  '10/28/2025 is the last day to dispute a charge of more than $50.00',
  '11/15/2025 to avoid a late fee of up to $41.00',
  'Payments received after 11/04/2025 are on your next statement. The late fee is $41.00',
];

const ground: Layout[] = [
  {
    name: 'lakeshore: only the days of two digits stand close to the description',
    rows: IN_ORDER, style: style('lakeshore', { dateForm: 'M/D', gap: 4 }),
  },
  {
    name: 'lakeshore: the longest description reaches its amount',
    rows: LONG_ROWS, style: style('lakeshore', { amountGap: 3 }),
  },
  {
    name: 'chase: the longest description reaches its amount, the date stands close, amounts line up on the left',
    rows: LONG_ROWS, style: style('chase', { amountGap: 4, gap: 4, align: 'left' }),
  },
  {
    name: 'lakeshore: a dated balance line and a payment coupon are not purchases',
    rows: IN_ORDER, style: style('lakeshore', { balanceLine: true, coupon: true }),
  },
  {
    name: 'boa: a dated balance line and a payment coupon are not purchases, the date stands close',
    rows: IN_ORDER, style: style('boa', { balanceLine: true, coupon: true, gap: 3 }),
  },
  {
    name: 'lakeshore: sentences that start with a date and hold an amount are not purchases',
    rows: IN_ORDER, style: style('lakeshore', { notice: NOTICES, gap: 3 }),
  },
  {
    name: 'chase: every line is one run of text, with sentences that start with a date and hold an amount',
    rows: IN_ORDER, style: style('chase', { notice: NOTICES, drawn: 'line by line' }),
  },
  {
    name: 'lakeshore: a second line that starts with a date or holds an amount is not a purchase',
    rows: WRAPPED, style: style('lakeshore', { gap: 3, padding: 3 }),
  },
  {
    name: 'discover: a second line that starts with a date or holds an amount is not a purchase',
    rows: WRAPPED, style: style('discover', { padding: 3, size: 8 }),
  },
];

const CREDITS: [CreditForm, string][] = [
  ['CR joined', 'CR joined to the amount'],
  ['CR after a space', 'CR after a space'],
  ['CR by itself', 'CR as the next item'],
  ['true minus', 'a true minus'],
  ['en dash', 'an en dash'],
  ['minus and a space', 'a minus and a space'],
  ['minus by itself', 'a minus as its own item'],
  ['space and a minus after', 'a space and a minus after the amount'],
];
const CREDIT_BANKS: BankName[] = ['lakeshore', 'chase', 'citi', 'capitalOne', 'boa', 'discover', 'amex', 'wellsFargo'];
const credits: Layout[] = CREDITS.flatMap(([credit, words], i) => [
  { name: `lakeshore: money back is printed with ${words}`, rows: IN_ORDER, style: style('lakeshore', { credit }) },
  {
    name: `${CREDIT_BANKS[(i % 7) + 1]}: money back is printed with ${words}, amounts line up on the left`,
    rows: IN_ORDER, style: style(CREDIT_BANKS[(i % 7) + 1], { credit, align: 'left', dollar: i % 2 === 0 }),
  },
]);

const columns: Layout[] = [
  {
    name: 'wellsFargo: money back stands under Credits, purchases under Charges',
    rows: IN_ORDER, style: style('wellsFargo', { credit: 'column' }),
  },
  {
    name: 'wellsFargo: the header names the two columns, Credits and Charges, and nothing else',
    rows: IN_ORDER, style: style('wellsFargo', { credit: 'column', headed: 'amounts only' }),
  },
  {
    name: 'lakeshore: money back stands under Payments, purchases under Purchases, lined up on the left',
    rows: IN_ORDER, style: style('lakeshore', { credit: 'column', columnNames: ['Payments', 'Purchases'], align: 'left' }),
  },
];

const SECTIONS = [
  'Payments and Credits', 'PAYMENTS AND OTHER CREDITS', 'Payments, Credits and Adjustments', 'Credits', 'Payments & Other Credits', 'Payments',
];
const sections: Layout[] = [
  ...SECTIONS.map((creditTitle, i): Layout => ({
    name: `${NAMES[i]}: money back carries no sign, under ${creditTitle}`,
    rows: ROWS, style: style(NAMES[i], { credit: 'section', creditTitle, titles: 'margin', dollar: i % 2 === 1 }),
  })),
];

const pages: Layout[] = NAMES.map((bank, i) => ({
  name: `${bank}: three pages with headers, footers, titles and totals, descriptions of one to three lines`,
  rows: [...WRAPPED_ROWS, FOREIGN_ROW],
  style: style(bank, {
    titles: i % 2 === 0 ? 'margin' : 'description', totals: i % 2 === 0 ? 'description' : 'margin', rowsPerPage: 5, footer: i % 3 === 0 ? 'right below' : 'at the foot',
    foreign: (['two lines', 'three lines', 'one line'] as const)[i % 3], padding: i % 2 === 0 ? 0 : 4,
    legend: ['An amount followed by a minus sign (-) is a credit or a credit balance.', 'Please see the other side for how we work out interest.'],
  }),
}));

const joined: Layout[] = [
  {
    name: 'lakeshore: money back stands under Payments and Credits, purchases under Debits, on several pages',
    rows: IN_ORDER,
    style: style('lakeshore', { credit: 'column', columnNames: ['Payments and Credits', 'Debits'], rowsPerPage: 6 }),
  },
  {
    name: 'lakeshore: money back carries no sign, under a title repeated on the next page',
    rows: ROWS, style: style('lakeshore', { credit: 'section', titles: 'margin', rowsPerPage: 1 }),
  },
  {
    name: 'citi: purchases under a title the reader does not know, right below unsigned money back, are purchases',
    rows: ROWS, style: style('citi', { credit: 'section', titles: 'margin', chargeTitle: 'EVERYDAY SPENDING', padding: 0 }),
  },
  {
    name: 'lakeshore: money back carries no sign and the first of it has two lines',
    rows: ROWS.map((r) => (r.amount === -500 ? { ...r, lines: ['ONLINE PAYMENT THANK YOU', 'OAKMERE BRANCH'], merchant: 'ONLINE PAYMENT THANK YOU OAKMERE BRANCH' } : r)),
    style: style('lakeshore', { credit: 'section', titles: 'margin', padding: 4 }),
  },
];

const UNTITLED = { credit: 'section', chargeTitle: '' } as const;
const untitled: Layout[] = [
  {
    name: 'citi: purchases with no title of their own, two blank lines below unsigned money back under its title',
    rows: ROWS, style: style('citi', { ...UNTITLED, titles: 'margin', blankLines: 2, dates: 2, dateGap: 8 }),
  },
  {
    name: 'chase: purchases with no title of their own, a blank line below unsigned money back under its title',
    rows: ROWS, style: style('chase', { ...UNTITLED, titles: 'margin' }),
  },
  {
    name: 'boa: purchases with no title of their own, a blank line below money back whose last description has two lines',
    rows: WRAPPED_ROWS, style: style('boa', { ...UNTITLED, titles: 'margin', padding: 4 }),
  },
  {
    name: 'lakeshore: purchases with no title of their own, a blank line below money back, titles where descriptions start, rows set apart',
    rows: ROWS, style: style('lakeshore', { ...UNTITLED, titles: 'description', padding: 9, size: 8 }),
  },
  {
    name: 'amex: purchases with no title of their own, a blank line below money back, every line one run of text',
    rows: ROWS, style: style('amex', { ...UNTITLED, titles: 'margin', drawn: 'line by line' }),
  },
  {
    name: 'discover: purchases with no title of their own, a blank line below money back, dates and amounts beside the middle of the description',
    rows: WRAPPED_ROWS, style: style('discover', { ...UNTITLED, titles: 'margin', wrap: 'centred', padding: 4 }),
  },
  {
    name: 'capitalOne: purchases with no title of their own, a blank line below money back, a foreign purchase among them',
    rows: [...ROWS, FOREIGN_ROW], style: style('capitalOne', { ...UNTITLED, titles: 'margin', foreign: 'three lines', size: 10 }),
  },
  {
    name: 'wellsFargo: purchases with no title of their own, two blank lines below money back, two dates and reference numbers',
    rows: WRAPPED_ROWS, style: style('wellsFargo', { ...UNTITLED, titles: 'margin', blankLines: 2, dateForm: 'MM/DD', dates: 2, numbers: 'after', size: 7 }),
  },
];

const TITLE_LIKE = byDate(TITLE_LIKE_ROWS);
const titleLike: Layout[] = [
  {
    name: 'chase: second lines that read PAYMENTS, CREDITS or PAYMENTS AND CREDITS are the rest of their descriptions',
    rows: TITLE_LIKE, style: style('chase'),
  },
  {
    name: 'chase: purchases only, under their title, second lines that read like titles',
    rows: TITLE_LIKE.filter((r) => r.amount > 0), style: style('chase', { titles: 'margin' }),
  },
  {
    name: 'citi: second lines that read like titles, under titles, with unsigned money back',
    rows: TITLE_LIKE_ROWS, style: style('citi', { credit: 'section', titles: 'margin' }),
  },
  {
    name: 'boa: second lines that read like titles, titles where descriptions start, rows set close',
    rows: TITLE_LIKE_ROWS, style: style('boa', { titles: 'description', padding: 0 }),
  },
  {
    name: 'lakeshore: second lines that read like titles, every line one run of text',
    rows: TITLE_LIKE, style: style('lakeshore', { drawn: 'line by line' }),
  },
  {
    name: 'discover: second lines that read like titles, dates and amounts beside the middle of the description',
    rows: TITLE_LIKE, style: style('discover', { wrap: 'centred', padding: 4 }),
  },
  {
    name: 'amex: second lines that read like titles, set in from the description, under titles',
    rows: TITLE_LIKE_ROWS, style: style('amex', { indent: 8, titles: 'margin', padding: 3 }),
  },
];

const numbers: Layout[] = [
  ...(['chase', 'citi', 'capitalOne', 'boa', 'wellsFargo', 'lakeshore'] as BankName[]).map((bank): Layout => ({
    name: `${bank}: a sale date and a post date`,
    rows: [...WRAPPED_ROWS, FOREIGN_ROW], style: style(bank, { dates: 2, titles: 'margin', dateGap: 8 }),
  })),
  {
    name: 'citi: both dates stand close to the description',
    rows: WRAPPED, style: style('citi', { dates: 2, dateGap: 3, gap: 3 }),
  },
  {
    name: 'citi: a payment prints its post date only',
    rows: ROWS.map((r) => (r.amount === -500 ? { ...r, printsOnlyPosted: true } : r)),
    style: style('citi', { dates: 2, titles: 'margin' }),
  },
  {
    name: 'boa: two dates, a reference number and an account number after the description',
    rows: WRAPPED_ROWS, style: style('boa', { dates: 2, numbers: 'after', titles: 'margin' }),
  },
  {
    name: 'boa: two dates of two digits, a reference number and an account number after the description, two pages',
    rows: WRAPPED_ROWS, style: style('boa', { dateForm: 'MM/DD', dates: 2, numbers: 'after', titles: 'margin', rowsPerPage: 8 }),
  },
  {
    name: 'wellsFargo: two dates and a reference number before the description, Credits and Charges',
    rows: WRAPPED, style: style('wellsFargo', { dateForm: 'MM/DD', dates: 2, numbers: 'before', credit: 'column' }),
  },
  {
    name: 'lakeshore: two dates and reference numbers, every line one run of text',
    rows: IN_ORDER, style: style('lakeshore', { dates: 2, numbers: 'after', drawn: 'line by line' }),
  },
];

const RIVALS = byDate([...ROWS, RIVAL_ROW]);
const issuers: Layout[] = [
  ...NAMES.map((bank): Layout => ({
    name: `${bank}: the first page lists a payment to another bank's card`,
    rows: RIVALS, style: style(bank),
  })),
  ...(['wellsFargo', 'boa', 'lakeshore'] as BankName[]).map((bank): Layout => ({
    name: `${bank}: the first page lists a payment to another bank's card, months and days of one digit`,
    rows: RIVALS, style: style(bank, { dateForm: 'M/D' }),
  })),
];

const YEAR_FORMS: [BankName, Partial<Style>][] = [
  ['chase', {}], ['citi', {}], ['capitalOne', { dateForm: 'MM/DD' }], ['boa', { dateForm: 'MM/DD' }], ['wellsFargo', { dateForm: 'M/D' }],
  ['lakeshore', {}], ['lakeshore', { cycleForm: 'worded closing date' }], ['lakeshore', { cycleForm: 'worded through' }],
  ['lakeshore', { cycleForm: 'worded range, one year' }], ['lakeshore', { cycleForm: 'closing, next closing' }],
  ['lakeshore', { cycleForm: 'open to close' }],
];
const years: Layout[] = YEAR_FORMS.map(([bank, more]) => ({
  name: `${bank}: a cycle from December to January and a rate that ends in 2028 (${more.cycleForm ?? USUAL[bank].cycleForm})`,
  rows: byDate(twoMonthsLater(ROWS)), style: style(bank, { cycle: NEW_YEAR, promotion: true, ...more }),
}));

const centred: Layout[] = [
  ...(['lakeshore', 'discover', 'amex', 'chase'] as BankName[]).map((bank, i): Layout => ({
    name: `${bank}: the date and the amount stand beside the middle of the description`,
    rows: WRAPPED, style: style(bank, { wrap: 'centred', padding: [8, 4, 6, 0][i], size: [9, 8, 10, 9][i] }),
  })),
  { name: 'lakeshore: every description stands 4 points below its date', rows: IN_ORDER, style: style('lakeshore', { shift: 4 }) },
  { name: 'boa: every description stands 4 points above its date', rows: IN_ORDER, style: style('boa', { shift: -4, dates: 2 }) },
];

const MONTH_FORMS: [BankName, DateForm, Partial<Style>][] = [
  ['capitalOne', 'Mon D', { dates: 2 }], ['capitalOne', 'Mon D', { gap: 4 }], ['capitalOne', 'Mon D, YYYY', {}],
  ['lakeshore', 'Mon D', {}], ['lakeshore', 'MON DD', { dates: 2, dateGap: 4, gap: 4 }], ['lakeshore', 'Mon. D', {}],
  ['lakeshore', 'Month D', { gap: 4 }], ['lakeshore', 'Month D', { drawn: 'line by line' }], ['amex', 'Month D', {}],
];
const months: Layout[] = MONTH_FORMS.map(([bank, dateForm, more], i) => ({
  name: `${bank}: dates printed as ${dateForm} (${i + 1})`,
  rows: byDate([...ROWS, row('2025-10-25', '2025-10-27', 'MAY 5 CANTINA', 'MAY 5 CANTINA', 33.4)]),
  style: style(bank, { dateForm, ...more }),
}));

const EVERYTHING = [...WRAPPED_ROWS, FOREIGN_ROW, RIVAL_ROW];
const asPrinted: Layout[] = ([
  ['chase', { titles: 'margin', totals: 'description' }],
  ['amex', { titles: 'margin' }],
  ['citi', { dates: 2, titles: 'margin', dateGap: 5 }],
  ['discover', { titles: 'margin', totals: 'margin' }],
  ['capitalOne', { dateForm: 'Mon D', dates: 2, titles: 'margin', totals: 'margin', credit: 'minus and a space', foreign: 'three lines' }],
  ['boa', { dateForm: 'MM/DD', dates: 2, numbers: 'after', titles: 'margin', totals: 'margin' }],
  ['wellsFargo', { dateForm: 'MM/DD', dates: 2, numbers: 'before', credit: 'column', titles: 'margin', totals: 'margin' }],
  ['lakeshore', { dates: 2, numbers: 'before', credit: 'CR joined', titles: 'margin', dollar: true }],
] as [BankName, Partial<Style>][]).map(([bank, more]) => ({
  name: `${bank}: a whole statement as the bank prints it, from December to January`,
  rows: twoMonthsLater(EVERYTHING),
  style: style(bank, {
    cycle: NEW_YEAR, rowsPerPage: 7, footer: 'at the foot', promotion: true, balanceLine: true, coupon: true, notice: NOTICES,
    legend: ['An amount followed by a minus sign (-) is a credit or a credit balance.'], ...more,
  }),
}));

export const LAYOUTS: Layout[] = [
  ...close, ...oneRun, ...ground,
  ...credits, ...columns, ...sections,
  ...pages, ...joined, ...untitled, ...titleLike,
  ...numbers,
  ...issuers,
  ...years,
  ...centred,
  ...months, ...asPrinted,
];

export function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function mixedLayout(seed: number): Pick<Layout, 'name' | 'rows' | 'style'> {
  const random = randomFrom(seed);
  const one = <T>(options: readonly T[]): T => options[Math.floor(random() * options.length)];
  const often = (share: number) => random() < share;

  const bank = one(NAMES);
  const drawn = one(['cell by cell', 'cell by cell', 'column by column', 'line by line'] as const);
  const asText = drawn === 'line by line';
  const credit = one(CREDIT_FORMS.filter((c) => !(asText && (c === 'column' || c === 'minus by itself'))));
  const titles = credit === 'section' ? one(['margin', 'description'] as const) : one(['margin', 'description', 'none'] as const);
  const numbers = one(['none', 'none', 'before', 'after'] as const);
  const wrap = asText ? 'below' : one(['below', 'below', 'centred'] as const);
  const shift = wrap === 'below' && !asText && often(0.15) ? one([4, -4]) : 0;
  const amountGap = !asText && numbers === 'none' && credit !== 'column' && credit !== 'minus by itself' && often(0.25) ? one([2, 3, 5]) : null;
  const mixed = style(bank, {
    size: one([7, 8, 9, 10]), titleSize: one([9, 10, 12]), cycle: one([AUTUMN, NEW_YEAR]),
    cycleForm: one(Object.keys(CYCLE_FORMS) as CycleForm[]), promotion: often(0.5),
    dateForm: one(Object.keys(DATE_FORMS) as DateForm[]), dates: one([1, 2] as const), dateGap: one([2, 4, 8, 12]), gap: one([2, 3, 4, 8, 14]),
    numbers, credit, creditTitle: credit === 'section' ? one([null, ...SECTIONS]) : null,
    chargeTitle: titles === 'margin' && often(0.3) ? one(['EVERYDAY SPENDING', 'Gas Stations']) : null,
    columnNames: one([['Credits', 'Charges'], ['Payments', 'Purchases'], ['Payments and Credits', 'Debits']] as const),
    headed: credit === 'column' && numbers === 'none' && often(0.3) ? 'amounts only' : 'every column',
    align: one(['left', 'right'] as const), dollar: often(0.5), amountGap,
    wrap, shift, indent: wrap === 'below' ? one([0, 0, 4, 8]) : 0, padding: shift === 0 ? one([0, 2, 5, 9]) : one([5, 9]),
    rowsPerPage: one([4, 7, 40]), titles, drawn, foreign: one(['two lines', 'three lines', 'one line'] as const),
    totals: amountGap === null ? one(['none', 'margin', 'description'] as const) : 'none',
    balanceLine: often(0.3), coupon: often(0.3), notice: often(0.4) ? NOTICES : [],
    legend: often(0.5) ? ['An amount followed by a minus sign (-) is a credit or a credit balance.'] : [],
    footer: one(['none', 'at the foot', 'right below'] as const),
  });

  const wrapped = (plain: StatementRow, i: number) =>
    wrap === 'centred' && plain.merchant === 'LA PALOMA TAQUERIA' ? WRAPPED_ROWS[i] : one([plain, WRAPPED_ROWS[i]]);
  const rows = ROWS.map((plain, i) => ({ ...wrapped(plain, i), amount: Math.sign(plain.amount) * (1 + Math.floor(random() * one([2_000, 20_000, 300_000]))) / 100 }));
  const all = [...rows, ...(often(0.6) ? [FOREIGN_ROW] : []), ...(often(0.6) ? [RIVAL_ROW] : [])];
  const inOrder = titles === 'none' || often(0.5) ? byDate(all) : all;
  const untitledCharges = titles !== 'none' && often(credit === 'section' ? 0.5 : 0.15) ? { chargeTitle: '', blankLines: one([1, 2]) } : {};
  const titleLike = often(0.3) ? one(TITLE_LIKE_LINES) : null;
  const plainLines = inOrder.flatMap((r, i) => (r.lines.length === 1 && r.lines[0] === r.merchant ? [i] : []));
  const lined = titleLike !== null && plainLines.length > 0 ? one(plainLines) : -1;
  const printed = inOrder.map((r, i) => (titleLike !== null && i === lined ? withTitleLikeLine(r, titleLike) : r));
  return { name: `seed ${seed}`, rows: mixed.cycle === NEW_YEAR ? twoMonthsLater(printed) : printed, style: { ...mixed, ...untitledCharges } };
}

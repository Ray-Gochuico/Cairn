import type { FormerRow, PdfTextItem } from './types';

/** Concatenate page-1 strings. */
export function firstPageText(items: PdfTextItem[]): string {
  return items
    .filter((i) => i.page === 1)
    .map((i) => i.str)
    .join(' ');
}

/**
 * Cluster text items into visual rows by y-proximity. Items within
 * `yTolerance` points of a row's anchor join it. Rows are returned
 * top-to-bottom, page-by-page; each row is sorted left-to-right.
 */
export function groupIntoRows(items: PdfTextItem[], yTolerance = 3): PdfTextItem[][] {
  const sorted = [...items].sort(
    (a, b) => a.page - b.page || a.y - b.y || a.x - b.x,
  );
  const rows: PdfTextItem[][] = [];
  for (const it of sorted) {
    const last = rows[rows.length - 1];
    const anchor = last?.[0];
    if (anchor && anchor.page === it.page && Math.abs(anchor.y - it.y) <= yTolerance) {
      last.push(it);
    } else {
      rows.push([it]);
    }
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

export interface Word {
  text: string;
  x: number;
  end: number;
  opensPiece: boolean;
  closesPiece: boolean;
}

export interface Line {
  page: number;
  y: number;
  size: number;
  words: Word[];
  formerly?: FormerRow;
}

function wordsOf(piece: PdfTextItem): Word[] {
  const letter = piece.width / piece.str.length;
  return [...piece.str.matchAll(/\S+/g)].map((m, i, all) => ({
    text: m[0],
    x: piece.x + m.index * letter,
    end: piece.x + (m.index + m[0].length) * letter,
    opensPiece: i === 0,
    closesPiece: i === all.length - 1,
  }));
}

const SMALLEST_TYPE = 7;

export function readLines(items: PdfTextItem[]): Line[] {
  return groupIntoRows(items.filter((i) => i.str.trim() !== '')).map((pieces) => ({
    page: pieces[0].page,
    y: pieces[0].y,
    size: Math.max(SMALLEST_TYPE, ...pieces.map((p) => p.height)),
    words: pieces.flatMap(wordsOf),
    formerly: pieces[0].formerly,
  }));
}

export const printed = (words: Word[]) => words.map((w) => w.text).join(' ');

const AMOUNT_RE = /^\(?[-−–]?\s?\$?\s?[-−–]?[\d,]+\.\d{2}\s?[-−–]?\)?(?:\s?CR\.?)?$/i;

/**
 * Loosely parse a number-with-cents token to a signed number. A minus,
 * parentheses or CR mean negative (a credit/payment). The `.dd` cents
 * suffix is required so that plain store numbers like "STORE123" are
 * rejected and return null.
 */
export function parseAmount(raw: string): number | null {
  const s = raw.trim();
  if (!AMOUNT_RE.test(s)) return null;
  const negative = /^\(.*\)|[-−–]|CR/i.test(s);
  const digits = s.replace(/[^\d.]/g, '');
  const n = Number.parseFloat(digits);
  if (Number.isNaN(n)) return null;
  const result = negative ? -n : n;
  return result === 0 ? 0 : result;
}

/**
 * Strip trailing noise (phone numbers, long store ids, a trailing 2-letter
 * state code) from a raw merchant string and collapse whitespace. Never
 * returns empty — falls back to the trimmed raw input.
 *
 * The trailing state-code / store-number strips are best-effort and lossy;
 * callers keep `merchantRaw` as the lossless original.
 */
export function cleanMerchant(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim();
  s = s.replace(/\s+\d{3}[-.\s]?\d{3}[-.\s]?\d{4}$/, ''); // trailing phone
  s = s.replace(/\s+#?\d{5,}$/, ''); // trailing long store id
  s = s.replace(/\s+[A-Z]{2}$/, ''); // trailing 2-letter state code
  return s.trim() || raw.trim();
}

export interface StatementPeriod {
  /** 1-12 */
  closingMonth: number;
  closingYear: number;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAME =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

interface PrintedDay {
  month: number;
  day: number;
  year: number | null;
  worded: boolean;
  from: number;
  to: number;
  words: Word[];
  closes: PrintedDay | null;
}

const DAY = new RegExp(
  `(^|[^\\d/])(?:(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?=[^\\d/]|$)|\\b(${MONTH_NAME}) (\\d{1,2})(?:,? (\\d{4}))?(?=\\D|$))`, 'gi',
);
const UNTIL = /^\s*(?:[-–—]|to|through|thru)\s*$/i;

function wordsBetween(line: Line, from: number, to: number): Word[] {
  let at = 0;
  return line.words.filter((word) => {
    const starts = at;
    at += word.text.length + 1;
    return starts < to && starts + word.text.length > from;
  });
}

function daysOn(line: Line): PrintedDay[] {
  const text = printed(line.words);
  const days = [...text.matchAll(DAY)].map((m): PrintedDay => {
    const [from, to] = [m.index + m[1].length, m.index + m[0].length];
    const year = m[4] ?? m[7];
    return {
      month: m[5] ? monthOf(m[5]) : Number(m[2]), day: Number(m[3] ?? m[6]),
      year: year === undefined ? null : year.length === 2 ? 2000 + Number(year) : Number(year),
      worded: m[5] !== undefined, from, to, words: wordsBetween(line, from, to), closes: null,
    };
  });
  for (let i = days.length - 2; i >= 0; i--) {
    if (UNTIL.test(text.slice(days[i].to, days[i + 1].from))) days[i].closes = days[i + 1].closes ?? days[i + 1];
  }
  return days;
}

const CYCLE_LABEL =
  /\b(next |previous |last )?(?:opening ?\/ ?closing date|open(?:ing)? to clos(?:e|ing) dates?|(?:statement )?closing date|statement date|(?:billing|statement) (?:period|cycle))\b/gi;
const DUE_LABEL = /\b(next |previous |last )?(?:payment )?due date\b/gi;
const NOTHING_BETWEEN = /^(?:[\s:.|–—-]|\b(?:from|for|of|is|ending|covers)\b)*$/i;

function labelled(label: RegExp, lines: Line[]): PrintedDay | undefined {
  for (const line of lines) {
    const text = printed(line.words);
    for (const m of text.matchAll(label)) {
      if (m[1]) continue;
      const to = m.index + m[0].length;
      const name = wordsBetween(line, m.index, to);
      const beside = daysOn(line).filter((d) => d.from >= to && NOTHING_BETWEEN.test(text.slice(to, d.from)));
      const below = lines
        .filter((l) => l.page === line.page && l.y > line.y && l.y - line.y <= line.size * 3)
        .flatMap(daysOn)
        .filter(({ words }) => words[0].opensPiece && words[0].x < name[name.length - 1].end && words[words.length - 1].end > name[0].x);
      const closing = [...beside, ...below].map((d) => d.closes ?? d).find((d) => d.year !== null);
      if (closing) return closing;
    }
  }
  return undefined;
}

function endOfAMonth(days: PrintedDay[]): PrintedDay | undefined {
  return days.find(({ month, day, year, closes }) => {
    if (!closes?.year) return false;
    const opened = Date.UTC(year ?? (month > closes.month ? closes.year - 1 : closes.year), month - 1, day);
    const length = (Date.UTC(closes.year, closes.month - 1, closes.day) - opened) / 86_400_000;
    return length >= 20 && length <= 45;
  })?.closes ?? undefined;
}

const latest = (days: PrintedDay[]) =>
  days.filter((d) => d.year !== null).sort((a, b) => b.year! * 12 + b.month - (a.year! * 12 + a.month))[0] as PrintedDay | undefined;

/**
 * Infer the statement's closing month/year from its labelled dates on
 * page 1 (opening/closing, billing or statement period), then from a range
 * of about a month, the payment-due date, and last the latest year-bearing
 * date; `resolveTransactionYear` dates each transaction relative to it.
 * Falls back to today's month/year when page 1 has no year-bearing date.
 */
export function inferStatementPeriod(items: PdfTextItem[]): StatementPeriod {
  const lines = readLines(items.filter((i) => i.page === 1));
  const days = lines.flatMap(daysOn);
  const closing = labelled(CYCLE_LABEL, lines) ?? endOfAMonth(days) ?? labelled(DUE_LABEL, lines)
    ?? latest(days.filter((d) => !d.worded)) ?? latest(days);
  if (closing) return { closingMonth: closing.month, closingYear: closing.year! };
  const now = new Date();
  return { closingMonth: now.getMonth() + 1, closingYear: now.getFullYear() };
}

/**
 * Resolve a transaction's full year from its month and the statement period.
 * A transaction whose month is after the closing month belongs to the prior
 * calendar year — statements span at most ~one month, so a 12/30 charge on a
 * statement closing 01/27 is from the previous year.
 */
export function resolveTransactionYear(
  txnMonth: number,
  period: StatementPeriod,
): number {
  return txnMonth <= period.closingMonth
    ? period.closingYear
    : period.closingYear - 1;
}

const WORDED_DATE = new RegExp(`^(${MONTH_NAME}) (\\d{1,2})(?:,? (\\d{4}))?$`, 'i');

export function wordedDate(text: string, period: StatementPeriod): string | null {
  const m = WORDED_DATE.exec(text);
  if (!m || (m[3] && Math.abs(Number(m[3]) - period.closingYear) > 1)) return null;
  const month = monthOf(m[1]);
  const year = m[3] ?? resolveTransactionYear(month, period);
  return `${year}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

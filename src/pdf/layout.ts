import type { PdfTextItem } from './types';

/** Concatenate page-1 strings — the haystack for issuer detection. */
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
  }));
}

export const printed = (words: Word[]) => words.map((w) => w.text).join(' ');

const AMOUNT_RE = /^\(?-?\$?-?[\d,]+\.\d{2}-?\)?$/;

/**
 * Loosely parse a number-with-cents token to a signed number. A leading/
 * trailing minus or surrounding parentheses mean negative (a credit/payment).
 * The `.dd` cents suffix is required so that plain store numbers like
 * "STORE123" are rejected and return null.
 */
export function parseAmount(raw: string): number | null {
  const s = raw.trim();
  if (!AMOUNT_RE.test(s)) return null;
  const negative = /^\(.*\)$/.test(s) || s.includes('-');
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

/**
 * Infer the statement's closing month/year from the year-bearing dates on
 * page 1 (period / closing / payment-due dates — transaction rows in formats
 * like Chase's bare MM/DD have no year and are ignored). The latest such date
 * anchors the period; `resolveTransactionYear` dates each transaction
 * relative to it. Falls back to today's month/year when page 1 has no
 * year-bearing date.
 */
export function inferStatementPeriod(items: PdfTextItem[]): StatementPeriod {
  const text = firstPageText(items);
  const dated = [...text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g)].map(
    (m) => {
      const month = Number(m[1]);
      const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      return { month, year };
    },
  );
  if (dated.length > 0) {
    const closing = dated.reduce((a, b) =>
      b.year * 12 + b.month > a.year * 12 + a.month ? b : a,
    );
    return { closingMonth: closing.month, closingYear: closing.year };
  }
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

import { firstPageText, groupIntoRows, resolveTransactionYear, type StatementPeriod } from './layout';
import type { FormerRow, PdfTextItem } from './types';

const AMOUNT = /^\(?-?\$?-?[\d,]+\.\d{2}-?\)?$/;
const NO_YEAR = /^(\d{2})\/(\d{2})$/;
const TWO_DIGIT_YEAR = /^(\d{2})\/(\d{2})\/(\d{2})$/;
const FOUR_DIGIT_YEAR = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const ANY_DATE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/;

const DATE_BY_BANK: ReadonlyArray<[name: RegExp, date: RegExp]> = [
  [/jpmorgan chase|chase\.com|\bchase\b/i, NO_YEAR],
  [/american express|americanexpress\.com/i, TWO_DIGIT_YEAR],
  [/citibank|citicards|\bciti\b/i, NO_YEAR],
  [/discover\.com|discover card|\bdiscover\b/i, TWO_DIGIT_YEAR],
  [/capital one|capitalone\.com/i, TWO_DIGIT_YEAR],
  [/bank of america|bankofamerica\.com/i, FOUR_DIGIT_YEAR],
  [/wells fargo|wellsfargo\.com/i, TWO_DIGIT_YEAR],
];

const yearOf = (digits: string) => (digits.length === 2 ? 2000 + Number(digits) : Number(digits));
const wordsIn = (pieces: PdfTextItem[]) => pieces.map((p) => p.str).join(' ').replace(/\s+/g, ' ').trim();

function latestDateIn(text: string): StatementPeriod {
  const now = new Date();
  const dates = [...text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g)].map((m) => ({ closingMonth: Number(m[1]), closingYear: yearOf(m[3]) }));
  const months = (p: StatementPeriod) => p.closingYear * 12 + p.closingMonth;
  return dates.length === 0
    ? { closingMonth: now.getMonth() + 1, closingYear: now.getFullYear() }
    : dates.reduce((a, b) => (months(b) > months(a) ? b : a));
}

function rowsDatedLike(dateRe: RegExp, items: PdfTextItem[], period: StatementPeriod): Map<PdfTextItem, FormerRow> {
  const rows = new Map<PdfTextItem, FormerRow>();
  let last: FormerRow | undefined;
  for (const pieces of groupIntoRows(items)) {
    const money = pieces.map((p) => AMOUNT.test(p.str.trim())).lastIndexOf(true);
    const date = dateRe.exec(pieces[0].str.trim());
    if (!date) {
      if (last && money < 0) last.merchantRaw = `${last.merchantRaw} ${wordsIn(pieces)}`.trim();
      continue;
    }
    const merchantRaw = wordsIn(pieces.slice(1, Math.max(money, 0)));
    if (!merchantRaw) continue;
    const printed = pieces[money].str.trim();
    const amount = Number.parseFloat(printed.replace(/[^\d.]/g, ''));
    const year = date[3] ? yearOf(date[3]) : resolveTransactionYear(Number(date[1]), period);
    last = {
      date: `${year}-${date[1].padStart(2, '0')}-${date[2].padStart(2, '0')}`,
      merchantRaw,
      amount: amount !== 0 && (printed.includes('-') || /^\(.*\)$/.test(printed)) ? -amount : amount,
    };
    rows.set(pieces[0], last);
  }
  return rows;
}

export function withFormerRows(items: PdfTextItem[]): PdfTextItem[] {
  const text = firstPageText(items);
  const period = latestDateIn(text);
  const bankDate = DATE_BY_BANK.find(([name]) => name.test(text))?.[1];
  const own = bankDate ? rowsDatedLike(bankDate, items, period) : new Map<PdfTextItem, FormerRow>();
  const rows = own.size > 0 ? own : rowsDatedLike(ANY_DATE, items, period);
  return items.map((item) => (rows.has(item) ? { ...item, formerly: rows.get(item) } : item));
}

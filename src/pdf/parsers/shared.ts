import type { PdfTextItem, ParsedTransaction } from '../types';
import { cleanMerchant, parseAmount, printed, readLines, type Line, type Word } from '../layout';
import { isSummary } from '../headings';

export interface RowShapeConfig {
  /** Matches a date token at the start of a row. */
  dateRe: RegExp;
  /** Convert a successful `dateRe` match to a YYYY-MM-DD string (or null). */
  toIso: (m: RegExpExecArray) => string | null;
}

interface Money {
  amount: number;
  from: number;
  lefts: number[];
  rights: number[];
  alone: boolean;
}

interface Read {
  line: Line;
  date: string | null;
  money: Money | null;
  between: Word[];
}

interface Row extends Read {
  date: string;
  money: Money;
  below: Line[];
  inColumns: boolean;
}

const IN_A_YEAR = /-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

function dateAt(words: Word[], { dateRe, toIso }: RowShapeConfig): string | null {
  const match = words.length > 0 ? dateRe.exec(words[0].text) : null;
  const iso = match && toIso(match);
  return iso && IN_A_YEAR.test(iso) ? iso : null;
}

function moneyEndingAt(words: Word[], last: number): Money | null {
  const word = words[last];
  const amount = parseAmount(word.text);
  if (amount === null) return null;
  const digits = /[\d,]+\.\d{2}/.exec(word.text)!;
  const letter = (word.end - word.x) / word.text.length;
  const x = word.x + digits.index * letter;
  return {
    amount, from: last, alone: word.opensPiece && word.closesPiece,
    lefts: [x, word.x], rights: [x + digits[0].length * letter, word.end],
  };
}

function moneyOn(words: Word[]): Money | null {
  for (let last = words.length - 1; last >= 0; last--) {
    const money = moneyEndingAt(words, last);
    if (money?.alone) return money;
  }
  return moneyEndingAt(words, words.length - 1);
}

function readLine(line: Line, config: RowShapeConfig): Read {
  const date = dateAt(line.words, config);
  const money = moneyOn(line.words);
  return { line, date, money, between: line.words.slice(date ? 1 : 0, money?.from) };
}

const near = (a: number, b: number, within = 2) => Math.abs(a - b) <= within;

type AmountColumn = Pick<Money, 'lefts' | 'rights'>;

function amountColumnOf(reads: Read[]): AmountColumn | null {
  const dated = reads.filter((r) => r.date && r.money);
  const amounts = dated.map((r) => r.money!).filter((m) => m.alone);
  const shared = (edgesOf: (m: Money) => number[]) => {
    const sharing = (edge: number) => amounts.filter((m) => edgesOf(m).some((e) => near(e, edge))).length;
    const edges = amounts.flatMap(edgesOf);
    const most = Math.max(0, ...edges.map(sharing));
    return most >= Math.min(3, Math.max(2, amounts.length)) && most * 2 >= dated.length ? edges.filter((e) => sharing(e) >= 2) : [];
  };
  const [lefts, rights] = [shared((m) => m.lefts), shared((m) => m.rights)];
  return lefts.length + rights.length > 0 ? { lefts, rights } : null;
}

function linesUp({ line, money }: Read, column: AmountColumn | null): boolean {
  const meets = (edges: number[], others: number[], within: number) => edges.some((e) => others.some((o) => near(e, o, within)));
  return money !== null && column !== null
    && (meets(money.rights, column.rights, 2) || meets(money.lefts, column.lefts, money.alone ? 2 : line.size * 1.5));
}

const isAmount = (word: Word) => parseAmount(word.text) !== null;
const isDay = (word: Word) => /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/.test(word.text);
const LEADS_TO_AMOUNT = /^(?:of|to|is|are|was|were|be|over|under|than|least|by|for|from|at|a|an|the|and|or|up|only|about)$/;

function isRow(read: Read, column: AmountColumn | null, config: RowShapeConfig): boolean {
  const { date, money, between } = read;
  if (!date || !money || money.from === 0) return false;
  const lined = linesUp(read, column);
  if (between.length === 0) return false;
  if (between.some(isAmount) && between.every((w) => isAmount(w) || isDay(w))) return false;
  if (isSummary(printed(between)) || (/^(?:[-–—]|to|through)$/i.test(between[0].text) && dateAt(between.slice(1), config))) return false;
  if (money.alone && lined) return true;
  return (money.alone || lined || !column) && !LEADS_TO_AMOUNT.test(between[between.length - 1].text);
}

const closeTo = (a: Line, b: Line) => a.page === b.page && Math.abs(a.y - b.y) <= a.size * 1.2 * 1.5;

function fitsDescription(line: Line, { line: own, money, between, inColumns }: Row): boolean {
  const { x } = line.words[0];
  if (line.size > own.size * 1.1 || line.words[line.words.length - 1].end > Math.max(...money.rights) + own.size) return false;
  return between.some((word, i) => {
    if (i > 0 && !word.opensPiece) return false;
    return x <= word.x + own.size * 1.5 && x >= (word.opensPiece && inColumns ? word.x - own.size / 2 : own.words[0].x + own.size);
  });
}

function rowsOf(reads: Read[], column: AmountColumn | null, config: RowShapeConfig): Row[] {
  const rows: Row[] = [];
  let open: { row: Row; last: Line } | null = null;

  for (const read of reads) {
    const { line, date, money, between } = read;
    const ownAmount = linesUp(read, column) || (!date && money?.alone);
    const goesOn = open !== null && closeTo(open.last, line) && fitsDescription(line, open.row) && !ownAmount;
    if (!goesOn && date && money && isRow(read, column, config)) {
      const row: Row = { line, date, money, between, below: [], inColumns: column !== null };
      rows.push(row);
      open = { row, last: line };
    } else if (open && !money?.alone && !(date && line.words[0].closesPiece)) {
      open.row.below.push(line);
      open.last = line;
    }
  }
  return rows;
}

/**
 * Position-aware extraction shared by every issuer parser. Groups items
 * into lines of words; a line with a leading date and a trailing amount is
 * a row, with the text between as the merchant. A line that has neither
 * by itself is folded into the previous transaction as a
 * wrapped-description continuation.
 */
export function extractRowsByShape(
  items: PdfTextItem[],
  config: RowShapeConfig,
): ParsedTransaction[] {
  const reads = readLines(items).map((line) => readLine(line, config));
  return rowsOf(reads, amountColumnOf(reads), config).map(({ date, money, between, below }) => {
    const merchantRaw = printed([...between, ...below.flatMap((l) => l.words)]);
    return { date, merchantRaw, merchant: cleanMerchant(merchantRaw), amount: money.amount };
  });
}

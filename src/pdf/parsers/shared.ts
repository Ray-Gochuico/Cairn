import type { PdfTextItem, ParsedTransaction } from '../types';
import { cleanMerchant, parseAmount, printed, readLines, type Line, type Word } from '../layout';
import {
  columnsFrom, headsATable, isCreditColumn, isCreditTitle, isSummary, isTitle, namesColumns, splitsMoney, type Cell, type Columns,
} from '../headings';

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
  columns: Columns | null;
  inColumns: boolean;
  underCredits: boolean;
}

type Part = { line: Line } & ({ kind: 'row'; row: Row } | { kind: 'heading'; names: string[] } | { kind: 'text' });

const IN_A_YEAR = /-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

function dateAt(words: Word[], { dateRe, toIso }: RowShapeConfig): string | null {
  const match = words.length > 0 ? dateRe.exec(words[0].text) : null;
  const iso = match && toIso(match);
  return iso && IN_A_YEAR.test(iso) ? iso : null;
}

function standTogether(words: Word[], size: number): boolean {
  return words.slice(1).every((word, i) => {
    const before = words[i];
    if (!word.opensPiece) return true;
    const mark = /\d/.test(word.text) ? before : word;
    if (!mark.opensPiece || !mark.closesPiece) return false;
    return /^cr\.?$/i.test(mark.text) || word.x - before.end <= 2 * size;
  });
}

function moneyEndingAt(words: Word[], last: number, size: number): Money | null {
  for (let from = Math.max(0, last - 2); from <= last; from++) {
    const group = words.slice(from, last + 1);
    const amount = parseAmount(printed(group));
    if (amount === null || !standTogether(group, size)) continue;
    const word = group.find((w) => /\d/.test(w.text))!;
    const digits = /[\d,]+\.\d{2}/.exec(word.text)!;
    const letter = (word.end - word.x) / word.text.length;
    const x = word.x + digits.index * letter;
    return {
      amount, from, alone: group[0].opensPiece && words[last].closesPiece,
      lefts: [x, group[0].x], rights: [x + digits[0].length * letter, words[last].end],
    };
  }
  return null;
}

function moneyOn(words: Word[], size: number): Money | null {
  for (let last = words.length - 1; last >= 0; last--) {
    const money = moneyEndingAt(words, last, size);
    if (money?.alone) return money;
  }
  return moneyEndingAt(words, words.length - 1, size);
}

function readLine(line: Line, config: RowShapeConfig): Read {
  const date = dateAt(line.words, config);
  const money = moneyOn(line.words, line.size);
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

function partsOf(reads: Read[], column: AmountColumn | null, config: RowShapeConfig): Part[] {
  const parts: Part[] = [];
  let heading: Columns | null = null;
  let columns: Columns | null = null;
  let open: { row: Row; last: Line } | null = null;

  for (const read of reads) {
    const { line, date, money, between } = read;
    const text = printed(line.words);
    if (date && money && heading && splitsMoney(heading)) columns = heading;
    const ownAmount = linesUp(read, column) || (!date && money?.alone);
    const goesOn = open !== null && closeTo(open.last, line) && fitsDescription(line, open.row) && !ownAmount;
    if (!goesOn && date && money && isRow(read, column, config)) {
      const row: Row = {
        line, date, money, between, below: [], columns, inColumns: column !== null, underCredits: false,
      };
      parts.push({ line, kind: 'row', row });
      open = { row, last: line };
    } else if (money && ((!date && ownAmount) || isTitle(printed(between)))) {
      parts.push({ line, kind: 'heading', names: [] });
    } else if (isTitle(text)) {
      parts.push({ line, kind: 'heading', names: [text] });
    } else if (!goesOn && namesColumns(line.words)) {
      heading = columnsFrom(line, heading);
      if (headsATable(heading)) columns = heading;
      parts.push({ line, kind: 'heading', names: heading.cells.map((c) => c.text) });
    } else {
      parts.push({ line, kind: 'text' });
      if (open && !(date && line.words[0].closesPiece)) {
        open.row.below.push(line);
        open.last = line;
      }
    }
    const made = parts[parts.length - 1];
    if (made.kind !== 'heading' || made.names.length === 0) heading = null;
  }
  return parts;
}

function markCredits(parts: Part[]): void {
  let page = 0;
  let underCredits = false;
  let afterRow = false;
  for (const part of parts) {
    if (part.line.page !== page) underCredits = false;
    page = part.line.page;
    if (part.kind === 'row') {
      part.row.underCredits = underCredits;
      afterRow = true;
    } else if (part.kind === 'text') {
      underCredits = false;
    } else if (part.kind === 'heading') {
      const title = part.names.filter(isTitle).pop();
      underCredits = title ? isCreditTitle(title) : underCredits && part.names.length > 0 && !afterRow;
      afterRow = false;
    }
  }
}

function signed({ money, columns, underCredits }: Row, creditsCarrySigns: boolean): number {
  if (money.amount <= 0) return money.amount;
  if (columns && splitsMoney(columns)) {
    const away = (c: Cell) => Math.max(0, c.x - money.rights[0], money.lefts[0] - c.end);
    const nearest = columns.cells.reduce((a, b) => (away(b) < away(a) ? b : a));
    return isCreditColumn(nearest.text) ? -money.amount : money.amount;
  }
  return underCredits && !creditsCarrySigns ? -money.amount : money.amount;
}

/**
 * Position-aware extraction shared by every issuer parser. Groups items
 * into lines of words; a line with a leading date and a trailing amount is
 * a row, with the text between as the merchant. A line that is neither a
 * row nor a heading is folded into the previous transaction as a
 * wrapped-description continuation.
 */
export function extractRowsByShape(
  items: PdfTextItem[],
  config: RowShapeConfig,
): ParsedTransaction[] {
  const reads = readLines(items).map((line) => readLine(line, config));
  const parts = partsOf(reads, amountColumnOf(reads), config);
  markCredits(parts);
  const rows = parts.flatMap((p) => (p.kind === 'row' ? [p.row] : []));
  const creditsCarrySigns = rows.some((r) => r.underCredits && r.money.amount < 0);

  return rows.map((row) => {
    const merchantRaw = printed([...row.between, ...row.below.flatMap((l) => l.words)]);
    return { date: row.date, merchantRaw, merchant: cleanMerchant(merchantRaw), amount: signed(row, creditsCarrySigns) };
  });
}

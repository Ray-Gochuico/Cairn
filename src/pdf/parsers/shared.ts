import type { PdfTextItem, ParsedTransaction } from '../types';
import { cleanMerchant, parseAmount, printed, readLines, wordedDate, type Line, type StatementPeriod, type Word } from '../layout';
import {
  columnsFrom, headsATable, isCreditColumn, isCreditTitle, isPageMark, isSummary, isTitle, namesColumns, namesCurrency, splitsMoney,
  statesRate, type Cell, type Columns,
} from '../headings';

export interface RowShapeConfig {
  /** Matches a date token at the start of a row. */
  dateRe: RegExp;
  /** Convert a successful `dateRe` match to a YYYY-MM-DD string (or null). */
  toIso: (m: RegExpExecArray) => string | null;
  monthNames?: StatementPeriod;
}

interface PrintedDate {
  iso: string;
  words: number;
  worded: boolean;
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
  date: PrintedDate | null;
  money: Money | null;
  between: Word[];
}

interface Row extends Read {
  date: PrintedDate;
  money: Money;
  description: Word[];
  above: Line[];
  below: Line[];
  columns: Columns | null;
  inColumns: boolean;
  mayBeHeaded: boolean;
  underCredits: boolean;
}

type Part = { line: Line } & (
  { kind: 'row'; row: Row } | { kind: 'heading'; names: string[] } | { kind: 'text' | 'aside' }
);

const IN_A_YEAR = /-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

function dateAt(words: Word[], { dateRe, toIso, monthNames }: RowShapeConfig): PrintedDate | null {
  for (let count = Math.min(3, words.length); count > 0; count--) {
    const text = printed(words.slice(0, count));
    const match = dateRe.exec(text);
    const iso = match ? toIso(match) : monthNames ? wordedDate(text, monthNames) : null;
    if (iso && IN_A_YEAR.test(iso)) return { iso, words: count, worded: !match };
  }
  return null;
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
  return { line, date, money, between: line.words.slice(date?.words ?? 0, money?.from) };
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

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

function secondDate({ date, between }: Read, config: RowShapeConfig): PrintedDate | null {
  const second = date && dateAt(between, config);
  return second && second.worded === date.worded && daysApart(date.iso, second.iso) <= 45 ? second : null;
}

const NUMBER_COLUMN = /^(?:ref(?:erence)?\.?|acc(?:oun)?t\.?)$/i;
const TEXT_COLUMN = /^(?:description|merchant|details?)$/i;

function withoutNumbers(words: Word[], columns: Columns | null, inColumns: boolean, size: number): Word[] {
  const header = columns?.lines.flatMap((l) => l.words) ?? [];
  const text = header.find((w) => TEXT_COLUMN.test(w.text));
  const named = header.filter((w) => NUMBER_COLUMN.test(w.text));
  if (!text) return words;
  const isNumber = (word: Word, apart: boolean) =>
    /\d/.test(word.text) && (apart || !inColumns || named.some((n) => word.x <= n.end + size && word.end >= n.x - size));
  let rest = words;
  for (const name of named) {
    if (rest.length === 0) break;
    const last = rest[rest.length - 1];
    if (name.x < text.x) rest = isNumber(rest[0], rest[0].closesPiece) ? rest.slice(1) : rest;
    else rest = isNumber(last, last.opensPiece) ? rest.slice(0, -1) : rest;
  }
  return rest;
}

const isAmount = (word: Word) => parseAmount(word.text) !== null;
const isDay = (word: Word) => /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/.test(word.text);
const LEADS_TO_AMOUNT = /^(?:of|to|is|are|was|were|be|over|under|than|least|by|for|from|at|a|an|the|and|or|up|only|about)$/;

function isRow(read: Read, description: Word[], column: AmountColumn | null, config: RowShapeConfig): boolean {
  const { date, money, between } = read;
  if (!date || !money || money.from < date.words) return false;
  const lined = linesUp(read, column);
  if (description.length === 0) return money.alone && (lined || !column);
  if (description.some(isAmount) && description.every((w) => isAmount(w) || isDay(w))) return false;
  if (isSummary(printed(description)) || (/^(?:[-–—]|to|through)$/i.test(between[0].text) && dateAt(between.slice(1), config))) return false;
  if (money.alone && lined) return true;
  return (money.alone || lined || !column) && !LEADS_TO_AMOUNT.test(between[between.length - 1].text);
}

const closeTo = (a: Line, b: Line, lines = 1.5) => a.page === b.page && Math.abs(a.y - b.y) <= a.size * 1.2 * lines;

function fitsDescription(line: Line, { line: own, date, money, description, inColumns }: Row): boolean {
  const { x } = line.words[0];
  if (line.size > own.size * 1.1 || line.words[line.words.length - 1].end > Math.max(...money.rights) + own.size) return false;
  if (description.length === 0) return x >= own.words[date.words - 1].end - own.size / 2;
  return description.some((word, i) => {
    if (i > 0 && !word.opensPiece) return false;
    return x <= word.x + own.size * 1.5 && x >= (word.opensPiece && inColumns ? word.x - own.size / 2 : own.words[0].x + own.size);
  });
}

function partsOf(reads: Read[], column: AmountColumn | null, config: RowShapeConfig): Part[] {
  const dated = reads.filter((r) => r.date && r.money);
  const twoDates = dated.filter((r) => secondDate(r, config)).length * 2 >= dated.length;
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
    const second = secondDate(read, config)?.words ?? 0;
    const posted = twoDates || between[second - 1]?.closesPiece ? second : 0;
    const description = withoutNumbers(between.slice(posted), columns, column !== null, line.size);
    if (!goesOn && date && money && isRow(read, description, column, config)) {
      const row: Row = {
        line, date, money, between, description, above: [], below: [], columns,
        inColumns: column !== null, mayBeHeaded: false, underCredits: false,
      };
      parts.push({ line, kind: 'row', row });
      open = { row, last: line };
    } else if (statesRate(text)) {
      for (let k = parts.length - 1; parts[k]?.kind === 'text' && namesCurrency(printed(parts[k].line.words)); k--) {
        parts[k] = { line: parts[k].line, kind: 'aside' };
      }
      parts.push({ line, kind: 'aside' });
    } else if (money && ((!date && ownAmount) || isTitle(printed(between)))) {
      parts.push({ line, kind: 'heading', names: [] });
    } else if (isTitle(text) && !(goesOn && isCreditTitle(text))) {
      parts.push({ line, kind: 'heading', names: [text] });
    } else if (isPageMark(text)) {
      parts.push({ line, kind: 'aside' });
    } else if (!goesOn && namesColumns(line.words)) {
      heading = columnsFrom(line, heading);
      if (headsATable(heading)) columns = heading;
      parts.push({ line, kind: 'heading', names: heading.cells.map((c) => c.text) });
    } else {
      parts.push({ line, kind: 'text' });
      if (goesOn) open!.last = line;
    }
    const made = parts[parts.length - 1];
    if (made.kind !== 'heading' || made.names.length === 0) heading = null;
  }
  return parts;
}

interface Gap {
  above: Row | null;
  lines: Line[];
  below: Row | null;
}

function gapsIn(parts: Part[]): Gap[] {
  const gaps: Gap[] = [{ above: null, lines: [], below: null }];
  let page = 0;
  for (const part of parts) {
    if (part.line.page !== page || part.kind === 'heading') gaps.push({ above: null, lines: [], below: null });
    page = part.line.page;
    if (part.kind === 'text') gaps[gaps.length - 1].lines.push(part.line);
    if (part.kind === 'row') {
      gaps[gaps.length - 1].below = part.row;
      gaps.push({ above: part.row, lines: [], below: null });
    }
  }
  return gaps;
}

function linesOf(row: Row, lines: Line[]): number {
  let last = row.line;
  const past = lines.findIndex((line) => {
    const its = closeTo(last, line, last === row.line && row.description.length === 0 ? 1 : 1.5) && fitsDescription(line, row);
    last = line;
    return !its;
  });
  return past < 0 ? lines.length : past;
}

const distance = (a: Line, b: Line) => Math.abs(a.y - b.y);

function closestRows(gaps: Gap[]): number {
  const apart = gaps.flatMap(({ above, lines, below }) => (above && below && lines.length === 0 ? [distance(above.line, below.line)] : []));
  return apart.length > 0 ? Math.min(...apart) : 0;
}

function setTighter(row: Row, its: Line[], than: number): boolean {
  const off = row.description.length === 0 && its.length > 0 ? distance(row.line, its[0]) : 0;
  return its.every((line, i) => (i === 0 && off > 0) || off + distance(line, its[i - 1] ?? row.line) + 1 < than);
}

function shareLines(gaps: Gap[]): void {
  const besides = gaps.map(({ above, lines, below }, i) => {
    const [up, down] = [lines[lines.length - 1], gaps[i + 1]?.lines[0]];
    const toUp = below && up && linesOf(below, [up]) ? distance(up, below.line) : Infinity;
    const toDown = below && down && linesOf(below, [down]) ? distance(down, below.line) : Infinity;
    const even = near(toUp, toDown, 1);
    const wordless = below?.description.length === 0;
    const before = above && up ? distance(up, lines[lines.length - 2] ?? above.line) : 0;
    return { even, takesAbove: wordless && toUp <= toDown + 1, centred: even && (wordless || before > toUp + 1) };
  });
  const centred = besides.some((b) => b.centred);
  const pitch = closestRows(gaps);
  for (const [i, gap] of gaps.entries()) {
    const { above, lines, below } = gap;
    const down = above ? linesOf(above, lines) : 0;
    const up = below && (besides[i].takesAbove || (centred && besides[i].even)) ? linesOf(below, [...lines].reverse()) : 0;
    let kept = down;
    if (above && below && down + up > lines.length) {
      const all = [above.line, ...lines, below.line];
      const after = (k: number) => distance(all[k], all[k + 1]);
      const splits = Array.from({ length: down + up - lines.length + 1 }, (_, k) => lines.length - up + k);
      const widest = splits.filter((k) => after(k) >= Math.max(...splits.map(after)) - 0.5);
      kept = centred && widest.includes(above.above.length) ? above.above.length : widest[widest.length - 1];
    }
    const [its, next] = [lines.slice(0, kept), lines.slice(Math.max(kept, lines.length - up))];
    above?.below.push(...its);
    below?.above.push(...next);
    if (above && below) below.mayBeHeaded = !setTighter(above, its, pitch) || !setTighter(below, [...next].reverse(), pitch);
  }
}

const linesInRows = (parts: Part[]) =>
  new Set(parts.flatMap((p) => (p.kind === 'row' ? [...p.row.above, p.line, ...p.row.below] : [])));

function blanksBefore(parts: Part[]): Map<Row, number> {
  const tops = new Set(parts.flatMap((p) => (p.kind === 'row' ? p.row.above : [])));
  const taken = linesInRows(parts);
  const blanks = new Map<Row, number>();
  let last: Line | null = null;
  for (const part of parts) {
    if (part.kind === 'row') {
      const top = part.row.above[0] ?? part.line;
      if (last && last.page === top.page && top.y > last.y) blanks.set(part.row, top.y - last.y);
      last = part.line;
    } else if (part.kind === 'heading' || (part.kind === 'text' && !taken.has(part.line))) {
      last = null;
    } else if (!tops.has(part.line)) {
      last = part.line;
    }
  }
  return blanks;
}

function markCredits(parts: Part[]): void {
  const taken = linesInRows(parts);
  const blanks = blanksBefore(parts);
  const pitch = Math.min(...blanks.values());
  let page = 0;
  let underCredits = false;
  let afterRow = false;
  for (const part of parts) {
    if (part.line.page !== page) underCredits = false;
    page = part.line.page;
    if (part.kind === 'row') {
      underCredits = underCredits && !part.row.mayBeHeaded && !((blanks.get(part.row) ?? 0) > pitch * 1.75);
      part.row.underCredits = underCredits;
      afterRow = true;
    } else if (part.kind === 'text') {
      underCredits = underCredits && taken.has(part.line);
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

function readParts(items: PdfTextItem[], config: RowShapeConfig): Part[] {
  const reads = readLines(items).map((line) => readLine(line, config));
  const parts = partsOf(reads, amountColumnOf(reads), config);
  shareLines(gapsIn(parts));
  markCredits(parts);
  return parts;
}

export function linesOutsideRows(items: PdfTextItem[], config: RowShapeConfig): Line[] {
  const parts = readParts(items, config);
  const taken = linesInRows(parts);
  return parts.map((p) => p.line).filter((line) => !taken.has(line));
}

/**
 * Position-aware extraction shared by every issuer parser. Groups items
 * into lines of words; a line with a leading date and a trailing amount is
 * a row, with the text between as the merchant. A line close to a row that
 * starts where its description does is part of that description.
 */
export function extractRowsByShape(
  items: PdfTextItem[],
  config: RowShapeConfig,
): ParsedTransaction[] {
  const rows = readParts(items, config).flatMap((p) => (p.kind === 'row' ? [p.row] : []));
  const creditsCarrySigns = rows.some((r) => r.underCredits && r.money.amount < 0);

  return rows.flatMap((row) => {
    const whole = (words: Word[]) => printed([...row.above.flatMap((l) => l.words), ...words, ...row.below.flatMap((l) => l.words)]);
    const merchantRaw = whole(row.between);
    if (!merchantRaw) return [];
    const merchant = cleanMerchant(whole(row.description) || merchantRaw);
    const { formerly } = row.line;
    return [{ date: row.date.iso, merchantRaw, merchant, amount: signed(row, creditsCarrySigns), ...(formerly && { formerly }) }];
  });
}

import { printed, type Line, type Word } from './layout';

const KIND =
  '(?:payments|credits|purchases?|charges|debits|fees|interest(?: charges?)?|adjustments|refunds|returns|transactions?|activity|redemptions|withdrawals|deposits|checks|cash advances|balance transfers)';
const PART = `(?:(?:new|other|standard|total|account) )*${KIND}(?: (?:charged|details?|summary|history|calculation))?`;
const TITLE = new RegExp(`^(?:${PART}(?:(?:,? and |, )${PART})*(?: for this period)?|(?:\\d{4} )?totals year-to-date)$`, 'i');
const CREDIT_TITLE =
  /^(?:payments|credits|(?:payments and )?(?:other )?credits|(?:payments, )?credits,? and adjustments)$/i;
const CREDIT_COLUMN = /^(?:payments?|credits?|payments? and (?:other )?credits?)$/i;
const CHARGE_COLUMN = /^(?:charges?|purchases?|debits?)$/i;
const COLUMN_WORD =
  /^(?:dates?|of|trans\.?|transactions?|post|posted|posting|sale|merchant|name|or|description|details?|ref\.?|reference|number|no\.?|#|id|account|acct\.?|category|city|state|location|type|amounts?|\$|\(\$\)|credits?|charges?|debits?|purchases?|payments?|and|&|other|total|foreign|currency|balance)$/i;
const PAGE_MARK = /\bpage \d+(?: of \d+)?$|^\d+ of \d+$|\bcontinued\b/i;
const RATE = /\b(?:exchange|exchg|exch|conversion)\.? rate\b|\d [x×] \d+\.\d{3,}/i;
const CURRENCY =
  /^(?:\d{1,2}\/\d{1,2} )?(?:[€£¥]\s?[\d,.]+|[\d,.]+ [a-z]{3}|[a-z]{3}|[a-z. ]*\b(?:euros?|pounds?|sterling|dollars?|yen|yuan|renminbi|pesos?|francs?|kron[ae]r?|krona|rupees?|rand|real|reais|won|baht|shekels?|lira|zloty|forint|koruna|dirhams?|ringgit|rupiah)(?: [\d,.]+)?)$/i;
const SUMMARY =
  /^(?:(?:previous|new|opening|closing|beginning|ending|statement|outstanding) balance|balance (?:brought |carried )?forward|(?:total )?(?:minimum )?(?:amount|payment)(?: amount)? due(?: date)?)$/i;
const SHOE_SHOP = 'NEW BALANCE';

const plain = (text: string) =>
  text.replace(/ ?[-–]? ?\(?(?:continued|cont\.?|cont'd)\)?$/i, '').replace(/ ?& ?| ?\/ ?/g, ' and ').replace(/ ?:$/, '');

export const isTitle = (text: string) => TITLE.test(plain(text));
export const isCreditTitle = (text: string) => CREDIT_TITLE.test(plain(text));
export const isCreditColumn = (text: string) => CREDIT_COLUMN.test(plain(text));
const isChargeColumn = (text: string) => CHARGE_COLUMN.test(plain(text));
export const isPageMark = (text: string) => PAGE_MARK.test(text);
export const statesRate = (text: string) => RATE.test(text);
export const namesCurrency = (text: string) => CURRENCY.test(text);
export const isSummary = (text: string) =>
  (SUMMARY.test(plain(text)) && text !== SHOE_SHOP) || (/^total /i.test(text) && isTitle(text));
export const namesColumns = (words: Word[]) =>
  words.filter((w) => COLUMN_WORD.test(w.text)).length * 4 >= words.length * 3 && !words.some((w) => /\d/.test(w.text));

export interface Cell {
  text: string;
  x: number;
  end: number;
}

export interface Columns {
  lines: Line[];
  cells: Cell[];
}

export function columnsFrom(line: Line, above: Columns | null): Columns {
  const last = above?.lines[above.lines.length - 1];
  const stacked = last?.page === line.page && line.y - last.y <= line.size * 1.8;
  const lines = stacked ? [...above!.lines, line] : [line];
  const cells: Cell[] = [];
  let cell: Cell | undefined;
  for (const word of lines.flatMap((l) => l.words)) {
    if (word.opensPiece) cell = cells.find((c) => word.x < c.end && word.end > c.x);
    if (cell) {
      cell.text = `${cell.text} ${word.text}`;
      cell.x = Math.min(cell.x, word.x);
      cell.end = Math.max(cell.end, word.end);
    } else cells.push((cell = { text: word.text, x: word.x, end: word.end }));
  }
  return { lines, cells };
}

export const headsATable = ({ lines }: Columns) => {
  const text = printed(lines.flatMap((l) => l.words));
  return /\b(?:date|trans)/i.test(text) && /\b(?:amount|credit|charge|debit|purchase|payment)/i.test(text);
};

export const splitsMoney = ({ cells }: Columns) =>
  cells.some((c) => isCreditColumn(c.text)) && cells.some((c) => isChargeColumn(c.text));

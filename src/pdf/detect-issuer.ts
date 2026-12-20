import { Issuer } from '@/types/enums';
import { printed } from './layout';
import { genericShape } from './parsers/generic';
import { linesOutsideRows } from './parsers/shared';
import type { PdfTextItem } from './types';

/** Names and web addresses that identify the sender. */
const SIGNATURES: ReadonlyArray<{ issuer: Issuer; sender: RegExp; card?: RegExp }> = [
  { issuer: Issuer.CHASE, sender: /jpmorgan chase|chase card services|chase\.com/i, card: /\bchase\b/i },
  { issuer: Issuer.AMEX, sender: /american express|americanexpress\.com/i },
  { issuer: Issuer.CITI, sender: /citibank|citicards|citi\.com/i, card: /\bciti\b/i },
  { issuer: Issuer.DISCOVER, sender: /discover\.com|discover bank/i, card: /\bdiscover\b/i },
  { issuer: Issuer.CAPITAL_ONE, sender: /capital one|capitalone\.com/i },
  { issuer: Issuer.BOA, sender: /bank of america|bankofamerica\.com/i },
  { issuer: Issuer.WELLS_FARGO, sender: /wells fargo|wellsfargo\.com/i },
];

const TOP_THIRD = 264;

function firstIn(text: string, kind: 'sender' | 'card'): Issuer | undefined {
  return SIGNATURES
    .map(({ issuer, [kind]: name }) => ({ issuer, at: name ? text.search(name) : -1 }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at)[0]?.issuer;
}

/** Identify the issuer from page-1 text outside transactions. */
export function detectIssuer(items: PdfTextItem[]): Issuer {
  const lines = linesOutsideRows(items, genericShape(items)).filter((l) => l.page === 1);
  const text = (from: typeof lines) => from.map((l) => printed(l.words)).join(' ');
  return firstIn(text(lines), 'sender') ?? firstIn(text(lines.filter((l) => l.y <= TOP_THIRD)), 'card') ?? Issuer.UNKNOWN;
}

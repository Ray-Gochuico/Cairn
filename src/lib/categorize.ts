import type { MerchantOverride, MerchantSeed } from '@/types/schema';

interface Mapping {
  merchantPattern: string;
  categoryId: number;
}

const asWords = (s: string): string =>
  ` ${s
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/(?<=[A-Z])(?=[0-9])|(?<=[0-9])(?=[A-Z])/g, ' ')
    .trim()} `;

const glued = (words: string): string => words.replace(/(?<=[A-Z0-9]) AND (?=[A-Z0-9])/g, 'AND');

const ampersand = (s: string): string =>
  s.toUpperCase().replace(/\s*&\s*/g, '&').replace(/\s+AND\s+/g, '&');

function splitNames(word: string, names: Set<string>): string | null {
  if (names.has(word)) return word;
  for (let i = word.length - 1; i > 0; i--) {
    const rest = names.has(word.slice(0, i)) ? splitNames(word.slice(i), names) : null;
    if (rest) return `${word.slice(0, i)} ${rest}`;
  }
  return null;
}

function seedMatches(merchantWords: string, pattern: string): boolean {
  const words = asWords(pattern);
  const letters = words.replace(/ /g, '').length;
  if (letters === 0) return false;
  const key = letters <= 5 ? words : words.slice(0, -1);
  if (merchantWords.includes(key)) return true;
  return words.includes(' AND ') && glued(merchantWords).includes(glued(key));
}

/**
 * Resolve a category id for a merchant. Per-household overrides win over the
 * shipped seed map; within each layer the **longest** matching pattern wins
 * (most specific). Seeds match as words. Returns null when
 * nothing matches — the UI then shows the row as uncategorized.
 */
export function categorize(
  merchant: string,
  overrides: MerchantOverride[],
  seeds: MerchantSeed[],
): number | null {
  const hay = merchant.toUpperCase();
  const hayAmpersand = ampersand(merchant);
  const names = new Set(seeds.map((s) => asWords(s.merchantPattern).trim()).filter((w) => w && !w.includes(' ')));
  const hayWords = asWords(merchant);
  const hayNames = hayWords.replace(/\S+/g, (w) => splitNames(w, names) ?? w);
  const bestMatch = (maps: Mapping[], matches: (pattern: string) => boolean): number | null => {
    let bestLen = -1;
    let bestId: number | null = null;
    for (const m of maps) {
      const len = m.merchantPattern.toUpperCase().length;
      if (len > bestLen && matches(m.merchantPattern)) {
        bestLen = len;
        bestId = m.categoryId;
      }
    }
    return bestId;
  };
  return (
    bestMatch(overrides, (p) => hay.includes(p.toUpperCase()) || hayAmpersand.includes(ampersand(p))) ??
    bestMatch(seeds, (p) => seedMatches(hayWords, p) || seedMatches(hayNames, p))
  );
}

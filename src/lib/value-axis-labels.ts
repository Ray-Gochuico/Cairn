import { formatCompactCurrency, TRUE_MINUS } from '@/lib/format';

interface Unit {
  readonly size: number;
  readonly suffix: string;
  readonly decimals: number;
}

const UNITS: readonly Unit[] = [
  { size: 1_000_000, suffix: 'M', decimals: 1 },
  { size: 1_000, suffix: 'k', decimals: 1 },
  { size: 1, suffix: '', decimals: 0 },
];

const MOST_MORE_DIGITS = 6;

function unitOf(value: number): Unit {
  const abs = Math.abs(value);
  return UNITS.find((unit) => abs >= unit.size) ?? UNITS[UNITS.length - 1];
}

function baseDecimals(value: number): number {
  const unit = unitOf(value);
  return unit.decimals === 0 || Number.isInteger(Math.abs(value) / unit.size) ? 0 : unit.decimals;
}

function shownAmount(value: number, decimals: number): number {
  const unit = unitOf(value);
  const amount = Number((Math.abs(value) / unit.size).toFixed(decimals)) * unit.size;
  return value < 0 ? -amount : amount;
}

function withDigits(value: number, decimals: number): string {
  const unit = unitOf(value);
  const sign = value < 0 ? TRUE_MINUS : '';
  return `${sign}$${(Math.abs(value) / unit.size).toFixed(decimals)}${unit.suffix}`;
}

export function valueAxisLabels(values: readonly number[]): string[] {
  const more = new Map<string, number>();
  const decimalsOf = (value: number): number => {
    const extra = more.get(unitOf(value).suffix);
    return extra === undefined ? baseDecimals(value) : unitOf(value).decimals + extra;
  };
  for (;;) {
    const firstAt = new Map<number, number>();
    const clashing = new Set<string>();
    values.forEach((value, i) => {
      const amount = shownAmount(value, decimalsOf(value)) || 0;
      const j = firstAt.get(amount);
      if (j === undefined) firstAt.set(amount, i);
      else if (values[j] !== value) {
        clashing.add(unitOf(value).suffix);
        clashing.add(unitOf(values[j]).suffix);
      }
    });
    const stuck = [...clashing].some((suffix) => (more.get(suffix) ?? 0) >= MOST_MORE_DIGITS);
    if (clashing.size === 0 || stuck) break;
    for (const suffix of clashing) more.set(suffix, (more.get(suffix) ?? 0) + 1);
  }
  return values.map((value) =>
    more.has(unitOf(value).suffix) ? withDigits(value, decimalsOf(value)) : formatCompactCurrency(value),
  );
}

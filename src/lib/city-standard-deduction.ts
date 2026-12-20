import type { TaxRule } from '@/types/schema';

const CITIES_ON_THE_STATE_DEDUCTION: ReadonlySet<string> = new Set(['NY_NYC', 'NY_YONKERS']);

export function cityStandardDeduction(
  city: Pick<TaxRule, 'jurisdictionCode' | 'standardDeduction'> | null | undefined,
  state: Pick<TaxRule, 'standardDeduction'> | null | undefined,
): number {
  if (!city) return 0;
  return CITIES_ON_THE_STATE_DEDUCTION.has(city.jurisdictionCode) ? state?.standardDeduction ?? 0 : city.standardDeduction;
}

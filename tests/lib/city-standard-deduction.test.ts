import { beforeAll, describe, expect, it } from 'vitest';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { TaxRulesRepo } from '@/domain/tax-rules';
import { cityStandardDeduction } from '@/lib/city-standard-deduction';
import { FilingStatus } from '@/types/enums';
import type { TaxRule } from '@/types/schema';

let rules: TaxRule[];

beforeAll(async () => {
  const db = new SqliteAdapter(':memory:');
  await runMigrations(db, await loadAllMigrations());
  rules = await new TaxRulesRepo(db).listForYear(2026);
  await db.close();
});

const row = (jurisdictionType: TaxRule['jurisdictionType'], jurisdictionCode: string, filingStatus: FilingStatus) =>
  rules.find((r) => r.jurisdictionType === jurisdictionType && r.jurisdictionCode === jurisdictionCode && r.filingStatus === filingStatus);

describe('cityStandardDeduction: the one place that says which standard deduction a city\'s tax takes (v1.8.0 app-r18 N6, C020)', () => {
  it.each(Object.values(FilingStatus))('New York City and Yonkers take the New York state row\'s deduction (%s)', (filingStatus) => {
    const state = row('STATE', 'NY', filingStatus)!;
    expect(cityStandardDeduction(row('CITY', 'NY_NYC', filingStatus), state)).toBe(state.standardDeduction);
    expect(cityStandardDeduction(row('CITY', 'NY_YONKERS', filingStatus), state)).toBe(state.standardDeduction);
  });

  it('the 2026 seed gives New York City $8,000 filing single and $16,050 married filing jointly', () => {
    expect(cityStandardDeduction(row('CITY', 'NY_NYC', FilingStatus.SINGLE), row('STATE', 'NY', FilingStatus.SINGLE))).toBe(8000);
    expect(cityStandardDeduction(row('CITY', 'NY_NYC', FilingStatus.MFJ), row('STATE', 'NY', FilingStatus.MFJ))).toBe(16050);
  });

  it('every other seeded city takes its own row\'s deduction, whatever its state\'s is', () => {
    const others = rules.filter((r) => r.jurisdictionType === 'CITY' && r.jurisdictionCode !== 'NY_NYC' && r.jurisdictionCode !== 'NY_YONKERS');
    expect(others.length).toBe(1016);
    for (const city of others) {
      const state = row('STATE', city.jurisdictionCode.split('_')[0], city.filingStatus);
      expect(cityStandardDeduction(city, state)).toBe(city.standardDeduction);
    }
  });

  it('a city row with a deduction of its own keeps it', () => {
    expect(cityStandardDeduction({ jurisdictionCode: 'OH_COLUMBUS', standardDeduction: 1200 }, { standardDeduction: 2400 })).toBe(1200);
  });

  it('no city row, no deduction; New York City with no state row, none', () => {
    expect(cityStandardDeduction(null, row('STATE', 'NY', FilingStatus.SINGLE))).toBe(0);
    expect(cityStandardDeduction(undefined, row('STATE', 'NY', FilingStatus.SINGLE))).toBe(0);
    expect(cityStandardDeduction(row('CITY', 'NY_NYC', FilingStatus.SINGLE), null)).toBe(0);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { seedSampleProfile } from '@/domain/sample-profile/sample-profile';
import { HouseholdRepo } from '@/domain/household';
import { PersonsRepo } from '@/domain/persons';
import { TaxRulesRepo } from '@/domain/tax-rules';
import { captureRealState, type RealStateInputs } from '@/lib/scenarios/state-snapshot';
import { computeTotalTax } from '@/lib/tax';
import { aggregateHouseholdPretax } from '@/lib/calculators/supplemental-wage';
import { FilingStatus } from '@/types/enums';
import type { Household, Person, TaxRule } from '@/types/schema';

let rules: TaxRule[];
let sampleHousehold: Household;
let samplePersons: Person[];

beforeAll(async () => {
  const db = new SqliteAdapter(':memory:');
  setDatabase(db);
  await runMigrations(db, await loadAllMigrations());
  await seedSampleProfile(db, { todayISO: '2026-12-11' });
  rules = await new TaxRulesRepo(db).listForYear(2026);
  sampleHousehold = (await new HouseholdRepo(db).get())!;
  samplePersons = await new PersonsRepo(db).list();
});

function snapshot(household: Partial<Household>, persons: Person[] = samplePersons) {
  return captureRealState({
    accounts: [], holdings: [], loans: [], loanPayments: [], transactions: [],
    household: { ...sampleHousehold, ...household },
    persons,
    appSettings: { defaultInflation: 0.025 },
    startISO: '2026-12-01',
    taxRules: rules,
  } as RealStateInputs);
}

const NO_PRETAX = { pretax401k: 0, pretaxHealth: 0, pretaxDcfsa: 0, pretaxHsa: 0 };

function taxOnSingle100k(household: Partial<Household>) {
  const s = snapshot({ ...household, filingStatus: FilingStatus.SINGLE });
  return {
    deduction: s.taxBrackets.standardDeduction,
    tax: computeTotalTax({
      gross: 100_000,
      filingStatus: 'SINGLE',
      federalBrackets: s.taxBrackets.federal,
      stateBrackets: s.taxBrackets.state,
      cityBrackets: s.taxBrackets.city,
      standardDeduction: s.taxBrackets.standardDeduction,
      pretax: NO_PRETAX,
    }),
  };
}

describe('the projection\'s tax snapshot gives New York City and Yonkers the New York state standard deduction (v1.8.0 app-r18 N6, C020)', () => {
  it('single, $100,000, no pretax, 2026 seed: New York City tax is worked on $92,000, $3,441.09, not on $100,000 ($3,751.17)', () => {
    const { deduction, tax } = taxOnSingle100k({ state: 'NY', city: 'NY_NYC' });
    expect(deduction).toEqual({ federal: 16100, state: 8000, city: 8000 });
    const onNinetyTwoThousand = 12_000 * 0.03078 + 13_000 * 0.03762 + 25_000 * 0.03819 + 42_000 * 0.03876;
    expect(onNinetyTwoThousand).toBeCloseTo(3441.09, 2);
    expect(tax.city).toBeCloseTo(onNinetyTwoThousand, 6);
  });

  it('Yonkers: the city tax is 16.75% of the New York tax, $814.01 of $4,859.75', () => {
    const { deduction, tax } = taxOnSingle100k({ state: 'NY', city: 'NY_YONKERS' });
    expect(deduction.city).toBe(8000);
    expect(tax.state).toBeCloseTo(4859.75, 6);
    expect(tax.city).toBeCloseTo(tax.state * 0.1675, 6);
    expect(tax.city).toBeCloseTo(814.01, 2);
  });

  it('Columbus, Ohio keeps its own deduction (none): 2.5% of $100,000 is $2,500.00', () => {
    const { deduction, tax } = taxOnSingle100k({ state: 'OH', city: 'OH_COLUMBUS' });
    expect(deduction.city).toBe(0);
    expect(tax.city).toBeCloseTo(2500, 6);
  });

  it('no city: no city deduction and no city tax', () => {
    const { deduction, tax } = taxOnSingle100k({ state: 'NY', city: null });
    expect(deduction.city).toBe(0);
    expect(tax.city).toBe(0);
  });

  it('the sample household moved to New York City: $10,602.91 a year of city tax, $883.58 a month, $622.10 a year less than with no deduction', () => {
    const s = snapshot({ state: 'NY', city: 'NY_NYC' });
    expect(s.taxBrackets.standardDeduction.city).toBe(16050);
    const { totalSalary, pretax } = aggregateHouseholdPretax(samplePersons, {
      filingStatus: sampleHousehold.filingStatus,
      personCount: samplePersons.length,
      dependentCount: 0,
    });
    const cityTax = (city: number) =>
      computeTotalTax({
        gross: totalSalary,
        perPersonGross: samplePersons.map((p) => p.annualSalaryPretax),
        filingStatus: 'MFJ',
        federalBrackets: s.taxBrackets.federal,
        stateBrackets: s.taxBrackets.state,
        cityBrackets: s.taxBrackets.city,
        standardDeduction: { ...s.taxBrackets.standardDeduction, city },
        pretax,
      }).city;
    expect(cityTax(s.taxBrackets.standardDeduction.city)).toBeCloseTo(10602.91, 2);
    expect(cityTax(s.taxBrackets.standardDeduction.city) / 12).toBeCloseTo(883.58, 2);
    expect(cityTax(0) - cityTax(s.taxBrackets.standardDeduction.city)).toBeCloseTo(622.1, 2);
  });
});

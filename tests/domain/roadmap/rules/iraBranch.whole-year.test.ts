import { describe, it, expect } from 'vitest';
import {
  computeMagi,
  evaluateIraBand,
  evaluateBackdoorRoth,
  evaluateRothIra,
} from '@/domain/roadmap/rules/iraBranch';
import type { RoadmapContext } from '@/types/roadmap';
import type { Account, Contribution, Dependent, Person } from '@/types/schema';
import { AccountType, ContributionSource, FilingStatus } from '@/types/enums';
import { makeAccount, makeDependent, makeHousehold, makePerson } from '../../../factories';

const k401 = (id: number, ownerPersonId: number | null): Account =>
  makeAccount({ id, ownerPersonId, type: AccountType.ACCOUNT_401K });

let nextId = 1;
const paid = (
  accountId: number,
  personId: number | null,
  amount: number,
  date: string,
  source: Contribution['source'] = ContributionSource.PAYCHECK,
): Contribution => ({ id: nextId++, accountId, personId, amount, date, source });

function ctxOn(
  today: Date,
  opts: {
    filingStatus?: FilingStatus;
    persons: Person[];
    accounts?: Account[];
    contributions?: Contribution[];
    dependents?: Dependent[];
  },
): RoadmapContext {
  return {
    household: makeHousehold({ filingStatus: opts.filingStatus ?? FilingStatus.SINGLE }),
    persons: opts.persons,
    accounts: opts.accounts ?? [],
    loans: [],
    contributions: opts.contributions ?? [],
    snapshots: [],
    transactions: [],
    overrides: new Map(),
    thresholds: { low: 5, high: 8 },
    taxYear: 2026,
    today,
    ...(opts.dependents ? { dependents: opts.dependents } : {}),
  } as RoadmapContext;
}

const JAN_2 = new Date(2026, 0, 2, 9);
const DEC_30 = new Date(2026, 11, 30, 9);

describe('Roadmap MAGI is the household figure for the whole tax year (C061)', () => {
  it('a January household whose elections put it in the direct-Roth band is not sent to the backdoor', () => {
    const avery = makePerson({ id: 1, annualSalaryPretax: 130_000, pretax401kPct: 0.08, healthInsuranceMonthlyPremium: 400 });
    const jordan = makePerson({ id: 2, annualSalaryPretax: 125_000, pretax401kPct: 0.08, hsaEligible: true, hsaMonthlyContribution: 300 });
    const ctx = ctxOn(JAN_2, { filingStatus: FilingStatus.MFJ, persons: [avery, jordan] });
    // 255,000 − (10,400 + 10,000) 401(k) − 4,800 health − 3,600 HSA
    expect(computeMagi(ctx)).toBe(226_200);
    expect(evaluateIraBand(ctx).evidence).toBe('MAGI $226,200 is in the direct-Roth band.');
    expect(evaluateBackdoorRoth(ctx)).toMatchObject({
      status: 'skipped',
      evidence: 'MAGI $226,200 below $242,000 — direct Roth still allowed.',
    });
    expect(evaluateRothIra(ctx)).toMatchObject({
      status: 'active',
      evidence: 'MAGI $226,200 in direct-Roth band ($129,000–$242,000).',
    });
  });

  it('is the same on January 2 and December 30 for the same facts', () => {
    const p = makePerson({ id: 1, annualSalaryPretax: 200_000, pretax401kPct: 0.1 });
    const accounts = [k401(7, 1)];
    const byDec30 = Array.from({ length: 26 }, (_, i) =>
      paid(7, 1, 20_000 / 26, `2026-${String(Math.floor(i / 2.2) + 1).padStart(2, '0')}-15`),
    );
    const jan = computeMagi(ctxOn(JAN_2, { persons: [p], accounts, contributions: [] }));
    const dec = computeMagi(ctxOn(DEC_30, { persons: [p], accounts, contributions: byDec30 }));
    expect(jan).toBe(180_000);
    expect(dec).toBeCloseTo(180_000, 6);
  });

  it('adds the expected bonus and commission on file (both are yearly totals)', () => {
    const p = makePerson({
      id: 1,
      annualSalaryPretax: 140_000,
      expectedBonus: 8_000,
      expectedBonusFrequency: 'QUARTERLY',
      expectedCommission: 6_000,
      expectedCommissionFrequency: 'MONTHLY',
    });
    const ctx = ctxOn(JAN_2, { persons: [p] });
    expect(computeMagi(ctx)).toBe(154_000);
    expect(evaluateIraBand(ctx).evidence).toBe(
      'MAGI $154,000 is above the Roth phase-out start ($153,000). Backdoor Roth applies.',
    );
  });

  it('takes the elected 401(k) when less has been recorded so far this year', () => {
    const p = makePerson({ id: 1, annualSalaryPretax: 200_000, pretax401kPct: 0.1 });
    const ctx = ctxOn(new Date(2026, 2, 20, 9), {
      persons: [p],
      accounts: [k401(7, 1)],
      contributions: [paid(7, 1, 2_500, '2026-01-31'), paid(7, 1, 2_500, '2026-02-28')],
    });
    expect(computeMagi(ctx)).toBe(180_000);
  });

  it('takes what is recorded for the year when it is more than the election, within the limit', () => {
    const p = makePerson({ id: 1, annualSalaryPretax: 200_000, pretax401kPct: 0.1 });
    const under = ctxOn(DEC_30, { persons: [p], accounts: [k401(7, 1)], contributions: [paid(7, 1, 23_000, '2026-11-30')] });
    const over = ctxOn(DEC_30, { persons: [p], accounts: [k401(7, 1)], contributions: [paid(7, 1, 30_000, '2026-11-30')] });
    expect(computeMagi(under)).toBe(177_000);
    expect(computeMagi(over)).toBe(175_500);
  });

  it('holds an election above the 401(k) limit to the limit', () => {
    const p = makePerson({ id: 1, annualSalaryPretax: 200_000, pretax401kPct: 0.2 });
    expect(computeMagi(ctxOn(JAN_2, { persons: [p] }))).toBe(175_500);
  });

  it('a rollover into the 401(k) does not lower it', () => {
    const p = makePerson({ id: 1, annualSalaryPretax: 200_000, pretax401kPct: 0.1 });
    const ctx = ctxOn(new Date(2026, 5, 1, 9), {
      persons: [p],
      accounts: [k401(7, 1)],
      contributions: [paid(7, 1, 50_000, '2026-04-10', ContributionSource.ROLLOVER)],
    });
    expect(computeMagi(ctx)).toBe(180_000);
  });

  it('weighs each person’s 401(k) on its own', () => {
    const a = makePerson({ id: 1, annualSalaryPretax: 150_000, pretax401kPct: 0.05 });
    const b = makePerson({ id: 2, annualSalaryPretax: 100_000, pretax401kPct: 0.05 });
    const ctx = ctxOn(DEC_30, {
      filingStatus: FilingStatus.MFJ,
      persons: [a, b],
      accounts: [k401(7, 1), k401(8, 2)],
      contributions: [paid(7, 1, 24_000, '2026-10-31')],
    });
    // a: max(7,500 elected, 24,000 recorded) = 24,000; b: 5,000 elected
    expect(computeMagi(ctx)).toBe(250_000 - 24_000 - 5_000);
  });

  it('takes out dependent-care FSA and HSA within their household caps, as the paycheck cards do', () => {
    const p = makePerson({
      id: 1,
      annualSalaryPretax: 150_000,
      dependentCareFsaMonthly: 1_000,
      hsaEligible: true,
      hsaMonthlyContribution: 800,
    });
    const ctx = ctxOn(JAN_2, { filingStatus: FilingStatus.HOH, persons: [p], dependents: [makeDependent({ id: 1 })] });
    // DCFSA 12,000 held to 7,500; HSA 9,600 held to the family 8,750 (a dependent makes it family)
    expect(computeMagi(ctx)).toBe(150_000 - 7_500 - 8_750);
  });
});

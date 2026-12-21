import { describe, expect, it } from 'vitest';
import { projectGoals } from '@/lib/goal-projection';
import { computeGoalProgress } from '@/lib/goal-progress';
import { AccountType, GoalType, SnapshotSource } from '@/types/enums';
import type { Account, AccountSnapshot, AppSettings, Contribution, Goal } from '@/types/schema';
import { makeAccount, makeHousehold } from '../factories';

const TODAY = new Date('2026-12-20T12:00:00Z');
const household = makeHousehold({
  growthScenarios: [
    { label: 'Conservative', rate: 0.04 },
    { label: 'Moderate', rate: 0.06 },
    { label: 'Optimistic', rate: 0.08 },
  ],
});
const withDefault = (defaultCashApy: number | null) => ({ id: 1, defaultCashApy }) as AppSettings;

const account = (id: number, type: string, apyRate: number | null = null): Account =>
  makeAccount({ id, name: `Account ${id}`, type: type as Account['type'], apyRate });
const snap = (accountId: number, snapshotDate: string, totalValue: number): AccountSnapshot => ({
  accountId,
  snapshotDate,
  totalValue,
  source: SnapshotSource.MANUAL,
});
const goal = (over: Partial<Goal>): Goal => ({
  id: 1,
  householdId: 1,
  forPersonId: null,
  name: 'Goal',
  type: GoalType.GENERIC,
  targetAmount: 36_000,
  targetDate: '2027-12-01',
  linkedAccountIds: [],
  ...over,
});

function project(opts: {
  goal: Goal;
  accounts?: Account[];
  snapshots?: AccountSnapshot[];
  contributions?: Contribution[];
  settings?: AppSettings | null;
}) {
  return projectGoals({
    goals: [opts.goal],
    accounts: opts.accounts ?? [],
    snapshots: opts.snapshots ?? [],
    contributions: opts.contributions ?? [],
    household,
    settings: opts.settings ?? null,
    today: TODAY,
  })[0];
}

const SAVINGS = AccountType.ACCOUNT_SAVINGS;
const CHECKING = AccountType.ACCOUNT_CASH;
const BROKERAGE = AccountType.ACCOUNT_BROKERAGE;

describe('GOALS-RATE (Q06 / C025): projectGoals gives each goal the rate of the accounts it links', () => {
  const sampleShaped = (savingsApy: number | null, checkingApy: number | null, settings: AppSettings | null) =>
    project({
      goal: goal({ type: GoalType.EMERGENCY_FUND, linkedAccountIds: [5, 6] }),
      accounts: [account(5, SAVINGS, savingsApy), account(6, CHECKING, checkingApy)],
      snapshots: [snap(5, '2026-12-20', 22_000), snap(6, '2026-12-20', 8_000)],
      settings,
    });

  it('R2/R7: savings $22,000 + checking $8,000 with no APY and no Settings default grow at 0%: $36,000 in 12 months needs (36,000 - 30,000) / 12 = $500, projects $30,000, Off track, cash basis (on main: $336 and $31,850 at 6%)', () => {
    const p = sampleShaped(null, null, withDefault(null));
    expect(p.currentSaved).toBe(30_000);
    expect(p.monthsUntilTarget).toBe(12);
    expect(p.monthlyNeededWithGrowth).toBe(500);
    expect(p.projectedAtTarget).toBe(30_000);
    expect(p.onTrack).toBe(false);
    expect(p.rate).toEqual({ basis: 'cash', annual: 0 });
  });

  it('R2: each account\'s own APY, 4% on both: 30,000 x (1 + 0.04/12)^12 = 31,222.25, so $390.90 a month closes the $4,777.75 gap (at rate / 12; Q46 re-pins)', () => {
    const p = sampleShaped(0.04, 0.04, withDefault(null));
    expect(p.monthlyNeededWithGrowth).toBeCloseTo(390.9, 2);
    expect(p.projectedAtTarget).toBeCloseTo(31_222.25, 2);
    expect(p.rate?.basis).toBe('cash');
    expect(p.rate?.annual).toBeCloseTo(0.04, 12);
  });

  it('R2: a blank APY takes the Settings default cash APY, 4%: the same $390.90 (at rate / 12; Q46 re-pins)', () => {
    const p = sampleShaped(null, null, withDefault(0.04));
    expect(p.monthlyNeededWithGrowth).toBeCloseTo(390.9, 2);
    expect(p.rate?.annual).toBeCloseTo(0.04, 12);
  });

  it('R2: an APY typed as 0 is 0, never the Settings default: both at 0% beside a 4% default need $500', () => {
    const p = sampleShaped(0, 0, withDefault(0.04));
    expect(p.monthlyNeededWithGrowth).toBe(500);
    expect(p.rate).toEqual({ basis: 'cash', annual: 0 });
  });

  it('R2: with Settings not loaded (null) a blank APY reads 0%', () => {
    const p = sampleShaped(null, null, null);
    expect(p.rate).toEqual({ basis: 'cash', annual: 0 });
  });

  it('R3: Goal Buffer, savings $12,000 at 4% + checking $3,000 at the 3% default, blends by balance to 570 / 15,000 = 3.8%: $20,000 in 12 months needs $361.96 (at rate / 12; Q46 re-pins)', () => {
    const p = project({
      goal: goal({ targetAmount: 20_000, targetDate: '2027-12-01', linkedAccountIds: [1, 2] }),
      accounts: [account(1, SAVINGS, 0.04), account(2, CHECKING)],
      snapshots: [snap(1, '2026-12-01', 12_000), snap(2, '2026-12-01', 3_000)],
      settings: withDefault(0.03),
    });
    expect(p.monthlyNeededWithGrowth).toBeCloseTo(361.96, 2);
    expect(p.projectedAtTarget).toBeCloseTo(15_580.03, 2);
    expect(p.rate?.basis).toBe('cash');
    expect(p.rate?.annual).toBeCloseTo(0.038, 12);
  });

  it('R3/R6: Goal House, savings $12,000 at 4% + brokerage $5,000 at Moderate 6%, blends to 780 / 17,000 = 4.588%, mixed: $30,000 in 24 months needs $453.23 (at rate / 12; Q46 re-pins)', () => {
    const p = project({
      goal: goal({ targetAmount: 30_000, targetDate: '2028-12-01', linkedAccountIds: [1, 3] }),
      accounts: [account(1, SAVINGS, 0.04), account(3, BROKERAGE)],
      snapshots: [snap(1, '2026-12-01', 12_000), snap(3, '2026-12-01', 5_000)],
      settings: withDefault(0.03),
    });
    expect(p.monthsUntilTarget).toBe(24);
    expect(p.monthlyNeededWithGrowth).toBeCloseTo(453.23, 2);
    expect(p.rate?.basis).toBe('mixed');
    expect(p.rate?.annual).toBeCloseTo(780 / 17_000, 12);
  });

  it('R4: a new $12,000 goal in 24 months on an empty savings account (no snapshot) at 4.5%: the weights add up to 0, so the plain average 4.5%, cash basis, $478.77 a month; never 0% ($500) and never Moderate ($471.85) (at rate / 12; Q46 re-pins)', () => {
    const p = project({
      goal: goal({ targetAmount: 12_000, targetDate: '2028-12-01', linkedAccountIds: [1] }),
      accounts: [account(1, SAVINGS, 0.045)],
      settings: withDefault(null),
    });
    expect(p.currentSaved).toBe(0);
    expect(p.monthlyNeededWithGrowth).toBeCloseTo(478.77, 2);
    expect(p.rate).toEqual({ basis: 'cash', annual: 0.045 });
  });

  it('R4: only zero and negative balances, checking -$500 (0%) and savings $0 at 4%: the plain average 2%; Saved stays -$500', () => {
    const p = project({
      goal: goal({ targetAmount: 12_000, targetDate: '2028-12-01', linkedAccountIds: [1, 2] }),
      accounts: [account(1, CHECKING), account(2, SAVINGS, 0.04)],
      snapshots: [snap(1, '2026-12-01', -500), snap(2, '2026-12-01', 0)],
      settings: withDefault(null),
    });
    expect(p.rate?.basis).toBe('cash');
    expect(p.rate?.annual).toBeCloseTo(0.02, 12);
    expect(p.currentSaved).toBe(-500);
  });

  it('R3/R6: a mixed goal whose brokerage holds $0 takes the cash rate (4%) and stays mixed; the reverse takes Moderate (6%)', () => {
    const run = (savings: number, brokerage: number) =>
      project({
        goal: goal({ linkedAccountIds: [1, 2] }),
        accounts: [account(1, SAVINGS, 0.04), account(2, BROKERAGE)],
        snapshots: [snap(1, '2026-12-01', savings), snap(2, '2026-12-01', brokerage)],
      });
    expect(run(10_000, 0).rate).toEqual({ basis: 'mixed', annual: 0.04 });
    expect(run(0, 10_000).rate).toEqual({ basis: 'mixed', annual: 0.06 });
  });

  it('R3: overdrawn checking (-$500) beside a $10,000 brokerage weighs 0: rate 6%, mixed, Saved $9,500', () => {
    const p = project({
      goal: goal({ linkedAccountIds: [1, 2] }),
      accounts: [account(1, CHECKING), account(2, BROKERAGE)],
      snapshots: [snap(1, '2026-12-01', -500), snap(2, '2026-12-01', 10_000)],
    });
    expect(p.rate).toEqual({ basis: 'mixed', annual: 0.06 });
    expect(p.currentSaved).toBe(9_500);
  });

  it('R5: no linked account, or ids that match no account, keep the Moderate rate (scenario basis); an unknown id beside a savings account is left out of the rate but not out of Saved', () => {
    expect(project({ goal: goal({ type: GoalType.EMERGENCY_FUND, linkedAccountIds: [] }) }).rate)
      .toEqual({ basis: 'scenario', annual: 0.06 });
    expect(project({ goal: goal({ linkedAccountIds: [99] }), snapshots: [snap(99, '2026-12-01', 1_000)] }).rate)
      .toEqual({ basis: 'scenario', annual: 0.06 });
    const mixedIds = project({
      goal: goal({ linkedAccountIds: [1, 99] }),
      accounts: [account(1, SAVINGS)],
      snapshots: [snap(1, '2026-12-01', 10_000), snap(99, '2026-12-01', 1_000)],
    });
    expect(mixedIds.rate).toEqual({ basis: 'cash', annual: 0 });
    expect(mixedIds.currentSaved).toBe(11_000);
  });

  it('R2/R10: brokerage, HSA, 529, crypto, 401(k), Roth 401(k), Roth IRA and traditional IRA goals grow at exactly the Moderate rate, scenario basis, every figure equal to computeGoalProgress at that rate', () => {
    for (const type of [
      AccountType.ACCOUNT_BROKERAGE,
      AccountType.ACCOUNT_HSA,
      AccountType.ACCOUNT_529,
      AccountType.ACCOUNT_CRYPTO,
      AccountType.ACCOUNT_401K,
      AccountType.ACCOUNT_ROTH_401K,
      AccountType.ACCOUNT_ROTH_IRA,
      AccountType.ACCOUNT_TRAD_IRA,
    ]) {
      const p = project({
        goal: goal({ linkedAccountIds: [1, 2] }),
        accounts: [account(1, type), account(2, BROKERAGE)],
        snapshots: [snap(1, '2026-12-01', 21_000), snap(2, '2026-12-01', 13_000)],
        settings: withDefault(0.04),
      });
      expect(p.rate).toEqual({ basis: 'scenario', annual: 0.06 });
      const { goal: _g, recentMonthlyContribution: _r, rate: _rate, ...figures } = p;
      expect(figures).toEqual(
        computeGoalProgress({
          targetAmount: 36_000,
          targetDate: '2027-12-01',
          currentSaved: 34_000,
          recentMonthlyContribution: 0,
          annualGrowthRate: 0.06,
          today: TODAY,
        }),
      );
    }
  });

  it('R6: the basis goes by account type, not weight: cash when every known account is cash or savings, scenario when none is, mixed otherwise', () => {
    const basis = (types: string[]) =>
      project({
        goal: goal({ linkedAccountIds: types.map((_, i) => i + 1) }),
        accounts: types.map((t, i) => account(i + 1, t)),
        snapshots: types.map((_, i) => snap(i + 1, '2026-12-01', i === 0 ? 1 : 100_000)),
      }).rate?.basis;
    expect(basis([SAVINGS, CHECKING])).toBe('cash');
    expect(basis([BROKERAGE, AccountType.ACCOUNT_HSA])).toBe('scenario');
    expect(basis([SAVINGS, BROKERAGE])).toBe('mixed');
    expect(basis([BROKERAGE, CHECKING])).toBe('mixed');
  });

  it('R2: the Moderate rate is the household\'s Moderate entry (7% here), not a fixed 6%', () => {
    const p = projectGoals({
      goals: [goal({ linkedAccountIds: [1] })],
      accounts: [account(1, BROKERAGE)],
      snapshots: [snap(1, '2026-12-01', 1_000)],
      contributions: [],
      household: makeHousehold({ growthScenarios: [{ label: 'Moderate', rate: 0.07 }] }),
      settings: null,
      today: TODAY,
    })[0];
    expect(p.rate).toEqual({ basis: 'scenario', annual: 0.07 });
  });

  it('R7: FALSE ON TRACK: checking only, $34,000 toward $36,000 in 12 months, no deposits, at 0%: Projected $34,000, Off track, $166.67 needed (on main: 34,000 x 1.0616778 = $36,097.05, On track, $0)', () => {
    const p = project({
      goal: goal({ linkedAccountIds: [1] }),
      accounts: [account(1, CHECKING)],
      snapshots: [snap(1, '2026-12-01', 34_000)],
    });
    expect(p.projectedAtTarget).toBe(34_000);
    expect(p.onTrack).toBe(false);
    expect(p.monthlyNeededWithGrowth).toBeCloseTo(166.67, 2);
    expect(p.rate).toEqual({ basis: 'cash', annual: 0 });
  });

  it('R8: a cash goal due this month or last month has 0 months, no finite monthly need, Projected = Saved, Off track; a funded cash goal is On track', () => {
    for (const targetDate of ['2026-12-01', '2026-11-01']) {
      const p = project({
        goal: goal({ targetDate, linkedAccountIds: [1] }),
        accounts: [account(1, SAVINGS, 0.04)],
        snapshots: [snap(1, '2026-12-01', 30_000)],
      });
      expect(p.monthsUntilTarget).toBe(0);
      expect(p.monthlyNeededWithGrowth).toBe(Infinity);
      expect(p.projectedAtTarget).toBe(30_000);
      expect(p.onTrack).toBe(false);
    }
    const funded = project({
      goal: goal({ targetDate: '2026-11-01', linkedAccountIds: [1] }),
      accounts: [account(1, SAVINGS, 0.04)],
      snapshots: [snap(1, '2026-12-01', 40_000)],
    });
    expect(funded.percentComplete).toBeGreaterThan(1);
    expect(funded.onTrack).toBe(true);
  });
});

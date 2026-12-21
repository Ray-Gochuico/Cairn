import { describe, expect, it } from 'vitest';
import { projectGoals } from '@/lib/goal-projection';
import { computeGoalProgress } from '@/lib/goal-progress';
import { AccountType, ContributionSource, GoalType, SnapshotSource } from '@/types/enums';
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
  today?: Date;
}) {
  return projectGoals({
    goals: [opts.goal],
    accounts: opts.accounts ?? [],
    snapshots: opts.snapshots ?? [],
    contributions: opts.contributions ?? [],
    household,
    settings: opts.settings ?? null,
    today: opts.today ?? TODAY,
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

describe('GOALS-PACE (Q06 / C025): a savings account with no contribution in the last 6 months takes its pace from its balance changes (today 2026-12-20, window start 2026-06-20)', () => {
  const contrib = (accountId: number, date: string, amount: number): Contribution => ({
    accountId,
    personId: null,
    date,
    amount,
    source: ContributionSource.MANUAL,
  });
  const monthly100 = ['2026-07-05', '2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].map((d) => contrib(3, d, 100));
  const rainyDay = [snap(1, '2026-06-01', 9_000), snap(1, '2026-12-01', 12_000)];
  const fiveHundreds = (accountId: number) =>
    ['2026-06-20', '2026-07-20', '2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20', '2026-12-20'].map((d, i) =>
      snap(accountId, d, 10_000 + 500 * i),
    );

  it('P3/P7/P8: the sample Emergency fund, Partner Savings $21,800 at the November close and $22,000 today with no APY: (22,000 - 21,800) / max(6, 1) = $33.33 from balance changes; Joint Checking 7,600 to 8,000 is not read; Projected 30,000 + 33.33 x 12 = $30,400, Off track; Monthly needed stays $500 (on main: $0 recent, $31,850)', () => {
    const p = project({
      goal: goal({ type: GoalType.EMERGENCY_FUND, linkedAccountIds: [5, 6] }),
      accounts: [account(5, SAVINGS), account(6, CHECKING)],
      snapshots: [snap(5, '2026-11-30', 21_800), snap(5, '2026-12-20', 22_000), snap(6, '2026-11-30', 7_600), snap(6, '2026-12-20', 8_000)],
    });
    expect(p.currentSaved).toBe(30_000);
    expect(p.recentMonthlyContribution).toBeCloseTo(200 / 6, 10);
    expect(p.projectedAtTarget).toBeCloseTo(30_400, 6);
    expect(p.onTrack).toBe(false);
    expect(p.monthlyNeededWithGrowth).toBe(500);
    expect(p.paceFromBalances).toBe('all');
  });

  it('P3: Rainy Day, savings at 4%, $9,000 on Jun 1 and $12,000 on Dec 1, no contributions: interest taken out, (12,000 - 9,000 x (1 + 0.04/12)^6) / 6 = 2,818.49 / 6 = $469.75 (at rate / 12; Q46 re-pins)', () => {
    const p = project({ goal: goal({ linkedAccountIds: [1] }), accounts: [account(1, SAVINGS, 0.04)], snapshots: rainyDay });
    expect(p.recentMonthlyContribution).toBeCloseTo(469.748886, 5);
    expect(p.paceFromBalances).toBe('all');
  });

  it('Goal Buffer (Rainy Day + checking $3,000 at the 3% default, $20,000 in 12 months, 3.8%): $469.75 from balance changes, Projected 15,580.03 + 5,736.22 = $21,316, On track (on main: $0, $15,925, Off track) (at rate / 12; Q46 re-pins)', () => {
    const p = project({
      goal: goal({ targetAmount: 20_000, linkedAccountIds: [1, 2] }),
      accounts: [account(1, SAVINGS, 0.04), account(2, CHECKING)],
      snapshots: [...rainyDay, snap(2, '2026-12-01', 3_000)],
      settings: withDefault(0.03),
    });
    expect(p.currentSaved).toBe(15_000);
    expect(p.recentMonthlyContribution).toBeCloseTo(469.748886, 5);
    expect(p.projectedAtTarget).toBeCloseTo(21_316.240931, 4);
    expect(p.onTrack).toBe(true);
    expect(p.paceFromBalances).toBe('all');
  });

  it('P2/P9: Goal House (Rainy Day + Index Fund with $100 logged on the 5th of each of the last 6 months, $30,000 in 24 months, 4.588%): 100 + 469.75 = $569.75, partly from balance changes, Projected 18,630.56 + 14,292.46 = $32,923, On track (on main: $100, $21,705, Off track) (at rate / 12; Q46 re-pins)', () => {
    const p = project({
      goal: goal({ targetAmount: 30_000, targetDate: '2028-12-01', linkedAccountIds: [1, 3] }),
      accounts: [account(1, SAVINGS, 0.04), account(3, BROKERAGE)],
      snapshots: [...rainyDay, snap(3, '2026-12-01', 5_000)],
      contributions: monthly100,
    });
    expect(p.recentMonthlyContribution).toBeCloseTo(569.748886, 5);
    expect(p.projectedAtTarget).toBeCloseTo(32_922.984868, 4);
    expect(p.onTrack).toBe(true);
    expect(p.paceFromBalances).toBe('part');
  });

  it('interest only: savings at 4% from $22,000 on the window-start day to $22,443.68 today with no deposit: 22,443.68 - 22,000 x 1.0201674 = -0.003, so $0, still labelled; Projected is Saved grown once, $23,358 (without the interest step it would read $74) (at rate / 12; Q46 re-pins)', () => {
    const p = project({
      goal: goal({ linkedAccountIds: [1] }),
      accounts: [account(1, SAVINGS, 0.04)],
      snapshots: [snap(1, '2026-06-20', 22_000), snap(1, '2026-12-20', 22_443.68)],
    });
    expect(p.recentMonthlyContribution).toBe(0);
    expect(p.paceFromBalances).toBe('all');
    expect(p.projectedAtTarget).toBeCloseTo(23_358.070152, 4);
  });

  it('P1/P5 withdrawal: Rainy Day $12,000 to $9,000 at 4% is (9,000 - 12,000 x 1.0201674) / 6 = -$540.33 a month; alone the pace floors to $0 and Projected is Saved\'s own growth; beside Index Fund\'s $100 the goal\'s pace is max(0, 100 - 540.33) = $0, partly from balance changes (at rate / 12; Q46 re-pins)', () => {
    const withdrawn = [snap(1, '2026-06-01', 12_000), snap(1, '2026-12-01', 9_000)];
    const alone = project({ goal: goal({ linkedAccountIds: [1] }), accounts: [account(1, SAVINGS, 0.04)], snapshots: withdrawn });
    expect(alone.recentMonthlyContribution).toBe(0);
    expect(alone.paceFromBalances).toBe('all');
    expect(alone.projectedAtTarget).toBe(
      computeGoalProgress({ targetAmount: 36_000, targetDate: '2027-12-01', currentSaved: 9_000, recentMonthlyContribution: 0, annualGrowthRate: 0.04, today: TODAY }).projectedAtTarget,
    );
    expect(alone.projectedAtTarget).toBeCloseTo(9_366.673886, 4);
    const beside = project({
      goal: goal({ linkedAccountIds: [1, 3] }),
      accounts: [account(1, SAVINGS, 0.04), account(3, BROKERAGE)],
      snapshots: [...withdrawn, snap(3, '2026-12-01', 5_000)],
      contributions: monthly100,
    });
    expect(beside.recentMonthlyContribution).toBe(0);
    expect(beside.paceFromBalances).toBe('part');
  });

  it('P5: $2,000 moved between two linked savings accounts (4% and 2%) by two balance updates leaves the pace where it was: $58.02 with or without the move (at rate / 12; Q46 re-pins)', () => {
    const run = (aToday: number, bToday: number) =>
      project({
        goal: goal({ linkedAccountIds: [1, 2] }),
        accounts: [account(1, SAVINGS, 0.04), account(2, SAVINGS, 0.02)],
        snapshots: [snap(1, '2026-06-01', 10_000), snap(1, '2026-12-20', aToday), snap(2, '2026-06-01', 5_000), snap(2, '2026-12-20', bToday)],
      });
    const before = run(10_600, 5_000);
    const after = run(8_600, 7_000);
    expect(before.currentSaved).toBe(15_600);
    expect(after.currentSaved).toBe(15_600);
    expect(before.recentMonthlyContribution).toBeCloseTo(58.019518, 5);
    expect(after.recentMonthlyContribution).toBeCloseTo(before.recentMonthlyContribution, 9);
  });

  it('P5: $2,000 moved from a linked savings account into a linked brokerage and logged there as a contribution: the pace does not rise by $333 (2,000 / 6 - 2,000 / 6 = $0)', () => {
    const p = project({
      goal: goal({ linkedAccountIds: [1, 3] }),
      accounts: [account(1, SAVINGS), account(3, BROKERAGE)],
      snapshots: [snap(1, '2026-06-01', 10_000), snap(1, '2026-12-20', 8_000), snap(3, '2026-12-20', 7_000)],
      contributions: [contrib(3, '2026-12-20', 2_000)],
    });
    expect(p.recentMonthlyContribution).toBeCloseTo(0, 9);
    expect(p.paceFromBalances).toBe('part');
  });

  it('P4: a savings account with a $0 contribution row in the window is counted one way only: its $3,000 rise is not read ($0, no label); the same $0 row the day before the window leaves the rise read (3,000 / 6 = $500, from balance changes)', () => {
    const run = (rowDate: string) =>
      project({
        goal: goal({ linkedAccountIds: [1] }),
        accounts: [account(1, SAVINGS)],
        snapshots: [snap(1, '2026-06-01', 10_000), snap(1, '2026-12-20', 13_000)],
        contributions: [contrib(1, rowDate, 0)],
      });
    const inWindow = run('2026-09-01');
    expect(inWindow.recentMonthlyContribution).toBe(0);
    expect(inWindow.paceFromBalances).toBeUndefined();
    const beforeWindow = run('2026-06-19');
    expect(beforeWindow.recentMonthlyContribution).toBe(500);
    expect(beforeWindow.paceFromBalances).toBe('all');
  });

  it('P6: a checking-only goal and a brokerage-only goal whose balances rose $3,000 read $0 with no label', () => {
    for (const type of [CHECKING, BROKERAGE]) {
      const p = project({
        goal: goal({ linkedAccountIds: [1] }),
        accounts: [account(1, type)],
        snapshots: [snap(1, '2026-06-01', 10_000), snap(1, '2026-12-20', 13_000)],
      });
      expect(p.recentMonthlyContribution).toBe(0);
      expect(p.paceFromBalances).toBeUndefined();
    }
  });

  it('P3: a savings balance last updated on the window-start day (stale End) reads $0 with no label; updated one day later it reads from the balance on or before the window start: (9,000 - 5,000) / max(6, 5) = $666.67', () => {
    const run = (endDate: string) =>
      project({
        goal: goal({ linkedAccountIds: [1] }),
        accounts: [account(1, SAVINGS)],
        snapshots: [snap(1, '2026-01-01', 5_000), snap(1, endDate, 9_000)],
      });
    const stale = run('2026-06-20');
    expect(stale.currentSaved).toBe(9_000);
    expect(stale.recentMonthlyContribution).toBe(0);
    expect(stale.paceFromBalances).toBeUndefined();
    const fresh = run('2026-06-21');
    expect(fresh.recentMonthlyContribution).toBeCloseTo(4_000 / 6, 10);
    expect(fresh.paceFromBalances).toBe('all');
  });

  it('P3/P7: one snapshot only, or none, reads $0 with no label; two snapshots on consecutive days read the small true figure over 6 (50 / 6 = $8.33), never a blow-up', () => {
    const one = project({ goal: goal({ linkedAccountIds: [1] }), accounts: [account(1, SAVINGS)], snapshots: [snap(1, '2026-12-01', 12_000)] });
    expect(one.recentMonthlyContribution).toBe(0);
    expect(one.paceFromBalances).toBeUndefined();
    const none = project({ goal: goal({ linkedAccountIds: [1] }), accounts: [account(1, SAVINGS)] });
    expect(none.currentSaved).toBe(0);
    expect(none.recentMonthlyContribution).toBe(0);
    expect(none.paceFromBalances).toBeUndefined();
    for (const [baseDate, endDate] of [['2026-12-19', '2026-12-20'], ['2026-11-30', '2026-12-01']]) {
      const two = project({
        goal: goal({ linkedAccountIds: [1] }),
        accounts: [account(1, SAVINGS)],
        snapshots: [snap(1, baseDate, 10_000), snap(1, endDate, 10_050)],
      });
      expect(two.recentMonthlyContribution).toBeCloseTo(50 / 6, 10);
      expect(two.paceFromBalances).toBe('all');
    }
  });

  it('P3: Base is the latest balance on or before the window start (Jun 15, k = 6: 3,000 / 6 = $500, not the Mar 1 balance), else the earliest one (Aug 1, k = 4: 3,000 / 6 = $500, not the Oct 1 balance)', () => {
    const latestBefore = project({
      goal: goal({ linkedAccountIds: [1] }),
      accounts: [account(1, SAVINGS)],
      snapshots: [snap(1, '2026-03-01', 8_000), snap(1, '2026-06-15', 9_000), snap(1, '2026-09-01', 10_000), snap(1, '2026-12-20', 12_000)],
    });
    expect(latestBefore.recentMonthlyContribution).toBe(500);
    const earliest = project({
      goal: goal({ linkedAccountIds: [1] }),
      accounts: [account(1, SAVINGS)],
      snapshots: [snap(1, '2026-10-01', 11_000), snap(1, '2026-08-01', 9_000), snap(1, '2026-12-20', 12_000)],
    });
    expect(earliest.recentMonthlyContribution).toBe(500);
  });

  it('P7: an older Base: $10,000 eight months ago and $12,400 today at 0% read 2,400 / max(6, 8) = $300, from balance changes', () => {
    const p = project({
      goal: goal({ linkedAccountIds: [1] }),
      accounts: [account(1, SAVINGS)],
      snapshots: [snap(1, '2026-04-20', 10_000), snap(1, '2026-12-20', 12_400)],
    });
    expect(p.recentMonthlyContribution).toBe(300);
    expect(p.paceFromBalances).toBe('all');
  });

  it('P7: three months of history at +$600 read 1,800 / 6 = $300 by both routes, balance updates and logged contributions, not $600', () => {
    const balances = (id: number) => [snap(id, '2026-09-20', 10_000), snap(id, '2026-10-20', 10_600), snap(id, '2026-11-20', 11_200), snap(id, '2026-12-20', 11_800)];
    const byBalance = project({ goal: goal({ linkedAccountIds: [1] }), accounts: [account(1, SAVINGS)], snapshots: balances(1) });
    const byContribution = project({
      goal: goal({ linkedAccountIds: [2] }),
      accounts: [account(2, SAVINGS)],
      snapshots: balances(2),
      contributions: ['2026-10-20', '2026-11-20', '2026-12-20'].map((d) => contrib(2, d, 600)),
    });
    expect(byBalance.recentMonthlyContribution).toBe(300);
    expect(byBalance.paceFromBalances).toBe('all');
    expect(byContribution.recentMonthlyContribution).toBe(300);
    expect(byContribution.paceFromBalances).toBeUndefined();
  });

  it('six monthly check-ins of +$500 on a savings account at 0% and the same $500 logged as six contributions on a twin read the same $500 pace, Projected 13,000 + 500 x 12 = $19,000 and On track toward $18,500; only the label differs (on main: $0, $13,802, Off track)', () => {
    const byCheckIns = project({
      goal: goal({ targetAmount: 18_500, linkedAccountIds: [1] }),
      accounts: [account(1, SAVINGS)],
      snapshots: fiveHundreds(1),
    });
    const byContributions = project({
      goal: goal({ targetAmount: 18_500, linkedAccountIds: [2] }),
      accounts: [account(2, SAVINGS)],
      snapshots: fiveHundreds(2),
      contributions: ['2026-07-20', '2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20', '2026-12-20'].map((d) => contrib(2, d, 500)),
    });
    expect(byCheckIns.recentMonthlyContribution).toBe(500);
    expect(byCheckIns.projectedAtTarget).toBe(19_000);
    expect(byCheckIns.onTrack).toBe(true);
    expect(byCheckIns.paceFromBalances).toBe('all');
    const { goal: _a, paceFromBalances: _b, ...checkInFigures } = byCheckIns;
    const { goal: _c, paceFromBalances: _d, ...contributionFigures } = byContributions;
    expect(contributionFigures).toEqual(checkInFigures);
    expect(byContributions.paceFromBalances).toBeUndefined();
  });

  it('Q64/C068: a savings balance dated next month is End, so Saved and the pace both read it and k counts to its month: (12,700 - 10,000) / 7 = $385.71; nothing throws', () => {
    const p = project({
      goal: goal({ linkedAccountIds: [1] }),
      accounts: [account(1, SAVINGS)],
      snapshots: [snap(1, '2026-06-01', 10_000), snap(1, '2026-12-01', 12_000), snap(1, '2027-01-15', 12_700)],
    });
    expect(p.currentSaved).toBe(12_700);
    expect(p.recentMonthlyContribution).toBeCloseTo(2_700 / 7, 10);
    expect(p.paceFromBalances).toBe('all');
  });

  it('P5 known limit: the sample household moves $2,000 from Joint Checking to Partner Savings by two balance updates on the seed day: Saved stays $30,000, the pace reads (24,000 - 21,800) / 6 = $366.67 and Projected 30,000 + 366.67 x 12 = $34,400, still Off track', () => {
    const p = project({
      goal: goal({ type: GoalType.EMERGENCY_FUND, linkedAccountIds: [5, 6] }),
      accounts: [account(5, SAVINGS), account(6, CHECKING)],
      snapshots: [snap(5, '2026-11-30', 21_800), snap(5, '2026-12-20', 24_000), snap(6, '2026-11-30', 7_600), snap(6, '2026-12-20', 6_000)],
    });
    expect(p.currentSaved).toBe(30_000);
    expect(p.recentMonthlyContribution).toBeCloseTo(2_200 / 6, 10);
    expect(p.projectedAtTarget).toBeCloseTo(34_400, 6);
    expect(p.onTrack).toBe(false);
  });

  it('the window start is minusMonths\'s: on Dec 31 it is Jun 30, so the Jun 30 balance is Base (3,000 / 6 = $500) and the Jul 1 balance is not (2,500 / 6)', () => {
    const p = project({
      goal: goal({ linkedAccountIds: [1] }),
      accounts: [account(1, SAVINGS)],
      snapshots: [snap(1, '2026-06-30', 9_000), snap(1, '2026-07-01', 9_500), snap(1, '2026-12-31', 12_000)],
      today: new Date('2026-12-31T12:00:00Z'),
    });
    expect(p.recentMonthlyContribution).toBe(500);
  });

  it('P10: a derived pace leaves a funded goal, a target this month and percent complete as they were', () => {
    const run = (targetAmount: number, targetDate: string) =>
      project({
        goal: goal({ targetAmount, targetDate, linkedAccountIds: [1] }),
        accounts: [account(1, SAVINGS)],
        snapshots: [snap(1, '2026-06-01', 10_000), snap(1, '2026-12-20', 13_000)],
      });
    const thisMonth = run(36_000, '2026-12-01');
    expect(thisMonth.monthsUntilTarget).toBe(0);
    expect(thisMonth.monthlyNeededWithGrowth).toBe(Infinity);
    expect(thisMonth.projectedAtTarget).toBe(13_000);
    expect(thisMonth.onTrack).toBe(false);
    expect(thisMonth.percentComplete).toBeCloseTo(13_000 / 36_000, 12);
    const funded = run(12_000, '2026-11-01');
    expect(funded.monthlyNeededWithGrowth).toBe(0);
    expect(funded.onTrack).toBe(true);
  });
});

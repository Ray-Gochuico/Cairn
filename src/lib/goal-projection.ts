import type { Account, AccountSnapshot, AppSettings, Contribution, Goal, Household } from '@/types/schema';
import { AccountType } from '@/types/enums';
import { computeGoalProgress, type GoalProgressResult } from '@/lib/goal-progress';
import { monthlyContributionAvg, pickModerateRate } from '@/lib/growth-scenario';

export type GoalRateBasis = 'cash' | 'mixed' | 'scenario';

export interface GoalProjection extends GoalProgressResult {
  goal: Goal;
  recentMonthlyContribution: number;
  rate?: { basis: GoalRateBasis; annual: number };
}

export interface GoalProjectionInput {
  goals: Goal[];
  accounts: Account[];
  snapshots: AccountSnapshot[];
  contributions: Contribution[];
  household: Household | null;
  settings: AppSettings | null;
  today: Date;
}

function latestSnapshotPerAccount(snapshots: AccountSnapshot[]): Map<number, { date: string; value: number }> {
  const winner = new Map<number, { date: string; value: number }>();
  for (const s of snapshots) {
    const prev = winner.get(s.accountId);
    if (!prev || s.snapshotDate > prev.date) {
      winner.set(s.accountId, { date: s.snapshotDate, value: s.totalValue });
    }
  }
  return winner;
}

const isCash = (account: Account): boolean =>
  account.type === AccountType.ACCOUNT_CASH || account.type === AccountType.ACCOUNT_SAVINGS;

function goalRate(
  linked: Account[],
  latest: Map<number, { date: string; value: number }>,
  moderate: number,
  settings: AppSettings | null,
): { basis: GoalRateBasis; annual: number } {
  const cashCount = linked.filter(isCash).length;
  if (cashCount === 0) return { basis: 'scenario', annual: moderate };
  const rates = linked.map((a) => (isCash(a) ? a.apyRate ?? settings?.defaultCashApy ?? 0 : moderate));
  const weights = linked.map((a) => Math.max(0, latest.get(a.id!)?.value ?? 0));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const annual = total > 0
    ? rates.reduce((sum, r, i) => sum + r * weights[i], 0) / total
    : rates.reduce((sum, r) => sum + r, 0) / rates.length;
  return { basis: cashCount === linked.length ? 'cash' : 'mixed', annual };
}

export function projectGoals({
  goals,
  accounts,
  snapshots,
  contributions,
  household,
  settings,
  today,
}: GoalProjectionInput): GoalProjection[] {
  const latest = latestSnapshotPerAccount(snapshots);
  const moderate = pickModerateRate(household);
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  return goals.map((goal) => {
    const currentSaved = goal.linkedAccountIds.reduce(
      (sum, id) => sum + (latest.get(id)?.value ?? 0),
      0,
    );
    const linked = [...new Set(goal.linkedAccountIds)]
      .map((id) => accountById.get(id))
      .filter((a): a is Account => a != null);
    const rate = goalRate(linked, latest, moderate, settings);
    const recentMonthlyContribution = monthlyContributionAvg(
      contributions,
      goal.linkedAccountIds,
      today,
      6,
    );
    const result = computeGoalProgress({
      targetAmount: goal.targetAmount,
      targetDate: goal.targetDate,
      currentSaved,
      recentMonthlyContribution,
      annualGrowthRate: rate.annual,
      today,
    });
    return { goal, recentMonthlyContribution, rate, ...result };
  });
}

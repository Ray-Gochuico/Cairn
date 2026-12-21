import type { AccountSnapshot, Contribution, Goal, Household } from '@/types/schema';
import { computeGoalProgress, type GoalProgressResult } from '@/lib/goal-progress';
import { monthlyContributionAvg, pickModerateRate } from '@/lib/growth-scenario';

export interface GoalProjection extends GoalProgressResult {
  goal: Goal;
  recentMonthlyContribution: number;
}

export interface GoalProjectionInput {
  goals: Goal[];
  snapshots: AccountSnapshot[];
  contributions: Contribution[];
  household: Household | null;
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

export function projectGoals({
  goals,
  snapshots,
  contributions,
  household,
  today,
}: GoalProjectionInput): GoalProjection[] {
  const latest = latestSnapshotPerAccount(snapshots);
  const annualGrowthRate = pickModerateRate(household);
  return goals.map((goal) => {
    const currentSaved = goal.linkedAccountIds.reduce(
      (sum, id) => sum + (latest.get(id)?.value ?? 0),
      0,
    );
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
      annualGrowthRate,
      today,
    });
    return { goal, recentMonthlyContribution, ...result };
  });
}

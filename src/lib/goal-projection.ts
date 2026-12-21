import type { Account, AccountSnapshot, AppSettings, Contribution, Goal, Household } from '@/types/schema';
import { AccountType } from '@/types/enums';
import { computeGoalProgress, monthlyRate, type GoalProgressResult } from '@/lib/goal-progress';
import { monthlyContributionAvg, pickModerateRate } from '@/lib/growth-scenario';
import { minusMonths } from '@/lib/growth-horizons';

export type GoalRateBasis = 'cash' | 'mixed' | 'scenario';

const PACE_MONTHS = 6;

export interface GoalProjection extends GoalProgressResult {
  goal: Goal;
  recentMonthlyContribution: number;
  rate?: { basis: GoalRateBasis; annual: number };
  paceFromBalances?: 'all' | 'part';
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

const cashRate = (account: Account, settings: AppSettings | null): number =>
  account.apyRate ?? settings?.defaultCashApy ?? 0;

function monthsBetween(fromIso: string, toIso: string): number {
  const from = new Date(fromIso);
  const to = new Date(toIso);
  return (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
}

function balancePart(
  history: AccountSnapshot[],
  end: { date: string; value: number } | undefined,
  windowStart: string,
  annualRate: number,
): number | null {
  if (!end || end.date <= windowStart) return null;
  let onOrBeforeStart: AccountSnapshot | undefined;
  let earliest: AccountSnapshot | undefined;
  for (const s of history) {
    if (s.snapshotDate >= end.date) continue;
    if (s.snapshotDate <= windowStart && (!onOrBeforeStart || s.snapshotDate > onOrBeforeStart.snapshotDate)) {
      onOrBeforeStart = s;
    }
    if (!earliest || s.snapshotDate < earliest.snapshotDate) earliest = s;
  }
  const base = onOrBeforeStart ?? earliest;
  if (!base) return null;
  const k = monthsBetween(base.snapshotDate, end.date);
  const deposits = end.value - base.totalValue * Math.pow(1 + monthlyRate(annualRate), k);
  return deposits / Math.max(PACE_MONTHS, k);
}

function goalRate(
  linked: Account[],
  latest: Map<number, { date: string; value: number }>,
  moderate: number,
  settings: AppSettings | null,
): { basis: GoalRateBasis; annual: number } {
  const cashCount = linked.filter(isCash).length;
  if (cashCount === 0) return { basis: 'scenario', annual: moderate };
  const rates = linked.map((a) => (isCash(a) ? cashRate(a, settings) : moderate));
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
  const windowStart = minusMonths(today, PACE_MONTHS);
  const historyById = new Map<number, AccountSnapshot[]>();
  for (const s of snapshots) {
    const history = historyById.get(s.accountId);
    if (history) history.push(s);
    else historyById.set(s.accountId, [s]);
  }
  const loggedInWindow = new Set(contributions.filter((c) => c.date >= windowStart).map((c) => c.accountId));
  return goals.map((goal) => {
    const currentSaved = goal.linkedAccountIds.reduce(
      (sum, id) => sum + (latest.get(id)?.value ?? 0),
      0,
    );
    const linked = [...new Set(goal.linkedAccountIds)]
      .map((id) => accountById.get(id))
      .filter((a): a is Account => a != null);
    const rate = goalRate(linked, latest, moderate, settings);
    const contributed = monthlyContributionAvg(
      contributions,
      goal.linkedAccountIds,
      today,
      PACE_MONTHS,
    );
    const balanceParts = linked
      .filter((a) => a.type === AccountType.ACCOUNT_SAVINGS && !loggedInWindow.has(a.id!))
      .map((a) => balancePart(historyById.get(a.id!) ?? [], latest.get(a.id!), windowStart, cashRate(a, settings)))
      .filter((part): part is number => part !== null);
    const recentMonthlyContribution = Math.max(0, balanceParts.reduce((sum, part) => sum + part, contributed));
    const paceFromBalances = balanceParts.length === 0 ? undefined : contributed === 0 ? 'all' : 'part';
    const result = computeGoalProgress({
      targetAmount: goal.targetAmount,
      targetDate: goal.targetDate,
      currentSaved,
      recentMonthlyContribution,
      annualGrowthRate: rate.annual,
      today,
    });
    return { goal, recentMonthlyContribution, rate, ...(paceFromBalances && { paceFromBalances }), ...result };
  });
}

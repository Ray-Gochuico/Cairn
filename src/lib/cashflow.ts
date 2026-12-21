import type { Transaction, Category } from '@/types/schema';
import { sumSpendingBy } from '@/lib/spending-analysis';
import { localTodayISO, utcNoonOf } from '@/lib/dates';

export interface CashflowWindow {
  inflow: number;
  outflow: number;
  net: number;
  outflowByCategory: Array<{ categoryId: number | null; total: number }>;
}

/**
 * Rolling-window money in vs out. `inflow` is supplied by the caller — the
 * Spending page passes GROSS pre-tax salary / 12 (wave-9 F12: labeled as
 * gross in the UI; no surplus verdict is derived from it because outflow is
 * post-tax). `outflow` is the real-spending total for transactions whose
 * date falls within the trailing `windowDays`, using `sumSpendingBy`
 * (refunds netted, floored at $0; excludes pending reimbursables and
 * INCOME/TRANSFER rows — account type is deliberately NOT consulted; nets
 * settled reimbursements). `asOf` defaults to the LOCAL calendar day at UTC
 * noon (v1.8.0 A-2′): the cutoff is its UTC day.
 */
export function cashflowWindow(
  transactions: Transaction[],
  inflow: number,
  windowDays: number,
  categories: Category[],
  asOf: Date = utcNoonOf(localTodayISO()),
): CashflowWindow {
  const categoriesById = new Map<number, Category>();
  for (const c of categories) if (c.id != null) categoriesById.set(c.id, c);

  const cutoff = new Date(asOf.getTime() - windowDays * 86_400_000)
    .toISOString()
    .slice(0, 10);

  const inWindow = transactions.filter((t) => t.date >= cutoff);
  const outflow = sumSpendingBy(inWindow, categoriesById, () => 0).get(0)?.total ?? 0;

  const byCat = sumSpendingBy(inWindow, categoriesById, (t) => t.categoryId);

  return {
    inflow,
    outflow,
    net: inflow - outflow,
    outflowByCategory: [...byCat.entries()].map(([categoryId, { total }]) => ({
      categoryId,
      total,
    })),
  };
}

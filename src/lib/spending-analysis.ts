import type { Transaction, Category } from '@/types/schema';
import { localTodayISO, utcNoonOf } from '@/lib/dates';

export interface MonthlyCategoryTotal {
  month: string; // YYYY-MM
  categoryId: number | null;
  total: number;
}
export interface MerchantTotal {
  merchant: string;
  total: number;
  count: number;
}
export interface SpendingSummary {
  monthlyByCategory: MonthlyCategoryTotal[];
  monthlyTotals: Array<{ month: string; total: number }>;
  topMerchants: MerchantTotal[];
  currentMonth: string;
  currentMonthTotal: number;
  previousMonthTotal: number;
}

const NON_SPENDING_TYPES = new Set<Category['type']>(['INCOME', 'TRANSFER']);

/**
 * "Real spending" — a positive-amount charge that is not a pending
 * reimbursable and not in an Income/Transfer category. Uncategorized
 * (categoryId null) positive charges count.
 *
 * Note: reimbursed transactions (reimbursable with reimbursedAt set) ARE
 * included here, but are counted at their net out-of-pocket amount via
 * `effectiveSpendingAmount` rather than their gross charge amount.
 */
export function isRealSpending(
  txn: Transaction,
  categoriesById: Map<number, Category>,
): boolean {
  if (txn.amount <= 0) return false;
  if (txn.reimbursable && txn.reimbursedAt == null) return false;
  if (txn.categoryId != null) {
    const cat = categoriesById.get(txn.categoryId);
    if (cat && NON_SPENDING_TYPES.has(cat.type)) return false;
  }
  return true;
}

/**
 * The amount of a transaction that counts as real spending. For a reimbursed
 * transaction (reimbursable with a reimbursedAt set), only the net
 * out-of-pocket — the charge minus what came back — counts; a fully-reimbursed
 * transaction contributes zero. All other transactions count their full amount.
 */
export function effectiveSpendingAmount(txn: Transaction): number {
  if (txn.reimbursable && txn.reimbursedAt != null) {
    return Math.max(0, txn.amount - Math.max(0, txn.reimbursedAmount ?? 0));
  }
  return txn.amount;
}

export function sumSpendingBy<K>(
  transactions: Transaction[],
  categoriesById: Map<number, Category>,
  groupOf: (txn: Transaction) => K,
  excludeCategoryIds?: ReadonlySet<number>,
): Map<K, { total: number; count: number; firstDate: string }> {
  const bucketOf = (t: Transaction) => `${t.categoryId}|${t.date.slice(0, 7)}`;
  const addTo = (sums: Map<K, Map<string, number>>, key: K, bucket: string, amount: number) => {
    const byBucket = sums.get(key) ?? new Map<string, number>();
    byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + amount);
    sums.set(key, byBucket);
  };

  const refunds = new Map<K, Map<string, number>>();
  for (const t of transactions) {
    if (t.amount >= 0 || t.categoryId == null || !categoriesById.has(t.categoryId)) continue;
    if (excludeCategoryIds?.has(t.categoryId)) continue;
    if (!isRealSpending({ ...t, amount: -t.amount }, categoriesById)) continue;
    addTo(refunds, groupOf(t), bucketOf(t), -t.amount);
  }

  const groups = new Map<K, { total: number; count: number; firstDate: string }>();
  const refundedPurchases = new Map<K, Map<string, number>>();
  for (const t of transactions) {
    if (!isRealSpending(t, categoriesById)) continue;
    const key = groupOf(t);
    const group = groups.get(key) ?? { total: 0, count: 0, firstDate: t.date };
    group.count += 1;
    if (t.date < group.firstDate) group.firstDate = t.date;
    groups.set(key, group);
    if (t.categoryId != null && excludeCategoryIds?.has(t.categoryId)) continue;
    if (refunds.get(key)?.has(bucketOf(t))) addTo(refundedPurchases, key, bucketOf(t), effectiveSpendingAmount(t));
    else group.total += effectiveSpendingAmount(t);
  }

  for (const [key, byBucket] of refundedPurchases) {
    const group = groups.get(key)!;
    for (const [bucket, bought] of byBucket) {
      const refunded = refunds.get(key)!.get(bucket)!;
      group.total += Math.round(refunded * 100) >= Math.round(bought * 100) ? 0 : bought - refunded;
    }
  }
  return groups;
}

/**
 * Aggregate transactions into the Spending-page summary. `asOf` defaults to
 * the LOCAL calendar day through its UTC-noon bridge (v1.8.0 A-2′, the
 * snapshot-bucketing idiom): the month math below reads UTC accessors.
 */
export function summarizeSpending(
  transactions: Transaction[],
  categories: Category[],
  asOf: Date = utcNoonOf(localTodayISO()),
): SpendingSummary {
  const byId = new Map<number, Category>();
  for (const c of categories) if (c.id != null) byId.set(c.id, c);

  const monthCat = sumSpendingBy(transactions, byId, (t) => `${t.date.slice(0, 7)}|${t.categoryId ?? 0}`);
  const monthTot = sumSpendingBy(transactions, byId, (t) => t.date.slice(0, 7));
  const merchant = sumSpendingBy(transactions, byId, (t) => t.merchant.toUpperCase());

  const monthlyByCategory: MonthlyCategoryTotal[] = [...monthCat.entries()].map(
    ([k, { total }]) => {
      const [month, cid] = k.split('|');
      return { month, categoryId: cid === '0' ? null : Number(cid), total };
    },
  );
  const monthlyTotals = [...monthTot.entries()]
    .map(([month, { total }]) => ({ month, total }))
    .sort((a, b) => a.month.localeCompare(b.month));
  const topMerchants = [...merchant.entries()]
    .map(([m, v]) => ({ merchant: m, total: v.total, count: v.count }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  const currentMonth = asOf.toISOString().slice(0, 7);
  const prevMonth = new Date(
    Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth() - 1, 1),
  )
    .toISOString()
    .slice(0, 7);

  return {
    monthlyByCategory,
    monthlyTotals,
    topMerchants,
    currentMonth,
    currentMonthTotal: monthTot.get(currentMonth)?.total ?? 0,
    previousMonthTotal: monthTot.get(prevMonth)?.total ?? 0,
  };
}

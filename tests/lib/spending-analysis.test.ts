import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isRealSpending, summarizeSpending, effectiveSpendingAmount } from '@/lib/spending-analysis';
import type { Transaction, Category } from '@/types/schema';

const cat = (id: number, type: Category['type']): Category => ({
  id, name: `c${id}`, parentCategoryId: null, color: null, icon: null,
  type, isCapital: false, systemManaged: false,
});
const txn = (over: Partial<Transaction>): Transaction => ({
  id: 1, householdId: 1, date: '2026-03-05', merchant: 'X', merchantRaw: 'X',
  amount: 10, categoryId: 33, sourceAccountId: null, propertyId: null, vehicleId: null,
  personId: null, sourcePdfFilename: null, reimbursable: false, reimbursedAt: null,
  reimbursedAmount: null, isRecurring: false, notes: null, ...over,
});
const cats = [cat(33, 'NEED'), cat(40, 'INCOME'), cat(41, 'TRANSFER')];
const byId = new Map(cats.map((c) => [c.id!, c]));

describe('isRealSpending', () => {
  it('counts a plain positive charge', () => {
    expect(isRealSpending(txn({}), byId)).toBe(true);
  });
  it('excludes a negative-amount credit', () => {
    expect(isRealSpending(txn({ amount: -50 }), byId)).toBe(false);
  });
  it('excludes a pending reimbursable, includes a reimbursed one', () => {
    expect(isRealSpending(txn({ reimbursable: true, reimbursedAt: null }), byId)).toBe(false);
    expect(isRealSpending(txn({ reimbursable: true, reimbursedAt: '2026-03-20' }), byId)).toBe(true);
  });
  it('excludes Income and Transfer categories', () => {
    expect(isRealSpending(txn({ categoryId: 40 }), byId)).toBe(false);
    expect(isRealSpending(txn({ categoryId: 41 }), byId)).toBe(false);
  });
});

describe('effectiveSpendingAmount', () => {
  it('returns full amount for a plain (non-reimbursable) transaction', () => {
    expect(effectiveSpendingAmount(txn({ amount: 100 }))).toBe(100);
  });
  it('returns full amount for a pending reimbursable (reimbursedAt null)', () => {
    // pending reimbursables don't even reach effectiveSpendingAmount in practice
    // (isRealSpending filters them), but the function itself should be neutral
    expect(effectiveSpendingAmount(txn({ reimbursable: true, reimbursedAt: null, amount: 200 }))).toBe(200);
  });
  it('returns net out-of-pocket for a partially reimbursed transaction', () => {
    expect(
      effectiveSpendingAmount(
        txn({ amount: 200, reimbursable: true, reimbursedAt: '2026-03-20', reimbursedAmount: 150 }),
      ),
    ).toBe(50);
  });
  it('returns 0 for a fully reimbursed transaction', () => {
    expect(
      effectiveSpendingAmount(
        txn({ amount: 200, reimbursable: true, reimbursedAt: '2026-03-20', reimbursedAmount: 200 }),
      ),
    ).toBe(0);
  });
  it('clamps to 0 when reimbursedAmount exceeds the charge', () => {
    expect(
      effectiveSpendingAmount(
        txn({ amount: 100, reimbursable: true, reimbursedAt: '2026-03-20', reimbursedAmount: 120 }),
      ),
    ).toBe(0);
  });
});

describe('summarizeSpending', () => {
  it('aggregates monthly totals, top merchants, and current vs previous month', () => {
    const txns = [
      txn({ id: 1, date: '2026-02-10', merchant: 'STORE A', amount: 100 }),
      txn({ id: 2, date: '2026-03-04', merchant: 'STORE A', amount: 40 }),
      txn({ id: 3, date: '2026-03-06', merchant: 'STORE B', amount: 60 }),
      txn({ id: 4, date: '2026-03-08', merchant: 'PAYDAY', amount: -500, categoryId: 41 }),
    ];
    const s = summarizeSpending(txns, cats, new Date('2026-03-15T00:00:00Z'));
    expect(s.currentMonthTotal).toBe(100); // Mar: 40 + 60
    expect(s.previousMonthTotal).toBe(100); // Feb: 100
    expect(s.topMerchants[0]).toEqual({ merchant: 'STORE A', total: 140, count: 2 });
    expect(s.monthlyTotals).toEqual([
      { month: '2026-02', total: 100 },
      { month: '2026-03', total: 100 },
    ]);
  });

  it('counts a partially reimbursed transaction at net amount (not gross)', () => {
    // $200 charge, $150 reimbursed => net $50 should count toward spending
    const txns = [
      txn({
        id: 1,
        date: '2026-03-10',
        merchant: 'ACME',
        amount: 200,
        reimbursable: true,
        reimbursedAt: '2026-03-20',
        reimbursedAmount: 150,
      }),
    ];
    const s = summarizeSpending(txns, cats, new Date('2026-03-31T00:00:00Z'));
    expect(s.currentMonthTotal).toBe(50);
    expect(s.topMerchants[0]).toEqual({ merchant: 'ACME', total: 50, count: 1 });
  });

  it('counts a fully reimbursed transaction as zero spending', () => {
    const txns = [
      txn({
        id: 1,
        date: '2026-03-10',
        merchant: 'ACME',
        amount: 200,
        reimbursable: true,
        reimbursedAt: '2026-03-20',
        reimbursedAmount: 200,
      }),
    ];
    const s = summarizeSpending(txns, cats, new Date('2026-03-31T00:00:00Z'));
    expect(s.currentMonthTotal).toBe(0);
  });
});

describe('v1.8.0 A-2′: summarizeSpending\'s asOf default is the LOCAL month', () => {
  const ORIGINAL_TZ = process.env.TZ;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });
  // LA_EVENING: Dec 31, 2025 19:00 PST — UTC day Jan 1. AKL_MORNING: Jan 1, 2026 09:00 NZDT — UTC day Dec 31.
  const laEvening = () => {
    process.env.TZ = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-01-01T03:00:00Z'));
  };
  const aklMorning = () => {
    process.env.TZ = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2025-12-31T20:00:00Z'));
  };
  const txns = [txn({ id: 1, date: '2025-12-15', amount: 100 }), txn({ id: 2, date: '2026-01-01', amount: 40 })];

  it('LA evening (Dec 31 locally): current month 2025-12 — $100 now, $0 the month before', () => {
    laEvening();
    const s = summarizeSpending(txns, cats);
    expect([s.currentMonth, s.currentMonthTotal, s.previousMonthTotal]).toEqual(['2025-12', 100, 0]);
  });

  it('Auckland morning (Jan 1 locally): current month 2026-01 — $40 now, $100 the month before', () => {
    aklMorning();
    const s = summarizeSpending(txns, cats);
    expect([s.currentMonth, s.currentMonthTotal, s.previousMonthTotal]).toEqual(['2026-01', 40, 100]);
  });
});

describe('R1 (Q03): a refund in the purchase\'s category comes off its month, never below $0', () => {
  it('Mar 40 + 60 with a 30 refund is 70; Feb 100 with a 500 refund is 0; merchants net only within one name; counts are purchases', () => {
    const txns = [
      txn({ id: 1, date: '2026-02-10', merchant: 'STORE A', amount: 100 }),
      txn({ id: 2, date: '2026-02-12', merchant: 'STORE A', amount: -500 }),
      txn({ id: 3, date: '2026-03-04', merchant: 'STORE A', amount: 40 }),
      txn({ id: 4, date: '2026-03-06', merchant: 'STORE B', amount: 60 }),
      txn({ id: 5, date: '2026-03-08', merchant: 'STORE A', amount: -30 }),
    ];
    const s = summarizeSpending(txns, cats, new Date('2026-03-15T00:00:00Z'));
    expect(s.currentMonthTotal).toBe(70);
    expect(s.previousMonthTotal).toBe(0);
    expect(s.monthlyByCategory).toEqual([
      { month: '2026-02', categoryId: 33, total: 0 },
      { month: '2026-03', categoryId: 33, total: 70 },
    ]);
    expect(s.topMerchants).toEqual([
      { merchant: 'STORE B', total: 60, count: 1 },
      { merchant: 'STORE A', total: 10, count: 2 },
    ]);
  });
});

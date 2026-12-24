import { describe, it, expect } from 'vitest';
import { effectiveSpendingAmount, summarizeSpending } from '@/lib/spending-analysis';
import type { Transaction, Category } from '@/types/schema';

const hotels: Category = {
  id: 23, name: 'Hotels', parentCategoryId: 3, color: null, icon: null,
  type: 'WANT', isCapital: false, systemManaged: false,
};
const txn = (over: Partial<Transaction>): Transaction => ({
  id: 1, householdId: 1, date: '2026-12-03', merchant: 'Lakeview Hotel', merchantRaw: 'Lakeview Hotel',
  amount: 120, categoryId: 23, sourceAccountId: null, propertyId: null, vehicleId: null,
  personId: null, sourcePdfFilename: null, reimbursable: true, reimbursedAt: '2026-12-08',
  reimbursedAmount: null, isRecurring: false, notes: null, ...over,
});

describe('a negative reimbursed amount already saved counts as nothing back (G1-11)', () => {
  it('a $120 charge saved with reimbursed amount -120 counts $120, not $240', () => {
    expect(effectiveSpendingAmount(txn({ reimbursedAmount: -120 }))).toBe(120);
  });

  it('the month total counts the charge once', () => {
    const s = summarizeSpending([txn({ reimbursedAmount: -120 })], [hotels], new Date('2026-12-11T12:00:00Z'));
    expect(s.currentMonthTotal).toBe(120);
  });

  it('a positive amount still nets, and one above the charge still counts nothing', () => {
    expect(effectiveSpendingAmount(txn({ reimbursedAmount: 50 }))).toBe(70);
    expect(effectiveSpendingAmount(txn({ reimbursedAmount: 150 }))).toBe(0);
  });
});

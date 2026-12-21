import type { Category, Transaction } from '@/types/schema';

export const REFUNDS_TODAY = '2026-12-20';
export const REFUNDS_AS_OF = new Date('2026-12-20T12:00:00Z');

export function refundsCategory(
  id: number,
  name: string,
  type: Category['type'],
  over: Partial<Category> = {},
): Category {
  return {
    id, name, parentCategoryId: null, color: null, icon: null, type,
    isCapital: false, systemManaged: false, monthlyBudget: null, ...over,
  };
}

export const REFUNDS_CATEGORIES: Category[] = [
  refundsCategory(33, 'Groceries', 'NEED'),
  refundsCategory(37, 'Shopping', 'WANT'),
  refundsCategory(41, 'Transfer', 'TRANSFER', { systemManaged: true }),
];

export function refundsRow(
  id: number,
  date: string,
  merchant: string,
  amount: number,
  categoryId: number | null,
  over: Partial<Transaction> = {},
): Transaction {
  return {
    id, householdId: 1, date, merchant, merchantRaw: null, amount, categoryId,
    sourceAccountId: 1, propertyId: null, vehicleId: null, personId: null,
    sourcePdfFilename: null, reimbursable: false, reimbursedAt: null,
    reimbursedAmount: null, isRecurring: false, notes: null, ...over,
  };
}

export const REFUNDS_HOUSEHOLD: Transaction[] = [
  refundsRow(1, '2026-10-02', 'GREEN BASKET', 2300, 33),
  refundsRow(2, '2026-10-15', 'NORTHGATE', 90, 37),
  refundsRow(3, '2026-11-03', 'AMAZON', 400, 37),
  refundsRow(4, '2026-11-10', 'AMAZON', -400, 37),
  refundsRow(5, '2026-11-05', 'GREEN BASKET', 2250, 33),
  refundsRow(6, '2026-11-20', 'PAYMENT THANK YOU', -2650, 41),
  refundsRow(7, '2026-11-21', 'STATEMENT CREDIT', -25, null),
  refundsRow(8, '2026-12-02', 'GREEN BASKET', 100, 33),
  refundsRow(9, '2026-12-04', 'NORTHGATE', 60, 37),
  refundsRow(10, '2026-12-06', 'NORTHGATE', -90, 37),
];

import { describe, it, expect } from 'vitest';
import { validateTransactionRow } from '@/lib/import/validators/transaction-validator';
import type { ValidationContext } from '@/lib/import/types';

const ctx: ValidationContext = {
  accounts: [{ id: 1, name: 'Joint Checking' }],
  categories: [{ id: 23, name: 'Hotels' }],
  existingTransactionKeys: new Set(),
};

const hotel = (reimbursed_amount: string) => ({
  date: '2026-12-03', account: 'Joint Checking', amount: '120.00', merchant: 'Lakeview Hotel',
  category: 'Hotels', reimbursable: 'yes', reimbursed_at: '2026-12-08', reimbursed_amount,
});

describe('a negative reimbursed amount is refused at import (G1-11)', () => {
  it.each(['(120.00)', '-120'])('reimbursed_amount %s reads "Must be a non-negative number." on its own field', (value) => {
    const r = validateTransactionRow(hotel(value), 1, ctx);
    expect(r.status).toBe('error');
    expect(r.errors).toEqual([{ field: 'reimbursed_amount', message: 'Must be a non-negative number.' }]);
    expect(r.resolved.reimbursedAmount).toBeNull();
  });

  it.each([
    ['0', 0],
    ['50.00', 50],
    ['150.00', 150],
  ])('reimbursed_amount %s is taken as it is, an amount above the charge included', (value, taken) => {
    const r = validateTransactionRow(hotel(value), 2, ctx);
    expect(r.errors).toEqual([]);
    expect(r.status).toBe('new');
    expect(r.resolved.reimbursedAmount).toBe(taken);
  });
});

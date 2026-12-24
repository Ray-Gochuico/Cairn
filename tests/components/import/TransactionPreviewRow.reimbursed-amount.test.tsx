import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { TransactionPreviewRow } from '@/components/import/TransactionPreviewRow';
import { validateTransactionRow } from '@/lib/import/validators/transaction-validator';

const ctx = {
  accounts: [{ id: 1, name: 'Joint Checking' }],
  categories: [{ id: 23, name: 'Hotels' }],
  existingTransactionKeys: new Set<string>(),
};

function renderRow(reimbursed_amount: string) {
  const row = validateTransactionRow(
    {
      date: '2026-12-03', account: 'Joint Checking', amount: '120.00', merchant: 'Lakeview Hotel',
      category: 'Hotels', reimbursable: 'yes', reimbursed_at: '2026-12-08', reimbursed_amount,
    },
    1,
    ctx,
  );
  render(
    <table>
      <tbody>
        <TransactionPreviewRow
          row={row}
          accounts={ctx.accounts}
          categories={ctx.categories}
          conflictMode="skip"
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onConflictChange={vi.fn()}
        />
      </tbody>
    </table>,
  );
  return screen.getAllByRole('cell');
}

describe('CSV review: a negative reimbursed amount is refused in its own place (G1-11)', () => {
  it.each(['(120.00)', '-120'])('reimbursed amount %s shows the words in the row\'s reimbursement cell', (value) => {
    const cells = renderRow(value);
    expect(within(cells[0]).getByText('ERROR')).toBeInTheDocument();
    expect(within(cells[6]).getByText('Must be a non-negative number.')).toBeVisible();
    expect(screen.getAllByText('Must be a non-negative number.')).toHaveLength(1);
  });

  it('a reimbursed amount above the charge shows no words', () => {
    const cells = renderRow('150.00');
    expect(within(cells[0]).getByText('NEW')).toBeInTheDocument();
    expect(within(cells[6]).queryByText(/./, { selector: 'div' })).toBeNull();
  });
});

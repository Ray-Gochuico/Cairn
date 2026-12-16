import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { TransactionPreviewRow } from '@/components/import/TransactionPreviewRow';
import type { PreviewRow } from '@/lib/import/types';
import type { TransactionResolved } from '@/lib/import/validators/transaction-validator';

const row: PreviewRow<TransactionResolved> = {
  rowId: 1,
  raw: { date: '2026-10-02', account: 'Joint Checking', amount: '-14.20', merchant: 'Juniper Deli' },
  resolved: {
    accountId: 1,
    date: '2026-10-02',
    amount: 14.2,
    merchant: 'Juniper Deli',
    reimbursable: false,
    reimbursedAt: null,
    reimbursedAmount: null,
    personId: null,
    source: 'csv',
  },
  status: 'new',
  errors: [],
};

function renderRow(signFlipped: boolean) {
  render(
    <table>
      <tbody>
        <TransactionPreviewRow
          row={row}
          accounts={[{ id: 1, name: 'Joint Checking' }]}
          categories={[]}
          conflictMode="skip"
          signFlipped={signFlipped}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onConflictChange={vi.fn()}
        />
      </tbody>
    </table>,
  );
  return screen.getAllByRole('cell')[3];
}

describe('CSV review: the amount after the sign flip reaches a screen reader (v1.8.0 app-r11 E2)', () => {
  it('with Flip signs on, the amount cell reads the raw amount, the words "amount after sign flip" and the flipped figure', () => {
    const amountCell = renderRow(true);
    expect(amountCell).toHaveAccessibleName('-14.20 amount after sign flip 14.20');
    expect(within(amountCell).getByText('amount after sign flip 14.20')).toBeInTheDocument();
    expect(within(amountCell).getByText('-14.20')).toBeInTheDocument();
    expect(within(amountCell).getByText('→ 14.20')).toBeInTheDocument();
  });

  it('with Flip signs on, nothing in the amount cell carries a label that stands in for its text', () => {
    const amountCell = renderRow(true);
    expect(amountCell.querySelectorAll('[aria-label]')).toHaveLength(0);
  });

  it('with Flip signs off, the amount cell reads the raw amount only', () => {
    const amountCell = renderRow(false);
    expect(amountCell).toHaveAccessibleName('-14.20');
    expect(within(amountCell).queryByText(/amount after sign flip/)).toBeNull();
    expect(amountCell).not.toHaveTextContent('→');
  });
});

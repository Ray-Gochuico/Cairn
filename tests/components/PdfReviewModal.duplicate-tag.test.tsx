import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { useCategoriesStore } from '@/stores/categories-store';
import { useMerchantOverridesStore } from '@/stores/merchant-overrides-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { usePersonsStore } from '@/stores/persons-store';
import { PdfReviewModal } from '@/components/dialogs/PdfReviewModal';
import { Issuer } from '@/types/enums';

const mig = (file: string) => ({
  version: file,
  sql: readFileSync(resolve(__dirname, `../../src/db/migrations/${file}.sql`), 'utf-8'),
});

const tap = { date: '2026-10-03', merchantRaw: 'MTA*NYCT PAYGO NEW YORK NY', merchant: 'MTA', amount: 2.9 };
const other = { date: '2026-10-04', merchantRaw: 'NETFLIX.COM', merchant: 'NETFLIX', amount: 15.49 };

async function renderWithOneDuplicate() {
  render(
    <MemoryRouter>
      <PdfReviewModal
        result={{ issuer: Issuer.UNKNOWN, transactions: [tap, { ...tap }, other] }}
        filename="oct.pdf"
        fileBytes={new Uint8Array()}
        existing={[]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByDisplayValue('NETFLIX')).toBeInTheDocument());
  const tag = screen.getByText('duplicate');
  const duplicateRow = tag.closest('tr') as HTMLTableRowElement;
  const freshRows = screen
    .getAllByRole('row')
    .filter((r) => r !== duplicateRow && r.closest('tbody') !== null);
  return { tag, duplicateRow, freshRows };
}

describe('PDF review: the duplicate tag is drawn at full strength (v1.8.0 app-r11 E4)', () => {
  let db: SqliteAdapter;
  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, [
      mig('0001_initial'),
      mig('0003_add_commission_columns'),
      mig('0005_add_employment_and_bonus_columns'),
      mig('0008_add_transaction_property_links'),
      mig('0012_add_transaction_person'),
      mig('0009_seed_categories'),
      mig('0010_seed_merchant_mappings'),
      mig('0013_add_category_budget'),
      mig('0051_person_expense_baseline'),
    ]);
    setDatabase(db);
    useCategoriesStore.setState({ categories: [], isLoading: false, error: null });
    useMerchantOverridesStore.setState({ overrides: [], isLoading: false, error: null });
    useTransactionsStore.setState({ transactions: [], isLoading: false, error: null });
    usePropertiesStore.setState({ properties: [], isLoading: false, error: null });
    useVehiclesStore.setState({ vehicles: [], isLoading: false, error: null });
    usePersonsStore.setState({ persons: [], isLoading: false, error: null });
  });
  afterEach(async () => { await db.close(); });

  it('the tag keeps the warning tag colours and no box around it fades it', async () => {
    const { tag } = await renderWithOneDuplicate();
    expect(tag).toHaveClass('bg-warning-soft', 'text-warning-foreground');
    expect(tag.closest('.opacity-60')).toBeNull();
  });

  it('every control in the duplicate row is still drawn at 60% opacity, so the row stays set apart', async () => {
    const { duplicateRow } = await renderWithOneDuplicate();
    const controls = [...duplicateRow.querySelectorAll('input, select, button')];
    expect(controls).toHaveLength(7);
    controls.forEach((control) => expect(control.closest('.opacity-60')).not.toBeNull());
    expect(within(duplicateRow).getByRole('checkbox', { name: 'Include MTA' })).not.toBeChecked();
  });

  it('the rows that will be saved are not faded', async () => {
    const { freshRows } = await renderWithOneDuplicate();
    expect(freshRows).toHaveLength(2);
    freshRows.forEach((row) => {
      expect(row.closest('.opacity-60')).toBeNull();
      expect(row.querySelector('.opacity-60')).toBeNull();
    });
  });
});

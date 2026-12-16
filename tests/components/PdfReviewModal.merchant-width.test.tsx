import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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

const coffee = { date: '2026-11-05', merchantRaw: 'FERRY TERMINAL COFFEE', merchant: 'FERRY TERMINAL COFFEE', amount: 4.75 };
const grocer = { date: '2026-11-03', merchantRaw: 'HARBORVIEW GROCER', merchant: 'HARBORVIEW GROCER', amount: 45.67 };

describe('PDF review: a merchant field takes the room its column has (v1.8.0 app-r11 E5)', () => {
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

  it('every merchant field, the duplicate row\'s too, starts at 9rem and grows into the rest of its cell', async () => {
    render(
      <MemoryRouter>
        <PdfReviewModal
          result={{ issuer: Issuer.UNKNOWN, transactions: [grocer, coffee, { ...coffee }] }}
          filename="nov.pdf"
          fileBytes={new Uint8Array()}
          existing={[]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByDisplayValue('HARBORVIEW GROCER')).toBeInTheDocument());
    const fields = screen.getAllByRole('textbox', { name: /^Merchant name for row \d+$/ });
    expect(fields).toHaveLength(3);
    expect(screen.getByText('duplicate').parentElement).toBe(fields[2].parentElement);
    fields.forEach((field) => {
      expect(field).toHaveClass('w-36', 'grow');
      expect(field.parentElement).toHaveClass('flex');
      expect(field.parentElement?.parentElement?.tagName).toBe('TD');
    });
  });
});

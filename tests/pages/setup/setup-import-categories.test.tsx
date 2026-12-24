import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('@/pdf/extract', () => ({
  extractTextItems: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/pdf/parse-statement', () => ({
  parseStatement: vi.fn().mockReturnValue({ issuer: 'GENERIC', transactions: [] }),
}));
vi.mock('@/lib/statements-archive', () => ({
  archiveStatementPdf: vi.fn().mockResolvedValue(null),
  resolveArchivePath: vi.fn(),
}));

import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import FlowShell from '@/pages/setup/flow/FlowShell';
import SectionLayout from '@/pages/setup/SectionLayout';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { defaultProgressV2, saveSetupProgress, FIRST_STEP_OF_SECTION } from '@/lib/setup-progress';
import { useCategoriesStore } from '@/stores/categories-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { useHouseholdStore } from '@/stores/household-store';
import { usePersonsStore } from '@/stores/persons-store';
import { AccountsRepo } from '@/domain/accounts';
import { AccountType } from '@/types/enums';

const CSV = [
  'date,account,amount,merchant,category,reimbursable',
  '2026-12-01,Everyday Checking,84.12,GREEN VALLEY MARKET,Groceries,no',
  '2026-12-03,Everyday Checking,23.50,CORNER BISTRO,Food & Drink,no',
  '2026-12-05,Everyday Checking,41.00,FUEL STOP 22,Gas/Fuel,no',
  '',
].join('\n');

const NAMED = { 'GREEN VALLEY MARKET': 'Groceries', 'CORNER BISTRO': 'Food & Drink', 'FUEL STOP 22': 'Gas/Fuel' } as const;

let db: SqliteAdapter;

beforeEach(async () => {
  localStorage.clear();
  db = new SqliteAdapter(':memory:');
  await runMigrations(db, await loadAllMigrations());
  setDatabase(db);
  await new AccountsRepo(db).create({
    householdId: 1,
    ownerPersonId: null,
    beneficiaryDependentId: null,
    name: 'Everyday Checking',
    institution: null,
    type: AccountType.ACCOUNT_CASH,
    cryptoWalletAddress: null,
    autoFetchEnabled: false,
    excludedFromNetWorth: false,
    stateOfPlan: null,
    accentColor: null,
  });
  useCategoriesStore.setState({ categories: [], isLoading: false, error: null });
  useAccountsStore.setState({ accounts: [], isLoading: false, error: null });
  useTransactionsStore.setState({ transactions: [], isLoading: false, error: null });
  useHouseholdStore.setState({ household: null, isLoading: false, error: null });
  usePersonsStore.setState({ persons: [], isLoading: false, error: null });
});

afterEach(async () => {
  await db.close();
});

async function seededIds(): Promise<Record<string, number>> {
  const rows = await db.select<{ id: number; name: string }>(
    "SELECT id, name FROM categories WHERE name IN ('Groceries', 'Food & Drink', 'Gas/Fuel')",
  );
  return Object.fromEntries(rows.map((r) => [r.name, r.id]));
}

async function dropCsvAndCommit() {
  const user = userEvent.setup();
  const input = (await screen.findByLabelText('Transactions PDF or CSV')) as HTMLInputElement;
  const file = new File([CSV], 's5-setup.csv', { type: 'text/csv' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  fireEvent.change(input);
  const dialog = await screen.findByRole('dialog', { name: 'Import transactions from CSV' });
  expect(within(dialog).queryAllByText(/No category named/).map((n) => n.textContent)).toEqual([]);
  for (const [merchant, category] of Object.entries(NAMED)) {
    const row = within(dialog).getByText(merchant).closest('tr')!;
    expect(within(row).getByText(category)).toBeInTheDocument();
  }
  await user.click(within(dialog).getByRole('button', { name: 'Commit (3 rows)' }));
  const ids = await seededIds();
  expect(Object.keys(ids)).toHaveLength(3);
  await waitFor(async () => {
    const saved = await db.select<{ merchant: string; category_id: number | null }>(
      'SELECT merchant, category_id FROM transactions ORDER BY date',
    );
    expect(saved).toEqual(
      Object.entries(NAMED).map(([merchant, category]) => ({ merchant, category_id: ids[category] })),
    );
  });
}

describe('C076: a CSV imported during Setup keeps the categories it names', () => {
  it('guided view: the categories are loaded before the import step shows, and the rows save with them', async () => {
    const user = userEvent.setup();
    saveSetupProgress({
      ...defaultProgressV2(),
      statuses: { about_you: 'completed' },
      cursor: { stepId: 'import_gate' },
    });
    render(
      <MemoryRouter>
        <FlowShell onSwitchView={vi.fn()} />
      </MemoryRouter>,
    );
    await screen.findByText('Want to import bank transactions now?');
    expect.soft(useCategoriesStore.getState().categories.map((c) => c.name)).toEqual(
      expect.arrayContaining(['Groceries', 'Food & Drink', 'Gas/Fuel']),
    );
    await user.click(screen.getByRole('radio', { name: 'Yes' }));
    await dropCsvAndCommit();
  });

  it('form view: the categories are loaded before Section 4 shows, and the rows save with them', async () => {
    const user = userEvent.setup();
    saveSetupProgress({
      ...defaultProgressV2('form'),
      cursor: { stepId: FIRST_STEP_OF_SECTION[4] },
    });
    render(
      <MemoryRouter>
        <SectionLayout />
      </MemoryRouter>,
    );
    await screen.findByRole('button', { name: 'Start this section' });
    expect.soft(useCategoriesStore.getState().categories.map((c) => c.name)).toEqual(
      expect.arrayContaining(['Groceries', 'Food & Drink', 'Gas/Fuel']),
    );
    await user.click(screen.getByRole('button', { name: 'Start this section' }));
    await dropCsvAndCommit();
  });
});

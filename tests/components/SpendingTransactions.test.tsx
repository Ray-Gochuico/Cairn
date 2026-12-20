import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { useCategoriesStore } from '@/stores/categories-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { usePersonsStore } from '@/stores/persons-store';
import { TransactionsRepo } from '@/domain/transactions';
import { AccountsRepo } from '@/domain/accounts';
import { AccountType } from '@/types/enums';
import SpendingTransactions from '@/pages/SpendingTransactions';
import { formatDate } from '@/lib/format';
import type { Transaction } from '@/types/schema';

const mig = (file: string) => ({
  version: file,
  sql: readFileSync(resolve(__dirname, `../../src/db/migrations/${file}.sql`), 'utf-8'),
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/spending/transactions']}>
      <Routes>
        <Route path="/spending/transactions" element={<SpendingTransactions />} />
        <Route path="/spending" element={<div data-testid="spending-stub">Spending stub</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

const mkTxn = (over: Partial<Omit<Transaction, 'id'>> = {}): Omit<Transaction, 'id'> => ({
  householdId: 1,
  date: '2026-03-05',
  merchant: 'AMAZON',
  merchantRaw: 'AMAZON.COM',
  amount: 54.23,
  categoryId: 37, // Shopping
  sourceAccountId: null,
  propertyId: null,
  vehicleId: null,
  personId: null,
  sourcePdfFilename: 'mar.pdf',
  reimbursable: false,
  reimbursedAt: null,
  reimbursedAmount: null,
  isRecurring: false,
  notes: null,
  ...over,
});

describe('SpendingTransactions page', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, [
      mig('0001_initial'),
      mig('0003_add_commission_columns'),
      mig('0005_add_employment_and_bonus_columns'),
      mig('0007_add_account_margin'),
      mig('0008_add_transaction_property_links'),
      mig('0012_add_transaction_person'),
      mig('0009_seed_categories'),
      mig('0010_seed_merchant_mappings'),
      mig('0013_add_category_budget'),
      mig('0014_add_app_settings'),
      mig('0015_add_accent_colors'),
      mig('0024_cash_apy'),
    ]);
    setDatabase(db);
    useCategoriesStore.setState({ categories: [], isLoading: false, error: null });
    useTransactionsStore.setState({ transactions: [], isLoading: false, error: null });
    useAccountsStore.setState({ accounts: [], isLoading: false, error: null });
    usePersonsStore.setState({ persons: [], isLoading: false, error: null });
  });

  afterEach(async () => {
    await db.close();
  });

  it('renders the full transactions list with header and back link', async () => {
    await useCategoriesStore.getState().load();
    await useTransactionsStore.getState().createMany([
      mkTxn({ merchant: 'AMAZON', date: '2026-03-05' }),
      mkTxn({ merchant: 'STARBUCKS', date: '2026-03-06' }),
      mkTxn({ merchant: 'NETFLIX', date: '2026-03-07' }),
    ]);

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /all transactions/i })).toBeInTheDocument();
      expect(screen.getByText('AMAZON')).toBeInTheDocument();
      expect(screen.getByText('STARBUCKS')).toBeInTheDocument();
      expect(screen.getByText('NETFLIX')).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: /back to spending/i })).toHaveAttribute(
      'href',
      '/spending',
    );
    expect(screen.getByText(/3 transactions/i)).toBeInTheDocument();

    // Wave-12 T4: right-aligned money column — tabular numerals so amounts
    // align digit-for-digit down the table under Inter Tight.
    const amountCell = screen.getAllByText('$54.23')[0].closest('td') as HTMLElement;
    expect(amountCell.className).toContain('tabular-nums');
  });

  it('shows empty state when there are no transactions', async () => {
    await useCategoriesStore.getState().load();
    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/no transactions yet/i)).toBeInTheDocument();
    });
    // Canonical EmptyState + CTA into the surface that fixes the emptiness.
    expect(screen.getByText(/no transactions yet/i)).toHaveClass('font-medium');
    expect(screen.getByRole('link', { name: /go to spending/i })).toHaveAttribute('href', '/spending');
  });

  it('inline-edits a transaction category and persists via the transactions store', async () => {
    await useCategoriesStore.getState().load();
    const repo = new TransactionsRepo(db);
    const [txnId] = await repo.createMany([
      mkTxn({ merchant: 'AMAZON', categoryId: 37 /* Shopping */ }),
    ]);
    await useTransactionsStore.getState().load();
    renderPage();

    const user = userEvent.setup();
    await screen.findByText('AMAZON');

    await user.click(screen.getByRole('button', { name: /edit amazon/i }));

    const categorySelect = await screen.findByLabelText(/edit category for amazon/i);
    // Pick a different category (Food & Drink = id 32 per the seed migration)
    await user.selectOptions(categorySelect, '32');

    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(async () => {
      const reloaded = await repo.list();
      const updated = reloaded.find((t) => t.id === txnId);
      expect(updated?.categoryId).toBe(32);
    });
  });

  it('inline-edits a transaction account and persists via the transactions store', async () => {
    await useCategoriesStore.getState().load();

    const accountsRepo = new AccountsRepo(db);
    const accountId = await accountsRepo.create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Chase Checking',
      institution: null,
      type: AccountType.ACCOUNT_CASH,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      stateOfPlan: null,
      accentColor: null,
    });
    await useAccountsStore.getState().load();

    const repo = new TransactionsRepo(db);
    const [txnId] = await repo.createMany([mkTxn({ merchant: 'AMAZON', sourceAccountId: null })]);
    await useTransactionsStore.getState().load();
    renderPage();

    const user = userEvent.setup();
    await screen.findByText('AMAZON');

    await user.click(screen.getByRole('button', { name: /edit amazon/i }));

    const accountSelect = await screen.findByLabelText(/edit account for amazon/i);
    await user.selectOptions(accountSelect, String(accountId));

    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(async () => {
      const reloaded = await repo.list();
      const updated = reloaded.find((t) => t.id === txnId);
      expect(updated?.sourceAccountId).toBe(accountId);
    });
  });

  it('cancels inline edit without persisting changes', async () => {
    await useCategoriesStore.getState().load();
    const repo = new TransactionsRepo(db);
    await repo.createMany([mkTxn({ merchant: 'AMAZON', categoryId: 37 })]);
    await useTransactionsStore.getState().load();
    renderPage();

    const user = userEvent.setup();
    await screen.findByText('AMAZON');

    await user.click(screen.getByRole('button', { name: /edit amazon/i }));
    const merchantInput = await screen.findByLabelText(/edit merchant for amazon/i);
    await user.clear(merchantInput);
    await user.type(merchantInput, 'NEW NAME');
    await user.click(screen.getByRole('button', { name: /cancel edit/i }));

    // Original merchant name still shown, edit panel closed
    expect(screen.getByText('AMAZON')).toBeInTheDocument();
    expect(screen.queryByLabelText(/edit merchant for amazon/i)).not.toBeInTheDocument();

    // DB unchanged
    const reloaded = await repo.list();
    expect(reloaded[0].merchant).toBe('AMAZON');
  });

  it('deletes a transaction after confirmation, removing it from the list', async () => {
    await useCategoriesStore.getState().load();
    const repo = new TransactionsRepo(db);
    await repo.createMany([
      mkTxn({ merchant: 'AMAZON', date: '2026-03-05' }),
      mkTxn({ merchant: 'STARBUCKS', date: '2026-03-06' }),
    ]);
    await useTransactionsStore.getState().load();
    renderPage();

    const user = userEvent.setup();
    await screen.findByText('AMAZON');

    await user.click(screen.getByRole('button', { name: /delete amazon/i }));

    // Confirm prompt appears
    expect(screen.getByText(/delete\?/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /confirm delete amazon/i }));

    await waitFor(() => {
      expect(screen.queryByText('AMAZON')).not.toBeInTheDocument();
    });
    // Other transaction still there
    expect(screen.getByText('STARBUCKS')).toBeInTheDocument();

    const reloaded = await repo.list();
    expect(reloaded.find((t) => t.merchant === 'AMAZON')).toBeUndefined();
  });

  it('cancels delete confirmation without removing the transaction', async () => {
    await useCategoriesStore.getState().load();
    const repo = new TransactionsRepo(db);
    await repo.createMany([mkTxn({ merchant: 'AMAZON' })]);
    await useTransactionsStore.getState().load();
    renderPage();

    const user = userEvent.setup();
    await screen.findByText('AMAZON');

    await user.click(screen.getByRole('button', { name: /delete amazon/i }));
    expect(screen.getByText(/delete\?/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /cancel delete/i }));

    // Confirmation gone, row still present
    expect(screen.queryByText(/delete\?/i)).not.toBeInTheDocument();
    expect(screen.getByText('AMAZON')).toBeInTheDocument();

    const reloaded = await repo.list();
    expect(reloaded.find((t) => t.merchant === 'AMAZON')).toBeDefined();
  });

  it('a failed delete surfaces its error at list level, outside the edit branch (W10 T5)', async () => {
    await useCategoriesStore.getState().load();
    const repo = new TransactionsRepo(db);
    await repo.createMany([mkTxn({ merchant: 'AMAZON' })]);
    await useTransactionsStore.getState().load();
    useTransactionsStore.setState({ remove: async () => { throw new Error('locked'); } } as never);
    renderPage();

    const user = userEvent.setup();
    await screen.findByText('AMAZON');
    await user.click(screen.getByRole('button', { name: /delete amazon/i }));
    await user.click(screen.getByRole('button', { name: /confirm delete amazon/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/locked/i);
  });

  it('shows a validation error for empty merchant on save', async () => {
    await useCategoriesStore.getState().load();
    const repo = new TransactionsRepo(db);
    await repo.createMany([mkTxn({ merchant: 'AMAZON' })]);
    await useTransactionsStore.getState().load();
    renderPage();

    const user = userEvent.setup();
    await screen.findByText('AMAZON');

    await user.click(screen.getByRole('button', { name: /edit amazon/i }));
    const merchantInput = await screen.findByLabelText(/edit merchant for amazon/i);
    await user.clear(merchantInput);
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText(/merchant cannot be empty/i)).toBeInTheDocument();
    const reloaded = await repo.list();
    expect(reloaded[0].merchant).toBe('AMAZON');
  });

  it('sorts rows by date descending (most recent first)', async () => {
    await useCategoriesStore.getState().load();
    await useTransactionsStore.getState().createMany([
      mkTxn({ merchant: 'OLD',    date: '2026-01-01' }),
      mkTxn({ merchant: 'NEWEST', date: '2026-04-01' }),
      mkTxn({ merchant: 'MIDDLE', date: '2026-02-15' }),
    ]);
    renderPage();

    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    // rows[0] is the thead row; data rows follow
    const cellsByRow = rows.slice(1).map((r) =>
      within(r).getAllByRole('cell').map((c) => c.textContent),
    );
    expect(cellsByRow[0][1]).toBe('NEWEST');
    expect(cellsByRow[1][1]).toBe('MIDDLE');
    expect(cellsByRow[2][1]).toBe('OLD');
  });

  it('humanizes the Date column and never renders the raw ISO date (Wave-11 T4 miss)', async () => {
    await useCategoriesStore.getState().load();
    await useTransactionsStore.getState().createMany([
      mkTxn({ merchant: 'AMAZON', date: '2026-06-18' }),
    ]);
    renderPage();

    await screen.findByText('AMAZON');
    // Humanized 'Jun 18, 2026' shows; the raw ISO '2026-06-18' does not.
    expect(screen.getByText(formatDate('2026-06-18'))).toBeInTheDocument();
    expect(screen.getByText('Jun 18, 2026')).toBeInTheDocument();
    expect(screen.queryByText('2026-06-18')).toBeNull();
  });

  describe('Wave A: filter-empty honesty + ?view= preserving links (C30/D9)', () => {
    async function primeTwoPersonsWithBobTxns() {
      await useCategoriesStore.getState().load();
      await db.execute(
        `INSERT INTO persons (id, household_id, name, date_of_birth, target_retirement_age, annual_salary_pretax, pretax_401k_pct)
         VALUES (1, 1, 'Alice', '1990-01-01', 65, 0, 0), (2, 1, 'Bob', '1992-01-01', 65, 0, 0)`,
      );
      usePersonsStore.setState({
        persons: [
          { id: 1, name: 'Alice' } as never,
          { id: 2, name: 'Bob' } as never,
        ],
        isLoading: false, error: null,
      });
      await useTransactionsStore.getState().createMany([
        mkTxn({ merchant: 'B1', personId: 2 }),
        mkTxn({ merchant: 'B2', personId: 2 }),
        mkTxn({ merchant: 'B3', personId: 2 }),
      ]);
    }

    function renderAt(entry: string) {
      return render(
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/spending/transactions" element={<SpendingTransactions />} />
            <Route path="/spending" element={<div data-testid="spending-stub">Spending stub</div>} />
          </Routes>
        </MemoryRouter>,
      );
    }

    it('C30: filter-empty names the hidden count and the recovery', async () => {
      await primeTwoPersonsWithBobTxns();
      renderAt('/spending/transactions?view=p1');
      expect(
        await screen.findByText(
          'No transactions in this view — 3 household transactions not shown. Switch to Household to see everything.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText('No transactions match the current view.')).not.toBeInTheDocument();
    });

    it('D9: the back link preserves ?view=', async () => {
      await primeTwoPersonsWithBobTxns();
      renderAt('/spending/transactions?view=p1');
      await screen.findByText(/No transactions in this view/);
      expect(screen.getByRole('link', { name: 'Back to Spending' })).toHaveAttribute(
        'href',
        expect.stringContaining('view=p1'),
      );
    });
  });

  describe('v1.7.1 R10 — each row states its saved reimbursement state under its amount (chip A-10a)', () => {
    async function primeReimbursementRows() {
      await useCategoriesStore.getState().load();
      await useTransactionsStore.getState().createMany([
        mkTxn({ merchant: 'SKYLINE BISTRO', date: '2026-03-04', amount: 132.4,
          reimbursable: true, reimbursedAt: '2026-03-20', reimbursedAmount: 132.4 }),
        mkTxn({ merchant: 'HARBOR CAB', date: '2026-03-03', amount: 46, reimbursable: true }),
        mkTxn({ merchant: 'AMAZON', date: '2026-03-02' }),
        // Saved before R10: Reimbursable off, a stale record left behind.
        mkTxn({ merchant: 'LEGACY HOTEL', date: '2026-03-01', amount: 80,
          reimbursable: false, reimbursedAt: '2026-03-10', reimbursedAmount: 80 }),
      ]);
    }
    const rowOf = (merchant: string) =>
      screen.getByRole('cell', { name: merchant, exact: true }).closest('tr') as HTMLElement;

    it('Reimbursed / Awaiting / nothing — read from the saved row', async () => {
      await primeReimbursementRows();
      renderPage();
      await screen.findByText('SKYLINE BISTRO');
      expect(within(rowOf('SKYLINE BISTRO')).getByTestId('reimbursement-marker')).toHaveTextContent(/^Reimbursed$/);
      expect(within(rowOf('HARBOR CAB')).getByTestId('reimbursement-marker')).toHaveTextContent(/^Awaiting$/);
      expect(within(rowOf('AMAZON')).queryByTestId('reimbursement-marker')).toBeNull();
      expect(within(rowOf('LEGACY HOTEL')).queryByTestId('reimbursement-marker')).toBeNull();
    });

    it('the marker lives in the AMOUNT cell — the merchant cell keeps its exact name and no column is added (CR-R10-3)', async () => {
      await primeReimbursementRows();
      renderPage();
      await screen.findByText('SKYLINE BISTRO');
      expect(within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
        ['Date', 'Merchant', 'Category', 'Account', 'Amount', 'Actions'],
      );
      const cells = within(rowOf('SKYLINE BISTRO')).getAllByRole('cell');
      expect(cells.map((c) => c.textContent)).toEqual(
        [formatDate('2026-03-04'), 'SKYLINE BISTRO', 'Shopping', '—', '$132.40 Reimbursed', ''],
      );
      // The one accessible name that moves, deliberately: the amount cell of a
      // reimbursable row. A plain row's amount cell is byte-identical.
      expect(cells[4]).toHaveAccessibleName('$132.40 Reimbursed');
      expect(within(rowOf('HARBOR CAB')).getAllByRole('cell')[4]).toHaveAccessibleName('$46.00 Awaiting');
      expect(within(rowOf('AMAZON')).getAllByRole('cell')[4]).toHaveAccessibleName('$54.23');
      expect(within(rowOf('AMAZON')).getAllByRole('cell')[4].textContent).toBe('$54.23');
    });
  });

  it('an amount typed in front of a saved $0.00 is the amount saved; a click in and out keeps the 0 (v1.8.0 app-r15 F1)', async () => {
    const user = userEvent.setup();
    await useCategoriesStore.getState().load();
    await useTransactionsStore.getState().createMany([mkTxn({ merchant: 'ZERO ROW', amount: 0 })]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Edit ZERO ROW' }));
    const box = screen.getByLabelText('Edit amount for ZERO ROW') as HTMLInputElement;
    expect(box.value).toBe('0');
    await user.pointer([{ keys: '[MouseLeft]', target: box, offset: 0 }]);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull());
    expect((await new TransactionsRepo(db).list())[0].amount).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Edit ZERO ROW' }));
    await user.pointer([{ keys: '[MouseLeft]', target: screen.getByLabelText('Edit amount for ZERO ROW'), offset: 0 }]);
    await user.keyboard('25');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull());
    expect((await new TransactionsRepo(db).list())[0].amount).toBe(25);
  });

  it('a saved $0.00 cleared with the keys is refused, as before (v1.8.0 app-r15 F1)', async () => {
    const user = userEvent.setup();
    await useCategoriesStore.getState().load();
    await useTransactionsStore.getState().createMany([mkTxn({ merchant: 'ZERO ROW', amount: 0 })]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Edit ZERO ROW' }));
    await user.click(screen.getByLabelText('Edit amount for ZERO ROW'));
    await user.keyboard('{Backspace}');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Please enter a valid amount.')).toBeInTheDocument();
    expect((await new TransactionsRepo(db).list())[0].amount).toBe(0);
  });
});

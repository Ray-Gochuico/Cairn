import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import userEvent from '@testing-library/user-event';

// pdfjs-dist uses DOMMatrix which is not available in jsdom. Mock the extract
// module so the Spending page can be imported without pulling in pdfjs.
vi.mock('@/pdf/extract', () => ({
  extractTextItems: vi.fn().mockResolvedValue([]),
}));

// parseStatement uses the extract output — mock it to return a minimal result.
vi.mock('@/pdf/parse-statement', () => ({
  parseStatement: vi.fn().mockReturnValue({
    issuer: 'GENERIC',
    transactions: [
      { date: '2026-03-01', merchantRaw: 'MOCK MERCHANT', merchant: 'MOCK MERCHANT', amount: 10.00 },
    ],
  }),
}));

// archiveStatementPdf touches the Tauri fs plugin, which is unavailable in
// jsdom. Mock the whole module; the no-folder path never calls it anyway.
vi.mock('@/lib/statements-archive', () => ({
  archiveStatementPdf: vi.fn().mockResolvedValue(null),
  resolveArchivePath: vi.fn(),
}));
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { useHouseholdStore } from '@/stores/household-store';
import { TransactionsRepo } from '@/domain/transactions';
import { AccountsRepo } from '@/domain/accounts';
import { AccountType } from '@/types/enums';
import { MemoryRouter } from 'react-router-dom';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { useCategoriesStore } from '@/stores/categories-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useHousingPaymentsStore } from '@/stores/housing-payments-store';
import { useVehicleLeasesStore } from '@/stores/vehicle-leases-store';
import { HousingPaymentsRepo } from '@/domain/housing-payments';
import { VehicleLeasesRepo } from '@/domain/vehicle-leases';
import Spending from '@/pages/Spending';
import { formatDate } from '@/lib/format';
import { parseCsv } from '@/lib/import/parse-csv';
import { validateTransactionRow } from '@/lib/import/validators/transaction-validator';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PersonsRepo } from '@/domain/persons';
import type { Transaction, Person } from '@/types/schema';
import { REFUNDS_HOUSEHOLD } from '../helpers/refunds-household';

const mig = (file: string) => ({
  version: file,
  sql: readFileSync(resolve(__dirname, `../../src/db/migrations/${file}.sql`), 'utf-8'),
});

function renderPage() {
  return render(
    <MemoryRouter>
      <Spending />
    </MemoryRouter>,
  );
}

// The W10 loading-gate test overrides transactions.load with a no-op; capture
// + restore the real load each beforeEach so later DB-backed tests hydrate.
const realTransactionsLoad = useTransactionsStore.getState().load;

describe('Spending page', () => {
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
      mig('0036_add_rent_lease_tracking'),
      // 0051: PersonsRepo.create now writes monthly_expense_baseline.
      mig('0051_person_expense_baseline'),
    ]);
    setDatabase(db);
    useCategoriesStore.setState({ categories: [], isLoading: false, error: null });
    useTransactionsStore.setState({ transactions: [], isLoading: false, error: null, load: realTransactionsLoad });
    usePersonsStore.setState({ persons: [], isLoading: false, error: null });
    useAccountsStore.setState({ accounts: [], isLoading: false, error: null });
    useSettingsStore.setState({ settings: null, isLoading: false, error: null });
    useHousingPaymentsStore.setState({
      housingPayments: [],
      isLoading: false,
      error: null,
    });
    useVehicleLeasesStore.setState({
      vehicleLeases: [],
      isLoading: false,
      error: null,
    });
  });

  afterEach(async () => {
    await db.close();
  });

  it('(a) renders the unified drop zone and an empty-state message when there are no transactions', async () => {
    renderPage();

    // Drop zone is visible (unified statements + CSVs)
    expect(
      screen.getByText(/drop pdfs or csvs here/i),
    ).toBeInTheDocument();

    // File input for drag-and-drop should be present
    expect(
      screen.getByLabelText(/transactions pdf or csv/i),
    ).toBeInTheDocument();

    // Empty state message
    await waitFor(() => {
      expect(
        screen.getByText(/no transactions yet/i),
      ).toBeInTheDocument();
    });
    // Canonical EmptyState shape: the title is the medium-weight line.
    expect(screen.getByText(/no transactions yet/i)).toHaveClass('font-medium');
  });

  it('gates "No transactions yet" behind load settlement, keeping the drop zone visible (W10 T1)', () => {
    useTransactionsStore.setState({ transactions: [], isLoading: true, error: null, load: async () => {} } as never);
    renderPage();
    // Drop zone stays available even while loading — importing is never blocked.
    expect(screen.getByText(/drop pdfs or csvs here/i)).toBeInTheDocument();
    // But the false-empty copy is suppressed until settled.
    expect(screen.queryByText(/no transactions yet/i)).not.toBeInTheDocument();
  });

  it('(a2) does not render the legacy standalone "Import CSV" button in the header', () => {
    renderPage();
    // The unified drop zone is present.
    expect(
      screen.getByText(/drop pdfs or csvs here/i),
    ).toBeInTheDocument();
    // The old standalone "Import CSV" button is gone.
    expect(screen.queryByRole('button', { name: /^import csv$/i })).toBeNull();
  });

  it('(b) with seeded transactions in the store, the list renders them with category names', async () => {
    // Pre-seed: insert categories and transactions directly via the store
    await useCategoriesStore.getState().load();

    // Insert two transactions directly in the DB
    const txn1: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-05', merchant: 'AMAZON', merchantRaw: 'AMAZON.COM',
      amount: 54.23, categoryId: 37 /* Shopping */, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'mar.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    const txn2: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-06', merchant: 'STARBUCKS', merchantRaw: 'STARBUCKS #1',
      amount: 7.50, categoryId: 32 /* Food & Drink */, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'mar.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };

    await useTransactionsStore.getState().createMany([txn1, txn2]);

    renderPage();

    // Both merchant names should appear (may appear in both top-merchants and transactions list)
    await waitFor(() => {
      expect(screen.getAllByText('AMAZON').length).toBeGreaterThan(0);
      expect(screen.getAllByText('STARBUCKS').length).toBeGreaterThan(0);
    });

    // Category names should appear
    await waitFor(() => {
      expect(screen.getByText('Shopping')).toBeInTheDocument();
      expect(screen.getByText('Food & Drink')).toBeInTheDocument();
    });
  });

  it('(cents) renders transaction-grain amounts with thousands separators and signed credits (Wave 11 T5)', async () => {
    await useCategoriesStore.getState().load();
    const big: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-05', merchant: 'BIG PURCHASE', merchantRaw: 'BIG',
      amount: 6846.84, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: null, reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    const credit: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-06', merchant: 'REFUND', merchantRaw: 'REFUND',
      amount: -2450, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: null, reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([big, credit]);
    renderPage();
    await waitFor(() => {
      expect(screen.getAllByText('$6,846.84').length).toBeGreaterThan(0);
    });
    expect(screen.getByText('−$2,450.00')).toBeInTheDocument(); // v1.7.1 M1: re-targeted — the credit's true minus
  });

  it('(hero) renders the glance hero with range tabs on a seeded-transactions page', async () => {
    await useCategoriesStore.getState().load();
    await useTransactionsStore.getState().createMany([
      {
        householdId: 1, date: '2026-03-05', merchant: 'AMAZON', merchantRaw: null,
        amount: 54.23, categoryId: 37, sourceAccountId: null, propertyId: null,
        vehicleId: null, personId: null, sourcePdfFilename: null, reimbursable: false,
        reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
      },
    ]);
    renderPage();
    const hero = await screen.findByTestId('spending-hero');
    expect(within(hero).getByRole('tablist')).toBeInTheDocument();
    // Round-3 S12: the default range is data-anchored. This file runs on the
    // REAL clock and the seeded history is fixed at 2026-03 (always older than
    // the current month), so the hero opens on Last 12 months.
    expect(within(hero).getByRole('tab', { name: 'Last 12 months' })).toHaveAttribute('aria-selected', 'true');
  });

  it('(c) shows top merchants, subscription count, and awaiting-reimbursement row', async () => {
    await useCategoriesStore.getState().load();

    // A recurring trio (NETFLIX, ~monthly, same amount)
    const netflixBase: Omit<Transaction, 'id'> = {
      householdId: 1, merchant: 'NETFLIX', merchantRaw: 'NETFLIX.COM',
      amount: 15.49, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'mar.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
      date: '2026-01-09',
    };
    // One pending reimbursable transaction
    const reimbursableTxn: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-10', merchant: 'ACME EXPENSE', merchantRaw: 'ACME EXPENSE',
      amount: 200, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'mar.pdf', reimbursable: true,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };

    await useTransactionsStore.getState().createMany([
      { ...netflixBase, date: '2026-01-09' },
      { ...netflixBase, date: '2026-02-09' },
      { ...netflixBase, date: '2026-03-09' },
      reimbursableTxn,
    ]);

    renderPage();

    // Top merchants section renders (as a BarChartCard — merchant names appear in Recharts SVG
    // which jsdom may not expose as queryable text, so we assert the section heading instead).
    // NETFLIX appears reliably as DOM text in the recent-transactions list.
    await waitFor(() => {
      expect(screen.getByRole('region', { name: /top merchants/i })).toBeInTheDocument();
      expect(screen.getAllByText('NETFLIX').length).toBeGreaterThan(0);
    });

    // Subscriptions section shows 1 service
    await waitFor(() => {
      expect(
        screen.getByText(/1 service/i),
      ).toBeInTheDocument();
    });

    // Awaiting reimbursement section shows the reimbursable transaction
    await waitFor(() => {
      expect(screen.getAllByText('ACME EXPENSE').length).toBeGreaterThan(0);
      expect(
        screen.getByRole('button', { name: /mark reimbursed/i }),
      ).toBeInTheDocument();
    });
  });

  it('humanizes dates in the Recent transactions list and awaiting-reimbursement row (Wave-11 T4 miss)', async () => {
    await useCategoriesStore.getState().load();
    const recent: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-06-18', merchant: 'AMAZON', merchantRaw: 'AMAZON.COM',
      amount: 54.23, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: null, reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    const pending: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-05-02', merchant: 'ACME EXPENSE', merchantRaw: 'ACME',
      amount: 200, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: null, reimbursable: true,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([recent, pending]);
    renderPage();

    await screen.findByRole('heading', { name: /recent transactions/i });
    // Recent-transactions Date column humanizes; raw ISO never renders.
    expect(screen.getByText('Jun 18, 2026')).toBeInTheDocument();
    expect(screen.getByText(formatDate('2026-06-18'))).toBeInTheDocument();
    expect(screen.queryByText('2026-06-18')).toBeNull();
    // Awaiting-reimbursement row date humanizes too (the reimbursable txn
    // also appears in the recent list, so it renders more than once).
    expect(screen.getAllByText('May 2, 2026').length).toBeGreaterThan(0);
    expect(screen.getAllByText(formatDate('2026-05-02')).length).toBeGreaterThan(0);
    expect(screen.queryByText('2026-05-02')).toBeNull();
  });

  it('the awaiting-reimbursement row keeps the merchant and its date apart in its text (v1.8.0 app-r7 A7)', async () => {
    await useCategoriesStore.getState().load();
    const pending: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-12-05', merchant: 'Harbor Cab Co', merchantRaw: 'HARBOR CAB CO',
      amount: 46, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: null, reimbursable: true,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([pending]);
    renderPage();
    const section = await screen.findByRole('region', { name: 'Awaiting reimbursement' });
    const row = await within(section).findByRole('listitem');
    expect(row.firstElementChild!.textContent).toMatch(/^Harbor Cab Co\sDec 5, 2026$/);
  });

  it('(open-all) shows an "Open all transactions" link to the sub-route when transactions exist', async () => {
    await useCategoriesStore.getState().load();
    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-05', merchant: 'AMAZON', merchantRaw: 'AMAZON.COM',
      amount: 54.23, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'mar.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([txn]);
    renderPage();

    const link = await screen.findByRole('link', { name: /open all transactions/i });
    expect(link).toHaveAttribute('href', '/spending/transactions');
  });

  it('(e) clicking a transaction row Edit button opens the edit dialog', async () => {
    await useCategoriesStore.getState().load();
    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-05', merchant: 'AMAZON', merchantRaw: 'AMAZON.COM',
      amount: 54.23, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'mar.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([txn]);
    renderPage();

    const user = userEvent.setup();
    const editButton = await screen.findByRole('button', { name: /edit amazon/i });
    await user.click(editButton);

    expect(await screen.findByText('Edit transaction')).toBeInTheDocument();
    expect(screen.getByLabelText('Merchant')).toHaveValue('AMAZON');
  });

  it('(f) honors the ?view=p1 filter — shows only that person\'s transactions', async () => {
    await useCategoriesStore.getState().load();

    // Persons must be inserted in the DB — the page's mount effect calls
    // loadPersons(), which would overwrite a usePersonsStore.setState seed.
    const mkPerson = (name: string): Omit<Person, 'id'> => ({
      householdId: 1, name, dateOfBirth: '1990-01-01', targetRetirementAge: 65,
      annualSalaryPretax: 0, expectedBonus: 0, expectedBonusFrequency: 'ANNUAL',
      bonusIsConsistent: true, expectedCommission: 0,
      expectedCommissionFrequency: 'MONTHLY', employmentType: 'SALARY_NO_OT',
      hourlyRate: null, regularHoursPerWeek: 40, otThresholdHoursPerWeek: null,
      pretax401kPct: 0, healthInsuranceMonthlyPremium: 0, dependentCareFsaMonthly: 0,
      hsaMonthlyContribution: 0, hsaEligible: false,
    });
    const personsRepo = new PersonsRepo(db);
    await personsRepo.create(mkPerson('Alex')); // id 1
    await personsRepo.create(mkPerson('Sam'));  // id 2

    const mk = (over: Partial<Omit<Transaction, 'id'>>): Omit<Transaction, 'id'> => ({
      householdId: 1, date: '2026-03-05', merchant: 'X', merchantRaw: 'X', amount: 10,
      categoryId: 37, sourceAccountId: null, propertyId: null, vehicleId: null,
      personId: null, sourcePdfFilename: 'm.pdf', reimbursable: false, reimbursedAt: null,
      reimbursedAmount: null, isRecurring: false, notes: null, ...over,
    });
    await useTransactionsStore.getState().createMany([
      mk({ merchant: 'ALEXMART', personId: 1 }),
      mk({ merchant: 'SAMSHOP', personId: 2 }),
    ]);

    render(
      <MemoryRouter initialEntries={['/spending?view=p1']}>
        <Spending />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('ALEXMART').length).toBeGreaterThan(0);
      expect(screen.queryByText('SAMSHOP')).not.toBeInTheDocument();
    });
  });

  it("(f2) ?view=p1 scopes the Money-in inflow tile to person 1's salary (round-3 T21)", async () => {
    await useCategoriesStore.getState().load();
    // Persons must be in the DB — the page's mount effect calls loadPersons().
    const mkPerson = (name: string, salary: number): Omit<Person, 'id'> => ({
      householdId: 1, name, dateOfBirth: '1990-01-01', targetRetirementAge: 65,
      annualSalaryPretax: salary, expectedBonus: 0, expectedBonusFrequency: 'ANNUAL',
      bonusIsConsistent: true, expectedCommission: 0,
      expectedCommissionFrequency: 'MONTHLY', employmentType: 'SALARY_NO_OT',
      hourlyRate: null, regularHoursPerWeek: 40, otThresholdHoursPerWeek: null,
      pretax401kPct: 0, healthInsuranceMonthlyPremium: 0, dependentCareFsaMonthly: 0,
      hsaMonthlyContribution: 0, hsaEligible: false,
    });
    const personsRepo = new PersonsRepo(db);
    await personsRepo.create(mkPerson('Alex', 120000)); // id 1 → $10,000/mo
    await personsRepo.create(mkPerson('Sam', 60000));   // id 2 → $5,000/mo

    // One transaction so the cashflow section renders.
    await useTransactionsStore.getState().createMany([
      {
        householdId: 1, date: '2026-03-05', merchant: 'X', merchantRaw: 'X', amount: 10,
        categoryId: 37, sourceAccountId: null, propertyId: null, vehicleId: null,
        personId: 1, sourcePdfFilename: 'm.pdf', reimbursable: false, reimbursedAt: null,
        reimbursedAmount: null, isRecurring: false, notes: null,
      },
    ]);

    render(
      <MemoryRouter initialEntries={['/spending?view=p1']}>
        <Spending />
      </MemoryRouter>,
    );

    // Inflow = ONLY person 1's 120,000 / 12 = $10,000.00; the household
    // figure ($15,000.00) must not appear anywhere.
    await waitFor(() => {
      expect(screen.getByText('$10,000.00')).toBeInTheDocument();
    });
    expect(screen.queryByText('$15,000.00')).not.toBeInTheDocument();
  });

  it('(g) Export CSV downloads the transactions table with FK names resolved', async () => {
    await useCategoriesStore.getState().load();

    // FK targets: one account (id 1) and one person (id 1) in the DB.
    const personsRepo = new PersonsRepo(db);
    await personsRepo.create({
      householdId: 1, name: 'Alex', dateOfBirth: '1990-01-01', targetRetirementAge: 65,
      annualSalaryPretax: 0, expectedBonus: 0, expectedBonusFrequency: 'ANNUAL',
      bonusIsConsistent: true, expectedCommission: 0,
      expectedCommissionFrequency: 'MONTHLY', employmentType: 'SALARY_NO_OT',
      hourlyRate: null, regularHoursPerWeek: 40, otThresholdHoursPerWeek: null,
      pretax401kPct: 0, healthInsuranceMonthlyPremium: 0, dependentCareFsaMonthly: 0,
      hsaMonthlyContribution: 0, hsaEligible: false,
    });
    await db.execute(
      `INSERT INTO accounts
        (id, household_id, owner_person_id, beneficiary_dependent_id, name,
         institution, type, crypto_wallet_address, auto_fetch_enabled,
         excluded_from_net_worth, allow_margin, state_of_plan)
       VALUES (1, 1, NULL, NULL, 'Chase Checking', NULL, 'ACCOUNT_CASH', NULL, 0, 0, 0, NULL)`,
    );

    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-05', merchant: 'AMAZON', merchantRaw: 'AMAZON.COM',
      amount: 54.23, categoryId: 37 /* Shopping */, sourceAccountId: 1, propertyId: null,
      vehicleId: null, personId: 1, sourcePdfFilename: 'mar.pdf', reimbursable: true,
      reimbursedAt: '2026-04-01', reimbursedAmount: 20, isRecurring: false, notes: 'gift',
    };
    await useTransactionsStore.getState().createMany([txn]);

    let capturedCsv = '';
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      void (b as Blob).text().then((t) => { capturedCsv = t; });
      return 'blob:mock';
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    renderPage();

    const user = userEvent.setup();
    const exportButton = await screen.findByRole('button', { name: /export csv/i });
    await user.click(exportButton);
    await Promise.resolve();

    expect(capturedCsv.split('\n')[0]).toBe(
      'date,merchant,amount,category,account,person,reimbursable,reimbursed_at,reimbursed_amount,notes',
    );
    expect(capturedCsv.split('\n')[1]).toBe(
      '2026-03-05,AMAZON,54.23,Shopping,Chase Checking,Alex,true,2026-04-01,20,gift',
    );

    createSpy.mockRestore();
    revokeSpy.mockRestore();
  });

  it('(h) a confirmed import with no archive folder still saves, with no warning', async () => {
    await useCategoriesStore.getState().load();
    renderPage();

    const user = userEvent.setup();
    const fileInput = screen.getByLabelText('Transactions PDF or CSV');
    // A minimal File — extractTextItems/parseStatement are mocked in this
    // suite's setup, so the bytes content is irrelevant.
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'mar.pdf', {
      type: 'application/pdf',
    });
    await user.upload(fileInput, file);

    // The review modal opens; confirm the import.
    await screen.findByText('Review transactions');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => {
      expect(screen.queryByText('Review transactions')).not.toBeInTheDocument();
    });
    // No archive folder configured ⇒ no archiving warning is shown.
    expect(screen.queryByText(/could not archive/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/archive folder not found/i)).not.toBeInTheDocument();
  });

  it('(d) shows cashflow section with inflow, outflow, and net given seeded persons + transactions', async () => {
    await useCategoriesStore.getState().load();

    // Seed a person with $120,000/yr salary → $10,000/mo inflow estimate
    usePersonsStore.setState({
      persons: [
        {
          id: 1,
          householdId: 1,
          name: 'Alice',
          dateOfBirth: '1990-01-01',
          targetRetirementAge: 65,
          annualSalaryPretax: 120000,
          expectedBonus: 0,
          expectedBonusFrequency: 'ANNUAL',
          bonusIsConsistent: true,
          expectedCommission: 0,
          expectedCommissionFrequency: 'MONTHLY',
          employmentType: 'SALARY_NO_OT',
          hourlyRate: null,
          regularHoursPerWeek: 40,
          otThresholdHoursPerWeek: null,
          pretax401kPct: 0,
          healthInsuranceMonthlyPremium: 0,
          dependentCareFsaMonthly: 0,
          hsaMonthlyContribution: 0,
          hsaEligible: false,
        },
      ],
      isLoading: false,
      error: null,
    });

    // A recent transaction within the 30-day window
    const recentDate = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: recentDate, merchant: 'GROCERY', merchantRaw: 'GROCERY',
      amount: 200, categoryId: null, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'test.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };

    await useTransactionsStore.getState().createMany([txn]);

    renderPage();

    await waitFor(() => {
      // Cashflow section heading
      expect(screen.getByText(/money in vs out/i)).toBeInTheDocument();
    });

    // Inflow label and outflow label
    await waitFor(() => {
      // Wave-9 F12 relabel: gross-labeled tiles, no bare "Net" verdict tile.
      expect(screen.getAllByText(/gross income \(est\.\)/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/money out/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/gross minus spending/i).length).toBeGreaterThan(0);
    });
  });

  it('Money in vs out stacks on narrow screens and the edit glyph is an svg icon (round-2 D2)', async () => {
    // Seed transactions exactly as the cashflow test above does (same
    // real-clock recent-date idiom — this file is on the grandfathered
    // real-clock allowlist; do NOT add fake timers here).
    await useCategoriesStore.getState().load();
    const recentDate = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: recentDate, merchant: 'GROCERY', merchantRaw: 'GROCERY',
      amount: 200, categoryId: null, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'test.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([txn]);

    renderPage();

    const heading = await screen.findByText(/money in vs out/i);
    const grid = heading.parentElement!.querySelector('.grid') as HTMLElement;
    expect(grid.className).toContain('grid-cols-1');
    expect(grid.className).toContain('sm:grid-cols-3');

    const editButtons = screen.getAllByRole('button', { name: /^edit /i });
    expect(editButtons.length).toBeGreaterThan(0);
    for (const b of editButtons) {
      expect(b.textContent).not.toContain('✏️');
      expect(b.querySelector('svg')).not.toBeNull();
    }
  });

  it('money in/out tiles are shared MetricCards inside the responsive grid (wave-7 W5)', async () => {
    // Seed transactions exactly as the 'Money in vs out stacks…' test above
    // does (same real-clock recent-date idiom — grandfathered allowlist file).
    await useCategoriesStore.getState().load();
    const recentDate = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: recentDate, merchant: 'GROCERY', merchantRaw: 'GROCERY',
      amount: 200, categoryId: null, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'test.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([txn]);

    renderPage();

    const heading = await screen.findByText(/money in vs out/i);
    const grid = heading.parentElement!.querySelector('.grid') as HTMLElement;
    // Wave-6 responsive contract preserved on the SAME element…
    expect(grid.className).toContain('grid-cols-1');
    expect(grid.className).toContain('sm:grid-cols-3');
    // …and the tiles are now the shared primitive.
    expect(within(grid).getAllByTestId('metric-card')).toHaveLength(3);
    // Wave-9 F12 relabel: inflow reads as gross; no surplus/deficit verdict.
    expect(within(grid).getByText(/pre-tax salary — taxes not deducted/i)).toBeInTheDocument();
    expect(within(grid).queryByText('Surplus')).not.toBeInTheDocument();
    expect(within(grid).queryByText('Deficit')).not.toBeInTheDocument();
  });

  it('labels inflow as gross and renders NO surplus/deficit verdict (wave-9 F12)', async () => {
    // Gross-vs-post-tax netting can't honestly stamp "Surplus"/"Deficit" —
    // a household ~$1.3k/mo in deficit read "+$3,667 Surplus" pre-fix.
    await useCategoriesStore.getState().load();
    const recentDate = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: recentDate, merchant: 'GROCERY', merchantRaw: 'GROCERY',
      amount: 200, categoryId: null, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'test.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([txn]);

    renderPage();

    expect(await screen.findByText('Gross income (est.)')).toBeInTheDocument();
    expect(screen.getByText(/pre-tax salary — taxes not deducted/i)).toBeInTheDocument();
    expect(screen.queryByText('Surplus')).not.toBeInTheDocument();
    expect(screen.queryByText('Deficit')).not.toBeInTheDocument();
    expect(screen.getByText('Gross minus spending')).toBeInTheDocument();
  });

  it('M1 (D-M1-7): "Gross minus spending" below zero leads with one true minus — "−$200.00", the sign before the symbol', async () => {
    // Same fixture and real-clock idiom as the wave-9 F12 test above (grandfathered allowlist file).
    await useCategoriesStore.getState().load();
    const recentDate = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: recentDate, merchant: 'GROCERY', merchantRaw: 'GROCERY',
      amount: 200, categoryId: null, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'test.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([txn]);

    renderPage();

    expect(await screen.findByText('Gross income (est.)')).toBeInTheDocument();
    const card = screen.getByText('Gross minus spending').closest('[data-testid="metric-card"]') as HTMLElement;
    expect(within(card).getByTestId('metric-card-value').textContent).toBe('−$200.00');
  });

  it('M1 review: "Gross minus spending" at exactly zero reads "+$0.00" — the zero arm keeps the "+" register, never a signed "−$0.00"', async () => {
    // Same real-clock idiom as the D-M1-7 test above, with the one transaction OUTSIDE
    // the 30-day window and no salaried person: inflow 0, outflow 0, net exactly 0.
    await useCategoriesStore.getState().load();
    const oldDate = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: oldDate, merchant: 'GROCERY', merchantRaw: 'GROCERY',
      amount: 200, categoryId: null, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'test.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([txn]);

    renderPage();

    expect(await screen.findByText('Gross income (est.)')).toBeInTheDocument();
    const card = screen.getByText('Gross minus spending').closest('[data-testid="metric-card"]') as HTMLElement;
    expect(within(card).getByTestId('metric-card-value').textContent).toBe('+$0.00');
  });

  it('the "Gross minus spending" note keeps its words: it wraps inside its card instead of being cut with an ellipsis (v1.8.0 app-r8 B8)', async () => {
    await useCategoriesStore.getState().load();
    const txn: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-01', merchant: 'GROCERY', merchantRaw: 'GROCERY',
      amount: 200, categoryId: null, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'test.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([txn]);

    renderPage();

    expect(await screen.findByText('Gross income (est.)')).toBeInTheDocument();
    const card = screen.getByText('Gross minus spending').closest('[data-testid="metric-card"]') as HTMLElement;
    const note = within(card).getByText("Not take-home surplus — taxes aren't deducted");
    expect(note).not.toHaveClass('truncate');
    expect(note).toHaveClass('break-words');
    const inflowCard = screen.getByText('Gross income (est.)').closest('[data-testid="metric-card"]') as HTMLElement;
    expect(within(inflowCard).getByText('Pre-tax salary — taxes not deducted')).toHaveClass('truncate');
  });

  it('(e) imports a transaction CSV end-to-end via the unified import surface', async () => {
    await useCategoriesStore.getState().load();
    useHouseholdStore.setState({
      household: {
        id: 1,
        name: 'My household',
        currency: 'USD',
        monthlyExpenseBaseline: 5000,
        emergencyFundMonths: 6,
        equityCadence: 'YEARLY',
      } as never,
      isLoading: false,
      error: null,
    });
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
    useAccountsStore.setState({
      accounts: [
        {
          id: accountId,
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
        },
      ],
      isLoading: false,
      error: null,
    });

    renderPage();

    // Drop a CSV onto the unified file input (no separate "Import CSV" button anymore).
    const file = new File(
      ['date,account,amount,merchant,category,reimbursable\n2024-03-15,Chase Checking,20.00,STARBUCKS,,no\n'],
      'txns.csv',
      { type: 'text/csv' },
    );
    const input = screen.getByLabelText(/transactions pdf or csv/i) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    fireEvent.change(input);

    await screen.findByRole('dialog');
    expect(screen.getByText(/import transactions from csv/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^commit/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const repo = new TransactionsRepo(db);
    const all = await repo.list();
    const imported = all.find((t) => t.merchant === 'STARBUCKS');
    expect(imported).toBeDefined();
    expect(imported?.amount).toBe(20);
    expect(imported?.sourceAccountId).toBe(accountId);
  });

  it('(unified-csv) routes a dropped CSV through the CSV preview modal', async () => {
    await useCategoriesStore.getState().load();
    useHouseholdStore.setState({
      household: { id: 1, name: 'My household', currency: 'USD', monthlyExpenseBaseline: 5000, emergencyFundMonths: 6, equityCadence: 'YEARLY' } as never,
      isLoading: false,
      error: null,
    });
    const accountsRepo = new AccountsRepo(db);
    const accountId = await accountsRepo.create({
      householdId: 1, ownerPersonId: null, beneficiaryDependentId: null,
      name: 'Chase Checking', institution: null, type: AccountType.ACCOUNT_CASH,
      cryptoWalletAddress: null, autoFetchEnabled: false, excludedFromNetWorth: false,
      stateOfPlan: null, accentColor: null,
    });
    useAccountsStore.setState({
      accounts: [{
        id: accountId, householdId: 1, ownerPersonId: null, beneficiaryDependentId: null,
        name: 'Chase Checking', institution: null, type: AccountType.ACCOUNT_CASH,
        cryptoWalletAddress: null, autoFetchEnabled: false, excludedFromNetWorth: false,
        stateOfPlan: null, accentColor: null,
      }],
      isLoading: false,
      error: null,
    });

    renderPage();

    const file = new File(
      ['date,account,amount,merchant,category,reimbursable\n2024-03-15,Chase Checking,20.00,STARBUCKS,,no\n'],
      'txns.csv',
      { type: 'text/csv' },
    );
    const input = screen.getByLabelText(/transactions pdf or csv/i) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    fireEvent.change(input);

    // The CSV preview modal opens (not the PDF Review modal).
    await screen.findByRole('dialog');
    expect(screen.getByText(/import transactions from csv/i)).toBeInTheDocument();
    expect(screen.queryByText(/review transactions/i)).toBeNull();
  });

  it('(unified-pdf) still routes a dropped PDF through the PDF review modal (regression)', async () => {
    await useCategoriesStore.getState().load();
    renderPage();

    const user = userEvent.setup();
    const fileInput = screen.getByLabelText(/transactions pdf or csv/i);
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'mar.pdf', {
      type: 'application/pdf',
    });
    await user.upload(fileInput, pdf);

    // The PDF review modal opens (not the CSV import modal).
    await screen.findByText(/review transactions/i);
    expect(screen.queryByText(/import transactions from csv/i)).toBeNull();
  });

  it('(unified-skip) silently skips unsupported file types in the drop handler', async () => {
    await useCategoriesStore.getState().load();
    renderPage();

    // Drop a .txt file — filtered out at the drop layer; no modal opens.
    const handle = screen.getByText(/drop pdfs or csvs here/i).closest('div')!;
    const txt = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    const dataTransfer = { files: [txt], types: ['Files'] };
    fireEvent.drop(handle, { dataTransfer });

    // No modal opens.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/review transactions/i)).toBeNull();
  });

  it('(recurring-obligations) shows the tile when rentals/leases exist', async () => {
    await useCategoriesStore.getState().load();

    await new HousingPaymentsRepo(db).create({
      householdId: 1,
      ownerPersonId: null,
      name: 'Apt',
      monthlyAmount: 2400,
      startDate: '2025-01-01',
      endDate: null,
    });
    await new VehicleLeasesRepo(db).create({
      householdId: 1,
      ownerPersonId: null,
      name: 'Tesla',
      monthlyAmount: 599,
      startDate: '2025-01-01',
      endDate: null,
    });

    renderPage();

    expect(
      await screen.findByText(/Recurring obligations/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/\$2,999/)).toBeInTheDocument();
  });

  it('(recurring-obligations-split) shows rent vs lease dollar breakdown', async () => {
    await useCategoriesStore.getState().load();

    await new HousingPaymentsRepo(db).create({
      householdId: 1,
      ownerPersonId: null,
      name: 'Apt',
      monthlyAmount: 2400,
      startDate: '2025-01-01',
      endDate: null,
    });
    await new HousingPaymentsRepo(db).create({
      householdId: 1,
      ownerPersonId: null,
      name: 'Storage',
      monthlyAmount: 95,
      startDate: '2025-01-01',
      endDate: null,
    });
    await new VehicleLeasesRepo(db).create({
      householdId: 1,
      ownerPersonId: null,
      name: 'Tesla',
      monthlyAmount: 450,
      startDate: '2025-01-01',
      endDate: null,
    });

    renderPage();

    await screen.findByText(/Recurring obligations/i);
    // Combined total still present.
    expect(screen.getByText(/\$2,945/)).toBeInTheDocument();
    // Rent line: 2400 + 95 = 2495 across 2 rentals.
    expect(screen.getByText(/\$2,495/)).toBeInTheDocument();
    expect(screen.getByText(/Rent · 2 rentals/i)).toBeInTheDocument();
    // Lease line: 450 across 1 lease.
    expect(screen.getByText(/\$450/)).toBeInTheDocument();
    expect(screen.getByText(/Leases · 1 lease/i)).toBeInTheDocument();
  });

  it('Recurring/Subscriptions/Reimbursement sections render as shared Cards (wave-7 W5)', async () => {
    await useCategoriesStore.getState().load();

    // Rentals + leases exactly as the recurring-obligations test seeds them…
    await new HousingPaymentsRepo(db).create({
      householdId: 1,
      ownerPersonId: null,
      name: 'Apt',
      monthlyAmount: 2400,
      startDate: '2025-01-01',
      endDate: null,
    });
    await new VehicleLeasesRepo(db).create({
      householdId: 1,
      ownerPersonId: null,
      name: 'Tesla',
      monthlyAmount: 450,
      startDate: '2025-01-01',
      endDate: null,
    });

    // …AND transactions exactly as the subscriptions/reimbursement test (c)
    // seeds them, so all three sections mount together.
    const netflixBase: Omit<Transaction, 'id'> = {
      householdId: 1, merchant: 'NETFLIX', merchantRaw: 'NETFLIX.COM',
      amount: 15.49, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'mar.pdf', reimbursable: false,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
      date: '2026-01-09',
    };
    const reimbursableTxn: Omit<Transaction, 'id'> = {
      householdId: 1, date: '2026-03-10', merchant: 'ACME EXPENSE', merchantRaw: 'ACME EXPENSE',
      amount: 200, categoryId: 37, sourceAccountId: null, propertyId: null,
      vehicleId: null, personId: null, sourcePdfFilename: 'mar.pdf', reimbursable: true,
      reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
    };
    await useTransactionsStore.getState().createMany([
      { ...netflixBase, date: '2026-01-09' },
      { ...netflixBase, date: '2026-02-09' },
      { ...netflixBase, date: '2026-03-09' },
      reimbursableTxn,
    ]);

    renderPage();

    expect(await screen.findByTestId('spending-recurring-card')).toBeInTheDocument();
    expect(screen.getByTestId('spending-subscriptions-card')).toBeInTheDocument();
    expect(screen.getByTestId('spending-reimbursement-card')).toBeInTheDocument();
    // Copy contract survives the wrapper swap.
    expect(screen.getByText(/active rent \+ vehicle leases/i)).toBeInTheDocument();
  });

  it('(unified-errors) surfaces a per-file error pane when a CSV file read fails', async () => {
    await useCategoriesStore.getState().load();
    useHouseholdStore.setState({
      household: { id: 1, name: 'My household', currency: 'USD', monthlyExpenseBaseline: 5000, emergencyFundMonths: 6, equityCadence: 'YEARLY' } as never,
      isLoading: false,
      error: null,
    });
    const accountsRepo = new AccountsRepo(db);
    const accountId = await accountsRepo.create({
      householdId: 1, ownerPersonId: null, beneficiaryDependentId: null,
      name: 'Chase Checking', institution: null, type: AccountType.ACCOUNT_CASH,
      cryptoWalletAddress: null, autoFetchEnabled: false, excludedFromNetWorth: false,
      stateOfPlan: null, accentColor: null,
    });
    useAccountsStore.setState({
      accounts: [{
        id: accountId, householdId: 1, ownerPersonId: null, beneficiaryDependentId: null,
        name: 'Chase Checking', institution: null, type: AccountType.ACCOUNT_CASH,
        cryptoWalletAddress: null, autoFetchEnabled: false, excludedFromNetWorth: false,
        stateOfPlan: null, accentColor: null,
      }],
      isLoading: false,
      error: null,
    });

    renderPage();

    const goodFile = new File(
      ['date,account,amount,merchant,category,reimbursable\n2024-03-15,Chase Checking,20.00,STARBUCKS,,no\n'],
      'good.csv',
      { type: 'text/csv' },
    );
    const badFile = new File(['x'], 'bad.csv', { type: 'text/csv' });
    // Force the bad file's .text() to reject.
    Object.defineProperty(badFile, 'text', {
      value: () => Promise.reject(new Error('read failed')),
      configurable: true,
    });

    const input = screen.getByLabelText(/transactions pdf or csv/i) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [goodFile, badFile], configurable: true });
    fireEvent.change(input);

    // Error pane lists the bad file.
    await waitFor(() => expect(screen.getByText(/bad\.csv/)).toBeInTheDocument());
    // The good file still opens the CSV modal.
    expect(screen.getByText(/import transactions from csv/i)).toBeInTheDocument();
  });

  describe('v1.7.1 R10 — reimbursement state in Recent transactions; the CSV round trip (chip A-10a)', () => {
    const mk = (over: Partial<Omit<Transaction, 'id'>>): Omit<Transaction, 'id'> => ({
      householdId: 1, date: '2026-03-05', merchant: 'X', merchantRaw: null, amount: 10,
      categoryId: 37, sourceAccountId: 1, propertyId: null, vehicleId: null,
      personId: null, sourcePdfFilename: null, reimbursable: false, reimbursedAt: null,
      reimbursedAmount: null, isRecurring: false, notes: null, ...over,
    });
    async function primeAccount() {
      await db.execute(
        `INSERT INTO accounts
          (id, household_id, owner_person_id, beneficiary_dependent_id, name,
           institution, type, crypto_wallet_address, auto_fetch_enabled,
           excluded_from_net_worth, allow_margin, state_of_plan)
         VALUES (1, 1, NULL, NULL, 'Chase Checking', NULL, 'ACCOUNT_CASH', NULL, 0, 0, 0, NULL)`,
      );
    }

    it('each recent row states its saved reimbursement state under its amount; the merchant cells keep their exact names (CR-R10-3)', async () => {
      await useCategoriesStore.getState().load();
      await primeAccount();
      await useTransactionsStore.getState().createMany([
        mk({ merchant: 'SKYLINE BISTRO', date: '2026-03-04', amount: 132.4,
          reimbursable: true, reimbursedAt: '2026-03-20', reimbursedAmount: 132.4 }),
        mk({ merchant: 'HARBOR CAB', date: '2026-03-03', amount: 46, reimbursable: true }),
        mk({ merchant: 'AMAZON', date: '2026-03-02' }),
      ]);
      renderPage();
      const table = await screen.findByRole('table');
      await within(table).findByText('SKYLINE BISTRO');
      const rowOf = (merchant: string) =>
        within(table).getByRole('cell', { name: merchant, exact: true }).closest('tr') as HTMLElement;
      expect(within(rowOf('SKYLINE BISTRO')).getByTestId('reimbursement-marker')).toHaveTextContent(/^Reimbursed$/);
      expect(within(rowOf('HARBOR CAB')).getByTestId('reimbursement-marker')).toHaveTextContent(/^Awaiting$/);
      expect(within(rowOf('AMAZON')).queryByTestId('reimbursement-marker')).toBeNull();
      // No column added; Date · Merchant · Category · Amount · Edit.
      expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
        ['Date', 'Merchant', 'Category', 'Amount', 'Edit'],
      );
      expect(within(rowOf('SKYLINE BISTRO')).getAllByRole('cell').map((c) => c.textContent)).toEqual(
        [formatDate('2026-03-04'), 'SKYLINE BISTRO', 'Shopping', '$132.40 Reimbursed', ''],
      );
      expect(within(rowOf('HARBOR CAB')).getAllByRole('cell')[3]).toHaveAccessibleName('$46.00 Awaiting');
      expect(within(rowOf('AMAZON')).getAllByRole('cell')[3]).toHaveAccessibleName('$10.00');
    });

    it('the CSV export round-trips every reimbursement shape the editor stores through the importer (CR-R10-2)', async () => {
      await useCategoriesStore.getState().load();
      await primeAccount();
      const shapes = [
        mk({ merchant: 'PLAIN', date: '2026-03-01' }),
        mk({ merchant: 'AWAITING', date: '2026-03-02', reimbursable: true }),
        mk({ merchant: 'SETTLED', date: '2026-03-03', amount: 132.4,
          reimbursable: true, reimbursedAt: '2026-03-20', reimbursedAmount: 132.4 }),
        mk({ merchant: 'PARTIAL', date: '2026-03-04', amount: 200,
          reimbursable: true, reimbursedAt: '2026-03-21', reimbursedAmount: 150 }),
        mk({ merchant: 'NO AMOUNT', date: '2026-03-05', reimbursable: true, reimbursedAt: '2026-03-22' }),
        // The pre-R10 unchecked-but-reimbursed shape. R10's editor no longer
        // writes it (D-R10-3); the importer's coercion re-reads it as
        // reimbursed, which is why an uncheck must clear both fields.
        mk({ merchant: 'LEGACY', date: '2026-03-06', amount: 80,
          reimbursable: false, reimbursedAt: '2026-03-23', reimbursedAmount: 80 }),
      ];
      await useTransactionsStore.getState().createMany(shapes);

      let capturedCsv = '';
      const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
        void (b as Blob).text().then((t) => { capturedCsv = t; });
        return 'blob:mock';
      });
      const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      renderPage();
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: /export csv/i }));
      await waitFor(() => expect(capturedCsv).not.toBe(''));
      createSpy.mockRestore();
      revokeSpy.mockRestore();

      const parsed = parseCsv(capturedCsv);
      expect(parsed.errors).toEqual([]);
      // The export writes the STORED flag verbatim — never a derived one.
      expect(parsed.rows.find((r) => r.merchant === 'LEGACY')).toMatchObject({
        reimbursable: 'false', reimbursed_at: '2026-03-23', reimbursed_amount: '80',
      });
      const back = new Map(
        parsed.rows.map((raw, i) => {
          const r = validateTransactionRow(raw, i, {
            accounts: [{ id: 1, name: 'Chase Checking' }],
            categories: useCategoriesStore.getState().categories.map((c) => ({ id: c.id!, name: c.name })),
          });
          expect(r.errors).toEqual([]);
          return [r.resolved.merchant, r.resolved] as const;
        }),
      );
      for (const s of shapes.filter((x) => x.merchant !== 'LEGACY')) {
        expect(back.get(s.merchant)).toMatchObject({
          reimbursable: s.reimbursable, reimbursedAt: s.reimbursedAt, reimbursedAmount: s.reimbursedAmount,
        });
      }
      expect(back.get('LEGACY')).toMatchObject({ reimbursable: true, reimbursedAt: '2026-03-23', reimbursedAmount: 80 });
    });
  });

  describe('Wave A: person-view honoring (D2/D9/D12)', () => {
    const localMonth = (() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    })();

    const mkPerson = (name: string, salary = 0): Omit<Person, 'id'> => ({
      householdId: 1, name, dateOfBirth: '1990-01-01', targetRetirementAge: 65,
      annualSalaryPretax: salary, expectedBonus: 0, expectedBonusFrequency: 'ANNUAL',
      bonusIsConsistent: true, expectedCommission: 0,
      expectedCommissionFrequency: 'MONTHLY', employmentType: 'SALARY_NO_OT',
      hourlyRate: null, regularHoursPerWeek: 40, otThresholdHoursPerWeek: null,
      pretax401kPct: 0, healthInsuranceMonthlyPremium: 0, dependentCareFsaMonthly: 0,
      hsaMonthlyContribution: 0, hsaEligible: false,
    });

    const mkTx = (over: Partial<Omit<Transaction, 'id'>>): Omit<Transaction, 'id'> => ({
      householdId: 1, date: `${localMonth}-05`, merchant: 'X', merchantRaw: 'X', amount: 100,
      categoryId: 37, sourceAccountId: null, propertyId: null, vehicleId: null,
      personId: null, sourcePdfFilename: 'm.pdf', reimbursable: false, reimbursedAt: null,
      reimbursedAmount: null, isRecurring: false, notes: null, ...over,
    });

    async function primeTwoPersons(salaries: [number, number] = [120000, 60000]) {
      await useCategoriesStore.getState().load();
      const personsRepo = new PersonsRepo(db);
      await personsRepo.create(mkPerson('Alex', salaries[0])); // id 1
      await personsRepo.create(mkPerson('Sam', salaries[1]));  // id 2
      // The page's mount effect re-loads the household from the DB, so the
      // baseline must live there (a store prime would be overwritten).
      await db.execute('UPDATE household SET monthly_expense_baseline = 4000 WHERE id = 1');
    }

    it('C13: person view hides the budget bar and declares why', async () => {
      await primeTwoPersons();
      await useTransactionsStore.getState().createMany([mkTx({ personId: 1 })]);
      render(
        <MemoryRouter initialEntries={['/spending?view=p1']}>
          <Spending />
        </MemoryRouter>,
      );
      await screen.findByTestId('spending-hero');
      expect(screen.queryByText(/under budget|over budget/)).not.toBeInTheDocument();
      expect(
        screen.getByText('Budget comparisons are household-level — hidden in this view.'),
      ).toBeInTheDocument();
    });

    it('household view keeps the budget bar (regression)', async () => {
      await primeTwoPersons();
      await useTransactionsStore.getState().createMany([mkTx({ personId: 1 })]);
      render(
        <MemoryRouter initialEntries={['/spending']}>
          <Spending />
        </MemoryRouter>,
      );
      await screen.findByTestId('spending-hero');
      expect(await screen.findByText(/under budget|over budget/)).toBeInTheDocument();
      expect(
        screen.queryByText('Budget comparisons are household-level — hidden in this view.'),
      ).not.toBeInTheDocument();
    });

    it('D1: recurring obligations filter by owner and declare hidden counts', async () => {
      await primeTwoPersons();
      const housingRepo = new HousingPaymentsRepo(db);
      await housingRepo.create({
        householdId: 1, ownerPersonId: 1, name: 'Alex Rent', monthlyAmount: 2000,
        startDate: '2020-01-01', endDate: null,
      });
      await housingRepo.create({
        householdId: 1, ownerPersonId: null, name: 'Joint Rent', monthlyAmount: 1500,
        startDate: '2020-01-01', endDate: null,
      });
      await new VehicleLeasesRepo(db).create({
        householdId: 1, ownerPersonId: 2, name: 'Sam Lease', monthlyAmount: 400,
        startDate: '2020-01-01', endDate: null,
      });
      render(
        <MemoryRouter initialEntries={['/spending?view=p1']}>
          <Spending />
        </MemoryRouter>,
      );
      const card = await screen.findByTestId('spending-recurring-card');
      // Totals reflect Alex's rent only.
      expect(within(card).getByText('$2,000/mo')).toBeInTheDocument();
      expect(within(card).getByTestId('scope-caption')).toHaveTextContent(
        "Showing Alex's recurring obligations: 1 of 3 — 1 joint and 1 owned by Sam not shown.",
      );
    });

    it('review fix: ended obligations are excluded from the caption counts', async () => {
      await primeTwoPersons();
      const housingRepo = new HousingPaymentsRepo(db);
      await housingRepo.create({
        householdId: 1, ownerPersonId: 1, name: 'Alex Rent', monthlyAmount: 2000,
        startDate: '2020-01-01', endDate: null,
      });
      await housingRepo.create({
        householdId: 1, ownerPersonId: null, name: 'Joint Rent', monthlyAmount: 1500,
        startDate: '2020-01-01', endDate: null,
      });
      // ENDED lease — the card never shows it, so the caption must not count it.
      await new VehicleLeasesRepo(db).create({
        householdId: 1, ownerPersonId: 2, name: 'Sam Old Lease', monthlyAmount: 400,
        startDate: '2019-01-01', endDate: '2020-12-31',
      });
      render(
        <MemoryRouter initialEntries={['/spending?view=p1']}>
          <Spending />
        </MemoryRouter>,
      );
      const card = await screen.findByTestId('spending-recurring-card');
      expect(within(card).getByTestId('scope-caption')).toHaveTextContent(
        "Showing Alex's recurring obligations: 1 of 2 — 1 joint not shown.",
      );
      expect(within(card).queryByText(/owned by Sam/)).not.toBeInTheDocument();
    });

    it('C14/D12: joint view renders — for inflow with the per-person note', async () => {
      await primeTwoPersons();
      await useTransactionsStore.getState().createMany([mkTx({ personId: null })]);
      render(
        <MemoryRouter initialEntries={['/spending?view=joint']}>
          <Spending />
        </MemoryRouter>,
      );
      await screen.findByText(/money in vs out/i);
      expect(screen.getAllByText('Income is per-person — never joint.').length).toBeGreaterThan(0);
      // No fabricated joint income figure (both salaries summed = $15,000.00).
      expect(screen.queryByText('$15,000.00')).not.toBeInTheDocument();
    });

    it('D9: the Open-all-transactions link preserves ?view=', async () => {
      await primeTwoPersons();
      await useTransactionsStore.getState().createMany([mkTx({ personId: 2 })]);
      render(
        <MemoryRouter initialEntries={['/spending?view=p2']}>
          <Spending />
        </MemoryRouter>,
      );
      const link = await screen.findByRole('link', { name: 'Open all transactions' });
      expect(link).toHaveAttribute('href', '/spending/transactions?view=p2');
    });
  });

  describe('R1 (Q03): a refund comes off the hero and Money out (fake Date: local 2026-12-20)', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 11, 20, 12));
    });
    afterEach(() => { vi.useRealTimers(); });

    it('the worked household: This month $100, −$2,150 vs last month; Money out $100.00 with Groceries $100.00 and Shopping $0.00', async () => {
      await useCategoriesStore.getState().load();
      await useTransactionsStore.getState().createMany(
        REFUNDS_HOUSEHOLD.map(({ id: _id, ...t }) => ({ ...t, sourceAccountId: null })),
      );
      renderPage();
      const hero = await screen.findByTestId('spending-hero');
      expect(within(hero).getByRole('tab', { name: 'This month' })).toHaveAttribute('aria-selected', 'true');
      await waitFor(() => expect(within(hero).getByTestId('spending-hero-total')).toHaveTextContent(/^\$100$/));
      expect(within(hero).getByText("−$2,150 vs last month's full total (month in progress)")).toBeInTheDocument();
      const section = screen.getByRole('heading', { name: 'Money in vs out (last 30 days)' }).closest('section')!;
      const moneyOut = within(section).getAllByTestId('metric-card')
        .find((c) => within(c).getByTestId('metric-card-label').textContent === 'Money out')!;
      expect(within(moneyOut).getByTestId('metric-card-value')).toHaveTextContent(/^\$100\.00$/);
      expect(within(section).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
        'Groceries$100.00',
        'Shopping$0.00',
      ]);
    });
  });
});

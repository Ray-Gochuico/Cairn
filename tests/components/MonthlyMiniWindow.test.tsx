import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { useAccountsStore } from '@/stores/accounts-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { useLoansStore } from '@/stores/loans-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { AccountsRepo } from '@/domain/accounts';
import { AccountSnapshotsRepo } from '@/domain/snapshots';
import { LoansRepo } from '@/domain/loans';
import { LoanPaymentsRepo } from '@/domain/loan-payments';
import { AccountType, LoanType, SnapshotSource } from '@/types/enums';
import MonthlyMiniWindow from '@/pages/MonthlyMiniWindow';
import { formatDate } from '@/lib/format';
import { monthlyInputUnconfirmedFor } from '@/lib/input-pending';
import { makeAccount, makePerson } from '../factories';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const loadInitialMigration = () =>
  readFileSync(
    resolve(__dirname, '../../src/db/migrations/0001_initial.sql'),
    'utf-8',
  );
const loadAccountMarginMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0007_add_account_margin.sql'), 'utf-8');
const loadAccentColorsMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0015_add_accent_colors.sql'), 'utf-8');
const loadAppSettingsMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0014_add_app_settings.sql'), 'utf-8');
const loadCashApyMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0024_cash_apy.sql'), 'utf-8');

// Capture the real store loads once — the W10 loading-gate test overrides
// accounts.load with a no-op, and resetStores must restore the real loads so
// later tests (which rely on the mount load fetching seeded DB rows) aren't
// left with a no-op load. Merged setState would otherwise keep the no-op.
const realAccountsLoad = useAccountsStore.getState().load;
const realSnapshotsLoad = useSnapshotsStore.getState().load;
const realLoansLoad = useLoansStore.getState().load;
const realPropertiesLoad = usePropertiesStore.getState().load;
const realVehiclesLoad = useVehiclesStore.getState().load;

function resetStores() {
  useAccountsStore.setState({ accounts: [], isLoading: false, error: null, load: realAccountsLoad });
  useSnapshotsStore.setState({ snapshots: [], isLoading: false, error: null, load: realSnapshotsLoad });
  useLoansStore.setState({ loans: [], isLoading: false, error: null, load: realLoansLoad });
  usePropertiesStore.setState({ properties: [], isLoading: false, error: null, load: realPropertiesLoad });
  useVehiclesStore.setState({ vehicles: [], isLoading: false, error: null, load: realVehiclesLoad });
}

describe('MonthlyMiniWindow', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, [
      { version: '0001_initial', sql: loadInitialMigration() },
      { version: '0007_add_account_margin', sql: loadAccountMarginMigration() },
      { version: '0015_add_accent_colors', sql: loadAccentColorsMigration() },
      { version: '0014_add_app_settings', sql: loadAppSettingsMigration() },
      { version: '0024_cash_apy', sql: loadCashApyMigration() },
    ]);
    setDatabase(db);
    resetStores();
  });

  afterEach(async () => {
    await db.close();
  });

  it('renders the empty state with a back-to-dashboard button when there is nothing to confirm', async () => {
    render(
      <MemoryRouter>
        <MonthlyMiniWindow />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/nothing to confirm this month/i))
      .toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /back to dashboard/i }),
    ).toBeInTheDocument();
  });

  it('shows loading — not "Nothing to confirm this month." — while stores load (W10 M38)', () => {
    useAccountsStore.setState({ accounts: [], isLoading: true, error: null, load: async () => {} } as never);
    // (remaining stores resolved-empty per the file's reset helper)
    render(<MemoryRouter><MonthlyMiniWindow /></MemoryRouter>);
    expect(screen.getByRole('status', { name: /loading page/i })).toBeInTheDocument();
    expect(screen.queryByText(/nothing to confirm this month/i)).not.toBeInTheDocument();
  });

  it('renders a derived-value card when an AUTO_DERIVED snapshot exists for last month', async () => {
    // Seed an account + an AUTO_DERIVED snapshot dated last month's close.
    const accountsRepo = new AccountsRepo(db);
    const accountId = await accountsRepo.create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Brokerage One',
      institution: null,
      type: AccountType.ACCOUNT_BROKERAGE,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      stateOfPlan: null,
      accentColor: null,
    });

    const snapshotsRepo = new AccountSnapshotsRepo(db);
    // Pick a date in the previous month — pick a Friday for safety. The page
    // queries by lastBusinessDayOfMonth(lastMonth), so seed exactly that.
    const today = new Date();
    const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const lastBizDayUtc = new Date(
      Date.UTC(prev.getFullYear(), prev.getMonth() + 1, 0),
    );
    while (lastBizDayUtc.getUTCDay() === 0 || lastBizDayUtc.getUTCDay() === 6) {
      lastBizDayUtc.setUTCDate(lastBizDayUtc.getUTCDate() - 1);
    }
    const seedDate = lastBizDayUtc.toISOString().slice(0, 10);
    await snapshotsRepo.upsert({
      accountId,
      snapshotDate: seedDate,
      totalValue: 12345.67,
      source: SnapshotSource.AUTO_DERIVED,
    });

    render(
      <MemoryRouter>
        <MonthlyMiniWindow />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Brokerage One/)).toBeInTheDocument();
    });
    // Round-3 M3: the accessible name carries the entity.
    expect(screen.getByRole('button', { name: 'Confirm Brokerage One' })).toBeInTheDocument();
    expect(screen.getByText(/\$12,345\.67/)).toBeInTheDocument();
  });

  it('T25: the value-to-verify leads and a prior-month context line anchors it', async () => {
    const accountsRepo = new AccountsRepo(db);
    const accountId = await accountsRepo.create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Brokerage One',
      institution: null,
      type: AccountType.ACCOUNT_BROKERAGE,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      stateOfPlan: null,
      accentColor: null,
    });

    const today = new Date();
    const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const lastBizDayUtc = new Date(Date.UTC(prev.getFullYear(), prev.getMonth() + 1, 0));
    while (lastBizDayUtc.getUTCDay() === 0 || lastBizDayUtc.getUTCDay() === 6) {
      lastBizDayUtc.setUTCDate(lastBizDayUtc.getUTCDate() - 1);
    }
    const seedDate = lastBizDayUtc.toISOString().slice(0, 10);
    const snapshotsRepo = new AccountSnapshotsRepo(db);
    // A PRIOR value (two months back) so the "was $X (±%)" anchor renders.
    await snapshotsRepo.upsert({
      accountId,
      snapshotDate: '2000-01-31',
      totalValue: 10000,
      source: SnapshotSource.USER_CONFIRMED,
    });
    await snapshotsRepo.upsert({
      accountId,
      snapshotDate: seedDate,
      totalValue: 12500,
      source: SnapshotSource.AUTO_DERIVED,
    });

    render(<MemoryRouter><MonthlyMiniWindow /></MemoryRouter>);

    const value = await screen.findByTestId('derived-value');
    expect(value.textContent).toMatch(/\$12,500/);
    // Value node leads: it precedes the account-name node in document order.
    const name = screen.getByText(/Brokerage One · as of/);
    expect(value.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Prior context: 12,500 vs 10,000 = +25.0%.
    expect(screen.getByTestId('derived-prior').textContent).toBe('was $10,000.00 (+25.0%)');
  });

  it('renders a cash-balance card for CASH accounts', async () => {
    const accountsRepo = new AccountsRepo(db);
    await accountsRepo.create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Checking',
      institution: null,
      type: AccountType.ACCOUNT_CASH,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      stateOfPlan: null,
      accentColor: null,
    });

    render(
      <MemoryRouter>
        <MonthlyMiniWindow />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Checking')).toBeInTheDocument();
    });
    expect(
      screen.getByLabelText(/balance for checking/i),
    ).toBeInTheDocument();
  });

  it('confirms a derived value as USER_CONFIRMED on click', async () => {
    const user = userEvent.setup();
    const accountsRepo = new AccountsRepo(db);
    const accountId = await accountsRepo.create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Brokerage One',
      institution: null,
      type: AccountType.ACCOUNT_BROKERAGE,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      stateOfPlan: null,
      accentColor: null,
    });

    const snapshotsRepo = new AccountSnapshotsRepo(db);
    const today = new Date();
    const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const lastBizDayUtc = new Date(
      Date.UTC(prev.getFullYear(), prev.getMonth() + 1, 0),
    );
    while (lastBizDayUtc.getUTCDay() === 0 || lastBizDayUtc.getUTCDay() === 6) {
      lastBizDayUtc.setUTCDate(lastBizDayUtc.getUTCDate() - 1);
    }
    const seedDate = lastBizDayUtc.toISOString().slice(0, 10);
    await snapshotsRepo.upsert({
      accountId,
      snapshotDate: seedDate,
      totalValue: 5000,
      source: SnapshotSource.AUTO_DERIVED,
    });

    render(
      <MemoryRouter>
        <MonthlyMiniWindow />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Confirm Brokerage One' }),
      ).toBeInTheDocument(),
    );
    // Wave-5 a11y fix: the status live region is pre-mounted EMPTY from the
    // start (not conditionally rendered with text already inside) — that's
    // what makes the polite announcement actually fire for SR users. Two
    // status regions exist once the "Confirm last month's values" section
    // is showing (the card's own span + the batch-summary paragraph), both
    // empty before any confirm — assert every one of them is empty.
    for (const el of screen.getAllByRole('status')) {
      expect(el).toHaveTextContent('');
    }
    await user.click(screen.getByRole('button', { name: 'Confirm Brokerage One' }));

    await waitFor(() => {
      const all = useSnapshotsStore.getState().snapshots;
      const updated = all.find(
        (s) => s.accountId === accountId && s.snapshotDate === seedDate,
      );
      expect(updated?.source).toBe(SnapshotSource.USER_CONFIRMED);
    });
    // Wave-4: the card's Confirmed flip is announced to screen readers.
    // The batch-summary status stays empty (no "Confirm all" click here),
    // so scope to the one that actually carries text.
    // T25: the confirmed state is a "✓ Confirmed" pill inside the role="status".
    const statusTexts = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(statusTexts.some((t) => t.includes('Confirmed'))).toBe(true);

    // W10 T6: confirming unmounted the Confirm button — focus must land on the
    // card's status region, not strand on <body>.
    await waitFor(() => {
      expect(document.body).not.toBe(document.activeElement);
      expect((document.activeElement as HTMLElement).getAttribute('role')).toBe('status');
    });
  });

  it('announces a failed confirm via role="alert" (Wave-4: inline card errors are announced)', async () => {
    const user = userEvent.setup();
    const accountsRepo = new AccountsRepo(db);
    const accountId = await accountsRepo.create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Brokerage One',
      institution: null,
      type: AccountType.ACCOUNT_BROKERAGE,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      stateOfPlan: null,
      accentColor: null,
    });
    const snapshotsRepo = new AccountSnapshotsRepo(db);
    const today = new Date();
    const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const lastBizDayUtc = new Date(
      Date.UTC(prev.getFullYear(), prev.getMonth() + 1, 0),
    );
    while (lastBizDayUtc.getUTCDay() === 0 || lastBizDayUtc.getUTCDay() === 6) {
      lastBizDayUtc.setUTCDate(lastBizDayUtc.getUTCDate() - 1);
    }
    await snapshotsRepo.upsert({
      accountId,
      snapshotDate: lastBizDayUtc.toISOString().slice(0, 10),
      totalValue: 5000,
      source: SnapshotSource.AUTO_DERIVED,
    });

    render(
      <MemoryRouter>
        <MonthlyMiniWindow />
      </MemoryRouter>,
    );
    const confirmBtn = await screen.findByRole('button', { name: 'Confirm Brokerage One' });

    // Same store-stubbing idiom as the Confirm-all in-flight test.
    const orig = useSnapshotsStore.getState().upsert;
    useSnapshotsStore.setState({
      upsert: (async () => {
        throw new Error('Save failed');
      }) as typeof orig,
    } as never);
    try {
      await user.click(confirmBtn);
      expect(await screen.findByRole('alert')).toHaveTextContent(/failed/i);
    } finally {
      useSnapshotsStore.setState({ upsert: orig } as never);
    }
  });

  it('renders a loan-payment card with the next amortization entry', async () => {
    const loansRepo = new LoansRepo(db);
    const future = new Date();
    future.setMonth(future.getMonth() + 1);
    const firstPayment = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-01`;
    await loansRepo.create({
      householdId: 1,
      obligorPersonId: null,
      name: 'Test Mortgage',
      type: LoanType.MORTGAGE,
      originalAmount: 100000,
      currentBalance: 100000,
      interestRate: 0.05,
      termMonths: 360,
      firstPaymentDate: firstPayment,
      monthlyPayment: 536.82,
      extraPaymentDefault: 0,
      linkedPropertyId: null,
      linkedVehicleId: null,
    });

    render(
      <MemoryRouter>
        <MonthlyMiniWindow />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Test Mortgage')).toBeInTheDocument();
    });
    const line = screen.getByText(/next scheduled payment/i);
    expect(line).toBeInTheDocument();
    // Wave-11 date-humanization miss: the payment date renders as
    // 'Aug 1, 2026', not the raw ISO 'YYYY-MM-01'.
    expect(line.textContent).toContain(formatDate(firstPayment));
    expect(screen.queryByText(firstPayment)).toBeNull();
  });

  it("renders a loan card as already recorded when this month's AMORTIZATION row exists (wave-9 M37)", async () => {
    // Seed: one loan whose next projected payment date already has an
    // AMORTIZATION loan_payments row (as if Confirm ran earlier this month).
    // A next-month firstPaymentDate makes the projected schedule[0] date
    // deterministic (nextPaymentDateFrom returns the future anchor itself).
    const loansRepo = new LoansRepo(db);
    const future = new Date();
    future.setDate(1);
    future.setMonth(future.getMonth() + 1);
    const firstPayment = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-01`;
    const loanId = await loansRepo.create({
      householdId: 1,
      obligorPersonId: null,
      name: 'Seasoned mortgage',
      type: LoanType.MORTGAGE,
      originalAmount: 100000,
      currentBalance: 100000,
      interestRate: 0.05,
      termMonths: 360,
      firstPaymentDate: firstPayment,
      monthlyPayment: 536.82,
      extraPaymentDefault: 0,
      linkedPropertyId: null,
      linkedVehicleId: null,
    });
    await new LoanPaymentsRepo(db).create({
      loanId,
      paymentDate: firstPayment,
      principal: 120.15,
      interest: 416.67,
      extra: 0,
      source: 'AMORTIZATION',
    });

    render(
      <MemoryRouter>
        <MonthlyMiniWindow />
      </MemoryRouter>,
    );

    const card = await screen.findByText('Seasoned mortgage');
    const scope = card.closest('[class*="rounded"]') as HTMLElement;
    const recorded = await within(scope).findByText(/already recorded/i);
    expect(recorded).toBeInTheDocument();
    // Wave-11 date-humanization miss: 'Already recorded for Aug 1, 2026',
    // not the raw ISO.
    expect(recorded.textContent).toContain(formatDate(firstPayment));
    expect(within(scope).queryByText(firstPayment)).toBeNull();
    expect(
      within(scope).queryByRole('button', { name: /^confirm (?!all)/i }),
    ).not.toBeInTheDocument();
  });

  it('MonthlyMiniWindow.tsx reads no app_settings (keeps the hand-rolled migration array valid)', () => {
    const src = readFileSync(
      resolve(__dirname, '../../src/pages/MonthlyMiniWindow.tsx'),
      'utf-8',
    );
    // If this ever fails, the page started touching app_settings — either revert,
    // or add 0046 + the intervening app_settings migrations to the array at :48-54
    // (see plan D3). Fail here LOUDLY rather than as "no such column" mid-render.
    expect(src).not.toMatch(/last_seen_month/);
    expect(src).not.toMatch(/SettingsRepo/);
  });

  it('ritual buttons carry the entity in their accessible name (round-3 M3)', async () => {
    // One derived account 'Brokerage One', one loan 'Car loan' with a due
    // schedule entry, one cash account 'Checking'.
    const accountsRepo = new AccountsRepo(db);
    const accountId = await accountsRepo.create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Brokerage One',
      institution: null,
      type: AccountType.ACCOUNT_BROKERAGE,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      stateOfPlan: null,
      accentColor: null,
    });
    const today = new Date();
    const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const lastBizDayUtc = new Date(Date.UTC(prev.getFullYear(), prev.getMonth() + 1, 0));
    while (lastBizDayUtc.getUTCDay() === 0 || lastBizDayUtc.getUTCDay() === 6) {
      lastBizDayUtc.setUTCDate(lastBizDayUtc.getUTCDate() - 1);
    }
    await new AccountSnapshotsRepo(db).upsert({
      accountId,
      snapshotDate: lastBizDayUtc.toISOString().slice(0, 10),
      totalValue: 5000,
      source: SnapshotSource.AUTO_DERIVED,
    });
    const future = new Date();
    future.setDate(1);
    future.setMonth(future.getMonth() + 1);
    const firstPayment = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-01`;
    await new LoansRepo(db).create({
      householdId: 1,
      obligorPersonId: null,
      name: 'Car loan',
      type: LoanType.AUTO,
      originalAmount: 30000,
      currentBalance: 20000,
      interestRate: 0.05,
      termMonths: 60,
      firstPaymentDate: firstPayment,
      monthlyPayment: 566.14,
      extraPaymentDefault: 0,
      linkedPropertyId: null,
      linkedVehicleId: null,
    });
    await accountsRepo.create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Checking',
      institution: null,
      type: AccountType.ACCOUNT_CASH,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      stateOfPlan: null,
      accentColor: null,
    });

    render(<MemoryRouter><MonthlyMiniWindow /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Confirm Brokerage One' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Brokerage One' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip Brokerage One' })).toBeInTheDocument();
    // The loan card needs a SECOND async resolution (projected schedule +
    // already-recorded lookup) beyond the account cards' load — await it, or
    // CI's scheduling asserts before it mounts (same class as the
    // Investments.cards.test.tsx flake fixed in 023acc5a).
    expect(await screen.findByRole('button', { name: 'Confirm Car loan payment' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip Car loan payment' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Checking balance' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip Checking balance' })).toBeInTheDocument();
    // Visible labels are unchanged — terse for sighted users.
    expect(screen.getByRole('button', { name: 'Confirm Brokerage One' })).toHaveTextContent(/^Confirm$/);
  });

  it('a crypto account gets a manual-balance card in the ritual (round-3 E1)', async () => {
    // Crypto is a MANUAL_BALANCE_TYPES member (wallets are user-entered,
    // Yahoo stays observe-only) but Section 3 re-admitted only cash+savings.
    await new AccountsRepo(db).create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Cold wallet',
      institution: null,
      type: AccountType.ACCOUNT_CRYPTO,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      stateOfPlan: null,
      accentColor: null,
    });
    render(<MemoryRouter><MonthlyMiniWindow /></MemoryRouter>);
    expect(await screen.findByText('Cold wallet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Cold wallet balance' })).toBeInTheDocument(); // Task 5 aria names
  });

  it('shows the "new month" eyebrow only when navigated with ?from=new-month', async () => {
    render(
      <MemoryRouter initialEntries={['/monthly?from=new-month']}>
        <MonthlyMiniWindow />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/it.s a new month/i)).toBeInTheDocument();
  });

  it('does NOT show the eyebrow on a plain /monthly visit (banner-driven)', async () => {
    render(
      <MemoryRouter initialEntries={['/monthly']}>
        <MonthlyMiniWindow />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/monthly check-in/i)).toBeInTheDocument();
    expect(screen.queryByText(/it.s a new month/i)).not.toBeInTheDocument();
  });

  describe('Confirm all', () => {
    /** Last month's close (the exact date the page queries by). */
    function lastMonthCloseISO(): string {
      const today = new Date();
      const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const d = new Date(Date.UTC(prev.getFullYear(), prev.getMonth() + 1, 0));
      while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
        d.setUTCDate(d.getUTCDate() - 1);
      }
      return d.toISOString().slice(0, 10);
    }

    async function seedDerivedAccount(
      name: string,
      totalValue: number,
      source: SnapshotSource,
    ): Promise<number> {
      const accountsRepo = new AccountsRepo(db);
      const accountId = await accountsRepo.create({
        householdId: 1,
        ownerPersonId: null,
        beneficiaryDependentId: null,
        name,
        institution: null,
        type: AccountType.ACCOUNT_BROKERAGE,
        cryptoWalletAddress: null,
        autoFetchEnabled: false,
        excludedFromNetWorth: false,
        stateOfPlan: null,
        accentColor: null,
      });
      await new AccountSnapshotsRepo(db).upsert({
        accountId,
        snapshotDate: lastMonthCloseISO(),
        totalValue,
        source,
      });
      return accountId;
    }

    it('"Confirm all" excludes explicitly Skipped cards (W10 T11)', async () => {
      const user = userEvent.setup();
      const alphaId = await seedDerivedAccount('Alpha', 5000, SnapshotSource.AUTO_DERIVED);
      const betaId = await seedDerivedAccount('Beta', 7000, SnapshotSource.AUTO_DERIVED);
      render(<MemoryRouter><MonthlyMiniWindow /></MemoryRouter>);
      await screen.findByText(/Alpha/);
      // Skip the Alpha card.
      const alphaCard = screen.getByText(/Alpha/).closest('div[class*="rounded"]') as HTMLElement
        ?? screen.getByText(/Alpha/).closest('div')!;
      await user.click(within(alphaCard).getByRole('button', { name: 'Skip Alpha' }));
      // Confirm-all count drops to 1.
      expect(await screen.findByRole('button', { name: /confirm all \(1\)/i })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /confirm all/i }));
      const close = lastMonthCloseISO();
      await waitFor(() => {
        const snaps = useSnapshotsStore.getState().snapshots;
        const beta = snaps.find((s) => s.accountId === betaId && s.snapshotDate === close);
        const alpha = snaps.find((s) => s.accountId === alphaId && s.snapshotDate === close);
        expect(beta?.source).toBe(SnapshotSource.USER_CONFIRMED);
        // Alpha stays AUTO_DERIVED — it was Skipped, not ratified.
        expect(alpha?.source).toBe(SnapshotSource.AUTO_DERIVED);
      });
    });

    it('Confirm all ratifies every AUTO_DERIVED card and announces the result', async () => {
      const user = userEvent.setup();
      await seedDerivedAccount('Brokerage One', 5000, SnapshotSource.AUTO_DERIVED);
      await seedDerivedAccount('Brokerage Two', 7000, SnapshotSource.AUTO_DERIVED);
      await seedDerivedAccount('Already Done', 9000, SnapshotSource.USER_CONFIRMED);
      render(
        <MemoryRouter>
          <MonthlyMiniWindow />
        </MemoryRouter>,
      );
      const confirmAll = await screen.findByRole('button', { name: /confirm all/i });
      await user.click(confirmAll);
      const close = lastMonthCloseISO();
      await waitFor(() => {
        const snaps = useSnapshotsStore.getState().snapshots;
        const lastMonthSnaps = snaps.filter((s) => s.snapshotDate === close);
        expect(lastMonthSnaps.length).toBeGreaterThanOrEqual(3);
        expect(
          lastMonthSnaps.every(
            (s) =>
              s.source === SnapshotSource.USER_CONFIRMED ||
              s.source === SnapshotSource.MANUAL,
          ),
        ).toBe(true);
      });
      // Wave-4 adaptation: per-card "Confirmed" spans are role="status" too,
      // so query all live regions and find the batch summary among them.
      const statuses = screen.getAllByRole('status').map((el) => el.textContent ?? '');
      expect(statuses.some((t) => /confirmed 2 account values/i.test(t))).toBe(true);
      // Cards reflect the batch confirmation without a remount.
      expect(screen.getAllByText(/Confirmed/).length).toBeGreaterThanOrEqual(2);
    });

    it('Confirm all is disabled while the batch is in flight', async () => {
      const user = userEvent.setup();
      await seedDerivedAccount('Brokerage One', 5000, SnapshotSource.AUTO_DERIVED);
      render(
        <MemoryRouter>
          <MonthlyMiniWindow />
        </MemoryRouter>,
      );
      const confirmAll = await screen.findByRole('button', { name: /confirm all/i });
      const orig = useSnapshotsStore.getState().upsert;
      let release: () => void = () => {};
      const gate = new Promise<void>((res) => { release = res; });
      useSnapshotsStore.setState({
        upsert: (async (input: Parameters<typeof orig>[0]) => {
          await gate;
          return orig(input);
        }) as typeof orig,
      } as never);
      try {
        await user.click(confirmAll);
        expect(screen.getByRole('button', { name: /confirming/i })).toBeDisabled();
        release();
        await waitFor(() =>
          expect(screen.queryByRole('button', { name: /confirm all/i })).not.toBeInTheDocument(),
        );
      } finally {
        useSnapshotsStore.setState({ upsert: orig } as never);
      }
    });

    it("the first section's header spans the cards' width and holds Confirm all on its title's line (v1.8.0 app-r8 B5)", async () => {
      await seedDerivedAccount('Brokerage One', 5000, SnapshotSource.AUTO_DERIVED);
      await seedDerivedAccount('Brokerage Two', 7000, SnapshotSource.AUTO_DERIVED);
      render(
        <MemoryRouter>
          <MonthlyMiniWindow />
        </MemoryRouter>,
      );
      const confirmAll = await screen.findByRole('button', { name: 'Confirm all (2)' });
      const title = screen.getByText("Confirm last month's values");
      const description = screen.getByText(/^Review the auto-derived end-of-month total for each account/);
      const section = title.closest('section') as HTMLElement;
      const header = title.closest('.rounded-lg.border') as HTMLElement;
      const card = screen.getByText(/Brokerage One/).closest('.rounded-lg.border') as HTMLElement;
      expect(header.parentElement).toBe(section);
      expect(card.parentElement).toBe(section);
      expect(header).toContainElement(confirmAll);
      expect(title.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(description.compareDocumentPosition(confirmAll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('no Confirm all button when nothing is pending', async () => {
      await seedDerivedAccount('Already Done', 9000, SnapshotSource.USER_CONFIRMED);
      render(
        <MemoryRouter>
          <MonthlyMiniWindow />
        </MemoryRouter>,
      );
      await screen.findByText(/confirm last month's values/i);
      expect(screen.queryByRole('button', { name: /confirm all/i })).not.toBeInTheDocument();
    });

    it('per-card confirm still works after the batch machinery lands (prop-derived mode)', async () => {
      const user = userEvent.setup();
      const id1 = await seedDerivedAccount('Brokerage One', 5000, SnapshotSource.AUTO_DERIVED);
      await seedDerivedAccount('Brokerage Two', 7000, SnapshotSource.AUTO_DERIVED);
      render(
        <MemoryRouter>
          <MonthlyMiniWindow />
        </MemoryRouter>,
      );
      await screen.findByText(/Brokerage One/);
      // Confirm ONLY the first card via its own button.
      const confirms = screen.getAllByRole('button', { name: /^confirm (?!all)/i });
      await user.click(confirms[0]);
      const close = lastMonthCloseISO();
      await waitFor(() => {
        const s = useSnapshotsStore
          .getState()
          .snapshots.find((x) => x.accountId === id1 && x.snapshotDate === close);
        expect(s?.source).toBe(SnapshotSource.USER_CONFIRMED);
      });
      // Exactly one card flipped; the sibling stays pending. Wave-4: the
      // flip is a status announcement. Wave-5: every card (plus the batch
      // summary paragraph) pre-mounts its own role="status" span now, so
      // scope the assertion to the ones actually carrying text.
      expect(screen.getAllByText(/Confirmed/)).toHaveLength(1);
      const statusTexts = screen.getAllByRole('status').map((el) => el.textContent ?? '');
      expect(statusTexts.filter((t) => t.includes('Confirmed'))).toHaveLength(1);
      expect(screen.getAllByRole('button', { name: /^confirm (?!all)/i })).toHaveLength(1);
    });
  });

  describe('Wave A: person-view honoring (constraint 3)', () => {
    function lastMonthCloseISO(): string {
      const today = new Date();
      const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const d = new Date(Date.UTC(prev.getFullYear(), prev.getMonth() + 1, 0));
      while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
        d.setUTCDate(d.getUTCDate() - 1);
      }
      return d.toISOString().slice(0, 10);
    }

    async function seedOwnedAccount(
      name: string,
      ownerPersonId: number | null,
      type: AccountType,
      derivedValue: number | null,
    ): Promise<number> {
      const accountId = await new AccountsRepo(db).create({
        householdId: 1,
        ownerPersonId,
        beneficiaryDependentId: null,
        name,
        institution: null,
        type,
        cryptoWalletAddress: null,
        autoFetchEnabled: false,
        excludedFromNetWorth: false,
        stateOfPlan: null,
        accentColor: null,
      });
      if (derivedValue != null) {
        await new AccountSnapshotsRepo(db).upsert({
          accountId,
          snapshotDate: lastMonthCloseISO(),
          totalValue: derivedValue,
          source: SnapshotSource.AUTO_DERIVED,
        });
      }
      return accountId;
    }

    /** Alice(1) owns Acct A (derived pending), Bob(2) owns Acct B (derived
     *  pending), joint Acct C is cash-type. Returns Acct A's id. */
    async function primeTwoPersonMonthly(): Promise<number> {
      await db.execute(
        `INSERT INTO persons (id, household_id, name, date_of_birth, target_retirement_age, annual_salary_pretax, pretax_401k_pct)
         VALUES (1, 1, 'Alice', '1990-01-01', 65, 0, 0), (2, 1, 'Bob', '1992-01-01', 65, 0, 0)`,
      );
      usePersonsStore.setState({
        persons: [makePerson({ id: 1, name: 'Alice' }), makePerson({ id: 2, name: 'Bob' })],
        isLoading: false, error: null, load: async () => {},
      } as never);
      const acctA = await seedOwnedAccount('Acct A', 1, AccountType.ACCOUNT_BROKERAGE, 5000);
      await seedOwnedAccount('Acct B', 2, AccountType.ACCOUNT_BROKERAGE, 7000);
      await seedOwnedAccount('Joint Cash', null, AccountType.ACCOUNT_CASH, null);
      return acctA;
    }

    it('p1 view scopes every section and the Confirm all count', async () => {
      await primeTwoPersonMonthly();
      render(<MemoryRouter initialEntries={['/monthly?view=p1']}><MonthlyMiniWindow /></MemoryRouter>);
      expect(await screen.findByRole('button', { name: 'Confirm all (1)' })).toBeInTheDocument();
      expect(screen.getByText(/Acct A/)).toBeInTheDocument();
      expect(screen.queryByText(/Acct B/)).not.toBeInTheDocument(); // Bob's card hidden
      expect(screen.queryByText('Joint Cash')).not.toBeInTheDocument(); // joint cash card hidden
    });

    it('scoped Confirm all writes ONLY the visible snapshots', async () => {
      const acctAId = await primeTwoPersonMonthly();
      const user = userEvent.setup();
      render(<MemoryRouter initialEntries={['/monthly?view=p1']}><MonthlyMiniWindow /></MemoryRouter>);
      const confirmBtn = await screen.findByRole('button', { name: 'Confirm all (1)' });
      const upserts: unknown[] = [];
      const orig = useSnapshotsStore.getState().upsert;
      useSnapshotsStore.setState({
        upsert: async (s: unknown) => { upserts.push(s); return -1; },
      } as never);
      try {
        await user.click(confirmBtn);
        expect(await screen.findByText('Confirmed 1 account value.')).toBeInTheDocument();
        expect(upserts).toHaveLength(1);
        expect((upserts[0] as { accountId: number }).accountId).toBe(acctAId); // never Bob's
      } finally {
        useSnapshotsStore.setState({ upsert: orig } as never);
      }
    });

    it('joint view shows only the joint cash card — no derived section', async () => {
      await primeTwoPersonMonthly();
      render(<MemoryRouter initialEntries={['/monthly?view=joint']}><MonthlyMiniWindow /></MemoryRouter>);
      expect(await screen.findByText('Joint Cash')).toBeInTheDocument();
      expect(screen.queryByText(/Acct A/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Acct B/)).not.toBeInTheDocument();
      expect(screen.queryByText(/confirm last month's values/i)).not.toBeInTheDocument();
    });

    it('C9: a view that hides everything renders the filtered terminal card', async () => {
      // Only individually-owned items — the JOINT view has nothing to show.
      await db.execute(
        `INSERT INTO persons (id, household_id, name, date_of_birth, target_retirement_age, annual_salary_pretax, pretax_401k_pct)
         VALUES (1, 1, 'Alice', '1990-01-01', 65, 0, 0), (2, 1, 'Bob', '1992-01-01', 65, 0, 0)`,
      );
      usePersonsStore.setState({
        persons: [makePerson({ id: 1, name: 'Alice' }), makePerson({ id: 2, name: 'Bob' })],
        isLoading: false, error: null, load: async () => {},
      } as never);
      await seedOwnedAccount('Acct A', 1, AccountType.ACCOUNT_BROKERAGE, 5000);
      await seedOwnedAccount('Acct B', 2, AccountType.ACCOUNT_BROKERAGE, 7000);
      const user = userEvent.setup();
      render(<MemoryRouter initialEntries={['/monthly?view=joint']}><MonthlyMiniWindow /></MemoryRouter>);
      expect(await screen.findByText('Nothing to check in this view.')).toBeInTheDocument();
      expect(screen.getByText('2 household items still awaiting review in other views.')).toBeInTheDocument();
      expect(screen.queryByText('Nothing to confirm this month.')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show household' }));
      expect(screen.queryByText('Nothing to check in this view.')).not.toBeInTheDocument();
      expect(await screen.findByText(/Acct A/)).toBeInTheDocument();
    });

    it('review fix: C9 counts only hidden PENDING items, not already-confirmed ones', async () => {
      // Alice's card is pending; Bob's is already USER_CONFIRMED. The joint
      // view (nothing visible) must say 1 item awaits — not 2.
      await db.execute(
        `INSERT INTO persons (id, household_id, name, date_of_birth, target_retirement_age, annual_salary_pretax, pretax_401k_pct)
         VALUES (1, 1, 'Alice', '1990-01-01', 65, 0, 0), (2, 1, 'Bob', '1992-01-01', 65, 0, 0)`,
      );
      usePersonsStore.setState({
        persons: [makePerson({ id: 1, name: 'Alice' }), makePerson({ id: 2, name: 'Bob' })],
        isLoading: false, error: null, load: async () => {},
      } as never);
      await seedOwnedAccount('Acct A', 1, AccountType.ACCOUNT_BROKERAGE, 5000);
      const acctB = await seedOwnedAccount('Acct B', 2, AccountType.ACCOUNT_BROKERAGE, 7000);
      await new AccountSnapshotsRepo(db).upsert({
        accountId: acctB,
        snapshotDate: lastMonthCloseISO(),
        totalValue: 7000,
        source: SnapshotSource.USER_CONFIRMED,
      });
      render(<MemoryRouter initialEntries={['/monthly?view=joint']}><MonthlyMiniWindow /></MemoryRouter>);
      expect(await screen.findByText('Nothing to check in this view.')).toBeInTheDocument();
      expect(
        screen.getByText('1 household item still awaiting review in other views.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/2 household items/)).not.toBeInTheDocument();
    });

    it('C10: All done carries the hidden-pending caption in a filtered view', async () => {
      await primeTwoPersonMonthly();
      render(<MemoryRouter initialEntries={['/monthly?view=p1']}><MonthlyMiniWindow /></MemoryRouter>);
      await screen.findByRole('button', { name: 'Confirm all (1)' });
      expect(
        screen.getByText('1 household item hidden by this view is still unconfirmed.'),
      ).toBeInTheDocument();
    });

    it('household view is byte-identical to pre-Wave-A behavior (regression)', async () => {
      await primeTwoPersonMonthly();
      render(<MemoryRouter initialEntries={['/monthly']}><MonthlyMiniWindow /></MemoryRouter>);
      expect(await screen.findByRole('button', { name: 'Confirm all (2)' })).toBeInTheDocument();
      expect(screen.getByText('Joint Cash')).toBeInTheDocument();
      expect(screen.queryByText(/hidden by this view/)).not.toBeInTheDocument();
    });
  });
});

// C006 (v1.8.0 W4): Save on the derived card's override refuses an emptied
// field instead of confirming a $0 close. Real stores over an all-migrations
// in-memory DB; only Date is faked, to a literal local day, so last month's
// close is lastBusinessDayOfMonth('2026-10') = 2026-10-30 (Oct 31 2026 is a
// Saturday). A number input hands React '' for an emptied field, for
// whitespace and for an out-of-range figure such as 1e999 (jsdom and WebKit
// both sanitize), so each of those reaches Save as ''.
describe('C006: the derived override refuses an emptied field', () => {
  const OCT_CLOSE = '2026-10-30';
  const NAME = 'Taxable Brokerage';
  const DERIVED = 61842.17;
  const realUpsert = useSnapshotsStore.getState().upsert;
  let db2: SqliteAdapter;

  type Row = { snapshot_date: string; total_value: number; source: string };
  const octRow = async (accountId: number): Promise<Row | undefined> =>
    (await db2.select<Row>(
      'SELECT snapshot_date, total_value, source FROM account_snapshots WHERE account_id = ? AND snapshot_date = ?',
      [accountId, OCT_CLOSE],
    ))[0];

  async function seedBrokerage(name = NAME, derived = DERIVED): Promise<number> {
    const id = await new AccountsRepo(db2).create(makeAccount({ name, type: AccountType.ACCOUNT_BROKERAGE }));
    const repo = new AccountSnapshotsRepo(db2);
    await repo.upsert({ accountId: id, snapshotDate: '2026-09-30', totalValue: 60110.4, source: SnapshotSource.USER_CONFIRMED });
    await repo.upsert({ accountId: id, snapshotDate: OCT_CLOSE, totalValue: derived, source: SnapshotSource.AUTO_DERIVED });
    return id;
  }

  async function openEditor(user: ReturnType<typeof userEvent.setup>) {
    render(<MemoryRouter><MonthlyMiniWindow /></MemoryRouter>);
    await user.click(await screen.findByRole('button', { name: `Edit ${NAME}` }));
    return screen.getByLabelText(`override value for ${NAME}`);
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-14T12:00:00'));
    db2 = new SqliteAdapter(':memory:');
    await runMigrations(db2, await loadAllMigrations());
    setDatabase(db2);
    resetStores();
    useSnapshotsStore.setState({ upsert: realUpsert } as never);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await db2.close();
  });

  it('Edit → clear → Save writes nothing, shows "Enter a number" and keeps the editor open', async () => {
    const id = await seedBrokerage();
    const user = userEvent.setup();
    const input = await openEditor(user);
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: `Save ${NAME}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a number');
    expect(await octRow(id)).toEqual({ snapshot_date: OCT_CLOSE, total_value: DERIVED, source: 'AUTO_DERIVED' });
    expect(screen.getByLabelText(`override value for ${NAME}`)).toBeInTheDocument();
    expect(screen.queryByText(/✓ Confirmed/)).not.toBeInTheDocument();
  });

  it('whitespace typed into the cleared field is refused the same way', async () => {
    const id = await seedBrokerage();
    const user = userEvent.setup();
    const input = await openEditor(user);
    await user.clear(input);
    await user.type(input, '   ');
    await user.click(screen.getByRole('button', { name: `Save ${NAME}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a number');
    expect((await octRow(id))?.source).toBe('AUTO_DERIVED');
  });

  it('1e999 (out of range) is refused the same way', async () => {
    const id = await seedBrokerage();
    const user = userEvent.setup();
    const input = await openEditor(user);
    await user.clear(input);
    await user.type(input, '1e999');
    await user.click(screen.getByRole('button', { name: `Save ${NAME}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a number');
    expect((await octRow(id))?.source).toBe('AUTO_DERIVED');
  });

  it('keyboard only: Backspace the field empty, Tab to Save, Enter writes nothing', async () => {
    const id = await seedBrokerage();
    const user = userEvent.setup();
    const input = (await openEditor(user)) as HTMLInputElement;
    await user.click(input);
    await user.keyboard('{Backspace}'.repeat(Math.max(input.value.length, 1)));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: `Save ${NAME}` }));
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a number');
    expect((await octRow(id))?.total_value).toBe(DERIVED);
  });

  it('after a refused empty Save, October still counts as unconfirmed', async () => {
    await seedBrokerage();
    const user = userEvent.setup();
    const input = await openEditor(user);
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: `Save ${NAME}` }));
    await screen.findByRole('alert');
    const today = new Date('2026-11-14T12:00:00');
    expect(monthlyInputUnconfirmedFor(today, useAccountsStore.getState().accounts, useSnapshotsStore.getState().snapshots)).toBe(true);
  });

  it('after a refused empty Save, Cancel takes "Enter a number" away with the box', async () => {
    await seedBrokerage();
    const user = userEvent.setup();
    const input = await openEditor(user);
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: `Save ${NAME}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a number');
    await user.click(screen.getByRole('button', { name: `Cancel editing ${NAME}` }));
    expect(screen.queryByLabelText(`override value for ${NAME}`)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it("a failed Confirm's alert goes when Edit opens the box, and when the card is skipped", async () => {
    await seedBrokerage();
    useSnapshotsStore.setState({ upsert: async () => { throw new Error('write refused'); } } as never);
    const user = userEvent.setup();
    render(<MemoryRouter><MonthlyMiniWindow /></MemoryRouter>);
    await user.click(await screen.findByRole('button', { name: `Confirm ${NAME}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('write refused');
    await user.click(screen.getByRole('button', { name: `Edit ${NAME}` }));
    expect(screen.getByLabelText(`override value for ${NAME}`)).toHaveValue(null);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `Cancel editing ${NAME}` }));
    await user.click(screen.getByRole('button', { name: `Confirm ${NAME}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('write refused');
    await user.click(screen.getByRole('button', { name: `Skip ${NAME}` }));
    expect(screen.getByText('Skipped')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a typed 0 is a real $0 and is confirmed', async () => {
    const id = await seedBrokerage();
    const user = userEvent.setup();
    const input = await openEditor(user);
    await user.clear(input);
    await user.type(input, '0');
    await user.click(screen.getByRole('button', { name: `Save ${NAME}` }));
    expect(await screen.findByText(/✓ Confirmed/)).toBeInTheDocument();
    expect(await octRow(id)).toEqual({ snapshot_date: OCT_CLOSE, total_value: 0, source: 'USER_CONFIRMED' });
  });

  it('a typed 48500 is confirmed as typed', async () => {
    const id = await seedBrokerage();
    const user = userEvent.setup();
    const input = await openEditor(user);
    await user.clear(input);
    await user.type(input, '48500');
    await user.click(screen.getByRole('button', { name: `Save ${NAME}` }));
    expect(await screen.findByText(/✓ Confirmed/)).toBeInTheDocument();
    expect(await octRow(id)).toEqual({ snapshot_date: OCT_CLOSE, total_value: 48500, source: 'USER_CONFIRMED' });
  });

  it('Confirm and Confirm all are unchanged: each ratifies the derived figure as shown', async () => {
    const a = await seedBrokerage();
    const b = await seedBrokerage('Partner Brokerage', 20500.5);
    const user = userEvent.setup();
    render(<MemoryRouter><MonthlyMiniWindow /></MemoryRouter>);
    await user.click(await screen.findByRole('button', { name: `Confirm ${NAME}` }));
    await waitFor(async () => expect((await octRow(a))?.source).toBe('USER_CONFIRMED'));
    expect((await octRow(a))?.total_value).toBe(DERIVED);
    await user.click(screen.getByRole('button', { name: 'Confirm all (1)' }));
    expect(await screen.findByText('Confirmed 1 account value.')).toBeInTheDocument();
    expect(await octRow(b)).toEqual({ snapshot_date: OCT_CLOSE, total_value: 20500.5, source: 'USER_CONFIRMED' });
  });

  it('the cash card on the same page still refuses an emptied field (sibling rule, unchanged)', async () => {
    const id = await new AccountsRepo(db2).create(makeAccount({ name: 'Joint Checking', type: AccountType.ACCOUNT_CASH }));
    await new AccountSnapshotsRepo(db2).upsert({ accountId: id, snapshotDate: '2026-10-31', totalValue: 7350, source: SnapshotSource.MANUAL });
    const user = userEvent.setup();
    render(<MemoryRouter><MonthlyMiniWindow /></MemoryRouter>);
    await user.clear(await screen.findByLabelText('balance for Joint Checking'));
    await user.click(screen.getByRole('button', { name: 'Save Joint Checking balance' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a number');
    expect(await db2.select('SELECT snapshot_date, total_value, source FROM account_snapshots WHERE account_id = ?', [id]))
      .toEqual([{ snapshot_date: '2026-10-31', total_value: 7350, source: 'MANUAL' }]);
  });
});

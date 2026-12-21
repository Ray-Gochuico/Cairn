import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useGoalsStore } from '@/stores/goals-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { useContributionsStore } from '@/stores/contributions-store';
import { useHouseholdStore } from '@/stores/household-store';
import { useLoansStore } from '@/stores/loans-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { useCategoriesStore } from '@/stores/categories-store';
import { useAssetValueSnapshotsStore } from '@/stores/asset-value-snapshots-store';
import { useHoldingsStore } from '@/stores/holdings-store';
import { useTickersStore } from '@/stores/tickers-store';
import { useFundHoldingsStore } from '@/stores/fund-holdings-store';
import { useRoadmapOverridesStore } from '@/stores/roadmap-overrides-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useAcceptancesStore } from '@/stores/disclosure-acceptances-store';
import { useInterviewBarStore } from '@/lib/interview/bar-store';
import { DISCLOSURES } from '@/legal/disclosures';
import {
  AccountType,
  AssetClass,
  ContributionSource,
  FilingStatus,
  GoalType,
  SnapshotSource,
  TickerDirection,
} from '@/types/enums';
import type { Account, Contribution, Goal, GrowthScenario } from '@/types/schema';
import Dashboard from '@/pages/Dashboard';
import Goals from '@/pages/Goals';
import { useDependentsStore } from '@/stores/dependents-store';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { LoansRepo } from '@/domain/loans';
import { LoanPaymentsRepo } from '@/domain/loan-payments';
import { makeLoan } from '../factories';
import { clearExploreFlag, clearExplorePrefs, setExploreFlag } from '@/lib/explore-mode';
import { localTodayISO } from '@/lib/dates';
import { REFUNDS_CATEGORIES, REFUNDS_HOUSEHOLD } from '../helpers/refunds-household';

const moderateScenarios: GrowthScenario[] = [
  { label: 'Conservative', rate: 0.05 },
  { label: 'Moderate', rate: 0.06 },
  { label: 'Optimistic', rate: 0.07 },
];

function resetStores() {
  useGoalsStore.setState({ goals: [], isLoading: false, error: null, load: async () => {} });
  useAccountsStore.setState({ accounts: [], isLoading: false, error: null, load: async () => {} });
  useSnapshotsStore.setState({ snapshots: [], isLoading: false, error: null, load: async () => {} });
  useContributionsStore.setState({ contributions: [], isLoading: false, error: null, load: async () => {} });
  useHouseholdStore.setState({
    household: {
      filingStatus: FilingStatus.SINGLE,
      state: 'CA',
      city: null,
      monthlyExpenseBaseline: 5000,
      withdrawalRate: 0.04,
      inflationAssumption: 0.03,
      growthScenarios: moderateScenarios,
    },
    isLoading: false,
    error: null,
    load: async () => {},
  });
  useLoansStore.setState({ loans: [], isLoading: false, error: null, load: async () => {} });
  usePropertiesStore.setState({ properties: [], isLoading: false, error: null, load: async () => {} });
  useVehiclesStore.setState({ vehicles: [], isLoading: false, error: null, load: async () => {} });
  useTransactionsStore.setState({ transactions: [], isLoading: false, error: null, load: async () => {} });
  useCategoriesStore.setState({ categories: [], isLoading: false, error: null, load: async () => {} });
  useAssetValueSnapshotsStore.setState({
    assetValueSnapshots: [], isLoading: false, error: null, load: async () => {},
  });
  // W10 S3/S4: the dashboard now gates on these too (holdings/tickers/fund-
  // holdings feed ConcentrationCard; roadmap-overrides feeds NextMoveCard).
  useHoldingsStore.setState({ holdings: [], isLoading: false, error: null, load: async () => {} } as never);
  useTickersStore.setState({ tickers: [], isLoading: false, error: null, load: async () => {} } as never);
  useFundHoldingsStore.setState({ fundHoldings: [], isLoading: false, error: null, load: async () => {} } as never);
  useRoadmapOverridesStore.setState({ overridesByNodeId: new Map(), isLoading: false, error: null, load: async () => {} } as never);
  // W13: settings joined the gate (briefing visit stamps). Null stamps →
  // 'Since <month>' fallback; noop update keeps the stamp effect off the DB.
  useSettingsStore.setState({
    settings: seededSettings(),
    isLoading: false,
    error: null,
    load: async () => {},
    update: async () => {},
  } as never);
  // W13: pills + widgets live inside the Details disclosure — seed it open so
  // the pre-W13 assertions keep meaning what they meant. The collapsed
  // default has its own dedicated tests (which clear this key).
  try { window.localStorage.setItem('dashboardDetailsOpen.v1', 'true'); } catch { /* ignore */ }
}

/** Minimal AppSettings slice the Dashboard/FreshnessBadge/briefing read. */
function seededSettings() {
  return {
    id: 1,
    lastRefreshAt: null,
    refreshCadence: 'EVERY_LAUNCH',
    lastSeenMonth: null,
    lastVisitDate: null,
    briefingBaselineDate: null,
  };
}

interface PrimeOpts {
  goals?: Array<Partial<Goal>>;
  accounts?: Array<Partial<Account>>;
  snapshotValues?: Array<{ accountId: number; snapshotDate: string; totalValue: number }>;
  contributions?: Array<Partial<Contribution>>;
}

function primeStores(opts: PrimeOpts = {}) {
  if (opts.goals) {
    useGoalsStore.setState({
      goals: opts.goals.map((g, i) => ({
        id: g.id ?? i + 1,
        householdId: g.householdId ?? 1,
        forPersonId: g.forPersonId ?? null,
        name: g.name ?? `Goal ${i + 1}`,
        type: g.type ?? GoalType.GENERIC,
        targetAmount: g.targetAmount ?? 100_000,
        targetDate: g.targetDate ?? '2031-01-01',
        linkedAccountIds: g.linkedAccountIds ?? [],
      })),
      isLoading: false,
      error: null,
      load: async () => {},
    });
  }

  if (opts.accounts) {
    useAccountsStore.setState({
      accounts: opts.accounts.map((a, i) => ({
        id: a.id ?? i + 1,
        householdId: a.householdId ?? 1,
        ownerPersonId: a.ownerPersonId ?? null,
        beneficiaryDependentId: a.beneficiaryDependentId ?? null,
        name: a.name ?? `Account ${i + 1}`,
        institution: a.institution ?? null,
        type: a.type ?? AccountType.ACCOUNT_BROKERAGE,
        cryptoWalletAddress: a.cryptoWalletAddress ?? null,
        autoFetchEnabled: a.autoFetchEnabled ?? false,
        excludedFromNetWorth: a.excludedFromNetWorth ?? false,
        stateOfPlan: a.stateOfPlan ?? null,
        accentColor: a.accentColor ?? null,
      })),
      isLoading: false,
      error: null,
      load: async () => {},
    });
  }

  if (opts.snapshotValues) {
    useSnapshotsStore.setState({
      snapshots: opts.snapshotValues.map((s, i) => ({
        id: i + 1,
        accountId: s.accountId,
        snapshotDate: s.snapshotDate,
        totalValue: s.totalValue,
        source: SnapshotSource.MANUAL,
      })),
      isLoading: false,
      error: null,
      load: async () => {},
    });
  }

  if (opts.contributions) {
    useContributionsStore.setState({
      contributions: opts.contributions.map((c, i) => ({
        id: c.id ?? i + 1,
        accountId: c.accountId ?? 1,
        personId: c.personId ?? null,
        date: c.date ?? '2026-04-01',
        amount: c.amount ?? 0,
        source: c.source ?? ContributionSource.MANUAL,
      })),
      isLoading: false,
      error: null,
      load: async () => {},
    });
  }
}

describe('Dashboard goals strip', () => {
  beforeEach(() => {
    resetStores();
  });

  it('shows empty state with "Add your first goal" link to the Goals page (W14)', () => {
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    expect(screen.getByText(/no goals yet/i)).toBeInTheDocument();
    // W14: the Goals page now owns adding — a dashboard card navigates there.
    const addLink = screen.getByRole('link', { name: /add your first goal/i });
    expect(addLink).toHaveAttribute('href', '/goals');
  });

  it('shows up to 3 goal mini-cards when goals exist', () => {
    primeStores({
      goals: [
        { name: 'Goal A', targetAmount: 10_000, targetDate: '2030-01-01' },
        { name: 'Goal B', targetAmount: 20_000, targetDate: '2030-01-01' },
        { name: 'Goal C', targetAmount: 30_000, targetDate: '2030-01-01' },
        { name: 'Goal D', targetAmount: 40_000, targetDate: '2030-01-01' },
        { name: 'Goal E', targetAmount: 50_000, targetDate: '2030-01-01' },
      ],
    });

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    expect(screen.getByText('Goal A')).toBeInTheDocument();
    expect(screen.getByText('Goal B')).toBeInTheDocument();
    expect(screen.getByText('Goal C')).toBeInTheDocument();
    expect(screen.queryByText('Goal D')).not.toBeInTheDocument();
    expect(screen.queryByText('Goal E')).not.toBeInTheDocument();
    expect(screen.getAllByRole('progressbar')).toHaveLength(3);
  });

  it('shows on-track styling for over-funded goal and off-track for stretch goal', () => {
    primeStores({
      goals: [
        {
          name: 'Already There',
          type: GoalType.EMERGENCY_FUND,
          targetAmount: 10_000,
          targetDate: '2030-01-01',
          linkedAccountIds: [1],
        },
        {
          name: 'Stretch Goal',
          type: GoalType.GENERIC,
          targetAmount: 1_000_000,
          targetDate: '2027-01-01',
          linkedAccountIds: [2],
        },
      ],
      accounts: [
        { id: 1, name: 'Savings A' },
        { id: 2, name: 'Savings B' },
      ],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-04-01', totalValue: 12_000 },
        { accountId: 2, snapshotDate: '2026-04-01', totalValue: 5_000 },
      ],
    });

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    // The goals strip uses the same on-/off-track resolution as the Goals
    // page. Verify both badges render — over-funded gets "On track" and the
    // stretch goal with no contributions gets "Off track". Scoped to the
    // goals widget: the over-funded goal ALSO earns a W13 briefing row
    // ("You've reached your … goal."), so a page-wide name query is ambiguous.
    const goalsWidget = screen.getByTestId('widget-goals');
    const onTrackCard = within(goalsWidget).getByText('Already There').closest('[class*="rounded"]');
    expect(onTrackCard).not.toBeNull();
    expect(within(onTrackCard as HTMLElement).getByText(/on track/i)).toBeInTheDocument();

    const offTrackCard = within(goalsWidget).getByText('Stretch Goal').closest('[class*="rounded"]');
    expect(offTrackCard).not.toBeNull();
    expect(within(offTrackCard as HTMLElement).getByText(/off track/i)).toBeInTheDocument();
  });

  it('B3 review: the mini card\'s percent label is the bar\'s [0, 1] clamp — an imported negative balance reads "0% complete" (never U+2212), over-funded "100% complete"', () => {
    // The CSV snapshot importer accepts a negative total_value, so currentSaved can be
    // −500 on a $10,000 goal (percentComplete −0.05 — the unclamped label read "−5% complete").
    primeStores({
      goals: [
        { name: 'Underwater', targetAmount: 10_000, targetDate: '2030-01-01', linkedAccountIds: [1] },
        { name: 'Already There', targetAmount: 10_000, targetDate: '2030-01-01', linkedAccountIds: [2] },
      ],
      accounts: [
        { id: 1, name: 'Savings A' },
        { id: 2, name: 'Savings B' },
      ],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-04-01', totalValue: -500 },
        { accountId: 2, snapshotDate: '2026-04-01', totalValue: 12_000 },
      ],
    });

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    const goalsWidget = screen.getByTestId('widget-goals');
    const under = within(goalsWidget).getByText('Underwater').closest('[class*="rounded"]') as HTMLElement;
    expect(within(under).getByText(/complete$/).textContent).toBe('0% complete');
    expect(under.textContent).not.toContain('−');
    const funded = within(goalsWidget).getByText('Already There').closest('[class*="rounded"]') as HTMLElement;
    expect(within(funded).getByText(/complete$/).textContent).toBe('100% complete');
  });

  it('shows a "View all" link to the Goals page when at least one goal exists', () => {
    primeStores({
      goals: [{ name: 'Emergency Fund' }],
    });

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    const link = screen.getByRole('link', { name: /view all/i });
    expect(link).toHaveAttribute('href', '/goals');
  });
});

describe('Dashboard asset value chart hero', () => {
  beforeEach(() => {
    resetStores();
  });

  it('renders the Total Assets chart as the fixed hero', async () => {
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    // The chart card's header value renders unconditionally (recharts'
    // ResponsiveContainer draws nothing in jsdom, but the header is plain
    // DOM), so this testid is a stable presence marker. W13: the chart is
    // the FIXED secondary hero, no longer a re-orderable widget.
    expect(await screen.findByTestId('asset-chart-header-value')).toBeInTheDocument();
    expect(screen.queryByTestId('widget-asset-value-chart')).toBeNull();
    // resetStores() seeds NO accounts/loans → zero eligible entities, so the
    // header shows the dashboard surface's default-scope label. The dashboard
    // surface defaults to assets-only (defaultIncludeLoans: false), hence
    // 'Total assets' — NOT 'Net worth', which is the no-loans/full-set label
    // when eligible entities exist.
    expect(screen.getByText('Total assets')).toBeInTheDocument();
  });
});

describe('Dashboard spending cards', () => {
  beforeEach(() => {
    resetStores();
  });

  it('spending pills + widget scope to ?view=p1 and pill hrefs keep the view (W10 F8/S1)', async () => {
    usePersonsStore.setState({
      persons: [
        { id: 1, name: 'Alex' } as never,
        { id: 2, name: 'Sam' } as never,
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    } as never);
    const makeTxn = (over: Record<string, unknown>) => ({
      id: 0, householdId: 1, date: '2026-05-10', merchant: 'M', merchantRaw: 'M',
      amount: 0, categoryId: null, sourceAccountId: null, propertyId: null, vehicleId: null,
      personId: null, sourcePdfFilename: null, reimbursable: false, reimbursedAt: null,
      reimbursedAmount: null, isRecurring: false, notes: null, ...over,
    });
    useTransactionsStore.setState({
      transactions: [
        makeTxn({ id: 1, personId: 1, amount: 40, reimbursable: true, reimbursedAt: null }),
        makeTxn({ id: 2, personId: 2, amount: 60, reimbursable: true, reimbursedAt: null }),
      ],
      isLoading: false, error: null, load: async () => {},
    } as never);
    render(
      <MemoryRouter initialEntries={['/?view=p1']}>
        <Dashboard />
      </MemoryRouter>,
    );
    // p1's $40 only — not the household $100.
    const pill = await screen.findByRole('link', { name: /awaiting reimbursement.*\$40/i });
    expect(pill).toHaveAttribute('href', '/spending?view=p1');
    expect(screen.queryByText('$100')).not.toBeInTheDocument();
  });

  it('shows Awaiting Reimbursement card with the pending total', () => {
    useTransactionsStore.setState({
      transactions: [
        {
          id: 1,
          householdId: 1,
          date: '2026-05-10',
          merchant: 'ACME CORP',
          merchantRaw: 'ACME CORP',
          amount: 250,
          categoryId: null,
          sourceAccountId: null,
          propertyId: null,
          vehicleId: null,
          personId: null,
          sourcePdfFilename: null,
          reimbursable: true,
          reimbursedAt: null,
          reimbursedAmount: null,
          isRecurring: false,
          notes: null,
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    });

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    expect(screen.getByText(/awaiting reimbursement/i)).toBeInTheDocument();
    expect(screen.getByText('$250')).toBeInTheDocument();
  });

  it('shows Spending vs Budget card with current-month spend and over/under indication', () => {
    // Set budget to $3,000/month
    useHouseholdStore.setState({
      household: {
        filingStatus: FilingStatus.SINGLE,
        state: 'CA',
        city: null,
        monthlyExpenseBaseline: 3000,
        withdrawalRate: 0.04,
        inflationAssumption: 0.03,
        growthScenarios: moderateScenarios,
      },
      isLoading: false,
      error: null,
    });

    // A transaction in the current month (2026-05 = today's month per test context)
    // v1.8.0 A-2′: the LOCAL month — summarizeSpending's default now reads the local
    // month, so a UTC-month fixture would land in next month on a US month-end evening.
    const currentMonthDate = localTodayISO().slice(0, 7) + '-15';
    useTransactionsStore.setState({
      transactions: [
        {
          id: 2,
          householdId: 1,
          date: currentMonthDate,
          merchant: 'GROCERY STORE',
          merchantRaw: 'GROCERY STORE',
          amount: 500,
          categoryId: null,
          sourceAccountId: null,
          propertyId: null,
          vehicleId: null,
          personId: null,
          sourcePdfFilename: null,
          reimbursable: false,
          reimbursedAt: null,
          reimbursedAmount: null,
          isRecurring: false,
          notes: null,
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    });

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    expect(screen.getByText(/spending vs budget/i)).toBeInTheDocument();
    // $500 spend, $3,000 budget → $2,500 under
    expect(screen.getByText(/\$2,500 under/i)).toBeInTheDocument();
  });

  it('no-budget state links the tile to the Budget editor, not Inputs (W14)', () => {
    // Zero the expense baseline → monthlyBudget = 0 → the no-budget subtitle shows.
    useHouseholdStore.setState({
      household: {
        filingStatus: FilingStatus.SINGLE,
        state: 'CA',
        city: null,
        monthlyExpenseBaseline: 0,
        withdrawalRate: 0.04,
        inflationAssumption: 0.03,
        growthScenarios: moderateScenarios,
      },
      isLoading: false,
      error: null,
    });
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    const subtitle = screen.getByText(/^set a budget$/i);
    expect(subtitle).toBeInTheDocument();
    // The tile itself navigates to /budget — where budgets are actually set.
    expect(subtitle.closest('a')).toHaveAttribute('href', '/budget');
    // The dead-end nag is gone everywhere.
    expect(screen.queryByText(/set a budget in inputs/i)).toBeNull();
  });
});

describe('Wave A: person-view honesty (D2/D6/D7)', () => {
  // C174 (v1.8.0 W4): one literal local day, and its month for the fixtures
  // (the month used to be read from the clock at collection, before any hook).
  const localMonth = '2026-11';

  function primeTwoPersons() {
    usePersonsStore.setState({
      persons: [{ id: 1, name: 'Alice' } as never, { id: 2, name: 'Bob' } as never],
      isLoading: false, error: null, load: async () => {},
    } as never);
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-14T12:00:00'));
    resetStores();
    primeTwoPersons();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('C8: budget pill drops the verdict and declares the household figure in p1 view', async () => {
    useHouseholdStore.setState({
      household: {
        filingStatus: FilingStatus.SINGLE, state: 'CA', city: null,
        monthlyExpenseBaseline: 4000, withdrawalRate: 0.04,
        inflationAssumption: 0.03, growthScenarios: moderateScenarios,
      },
      isLoading: false, error: null, load: async () => {},
    });
    useTransactionsStore.setState({
      transactions: [{
        id: 1, householdId: 1, date: `${localMonth}-05`, merchant: 'M', merchantRaw: 'M',
        amount: 900, categoryId: null, sourceAccountId: null, propertyId: null, vehicleId: null,
        personId: 1, sourcePdfFilename: null, reimbursable: false, reimbursedAt: null,
        reimbursedAmount: null, isRecurring: false, notes: null,
      }],
      isLoading: false, error: null, load: async () => {},
    });
    render(<MemoryRouter initialEntries={['/?view=p1']}><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('Budget: $4,000 · household figure')).toBeInTheDocument();
    expect(screen.queryByText(/\$[\d,]+ (under|over)/)).not.toBeInTheDocument();
  });

  it('C25: Total Debt $0 pill names the hidden joint count in p1 view', async () => {
    useLoansStore.setState({
      loans: [
        { id: 1, householdId: 1, obligorPersonId: null, name: 'Mortgage', type: 'MORTGAGE', originalAmount: 300000, currentBalance: 250000, interestRate: 0.05, termMonths: 360, firstPaymentDate: '2020-01-01', monthlyPayment: 1600, extraPaymentDefault: 0 } as never,
        { id: 2, householdId: 1, obligorPersonId: null, name: 'HELOC', type: 'OTHER', originalAmount: 50000, currentBalance: 20000, interestRate: 0.07, termMonths: 120, firstPaymentDate: '2023-01-01', monthlyPayment: 400, extraPaymentDefault: 0 } as never,
      ],
      isLoading: false, error: null, load: async () => {},
    });
    render(<MemoryRouter initialEntries={['/?view=p1']}><Dashboard /></MemoryRouter>);
    expect(await screen.findByText("None in Alice's name · 2 joint not shown")).toBeInTheDocument();
  });

  it('C25: Awaiting Reimbursement $0 pill names hidden household pending', async () => {
    useTransactionsStore.setState({
      transactions: [{
        id: 1, householdId: 1, date: `${localMonth}-05`, merchant: 'M', merchantRaw: 'M',
        amount: 250, categoryId: null, sourceAccountId: null, propertyId: null, vehicleId: null,
        personId: 2, sourcePdfFilename: null, reimbursable: true, reimbursedAt: null,
        reimbursedAmount: null, isRecurring: false, notes: null,
      }],
      isLoading: false, error: null, load: async () => {},
    });
    render(<MemoryRouter initialEntries={['/?view=p1']}><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('None pending for Alice · 1 household pending')).toBeInTheDocument();
  });

  it('review fix: a visible liquid account summing to $0 keeps the plain subtitle (no false "not shown")', async () => {
    // Alice owns a liquid account whose latest snapshot is exactly $0 — the
    // C25 "not shown" line must key off the visible LIST being empty, not
    // the dollar sum.
    primeStores({
      accounts: [{ id: 1, name: 'Alice Savings', ownerPersonId: 1, type: AccountType.ACCOUNT_SAVINGS }],
      snapshotValues: [{ accountId: 1, snapshotDate: `${localMonth}-05`, totalValue: 0 }],
    });
    render(<MemoryRouter initialEntries={['/?view=p1']}><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('Brokerage, cash, savings, HSA')).toBeInTheDocument();
    expect(screen.queryByText(/household account.* not shown/)).not.toBeInTheDocument();
  });

  it('review fix: Awaiting Reimbursement joint variant mirrors the Total Debt joint grammar', async () => {
    useTransactionsStore.setState({
      transactions: [{
        id: 1, householdId: 1, date: `${localMonth}-05`, merchant: 'M', merchantRaw: 'M',
        amount: 250, categoryId: null, sourceAccountId: null, propertyId: null, vehicleId: null,
        personId: 1, sourcePdfFilename: null, reimbursable: true, reimbursedAt: null,
        reimbursedAmount: null, isRecurring: false, notes: null,
      }],
      isLoading: false, error: null, load: async () => {},
    });
    render(<MemoryRouter initialEntries={['/?view=joint']}><Dashboard /></MemoryRouter>);
    expect(
      await screen.findByText('No joint reimbursements pending · 1 household pending'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/None pending for this view/)).not.toBeInTheDocument();
  });

  it('D6: goals widget shows FilteredEmptyState (no Add CTA) when goals exist but the view hid them', async () => {
    primeStores({
      goals: [
        { id: 1, name: 'Bob trip', forPersonId: 2 },
        { id: 2, name: 'Shared house', forPersonId: null },
      ],
    });
    render(<MemoryRouter initialEntries={['/?view=p1']}><Dashboard /></MemoryRouter>);
    expect(await screen.findByText("No goals in Alice's name")).toBeInTheDocument();
    expect(screen.getByText('1 shared and 1 for Bob not shown.')).toBeInTheDocument();
    expect(screen.queryByText('Add your first goal')).not.toBeInTheDocument();
  });

  it('true-empty goals keep the onboarding CTA (regression)', async () => {
    primeStores({ goals: [] });
    render(<MemoryRouter initialEntries={['/?view=p1']}><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('Add your first goal')).toBeInTheDocument();
    expect(screen.queryByText(/No goals in Alice's name/)).not.toBeInTheDocument();
    expect(screen.queryByText(/shared and .* for Bob not shown/)).not.toBeInTheDocument();
  });
});

describe('Dashboard pills — excluded accounts', () => {
  beforeEach(() => {
    resetStores();
  });

  it('Net Worth and Liquid Investments pills drop excludedFromNetWorth accounts', () => {
    primeStores({
      accounts: [
        { id: 1, name: 'Brokerage', type: AccountType.ACCOUNT_BROKERAGE },
        {
          id: 2,
          name: 'Hidden brokerage',
          type: AccountType.ACCOUNT_BROKERAGE,
          excludedFromNetWorth: true,
        },
      ],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-04-30', totalValue: 100_000 },
        { accountId: 2, snapshotDate: '2026-04-30', totalValue: 50_000 },
      ],
    });
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    const cards = screen.getAllByTestId('metric-card');
    const netWorthCard = cards.find((c) => within(c).queryByText('Net Worth'))!;
    expect(within(netWorthCard).getByText('$100,000')).toBeInTheDocument();
    const liquidCard = cards.find((c) =>
      within(c).queryByText('Liquid Investments'),
    )!;
    expect(within(liquidCard).getByText('$100,000')).toBeInTheDocument();
  });
});

describe('net-worth MoM pill (Wave 2 §2)', () => {
  // C174 (v1.8.0 W4): iso() counts days back from a literal local day.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-14T12:00:00'));
    resetStores();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const iso = (daysAgo: number) =>
    new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

  it('derives the delta from as-of history: two snapshots a month apart', () => {
    primeStores({
      accounts: [{ id: 1 }],
      snapshotValues: [
        { accountId: 1, snapshotDate: iso(45), totalValue: 10_000 },
        { accountId: 1, snapshotDate: iso(1), totalValue: 15_000 },
      ],
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    // Scope to the Net Worth metric card — the AssetValueChart header shows
    // the same (deliberately converged) delta, so a page-wide query is
    // ambiguous.
    const cards = screen.getAllByTestId('metric-card');
    const netWorthCard = cards.find((c) => within(c).queryByText('Net Worth'))!;
    expect(within(netWorthCard).getByText('vs last month')).toBeInTheDocument();
    expect(within(netWorthCard).getByText(/\+\$5,000 \(\+50\.0%\)/)).toBeInTheDocument();
  });

  it('no account history: headline falls back to the estimate formula, no pill', () => {
    usePropertiesStore.setState({
      properties: [{
        id: 7, householdId: 1, ownerPersonId: null, name: 'Home', type: 'PRIMARY_RESIDENCE',
        address: null, purchaseDate: null, purchasePrice: null,
        currentEstimatedValue: 400_000, linkedLoanId: null, excludedFromNetWorth: false,
      } as never],
      isLoading: false, error: null, load: async () => {},
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const cards = screen.getAllByTestId('metric-card');
    const netWorthCard = cards.find((c) => within(c).queryByText('Net Worth'))!;
    expect(within(netWorthCard).getByText('$400,000')).toBeInTheDocument();
    // No account-snapshot history → factory null for both endpoints → NO pill
    // anywhere on the page (the honest state; the estimate formula only backs
    // the headline).
    expect(screen.queryByText('vs last month')).not.toBeInTheDocument();
  });

  it('suppresses the percent above the ±999.9% cap (near-zero baseline) — $ delta only', () => {
    // $12 → $15,000 is a ~124,900% "gain"; the chart header suppresses such
    // percents via deltaPctOrNull, and the pill must not print one either.
    primeStores({
      accounts: [{ id: 1 }],
      snapshotValues: [
        { accountId: 1, snapshotDate: iso(45), totalValue: 12 },
        { accountId: 1, snapshotDate: iso(1), totalValue: 15_000 },
      ],
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const cards = screen.getAllByTestId('metric-card');
    const netWorthCard = cards.find((c) => within(c).queryByText('Net Worth'))!;
    expect(within(netWorthCard).getByText('vs last month')).toBeInTheDocument();
    // Exact match: if a percent were appended the delta text would read
    // '+$14,988 (+124900.0%)' and this query would fail.
    expect(within(netWorthCard).getByText('+$14,988')).toBeInTheDocument();
  });

  it('M1 (v1.7.1): a down month reads "−$5,000 (−25.0%)" — one true minus on the dollar AND the percent (the chart header\'s glyph)', () => {
    primeStores({
      accounts: [{ id: 1 }],
      snapshotValues: [
        { accountId: 1, snapshotDate: iso(45), totalValue: 20_000 },
        { accountId: 1, snapshotDate: iso(1), totalValue: 15_000 },
      ],
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const cards = screen.getAllByTestId('metric-card');
    const netWorthCard = cards.find((c) => within(c).queryByText('Net Worth'))!;
    expect(within(netWorthCard).getByText('−$5,000 (−25.0%)')).toBeInTheDocument();
    expect(netWorthCard.textContent).toBe('Net Worth$15,000−$5,000 (−25.0%)vs last month');
  });

  it('M1 (D-M1-3): a negative total reads "−$5,000" on the Net Worth and Liquid Investments pills — the values share the delta\'s glyph', () => {
    // A negative balance is writable (the CSV snapshot importer and the monthly window accept one).
    primeStores({
      accounts: [{ id: 1, type: AccountType.ACCOUNT_CASH, name: 'Checking' }],
      snapshotValues: [
        { accountId: 1, snapshotDate: iso(45), totalValue: 1_000 },
        { accountId: 1, snapshotDate: iso(1), totalValue: -5_000 },
      ],
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const cards = screen.getAllByTestId('metric-card');
    const byLabel = (label: string) => cards.find((c) => within(c).queryByText(label))!;
    expect(byLabel('Net Worth').textContent).toBe('Net Worth−$5,000−$6,000 (−600.0%)vs last month');
    expect(within(byLabel('Liquid Investments')).getByTestId('metric-card-value').textContent).toBe('−$5,000');
  });

  it('M1 review: a flat month reads "+$0 (+0.0%)" — exact zero keeps the "+" register on the dollar AND the percent (not the negative-zero question)', () => {
    primeStores({
      accounts: [{ id: 1 }],
      snapshotValues: [
        { accountId: 1, snapshotDate: iso(45), totalValue: 15_000 },
        { accountId: 1, snapshotDate: iso(1), totalValue: 15_000 },
      ],
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const cards = screen.getAllByTestId('metric-card');
    const netWorthCard = cards.find((c) => within(c).queryByText('Net Worth'))!;
    expect(netWorthCard.textContent).toBe('Net Worth$15,000+$0 (+0.0%)vs last month');
  });
});

describe('Dashboard load gate (W10 S3/S4, M3)', () => {
  beforeEach(() => {
    resetStores();
  });

  it('loads roadmap overrides in reload() so NextMoveCard honors them (W10 M3)', () => {
    const load = vi.fn(async () => {});
    useRoadmapOverridesStore.setState({ overridesByNodeId: new Map(), isLoading: false, error: null, load } as never);
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(load).toHaveBeenCalled();
  });

  it('shows the loading skeleton, not $0 pills / Continue Setup, while stores load (W10 S3/S4)', () => {
    useHouseholdStore.setState({ household: null, isLoading: true, error: null, load: async () => {} } as never);
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(screen.getByRole('status', { name: /loading page/i })).toBeInTheDocument();
    expect(screen.queryByText(/continue setup/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('metric-card-value')).not.toBeInTheDocument();
  });
});

describe('W13 briefing hero', () => {
  beforeEach(() => {
    resetStores();
    // Pin "today" (Date only — real timers stay live for waitFor) so the
    // monthly-cadence grace window and month names are deterministic.
    // 2026-07-09 is day 9 → past the days-2..7 grace window.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-09T12:00:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderDashboard(initialEntries: string[] = ['/']) {
    return render(
      <MemoryRouter initialEntries={initialEntries}>
        <Dashboard />
      </MemoryRouter>,
    );
  }

  it('renders the briefing card with a ranked net-worth row instead of the standalone NextMoveCard', async () => {
    // The house two-snapshot shape: a month-close snapshot and a recent one.
    // With no stored visit stamp the baseline is end-of-last-month (June 30).
    primeStores({
      accounts: [{ id: 1 }],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-06-30', totalValue: 207_000 },
        { accountId: 1, snapshotDate: '2026-07-08', totalValue: 225_000 },
      ],
    });
    renderDashboard();
    const briefing = await screen.findByTestId('briefing-card');
    expect(within(briefing).getByText(/net worth is (up|down)/i)).toBeInTheDocument();
    // No visit stamp → the honest month fallback heading.
    expect(within(briefing).getByText('Since June')).toBeInTheDocument();
    // The standalone card is gone; its phrase now only exists as a feed row.
    expect(screen.queryByText(/finish setting up to see your next move/i)).toBeNull();
  });

  it('the amber "Monthly input pending" banner is retired — the cadence ROW carries the ritual', () => {
    // Day 9 (past grace), one non-manual account tracked since May with NO
    // June confirmation → pending, 1 balance to confirm. (C034, v1.8.0 W4: an
    // account with no snapshot at all has nothing to close, so it needs one.)
    primeStores({ accounts: [{ id: 1 }], snapshotValues: [{ accountId: 1, snapshotDate: '2026-05-29', totalValue: 1_000 }] });
    renderDashboard();
    expect(screen.queryByText('Monthly input pending')).toBeNull();
    const briefing = screen.getByTestId('briefing-card');
    expect(within(briefing).getByText(/^Close \w+ — /)).toBeInTheDocument();
    expect(within(briefing).getByRole('link', { name: /close \w+/i })).toHaveAttribute(
      'href',
      '/monthly',
    );
  });

  it('stamps the visit once when last_visit_date is stale, and not on a same-day open', async () => {
    const update = vi.fn(async () => {});
    useSettingsStore.setState({
      settings: { ...seededSettings(), lastVisitDate: '2026-07-01', briefingBaselineDate: '2026-06-20' },
      isLoading: false, error: null, load: async () => {}, update,
    } as never);
    renderDashboard();
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ briefingBaselineDate: '2026-07-01' }),
      ),
    );
    expect(update).toHaveBeenCalledTimes(1);

    // Same-day open: the stamps are already today's — nothing rolls.
    const update2 = vi.fn(async () => {});
    useSettingsStore.setState({
      settings: { ...seededSettings(), lastVisitDate: '2026-07-09', briefingBaselineDate: '2026-07-06' },
      isLoading: false, error: null, load: async () => {}, update: update2,
    } as never);
    renderDashboard();
    expect(screen.getAllByTestId('briefing-card').length).toBeGreaterThan(0);
    expect(update2).not.toHaveBeenCalled();
  });

  it('empty-state honesty: neither rows nor "Nothing needs your attention" render while stores load', () => {
    useHouseholdStore.setState({ household: null, isLoading: true, error: null, load: async () => {} } as never);
    renderDashboard();
    expect(screen.getByRole('status', { name: /loading page/i })).toBeInTheDocument();
    expect(screen.queryByTestId('briefing-card')).toBeNull();
    expect(screen.queryByText(/nothing needs your attention/i)).toBeNull();
  });

  it('?view=p1: household-scoped rows carry the "· Household" suffix (concentration)', () => {
    usePersonsStore.setState({
      persons: [
        { id: 1, name: 'Alex' } as never,
        { id: 2, name: 'Sam' } as never,
      ],
      isLoading: false, error: null, load: async () => {},
    } as never);
    // >15% top exposure: BND at 80 of 100 shares of a $100k account (the
    // ConcentrationCard seed pattern).
    primeStores({
      accounts: [{ id: 1 }],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-06-30', totalValue: 100_000 }],
    });
    useHoldingsStore.setState({
      holdings: [
        { id: 1, accountId: 1, ticker: 'BND', shareCount: 80, targetAllocationPct: null, costBasis: null },
        { id: 2, accountId: 1, ticker: 'VTI', shareCount: 20, targetAllocationPct: null, costBasis: null },
      ],
      isLoading: false, error: null, load: async () => {},
    } as never);
    const mkTicker = (ticker: string, assetClass: AssetClass) =>
      ({ ticker, name: null, assetClass, leverageFactor: 1, direction: TickerDirection.LONG, userAdded: false, accentColor: null, sector: null, industry: null });
    useTickersStore.setState({
      tickers: [mkTicker('BND', AssetClass.US_BONDS), mkTicker('VTI', AssetClass.US_TOTAL_MARKET)],
      isLoading: false, error: null, load: async () => {},
      upsert: async () => {}, remove: async () => {}, lookup: () => undefined,
    } as never);
    renderDashboard(['/?view=p1']);
    const row = screen.getByTestId('briefing-row-concentration');
    expect(row).toHaveTextContent('· Household');
  });

  it('Wave A item 6: the roadmap-question invitation renders with ctx + accepted disclosure + no session submission', async () => {
    primeStores({ accounts: [{ id: 1 }] });
    useAcceptancesStore.setState({
      acceptedVersions: { roadmap: DISCLOSURES.roadmap.version },
      status: 'ready', isLoading: false, error: null, load: async () => {},
    } as never);
    useInterviewBarStore.setState({ submitted: null });
    renderDashboard();
    expect(await screen.findByTestId('briefing-row-roadmap-question')).toBeInTheDocument();
  });
});

describe('W13 Details region + fixed hero chart', () => {
  beforeEach(() => {
    resetStores();
  });

  it('Details is collapsed by default: pill grid hidden until the toggle is clicked, then persisted', () => {
    window.localStorage.removeItem('dashboardDetailsOpen.v1');
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('dashboard-pill-grid')).toBeNull();
    const toggle = screen.getByTestId('dashboard-details-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByTestId('dashboard-pill-grid')).toBeInTheDocument();
    expect(window.localStorage.getItem('dashboardDetailsOpen.v1')).toBe('true');
  });

  it('the Total Assets chart renders as a FIXED hero even while Details is collapsed', async () => {
    window.localStorage.removeItem('dashboardDetailsOpen.v1');
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('asset-chart-header-value')).toBeInTheDocument();
    // …and it is no longer a re-orderable widget:
    expect(screen.queryByTestId('widget-asset-value-chart')).toBeNull();
  });

  it('Customize forces the Details region open so pills/widgets stay editable', () => {
    window.localStorage.removeItem('dashboardDetailsOpen.v1');
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('dashboard-edit-toggle'));
    expect(screen.getByTestId('dashboard-pill-grid')).toBeInTheDocument();
  });
});

// W4 review (MINOR 13): the setup-resume nudge's `!isExploreMode()` predicate
// (Dashboard.tsx:841) survived the entire suite — no Dashboard test exercised
// explore. Inside the sample session the nudge points at /setup, which
// mount-guards straight back to '/', so it is a dead control on top of a real
// device-local read.
describe('Dashboard setup-resume nudge — explore guard (D-S7)', () => {
  beforeEach(() => {
    resetStores();
    localStorage.removeItem('explore.sampleMode.v1');
    localStorage.removeItem('setupWizard.dismissed.v1');
    // A leftover REAL first-run progress record — the state the nudge exists for.
    localStorage.setItem(
      'setupWizard.progress.v2',
      JSON.stringify({ v: 2, view: 'worded', origin: 'first-run', statuses: {}, bindings: {} }),
    );
  });
  afterEach(() => {
    localStorage.removeItem('setupWizard.progress.v2');
    localStorage.removeItem('explore.sampleMode.v1');
  });

  it('renders "Continue setup" on the real profile when a run is unfinished', () => {
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', { name: /Suggested next step: finish setting up/ }),
    ).toHaveAttribute('href', '/setup');
  });

  it('never renders it while exploring, even with the same leftover record', () => {
    localStorage.setItem('explore.sampleMode.v1', '2026-07-08T12:00:00.000Z');
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    expect(
      screen.queryByRole('link', { name: /Suggested next step: finish setting up/ }),
    ).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// W4 smoke D1 — the Details-open pref is NAMESPACED while exploring. It sits
// in the same localStorage class as the pill/widget layout keys the smoke
// caught leaking (Dashboard.tsx says so at the constant), and it is written
// by a UI interaction inside the sample tour.
// ---------------------------------------------------------------------------
describe('Dashboard Details disclosure under explore mode (W4 pref ratchet)', () => {
  const DETAILS_KEY = 'dashboardDetailsOpen.v1';
  const EXPLORE_DETAILS_KEY = 'explore.dashboardDetailsOpen.v1';

  beforeEach(() => {
    resetStores();
    // resetStores seeds the REAL key open for the pre-W13 assertions; this
    // suite is about who gets written, so start from nothing.
    localStorage.removeItem(DETAILS_KEY);
    localStorage.removeItem(EXPLORE_DETAILS_KEY);
  });
  afterEach(() => {
    clearExploreFlag();
    localStorage.removeItem(DETAILS_KEY);
    localStorage.removeItem(EXPLORE_DETAILS_KEY);
  });

  it('opening Details while exploring writes the namespaced key, never the real one', () => {
    setExploreFlag();
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('dashboard-details-toggle'));
    expect(screen.getByTestId('dashboard-pill-grid')).toBeInTheDocument();
    expect(localStorage.getItem(EXPLORE_DETAILS_KEY)).toBe('true');
    expect(localStorage.getItem(DETAILS_KEY)).toBeNull();

    clearExplorePrefs();
    clearExploreFlag();
    expect(localStorage.getItem(EXPLORE_DETAILS_KEY)).toBeNull();
  });

  it('an explore-era open state never opens Details on the real profile', () => {
    // Exit WITHOUT the sweep: the real read composes the unprefixed key.
    localStorage.setItem(EXPLORE_DETAILS_KEY, 'true');
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('dashboard-pill-grid')).toBeNull();
    expect(screen.getByTestId('dashboard-details-toggle')).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('v1.8.0 A-2′ (CR-A2-2): UTC-accessor helpers get the local day at UTC noon; local-getter helpers keep local midnight', () => {
  const ORIGINAL_TZ = process.env.TZ;
  beforeEach(() => {
    resetStores();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });

  const netWorthCard = () =>
    screen.getAllByTestId('metric-card').find((c) => within(c).queryByText('Net Worth'))!;
  const goalCard = (name: string) =>
    within(screen.getByTestId('widget-goals')).getByText(name).closest('[class*="rounded"]') as HTMLElement;
  // A $150 goal on Apr 1 fed by $600 contributions (one on Aug 30, one on Feb 15), moderate 6%
  // (r = 0.005), nothing saved: n months at $a/mo projects a × ((1.005^n − 1) / 0.005).
  const primeBoundary = (lastSnapshotDate: string) =>
    primeStores({
      accounts: [{ id: 1, name: 'Brokerage' }, { id: 2, name: 'Savings' }],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-01-15', totalValue: 10_000 },
        { accountId: 1, snapshotDate: '2026-01-30', totalValue: 20_000 },
        { accountId: 1, snapshotDate: lastSnapshotDate, totalValue: 30_000 },
      ],
      goals: [{ name: 'Car Fund', targetAmount: 150, targetDate: '2026-04-01', linkedAccountIds: [2] }],
      contributions: [
        { accountId: 2, date: '2025-08-30', amount: 600 },
        { accountId: 2, date: '2026-02-15', amount: 600 },
      ],
    });

  it('Pacific/Auckland, Sun Mar 1 11:00 NZDT (UTC day Feb 28): the MoM baseline, goal months and contribution window read Mar 1; the date label and the day-1 close row stay local', () => {
    process.env.TZ = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2026-02-28T22:00:00Z'));
    primeBoundary('2026-03-01');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    // '1m' baseline Feb 1 → the Jan 30 row ($20,000): +$10,000 (+50.0%). Local midnight read
    // Feb 28 (UTC) → Jan 28 → $10,000: +$20,000 (+200.0%).
    expect(within(netWorthCard()).getByText('+$10,000 (+50.0%)')).toBeInTheDocument();
    // n = 1, cutoff Sep 1 → $600 / 6 = $100/mo → $100 < $150: Off track. Local midnight read
    // n = 2 and the Aug 28 cutoff ($200/mo) → $401: On track.
    expect(within(goalCard('Car Fund')).getByText(/off track/i)).toBeInTheDocument();
    // Local-getter helpers keep local midnight: UTC noon of Mar 1 is Mar 2 01:00 in Auckland.
    expect(screen.getByText('Sunday, March 1, 2026')).toBeInTheDocument();
    expect(within(screen.getByTestId('briefing-card')).getByText(/^Close February — /)).toBeInTheDocument();
  });

  it('Los Angeles, Sat Feb 28 19:00 PST (UTC day Mar 1): the local day, never the instant\'s UTC day', () => {
    process.env.TZ = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-03-01T03:00:00Z'));
    primeBoundary('2026-02-28');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    // '1m' baseline Jan 28 → the Jan 15 row ($10,000): +$20,000 (+200.0%). The instant's UTC
    // day (Mar 1) would read Feb 1 → $20,000: +$10,000 (+50.0%).
    expect(within(netWorthCard()).getByText('+$20,000 (+200.0%)')).toBeInTheDocument();
    // n = 2, cutoff Aug 28 → $1,200 / 6 = $200/mo → $401 ≥ $150: On track. The instant's UTC
    // day reads n = 1 and the Sep 1 cutoff → $100: Off track.
    expect(within(goalCard('Car Fund')).getByText(/on track/i)).toBeInTheDocument();
    expect(screen.getByText('Saturday, February 28, 2026')).toBeInTheDocument();
  });

  it('Pacific/Auckland, Tue Mar 31 11:00 NZDT: the briefing baseline is end of February (protected endOfLastMonthIso on local midnight) — UTC noon of Mar 31 is Apr 1 there', () => {
    process.env.TZ = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2026-03-30T22:00:00Z'));
    primeStores({
      accounts: [{ id: 1, name: 'Brokerage' }],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-02-27', totalValue: 100_000 },
        { accountId: 1, snapshotDate: '2026-03-30', totalValue: 110_000 },
      ],
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const briefing = screen.getByTestId('briefing-card');
    expect(within(briefing).getByText('Since February')).toBeInTheDocument();
    // Baseline Feb 28 → the Feb 27 row: +$10,000 on $100,000. A UTC-noon Date reads Mar 31 → $110,000 → no row.
    expect(within(briefing).getByTestId('briefing-row-net-worth').textContent).toContain(
      'Net worth is up +$10,000 (+10.0%).',
    );
  });
});

// C034 (v1.8.0 W4): the Dashboard's "Close {Month}" count and the sidebar dot
// read ONE selector (pendingCloseAccountIds). An account first entered after
// the month closed has nothing to close. Fake Date only, at a literal local day.
describe('C034: the close row counts only accounts the closed month tracked', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-14T12:00:00'));
    resetStores();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a fresh setup on Nov 14 (balances dated that day) shows no October close row', () => {
    primeStores({
      accounts: [
        { id: 1, name: 'Ray 401(k)', type: AccountType.ACCOUNT_401K },
        { id: 2, name: 'Family HSA', type: AccountType.ACCOUNT_HSA },
      ],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-11-14', totalValue: 120_000 },
        { accountId: 2, snapshotDate: '2026-11-14', totalValue: 8_000 },
      ],
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(within(screen.getByTestId('briefing-card')).queryByText(/^Close October/)).toBeNull();
  });

  it('accounts entered in September and not confirmed in October are counted', () => {
    primeStores({
      accounts: [
        { id: 1, name: 'Ray 401(k)', type: AccountType.ACCOUNT_401K },
        { id: 2, name: 'Family HSA', type: AccountType.ACCOUNT_HSA },
        { id: 3, name: 'New IRA', type: AccountType.ACCOUNT_ROTH_IRA },
      ],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-09-10', totalValue: 120_000 },
        { accountId: 2, snapshotDate: '2026-09-10', totalValue: 8_000 },
        { accountId: 3, snapshotDate: '2026-11-02', totalValue: 30_000 },
      ],
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(within(screen.getByTestId('briefing-card')).getByText('Close October — confirm 2 balances.')).toBeInTheDocument();
  });
});

// G4-09 (v1.8.0 W4): the close row's loan clause counts the payments /monthly
// still lists as unrecorded (its next-scheduled-payment rule), read from the
// real repos. Until those reads resolve the row carries no loan count. Fake
// Date only, at a literal local day (the October close).
describe('G4-09: the close row counts only the loan payments /monthly still lists', () => {
  let db: SqliteAdapter;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-15T12:00:00'));
    resetStores();
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, await loadAllMigrations());
    setDatabase(db);
  });
  afterEach(async () => {
    vi.useRealTimers();
    await db.close();
  });

  it('3 active loans, 2 recorded, 1 balance unconfirmed: "Close October — confirm 1 balance, record 1 loan payment."', async () => {
    const repo = new LoansRepo(db);
    const payments = new LoanPaymentsRepo(db);
    const ids: number[] = [];
    for (const [name, bal, first] of [
      ['Mortgage', 250_000, '2020-01-01'],
      ['Car loan', 12_000, '2024-03-20'],
      ['Student loan', 18_000, '2019-09-05'],
    ] as const) {
      ids.push(await repo.create(makeLoan({ name, currentBalance: bal, firstPaymentDate: first })));
    }
    for (const id of ids.slice(0, 2)) {
      const loan = (await repo.findById(id))!;
      const e = (await repo.projectedSchedule(id, '2026-11-15'))[0];
      await payments.create({ loanId: id, paymentDate: e.paymentDate, principal: e.principal, interest: e.interest, extra: e.extra, source: 'AMORTIZATION' });
      await repo.update(id, { currentBalance: Math.max(0, loan.currentBalance - (e.principal + e.extra)) });
    }
    primeStores({ accounts: [{ id: 1 }], snapshotValues: [{ accountId: 1, snapshotDate: '2026-09-30', totalValue: 1_000 }] });
    useLoansStore.setState({ loans: await repo.list(), isLoading: false, error: null, load: async () => {} } as never);
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const briefing = screen.getByTestId('briefing-card');
    // While the per-loan reads are pending, no loan count shows.
    expect(within(briefing).getByText('Close October — confirm 1 balance.')).toBeInTheDocument();
    expect(await within(briefing).findByText('Close October — confirm 1 balance, record 1 loan payment.')).toBeInTheDocument();
  });
});

describe('R1 (Q03): the Spending vs Budget tile nets a refund (fake Date: local 2026-12-20)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00'));
    resetStores();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('the worked household with a $3,000 budget: $100 this month, $2,900 under', () => {
    useHouseholdStore.setState({
      household: {
        filingStatus: FilingStatus.SINGLE, state: 'CA', city: null,
        monthlyExpenseBaseline: 3000, withdrawalRate: 0.04,
        inflationAssumption: 0.03, growthScenarios: moderateScenarios,
      },
      isLoading: false, error: null,
    });
    useCategoriesStore.setState({ categories: REFUNDS_CATEGORIES, isLoading: false, error: null, load: async () => {} });
    useTransactionsStore.setState({ transactions: REFUNDS_HOUSEHOLD, isLoading: false, error: null, load: async () => {} });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const tile = screen.getAllByTestId('metric-card')
      .find((c) => within(c).getByTestId('metric-card-label').textContent === 'Spending vs Budget')!;
    expect(within(tile).getByTestId('metric-card-value')).toHaveTextContent(/^\$100$/);
    expect(tile).toHaveTextContent('$2,900 under');
  });
});

describe('Q06 R1: the Goals page and the Dashboard strip read one projection per goal (fake Date: local 2026-12-20)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00'));
    resetStores();
    useDependentsStore.setState({ dependents: [], isLoading: false, error: null, load: async () => {} } as never);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const reads = (name: string) => {
    const bar = screen.getByRole('progressbar', { name: `${name} progress` });
    const fill = (bar.firstElementChild as HTMLElement).className;
    const box = bar.closest('.rounded-lg') as HTMLElement;
    return {
      name,
      badge: within(box).getByText(/^(On track|Off track|Funded ✓)$/).textContent,
      bar: fill.includes('bg-success') ? 'green' : fill.includes('bg-warning') ? 'amber' : fill,
    };
  };

  const onBothPages = (names: string[]) => {
    const goalsPage = render(<MemoryRouter><Goals /></MemoryRouter>);
    const onGoals = names.map(reads);
    goalsPage.unmount();
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const onDashboard = names.map(reads);
    return { onGoals, onDashboard };
  };

  it('brokerage goals at the Moderate rate: each goal\'s badge and bar colour are the same on both pages (at rate / 12; Q46 re-pins)', () => {
    primeStores({
      goals: [
        { name: 'Steady', targetAmount: 50_000, targetDate: '2031-01-01', linkedAccountIds: [1] },
        { name: 'Stretch', targetAmount: 1_000_000, targetDate: '2027-06-01', linkedAccountIds: [2] },
        { name: 'Close call', targetAmount: 36_000, targetDate: '2027-12-01', linkedAccountIds: [3] },
      ],
      accounts: [
        { id: 1, name: 'Brokerage A' },
        { id: 2, name: 'Brokerage B' },
        { id: 3, name: 'Brokerage C' },
      ],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-12-01', totalValue: 10_000 },
        { accountId: 2, snapshotDate: '2026-12-01', totalValue: 5_000 },
        { accountId: 3, snapshotDate: '2026-12-01', totalValue: 34_000 },
      ],
      contributions: ['2026-07-20', '2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20', '2026-12-20']
        .map((date) => ({ accountId: 1, date, amount: 1_000 })),
    });
    const { onGoals, onDashboard } = onBothPages(['Steady', 'Stretch', 'Close call']);
    expect(onDashboard).toEqual(onGoals);
    expect(onGoals.map((r) => r.badge)).toEqual(['On track', 'Off track', 'On track']);
    expect(onGoals.map((r) => r.bar)).toEqual(['green', 'amber', 'green']);
  });

  it('GOALS-RATE (d): checking only, $34,000 toward $36,000 by Dec 1, 2027, grows at 0% and reads Off track with an amber bar on both pages (on main: On track on both, at 6%)', () => {
    primeStores({
      goals: [{ name: 'Checking goal', targetAmount: 36_000, targetDate: '2027-12-01', linkedAccountIds: [1] }],
      accounts: [{ id: 1, name: 'Goal Checking', type: AccountType.ACCOUNT_CASH }],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-12-20', totalValue: 34_000 }],
    });
    const { onGoals, onDashboard } = onBothPages(['Checking goal']);
    expect(onGoals).toEqual([{ name: 'Checking goal', badge: 'Off track', bar: 'amber' }]);
    expect(onDashboard).toEqual(onGoals);
  });

  it('GOALS-RATE: the sample-shaped Emergency fund ($22,000 savings + $8,000 checking toward $36,000) stays Off track at 83.3% in the strip', () => {
    primeStores({
      goals: [{ name: 'Emergency fund', type: GoalType.EMERGENCY_FUND, targetAmount: 36_000, targetDate: '2027-12-01', linkedAccountIds: [5, 6] }],
      accounts: [
        { id: 5, name: 'Partner Savings', type: AccountType.ACCOUNT_SAVINGS },
        { id: 6, name: 'Joint Checking', type: AccountType.ACCOUNT_CASH },
      ],
      snapshotValues: [
        { accountId: 5, snapshotDate: '2026-12-20', totalValue: 22_000 },
        { accountId: 6, snapshotDate: '2026-12-20', totalValue: 8_000 },
      ],
    });
    const { onGoals, onDashboard } = onBothPages(['Emergency fund']);
    expect(onDashboard).toEqual([{ name: 'Emergency fund', badge: 'Off track', bar: 'amber' }]);
    expect(onGoals).toEqual(onDashboard);
    expect(within(screen.getByTestId('widget-goals')).getByText('83.3% complete')).toBeInTheDocument();
  });

  it('GOALS-PACE (c): six monthly check-ins of +$500 on a savings account, $13,000 toward $18,500 by Dec 1, 2027, read On track with a green bar on both pages (on main: Off track on both)', () => {
    primeStores({
      goals: [{ name: 'Rainy goal', targetAmount: 18_500, targetDate: '2027-12-01', linkedAccountIds: [1] }],
      accounts: [{ id: 1, name: 'Rainy Savings', type: AccountType.ACCOUNT_SAVINGS }],
      snapshotValues: ['2026-06-20', '2026-07-20', '2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20', '2026-12-20'].map(
        (snapshotDate, i) => ({ accountId: 1, snapshotDate, totalValue: 10_000 + 500 * i }),
      ),
    });
    const { onGoals, onDashboard } = onBothPages(['Rainy goal']);
    expect(onGoals).toEqual([{ name: 'Rainy goal', badge: 'On track', bar: 'green' }]);
    expect(onDashboard).toEqual(onGoals);
  });

  it('GOALS-PACE: the sample-shaped Emergency fund with its November-close snapshots ($33 from balance changes, Projected $30,400) stays Off track at 83.3% on both pages', () => {
    primeStores({
      goals: [{ name: 'Emergency fund', type: GoalType.EMERGENCY_FUND, targetAmount: 36_000, targetDate: '2027-12-01', linkedAccountIds: [5, 6] }],
      accounts: [
        { id: 5, name: 'Partner Savings', type: AccountType.ACCOUNT_SAVINGS },
        { id: 6, name: 'Joint Checking', type: AccountType.ACCOUNT_CASH },
      ],
      snapshotValues: [
        { accountId: 5, snapshotDate: '2026-11-30', totalValue: 21_800 },
        { accountId: 5, snapshotDate: '2026-12-20', totalValue: 22_000 },
        { accountId: 6, snapshotDate: '2026-11-30', totalValue: 7_600 },
        { accountId: 6, snapshotDate: '2026-12-20', totalValue: 8_000 },
      ],
    });
    const { onGoals, onDashboard } = onBothPages(['Emergency fund']);
    expect(onDashboard).toEqual([{ name: 'Emergency fund', badge: 'Off track', bar: 'amber' }]);
    expect(onGoals).toEqual(onDashboard);
    expect(within(screen.getByTestId('widget-goals')).getByText('83.3% complete')).toBeInTheDocument();
  });
});

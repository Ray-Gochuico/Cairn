import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { useGoalsStore } from '@/stores/goals-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { useContributionsStore } from '@/stores/contributions-store';
import { useHouseholdStore } from '@/stores/household-store';
import { useHoldingsStore } from '@/stores/holdings-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useDependentsStore } from '@/stores/dependents-store';
import { useSettingsStore } from '@/stores/settings-store';
import {
  AccountType,
  ContributionSource,
  FilingStatus,
  GoalType,
  SnapshotSource,
} from '@/types/enums';
import type {
  Account,
  Contribution,
  Goal,
  GrowthScenario,
  Holding,
  Person,
} from '@/types/schema';
import Goals from '@/pages/Goals';

const basePerson: Person = {
  id: 1,
  householdId: 1,
  name: 'Alice',
  dateOfBirth: '1990-01-01',
  targetRetirementAge: 65,
  annualSalaryPretax: 100000,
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
};

const fourScenarios: GrowthScenario[] = [
  { label: 'Conservative', rate: 0.05 },
  { label: 'Moderate', rate: 0.06 },
  { label: 'Optimistic', rate: 0.07 },
  { label: 'Bull', rate: 0.08 },
];

function resetStores() {
  useGoalsStore.setState({ goals: [], isLoading: false, error: null });
  useAccountsStore.setState({ accounts: [], isLoading: false, error: null });
  useSnapshotsStore.setState({ snapshots: [], isLoading: false, error: null });
  useContributionsStore.setState({ contributions: [], isLoading: false, error: null });
  useHouseholdStore.setState({ household: null, isLoading: false, error: null });
  useHoldingsStore.setState({ holdings: [], isLoading: false, error: null });
  usePersonsStore.setState({ persons: [], isLoading: false, error: null });
  // W14 T8: the page now gates on dependents too (Plan529Section's
  // beneficiary picker) — stub its load so the gate settles without a DB.
  useDependentsStore.setState({ dependents: [], isLoading: false, error: null, load: async () => {} } as never);
  useSettingsStore.setState({ settings: null, isLoading: false, error: null, load: async () => {} } as never);
}

interface PrimeOpts {
  scenarios?: GrowthScenario[];
  goals?: Array<Partial<Goal>>;
  accounts?: Array<Partial<Account>>;
  snapshotValues?: Array<{ accountId: number; snapshotDate: string; totalValue: number }>;
  /** Per-month $amount/account; defaults to one $1k contribution per month for last 6 months on accountId 1. */
  contributions?: Array<Partial<Contribution>>;
  /** Optional holdings — accounts with at least one holding render "auto from prices"; others get an Update button. */
  holdings?: Array<Partial<Holding>>;
}

function primeStores(opts: PrimeOpts = {}) {
  // Override the load() functions on each store so the page's useEffect calls
  // are no-ops (it would otherwise try to hit a real database).
  useGoalsStore.setState({
    goals: (opts.goals ?? []).map((g, i) => ({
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

  useAccountsStore.setState({
    accounts: (opts.accounts ?? []).map((a, i) => ({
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

  useSnapshotsStore.setState({
    snapshots: (opts.snapshotValues ?? []).map((s, i) => ({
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

  useContributionsStore.setState({
    contributions: (opts.contributions ?? []).map((c, i) => ({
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

  useHouseholdStore.setState({
    household: {
      filingStatus: FilingStatus.SINGLE,
      state: 'CA',
      city: null,
      monthlyExpenseBaseline: 5000,
      withdrawalRate: 0.04,
      inflationAssumption: 0.03,
      growthScenarios: opts.scenarios ?? fourScenarios,
    },
    isLoading: false,
    error: null,
    // Stub load() so the page's reload effect doesn't hit a real DB (which
    // would throw and set `error`, now surfaced by the StoreErrorBanner).
    load: async () => {},
  });

  useHoldingsStore.setState({
    holdings: (opts.holdings ?? []).map((h, i) => ({
      id: h.id ?? i + 1,
      accountId: h.accountId ?? 1,
      ticker: h.ticker ?? 'VTI',
      shareCount: h.shareCount ?? 0,
      targetAllocationPct: h.targetAllocationPct ?? null,
      costBasis: h.costBasis ?? null,
    })),
    isLoading: false,
    error: null,
    load: async () => {},
  });
}

// C174 (v1.8.0 W4, A2 chip (b)): the tests that build monthly contributions
// run on one literal local day, and the helper counts back from that day, so
// the page's 6-month window and the fixture agree on every calendar date.
const GOALS_TODAY_ISO = '2026-11-14';
function pinGoalsToday() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${GOALS_TODAY_ISO}T12:00:00`));
}

/** Build $amount contributions, one per month, for the `months` months ending on GOALS_TODAY_ISO. */
function monthlyContribs(accountId: number, monthlyAmount: number, months = 6): Partial<Contribution>[] {
  const [y, m, d] = GOALS_TODAY_ISO.split('-').map(Number);
  return Array.from({ length: months }, (_, i) => ({
    accountId,
    date: new Date(Date.UTC(y, m - 1 - i, d)).toISOString().slice(0, 10),
    amount: monthlyAmount,
  }));
}

describe('Goals page', () => {
  beforeEach(() => {
    resetStores();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('empty state offers an in-place "Add your first goal" that opens the drawer (W14)', async () => {
    primeStores();
    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: /^goals$/i })).toBeInTheDocument();
    expect(screen.getByText(/no goals yet/i)).toBeInTheDocument();
    // W14: the CTA opens the create drawer in place — no /inputs deflection.
    expect(screen.queryByRole('link', { name: /add your first goal/i })).toBeNull();
    expect(screen.queryByText(/in inputs/i)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /add your first goal/i }));
    expect(await screen.findByRole('dialog', { name: /add goal/i })).toBeInTheDocument();
  });

  it('shows the loading skeleton, not "No goals yet", while stores load (W10 T1)', () => {
    primeStores();
    useGoalsStore.setState({ goals: [], isLoading: true, error: null, load: async () => {} } as never);
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(screen.getByRole('status', { name: /loading page/i })).toBeInTheDocument();
    expect(screen.queryByText(/no goals yet/i)).not.toBeInTheDocument();
  });

  it('renders one card per goal', () => {
    primeStores({
      goals: [
        { name: 'Emergency Fund', type: GoalType.EMERGENCY_FUND, targetAmount: 25_000, targetDate: '2031-01-01' },
        { name: 'House Down Payment', type: GoalType.DOWN_PAYMENT, targetAmount: 80_000, targetDate: '2032-06-01' },
        { name: 'Retirement', type: GoalType.RETIREMENT, targetAmount: 1_500_000, targetDate: '2055-01-01' },
      ],
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    expect(screen.getByText('Emergency Fund')).toBeInTheDocument();
    expect(screen.getByText('House Down Payment')).toBeInTheDocument();
    expect(screen.getByText('Retirement')).toBeInTheDocument();
    expect(screen.getAllByRole('progressbar')).toHaveLength(3);
  });

  it('shows a capped "Funded ✓" terminal state for an over-funded goal (Wave 11 T24)', () => {
    pinGoalsToday();
    // currentSaved (12k) exceeds target (10k) → funded terminal state.
    primeStores({
      goals: [
        {
          name: 'Already There',
          type: GoalType.EMERGENCY_FUND,
          targetAmount: 10_000,
          targetDate: '2030-01-01',
          linkedAccountIds: [1],
        },
      ],
      accounts: [{ id: 1, name: 'Savings' }],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-04-01', totalValue: 12_000 }],
      contributions: monthlyContribs(1, 0, 6),
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    // Funded terminal state replaces the on/off-track badge and caps the percent.
    expect(screen.getByText(/Funded ✓/)).toBeInTheDocument();
    expect(screen.queryByText(/^on track$/i)).not.toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(screen.queryByText(/475%|120%/)).not.toBeInTheDocument();
    const bar = screen.getByRole('progressbar', { name: /Already There progress/i });
    expect(bar).toHaveAttribute('aria-valuenow', '100');
    // Target date renders humanized (Wave 11 T4), not the raw ISO string.
    expect(screen.getByText(/by Jan 1, 2030/)).toBeInTheDocument();
  });

  it('shows off-track badge for a goal that cannot meet the target', () => {
    pinGoalsToday();
    // Tiny saved + tiny contributions, big target, near deadline → off-track
    primeStores({
      goals: [
        {
          name: 'Stretch Goal',
          type: GoalType.GENERIC,
          targetAmount: 1_000_000,
          targetDate: '2027-01-01',
          linkedAccountIds: [1],
        },
      ],
      accounts: [{ id: 1, name: 'Savings' }],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-04-01', totalValue: 5_000 }],
      contributions: monthlyContribs(1, 100, 6),
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    expect(screen.getByText(/^off track$/i)).toBeInTheDocument();
  });

  it('progress bar aria-valuenow matches percentComplete rounded to nearest %', () => {
    // currentSaved=2_500, target=10_000 → percent=25%
    primeStores({
      goals: [
        {
          name: 'Quarter Way',
          type: GoalType.GENERIC,
          targetAmount: 10_000,
          targetDate: '2031-01-01',
          linkedAccountIds: [1],
        },
      ],
      accounts: [{ id: 1, name: 'Savings' }],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-04-01', totalValue: 2_500 }],
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    const bar = screen.getByRole('progressbar', { name: /quarter way progress/i });
    expect(bar).toHaveAttribute('aria-valuenow', '25');
  });

  it('B3 review: the percent label is floored at zero like its bar — an imported negative balance reads "0%" beside "−$500" (v1.7.1 M1: the dollar carries the true minus)', () => {
    // The CSV snapshot importer accepts a negative total_value (finiteness only), so
    // currentSaved can be −500 on a $10,000 goal: percentComplete = −0.05, which the
    // unfloored label rendered "−5%" (B3 floored it at 0%). Since v1.7.1 M1 the dollar
    // itself prints U+2212, so the row pins its exact text instead of "no U+2212
    // anywhere": the percent is still floored, the money reads its true minus.
    primeStores({
      goals: [
        {
          name: 'Underwater',
          type: GoalType.GENERIC,
          targetAmount: 10_000,
          targetDate: '2031-01-01',
          linkedAccountIds: [1],
        },
      ],
      accounts: [{ id: 1, name: 'Savings' }],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-04-01', totalValue: -500 }],
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    const row = screen.getByTestId('goal-current-saved').closest('div') as HTMLElement;
    expect((row.lastElementChild as HTMLElement).textContent).toBe('0%');
    expect(row.textContent).toBe('−$500 saved0%'); // v1.7.1 M1: re-targeted from not.toContain('−')
    const bar = screen.getByRole('progressbar', { name: /underwater progress/i });
    expect(bar).toHaveAttribute('aria-valuenow', '0');
  });

  it('derives currentSaved from latest snapshot per linked account (ignores older snapshots)', () => {
    primeStores({
      goals: [
        {
          name: 'Two Linked Accounts',
          type: GoalType.GENERIC,
          targetAmount: 1_000_000,
          targetDate: '2031-01-01',
          linkedAccountIds: [1, 2],
        },
      ],
      accounts: [
        { id: 1, name: 'Acct A' },
        { id: 2, name: 'Acct B' },
      ],
      snapshotValues: [
        // Older — must be ignored
        { accountId: 1, snapshotDate: '2025-01-01', totalValue: 999_999 },
        // Latest for acct 1
        { accountId: 1, snapshotDate: '2026-04-01', totalValue: 100_000 },
        // Older — must be ignored
        { accountId: 2, snapshotDate: '2025-06-01', totalValue: 999_999 },
        // Latest for acct 2
        { accountId: 2, snapshotDate: '2026-04-01', totalValue: 200_000 },
      ],
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    // 100k + 200k = 300k saved. Card should render the 300k figure.
    expect(screen.getByText(/\$300,000/)).toBeInTheDocument();
    // And NOT the spurious 999,999 from older snapshots
    expect(screen.queryByText(/\$999,999/)).not.toBeInTheDocument();
  });

  it('no "Manage goals" deflection remains; header "Add goal" opens the create drawer (W14)', async () => {
    primeStores({
      goals: [{ name: 'Emergency Fund' }],
    });
    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: /manage goals/i })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^add goal$/i }));
    expect(await screen.findByRole('dialog', { name: /add goal/i })).toBeInTheDocument();
  });

  it('per-goal "Edit goal" opens a prefilled drawer; saving calls update (W14)', async () => {
    const updateSpy = vi.fn(async () => {});
    primeStores({
      goals: [{ id: 9, name: 'Emergency Fund' }],
    });
    useGoalsStore.setState({ update: updateSpy } as never);
    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: /edit goal emergency fund/i }));
    const dialog = await screen.findByRole('dialog', { name: /edit goal/i });
    expect(within(dialog).getByLabelText(/^name$/i)).toHaveValue('Emergency Fund');
    await userEvent.click(within(dialog).getByRole('button', { name: /^save$/i }));
    await vi.waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    expect(updateSpy).toHaveBeenCalledWith(9, expect.objectContaining({ name: 'Emergency Fund' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('drawer delete confirms with the tab\'s exact copy (W14)', async () => {
    primeStores({
      goals: [{ id: 9, name: 'Emergency Fund' }],
    });
    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: /edit goal emergency fund/i }));
    const dialog = await screen.findByRole('dialog', { name: /edit goal/i });
    await userEvent.click(within(dialog).getByRole('button', { name: /delete goal/i }));
    expect(
      await screen.findByText(/this permanently removes this goal/i),
    ).toBeInTheDocument();
  });

  it('uses the Moderate scenario rate from household.growthScenarios for projection', () => {
    // The page surface should mention the rate it used (e.g. "6.0%")
    primeStores({
      scenarios: [
        { label: 'Conservative', rate: 0.04 },
        { label: 'Moderate', rate: 0.07 }, // intentionally not 0.06 so we know it picked Moderate
        { label: 'Aggressive', rate: 0.09 },
      ],
      goals: [{ name: 'Emergency Fund' }],
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    // Subtitle should reference 7.0% (Moderate rate by label)
    expect(screen.getByText(/7\.0%/)).toBeInTheDocument();
  });

  it('renders the goal type label next to the name', () => {
    primeStores({
      goals: [
        { name: 'Future Home', type: GoalType.DOWN_PAYMENT, targetAmount: 50_000, targetDate: '2030-01-01' },
      ],
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    // "Down payment" comes from GOAL_TYPE_LABELS
    expect(screen.getByText(/down payment/i)).toBeInTheDocument();
  });

  it('uses the 6-month average contribution to drive the projection (off- vs on-track flips with contributions)', () => {
    pinGoalsToday();
    // Same goal, two store states. Without contributions → off-track. With
    // contributions → on-track. Confirms the page is averaging recent flow.
    const baseGoal = {
      name: 'Sensitive Goal',
      type: GoalType.GENERIC,
      targetAmount: 50_000,
      targetDate: '2031-01-01',
      linkedAccountIds: [1],
    };

    primeStores({
      goals: [baseGoal],
      accounts: [{ id: 1, name: 'Savings' }],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-04-01', totalValue: 10_000 }],
      contributions: [],
    });

    const { unmount } = render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );

    // Confirm we got a card and an Off-track badge.
    const card1 = screen.getByText('Sensitive Goal').closest('[class*="rounded-lg"]');
    expect(card1).not.toBeNull();
    expect(within(card1 as HTMLElement).getByText(/off track/i)).toBeInTheDocument();
    unmount();

    // Now seed substantial monthly contributions; same fixture should flip on-track.
    primeStores({
      goals: [baseGoal],
      accounts: [{ id: 1, name: 'Savings' }],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-04-01', totalValue: 10_000 }],
      contributions: monthlyContribs(1, 1_000, 6),
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );

    const card2 = screen.getByText('Sensitive Goal').closest('[class*="rounded-lg"]');
    expect(card2).not.toBeNull();
    expect(within(card2 as HTMLElement).getByText(/on track/i)).toBeInTheDocument();
  });

  it('renders an "Update" button for linked accounts without holdings and "auto from prices" for accounts with holdings', () => {
    // Two linked accounts: cash savings (no holdings) and brokerage (has a VTI
    // position). The cash row should expose an Update button; the brokerage
    // row should fall back to the muted "auto from prices" copy.
    primeStores({
      goals: [
        {
          name: 'Emergency fund',
          type: GoalType.EMERGENCY_FUND,
          targetAmount: 20_000,
          targetDate: '2031-01-01',
          linkedAccountIds: [1, 2],
        },
      ],
      accounts: [
        { id: 1, name: 'Cash Savings', type: AccountType.ACCOUNT_BROKERAGE },
        { id: 2, name: 'Brokerage VTI', type: AccountType.ACCOUNT_BROKERAGE },
      ],
      snapshotValues: [
        { accountId: 1, snapshotDate: '2026-04-15', totalValue: 5_000 },
        { accountId: 2, snapshotDate: '2026-05-01', totalValue: 15_000 },
      ],
      holdings: [
        {
          id: 1,
          accountId: 2,
          ticker: 'VTI',
          shareCount: 100,
          targetAllocationPct: null,
          costBasis: null,
        },
      ],
    });

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );

    // Goal title appears in the card header. (The string "Emergency fund"
    // also appears as the type-label subtitle, hence getAllByText + length.)
    expect(screen.getAllByText('Emergency fund').length).toBeGreaterThanOrEqual(1);
    // Both account names show up in the linked-accounts footer.
    expect(screen.getByText('Cash Savings')).toBeInTheDocument();
    expect(screen.getByText('Brokerage VTI')).toBeInTheDocument();
    // Cash row → Update button is the only path.
    expect(screen.getByRole('button', { name: /^update$/i })).toBeInTheDocument();
    // Brokerage row → muted "auto from prices" copy, no Update button.
    expect(screen.getByText(/auto from prices/i)).toBeInTheDocument();
    // Last-updated date is surfaced for each account.
    expect(screen.getByText(/updated Apr 15, 2026/i)).toBeInTheDocument();
    expect(screen.getByText(/updated May 1, 2026/i)).toBeInTheDocument();
  });

  it('view filter ?view=p1 hides p2 goals and keeps p1 goals visible', () => {
    // Seed two persons so useViewFilter recognises a two-person household.
    usePersonsStore.setState({
      persons: [
        { ...basePerson, id: 1, name: 'Alice' },
        { ...basePerson, id: 2, name: 'Bob' },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    });

    primeStores({
      goals: [
        { name: "Alice's goal", forPersonId: 1 },
        { name: "Bob's goal", forPersonId: 2 },
        { name: 'Joint goal', forPersonId: null },
      ],
    });

    render(
      <MemoryRouter initialEntries={['/goals?view=p1']}>
        <Goals />
      </MemoryRouter>,
    );

    // p1's goal is visible
    expect(screen.getByText("Alice's goal")).toBeInTheDocument();
    // p2's goal is filtered out
    expect(screen.queryByText("Bob's goal")).not.toBeInTheDocument();
    // The joint goal is filtered out too (only ?view=joint or household shows it)
    expect(screen.queryByText('Joint goal')).not.toBeInTheDocument();
  });

  it('explains a filtered-empty view instead of a silent header-over-nothing (W10 T7)', () => {
    usePersonsStore.setState({
      persons: [
        { ...basePerson, id: 1, name: 'Alice' },
        { ...basePerson, id: 2, name: 'Bob' },
      ],
      isLoading: false, error: null, load: async () => {},
    });
    primeStores({ goals: [{ name: "Bob's goal", forPersonId: 2 }] });
    render(
      <MemoryRouter initialEntries={['/goals?view=p1']}>
        <Goals />
      </MemoryRouter>,
    );
    // Wave A supersedes W10 T7's count-free copy: the explainer now carries
    // the counts (C4/C5, shared-goal grammar) + a View-household action.
    expect(screen.getByText("No goals in Alice's name")).toBeInTheDocument();
    expect(screen.getByText('1 for Bob not shown.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View household' })).toBeInTheDocument();
  });

  it('Export CSV button downloads the goals table with the type label and person resolved', async () => {
    // Seed two persons so useViewFilter exposes them for FK resolution.
    usePersonsStore.setState({
      persons: [
        { ...basePerson, id: 1, name: 'Alice' },
        { ...basePerson, id: 2, name: 'Bob' },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    });

    primeStores({
      goals: [
        {
          name: 'Future Home',
          type: GoalType.DOWN_PAYMENT,
          targetAmount: 50_000,
          targetDate: '2030-01-01',
          forPersonId: 2,
        },
      ],
    });

    let capturedCsv = '';
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      void (b as Blob).text().then((t) => {
        capturedCsv = t;
      });
      return 'blob:mock';
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: /export csv/i }));
    await Promise.resolve();

    expect(capturedCsv.split('\n')[0]).toBe(
      'name,type,target amount,target date,for',
    );
    expect(capturedCsv.split('\n')[1]).toBe(
      'Future Home,Down payment,50000,2030-01-01,Bob',
    );

    createSpy.mockRestore();
    revokeSpy.mockRestore();
  });
});

describe('Wave A: shared-goal grammar + household-rate declarations (D1 C20/C21)', () => {
  beforeEach(() => {
    resetStores();
    usePersonsStore.setState({
      persons: [
        { id: 1, householdId: 1, name: 'Alice' },
        { id: 2, householdId: 1, name: 'Bob' },
      ] as never,
      isLoading: false, error: null, load: async () => {},
    } as never);
  });

  it('shared-goal grammar: count-aware explainer replaces "belongs to someone else"', () => {
    primeStores({
      goals: [
        { id: 1, name: 'Shared house', forPersonId: null },
        { id: 2, name: 'Bob trip', forPersonId: 2 },
      ],
    });
    render(<MemoryRouter initialEntries={['/goals?view=p1']}><Goals /></MemoryRouter>);
    expect(screen.queryByText(/belongs to someone else/)).not.toBeInTheDocument();
    expect(screen.getByText("No goals in Alice's name")).toBeInTheDocument();
    expect(screen.getByText('1 shared and 1 for Bob not shown.')).toBeInTheDocument();
  });

  it('C2 (goals grammar): nonempty view declares shared exclusions', () => {
    primeStores({
      goals: [
        { id: 1, name: 'Alice trip', forPersonId: 1 },
        { id: 2, name: 'Shared house', forPersonId: null },
      ],
    });
    render(<MemoryRouter initialEntries={['/goals?view=p1']}><Goals /></MemoryRouter>);
    expect(screen.getByTestId('scope-caption')).toHaveTextContent(
      "Showing Alice's goals: 1 of 2 — 1 shared not shown.",
    );
  });

  it('C20/C21: household-rate microcopy + linked-accounts declaration', () => {
    primeStores({
      goals: [{ id: 1, name: 'Alice trip', forPersonId: 1, linkedAccountIds: [1] }],
      accounts: [{ id: 1, name: 'Brokerage' }],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-04-01', totalValue: 10_000 }],
    });
    render(<MemoryRouter initialEntries={['/goals?view=p1']}><Goals /></MemoryRouter>);
    expect(screen.getAllByText(/at the household growth scenario/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/at your growth scenario/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/Progress counts each goal's linked accounts in full, including joint accounts\./),
    ).toBeInTheDocument();
  });
});

describe('Goals page — drawer create submits (W14 page-level create coverage)', () => {
  beforeEach(() => {
    resetStores();
  });

  it('filling the create drawer calls create and closes', async () => {
    const create = vi.fn(async () => 1);
    primeStores({ goals: [{ name: 'Existing goal' }] });
    useGoalsStore.setState({ create } as never);
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Goals />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: /^add goal$/i }));
    const dialog = await screen.findByRole('dialog', { name: /add goal/i });
    await user.type(within(dialog).getByLabelText(/^name$/i), 'House Down Payment');
    await user.clear(within(dialog).getByLabelText(/target amount/i));
    await user.type(within(dialog).getByLabelText(/target amount/i), '80000');
    const picker = within(dialog).getByTestId('targetDate-picker');
    await user.selectOptions(within(picker).getByLabelText(/year$/i), '2032');
    await user.selectOptions(within(picker).getByLabelText(/month$/i), '06');
    await user.selectOptions(within(picker).getByLabelText(/day$/i), '01');
    await user.click(within(dialog).getByRole('button', { name: /^save$/i }));
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'House Down Payment',
        targetAmount: 80000,
        targetDate: '2032-06-01',
      }),
    );
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

// A-11(6) (v1.7.1): Radix keeps a closing Sheet MOUNTED until its exit
// animation ends — and animationend never fires in a hidden pane (B3 smoke),
// so the closed drawer's form stayed live. GoalForm keeps its values
// (defaultValues, no re-sync), so a late submit reached the page AFTER close,
// when `editing` was already undefined, and took the create branch: a
// duplicate goal. jsdom never animates, so the stuck state is reproduced the
// way the pane produced it: Radix Presence sees an exit animation that never
// ends (animationName read from each element's data-state).
describe('Goals page — a closed-but-mounted drawer ignores a late submit (A-11(6))', () => {
  let restoreStyle: () => void;
  beforeEach(() => {
    resetStores();
    const real = window.getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
      const style = real(el, pseudo);
      return new Proxy(style, {
        get(target, prop) {
          if (prop === 'animationName') {
            const s = el.getAttribute('data-state');
            return s === 'open' ? 'x1-enter' : s === 'closed' ? 'x1-exit' : 'none';
          }
          const v = Reflect.get(target, prop, target);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
    });
    restoreStyle = () => spy.mockRestore();
  });
  afterEach(() => restoreStyle());

  // The late submit: RHF's handleSubmit + the zod resolver settle over a few
  // microtasks; 50 ms inside act is where the probe on bc7300b0 saw the
  // duplicate create land.
  const lateSubmit = async (dialog: HTMLElement) => {
    await act(async () => {
      fireEvent.submit(dialog.querySelector('form')!);
      await new Promise((r) => setTimeout(r, 50));
    });
  };

  it('Edit → Cancel → a late submit from the still-mounted form saves NOTHING (no duplicate goal)', async () => {
    const create = vi.fn(async () => 1);
    const update = vi.fn(async () => {});
    primeStores({ goals: [{ id: 9, name: 'Emergency Fund' }] });
    useGoalsStore.setState({ create, update } as never);
    const user = userEvent.setup();
    render(<MemoryRouter><Goals /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: /edit goal emergency fund/i }));
    const dialog = await screen.findByRole('dialog', { name: /edit goal/i });
    await user.click(within(dialog).getByRole('button', { name: /^cancel$/i }));
    // Guard (non-vacuous): CLOSED, still MOUNTED, and its form still holds the goal.
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute('data-state', 'closed');
    expect(within(dialog).getByLabelText(/^name$/i)).toHaveValue('Emergency Fund');
    await lateSubmit(dialog);
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('Add goal → fill → Cancel → a late submit creates NOTHING', async () => {
    const create = vi.fn(async () => 1);
    primeStores({ goals: [{ name: 'Existing goal' }] });
    useGoalsStore.setState({ create } as never);
    const user = userEvent.setup();
    render(<MemoryRouter><Goals /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: /^add goal$/i }));
    const dialog = await screen.findByRole('dialog', { name: /add goal/i });
    await user.type(within(dialog).getByLabelText(/^name$/i), 'House Down Payment');
    await user.clear(within(dialog).getByLabelText(/target amount/i));
    await user.type(within(dialog).getByLabelText(/target amount/i), '80000');
    const picker = within(dialog).getByTestId('targetDate-picker');
    await user.selectOptions(within(picker).getByLabelText(/year$/i), '2032');
    await user.selectOptions(within(picker).getByLabelText(/month$/i), '06');
    await user.selectOptions(within(picker).getByLabelText(/day$/i), '01');
    await user.click(within(dialog).getByRole('button', { name: /^cancel$/i }));
    expect(dialog).toHaveAttribute('data-state', 'closed'); // guard: closed but mounted
    await lateSubmit(dialog);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('v1.8.0 A-2′: Goals counts months-to-target and the contribution window on the LOCAL day', () => {
  // computeGoalProgress and monthlyContributionAvg (→ minusMonths) read UTC accessors;
  // the page hands them the local day at UTC noon. Target 2026-06-01; one $600
  // contribution; moderate 6% (r = 0.005).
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

  it('Pacific/Auckland, Sun Mar 1 11:00 NZDT (UTC day Feb 28): 3 mo to target; an Aug 30 contribution is outside the Sep 1 window ($0 recent)', () => {
    // Local-midnight Mar 1 in Auckland is Feb 28 11:00Z: it read Feb (4 months) and the Aug 28 cutoff ($100 recent).
    process.env.TZ = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2026-02-28T22:00:00Z'));
    primeStores({
      goals: [{ name: 'Trip', targetAmount: 10_000, targetDate: '2026-06-01', linkedAccountIds: [1] }],
      accounts: [{ id: 1, name: 'Savings' }],
      contributions: [{ accountId: 1, date: '2025-08-30', amount: 600 }],
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(screen.getByTestId('goal-projected').parentElement!.textContent).toContain('3 mo to target · in future dollars');
    expect(screen.getByTestId('goal-recent-contribution').textContent).toBe('$0');
  });

  it('Los Angeles, Tue Mar 31 20:00 PDT (UTC day Apr 1): 3 mo to target; a Sep 30 contribution is inside the window ($100 recent) — the local day, not the instant\'s UTC day', () => {
    // minusMonths(Mar 31, 6) clamps to Sep 30; the UTC day of the instant (Apr 1) would read
    // 2 months and the Oct 1 cutoff ($0).
    process.env.TZ = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-04-01T03:00:00Z'));
    primeStores({
      goals: [{ name: 'Trip', targetAmount: 10_000, targetDate: '2026-06-01', linkedAccountIds: [1] }],
      accounts: [{ id: 1, name: 'Savings' }],
      contributions: [{ accountId: 1, date: '2025-09-30', amount: 600 }],
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(screen.getByTestId('goal-projected').parentElement!.textContent).toContain('3 mo to target · in future dollars');
    expect(screen.getByTestId('goal-recent-contribution').textContent).toBe('$100');
  });
});

describe('Goals page — a linked account\'s name and its updated date are separate words (v1.8.0 app-r7 A5)', () => {
  beforeEach(() => {
    resetStores();
  });

  it('the row\'s text holds a space between the account name and "updated …", and between the name and "never updated"', () => {
    primeStores({
      goals: [{ name: 'Emergency fund', targetAmount: 20_000, targetDate: '2031-01-01', linkedAccountIds: [1, 2] }],
      accounts: [
        { id: 1, name: 'Joint Checking' },
        { id: 2, name: 'Partner Savings' },
      ],
      snapshotValues: [{ accountId: 1, snapshotDate: '2026-12-11', totalValue: 5_000 }],
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    const joint = screen.getByText('Joint Checking').closest('li')!;
    const partner = screen.getByText('Partner Savings').closest('li')!;
    expect(partner.textContent).toMatch(/^Partner Savings\snever updatedUpdate$/);
    expect(joint.textContent).toMatch(/^Joint Checking\supdated Dec 11, 2026Update$/);
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useGoalsStore } from '@/stores/goals-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { useContributionsStore } from '@/stores/contributions-store';
import { useHouseholdStore } from '@/stores/household-store';
import { useHoldingsStore } from '@/stores/holdings-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useDependentsStore } from '@/stores/dependents-store';
import { useSettingsStore } from '@/stores/settings-store';
import { seedResolvedStores } from '../helpers/seed-resolved-stores';
import { makeAccount, makeHousehold } from '../factories';
import { AccountType, ContributionSource, GoalType, SnapshotSource } from '@/types/enums';
import type { Account, AppSettings, Goal } from '@/types/schema';
import Goals from '@/pages/Goals';

const SAVINGS = AccountType.ACCOUNT_SAVINGS;
const CHECKING = AccountType.ACCOUNT_CASH;
const BROKERAGE = AccountType.ACCOUNT_BROKERAGE;

const account = (id: number, name: string, type: string, apyRate: number | null = null, ownerPersonId: number | null = null): Account =>
  makeAccount({ id, name, type: type as Account['type'], apyRate, ownerPersonId });
const goal = (id: number, over: Partial<Goal>): Goal => ({
  id,
  householdId: 1,
  forPersonId: null,
  name: `Goal ${id}`,
  type: GoalType.GENERIC,
  targetAmount: 36_000,
  targetDate: '2027-12-01',
  linkedAccountIds: [],
  ...over,
});

interface Prime {
  goals: Goal[];
  accounts: Account[];
  snapshots?: Array<[number, string, number]>;
  contributions?: Array<[number, string, number]>;
  defaultCashApy?: number | null;
  moderate?: number;
}

function prime(opts: Prime) {
  seedResolvedStores([
    { store: useGoalsStore, collections: { goals: opts.goals } },
    { store: useAccountsStore, collections: { accounts: opts.accounts } },
    {
      store: useSnapshotsStore,
      collections: {
        snapshots: (opts.snapshots ?? []).map(([accountId, snapshotDate, totalValue], i) => ({
          id: i + 1, accountId, snapshotDate, totalValue, source: SnapshotSource.MANUAL,
        })),
      },
    },
    {
      store: useContributionsStore,
      collections: {
        contributions: (opts.contributions ?? []).map(([accountId, date, amount], i) => ({
          id: i + 1, accountId, personId: null, date, amount, source: ContributionSource.MANUAL,
        })),
      },
    },
    {
      store: useHouseholdStore,
      collections: {
        household: makeHousehold({
          growthScenarios: [
            { label: 'Conservative', rate: 0.04 },
            { label: 'Moderate', rate: opts.moderate ?? 0.06 },
            { label: 'Optimistic', rate: 0.08 },
          ],
        }),
      },
    },
    { store: useHoldingsStore, collections: { holdings: [] } },
    { store: useDependentsStore, collections: { dependents: [] } },
    { store: useSettingsStore, collections: { settings: { id: 1, defaultCashApy: opts.defaultCashApy ?? null } as AppSettings } },
  ]);
}

const card = (name: string) =>
  screen.getByRole('progressbar', { name: `${name} progress` }).closest('.rounded-lg') as HTMLElement;
const reads = (name: string) => {
  const c = card(name);
  return {
    needed: within(c).getByTestId('goal-monthly-needed').textContent,
    subLine: within(c).getByTestId('goal-recent-contribution').parentElement!.textContent,
    projected: within(c).getByTestId('goal-projected').textContent,
    badge: within(c).getByText(/^(On track|Off track|Funded ✓)$/).textContent,
    bar: (screen.getByRole('progressbar', { name: `${name} progress` }).firstElementChild as HTMLElement).className
      .includes('bg-success') ? 'green' : 'amber',
  };
};

const sampleShaped = (savingsApy: number | null, checkingApy: number | null): Prime => ({
  goals: [goal(1, { name: 'Emergency fund', type: GoalType.EMERGENCY_FUND, linkedAccountIds: [5, 6] })],
  accounts: [account(5, 'Partner Savings', SAVINGS, savingsApy), account(6, 'Joint Checking', CHECKING, checkingApy)],
  snapshots: [[5, '2026-12-20', 22_000], [6, '2026-12-20', 8_000]],
});

describe('GOALS-RATE (Q06 / C025) on the Goals page (fake Date: local 2026-12-20)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00'));
    seedResolvedStores([{ store: usePersonsStore, collections: { persons: [] } }]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('(b) sample-shaped Emergency fund, $22,000 savings + $8,000 checking, no APY, $36,000 by Dec 1, 2027: Monthly needed $500 at your cash rate (0%) (on main: $336 at the household growth scenario)', () => {
    prime(sampleShaped(null, null));
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(reads('Emergency fund')).toEqual({
      needed: '$500',
      subLine: 'at your cash rate (0%), in future dollars · vs $0 recent',
      projected: '$30,000',
      badge: 'Off track',
      bar: 'amber',
    });
  });

  it('(c) the same goal with a 4% APY on both accounts: $391 at your cash rate (4%), Projected $31,222 (at rate / 12; Q46 re-pins)', () => {
    prime(sampleShaped(0.04, 0.04));
    render(<MemoryRouter><Goals /></MemoryRouter>);
    const r = reads('Emergency fund');
    expect(r.needed).toBe('$391');
    expect(r.subLine).toBe('at your cash rate (4%), in future dollars · vs $0 recent');
    expect(r.projected).toBe('$31,222');
  });

  it('(d) checking only, $34,000 toward $36,000 by Dec 1, 2027: Off track, amber, $167 needed, Projected $34,000 (on main: On track, $0, $36,097)', () => {
    prime({
      goals: [goal(1, { name: 'Checking goal', linkedAccountIds: [1] })],
      accounts: [account(1, 'Goal Checking', CHECKING)],
      snapshots: [[1, '2026-12-20', 34_000]],
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(reads('Checking goal')).toEqual({
      needed: '$167',
      subLine: 'at your cash rate (0%), in future dollars · vs $0 recent',
      projected: '$34,000',
      badge: 'Off track',
      bar: 'amber',
    });
  });

  it('copy rows: a mixed goal reads "at a blended rate (4.59%)" and needs $453, an investment-only goal keeps "at the household growth scenario", word for word (at rate / 12; Q46 re-pins)', () => {
    prime({
      goals: [
        goal(1, { name: 'House', targetAmount: 30_000, targetDate: '2028-12-01', linkedAccountIds: [1, 3] }),
        goal(2, { name: 'Invested', targetAmount: 30_000, targetDate: '2028-12-01', linkedAccountIds: [4] }),
      ],
      accounts: [account(1, 'Rainy Day', SAVINGS, 0.04), account(3, 'Index Fund', BROKERAGE), account(4, 'Brokerage', BROKERAGE)],
      snapshots: [[1, '2026-12-01', 12_000], [3, '2026-12-01', 5_000], [4, '2026-12-01', 5_000]],
      contributions: [
        ...['2026-07-05', '2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].map((d) => [3, d, 100] as [number, string, number]),
        ...['2026-07-05', '2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].map((d) => [4, d, 500] as [number, string, number]),
      ],
      defaultCashApy: 0.03,
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(reads('House').subLine).toBe('at a blended rate (4.59%), in future dollars · vs $100 recent');
    expect(reads('House').needed).toBe('$453');
    expect(reads('Invested').subLine).toBe('at the household growth scenario, in future dollars · vs $500 recent');
  });

  it('header copy row: names the rule, keeps the one-decimal Moderate percent (7.0%) and, in a person view, the full-accounts sentence after it', () => {
    const header = 'Projections use the last 6 months of contributions; a savings account with none logged uses its balance changes. Investments grow at the Moderate growth scenario (7.0%). Cash and savings grow at their own APY (else the Settings cash APY, else 0%). A mixed goal blends by balance.';
    prime({ ...sampleShaped(null, null), moderate: 0.07 });
    const household = render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(screen.getByText(header)).toBeInTheDocument();
    household.unmount();
    seedResolvedStores([{
      store: usePersonsStore,
      collections: { persons: [{ id: 1, householdId: 1, name: 'Alice' }, { id: 2, householdId: 1, name: 'Bob' }] },
    }]);
    render(<MemoryRouter initialEntries={['/goals?view=p1']}><Goals /></MemoryRouter>);
    expect(screen.getByText(`${header} Progress counts each goal's linked accounts in full, including joint accounts.`)).toBeInTheDocument();
  });

  it('a Settings default of 4% reads $391 at your cash rate (4%); clearing it reads $500 at 0% without reloading the page (at rate / 12; Q46 re-pins)', () => {
    prime({ ...sampleShaped(null, null), defaultCashApy: 0.04 });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(reads('Emergency fund').needed).toBe('$391');
    expect(reads('Emergency fund').subLine).toBe('at your cash rate (4%), in future dollars · vs $0 recent');
    act(() => {
      useSettingsStore.setState({ settings: { id: 1, defaultCashApy: null } as AppSettings });
    });
    expect(reads('Emergency fund').needed).toBe('$500');
    expect(reads('Emergency fund').subLine).toBe('at your cash rate (0%), in future dollars · vs $0 recent');
  });

  it('R12: ?view=p1 with a joint savings account linked reads the same rate and figures as the household view', () => {
    seedResolvedStores([{
      store: usePersonsStore,
      collections: { persons: [{ id: 1, householdId: 1, name: 'Alice' }, { id: 2, householdId: 1, name: 'Bob' }] },
    }]);
    const shaped = sampleShaped(0.04, null);
    prime({ ...shaped, goals: [goal(1, { name: 'Emergency fund', forPersonId: 1, linkedAccountIds: [5, 6] })], defaultCashApy: 0.02 });
    const household = render(<MemoryRouter><Goals /></MemoryRouter>);
    const inHousehold = reads('Emergency fund');
    household.unmount();
    render(<MemoryRouter initialEntries={['/goals?view=p1']}><Goals /></MemoryRouter>);
    expect(reads('Emergency fund')).toEqual(inHousehold);
    expect(inHousehold.subLine).toBe('at your cash rate (3.47%), in future dollars · vs $0 recent');
  });

  it('R9: the page waits for Settings before it shows a figure, and a failed Settings load shows the banner with Retry and no goal figure at a guessed rate', async () => {
    prime(sampleShaped(null, null));
    let finish: () => void = () => {};
    useSettingsStore.setState({
      settings: null,
      isLoading: false,
      error: null,
      load: () => {
        useSettingsStore.setState({ isLoading: true });
        return new Promise<void>((resolve) => {
          finish = () => {
            useSettingsStore.setState({ isLoading: false, error: 'Settings could not be read' });
            resolve();
          };
        });
      },
    } as never);
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(screen.queryByTestId('goal-monthly-needed')).not.toBeInTheDocument();
    await act(async () => finish());
    expect(screen.getByText('Settings could not be read')).toBeInTheDocument();
    expect(screen.queryByTestId('goal-monthly-needed')).not.toBeInTheDocument();
    act(() => {
      useSettingsStore.setState({
        load: async () => {
          useSettingsStore.setState({ settings: { id: 1, defaultCashApy: null } as AppSettings, isLoading: false, error: null });
        },
      } as never);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    });
    expect(reads('Emergency fund').needed).toBe('$500');
  });
});

const checkIns = (accountId: number): Array<[number, string, number]> =>
  ['2026-06-20', '2026-07-20', '2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20', '2026-12-20'].map((d, i) => [accountId, d, 10_000 + 500 * i]);

describe('GOALS-PACE (Q06 / C025) on the Goals page (fake Date: local 2026-12-20, window start 2026-06-20)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00'));
    seedResolvedStores([{ store: usePersonsStore, collections: { persons: [] } }]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('(b) sample-shaped Emergency fund with the November-close snapshots ($21,800 savings, $7,600 checking) and today\'s ($22,000, $8,000): vs $33 recent, from balance changes; Projected $30,400; Off track (on main: vs $0 recent, $31,850)', () => {
    prime({
      ...sampleShaped(null, null),
      snapshots: [[5, '2026-11-30', 21_800], [5, '2026-12-20', 22_000], [6, '2026-11-30', 7_600], [6, '2026-12-20', 8_000]],
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(reads('Emergency fund')).toEqual({
      needed: '$500',
      subLine: 'at your cash rate (0%), in future dollars · vs $33 recent, from balance changes',
      projected: '$30,400',
      badge: 'Off track',
      bar: 'amber',
    });
  });

  it('(c) six monthly check-ins of +$500 on a savings account, $13,000 toward $18,500 by Dec 1, 2027: vs $500 recent, from balance changes; Projected $19,000; On track; the same $500 logged as six contributions on a twin reads vs $500 recent with the same Projected and badge (on main: vs $0 recent, Off track)', () => {
    prime({
      goals: [
        goal(1, { name: 'By check-ins', targetAmount: 18_500, linkedAccountIds: [1] }),
        goal(2, { name: 'By contributions', targetAmount: 18_500, linkedAccountIds: [2] }),
      ],
      accounts: [account(1, 'Rainy Savings', SAVINGS), account(2, 'Twin Savings', SAVINGS)],
      snapshots: [...checkIns(1), ...checkIns(2)],
      contributions: ['2026-07-20', '2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20', '2026-12-20'].map((d) => [2, d, 500] as [number, string, number]),
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    const byCheckIns = reads('By check-ins');
    expect(byCheckIns).toEqual({
      needed: '$458',
      subLine: 'at your cash rate (0%), in future dollars · vs $500 recent, from balance changes',
      projected: '$19,000',
      badge: 'On track',
      bar: 'green',
    });
    expect(reads('By contributions')).toEqual({ ...byCheckIns, subLine: 'at your cash rate (0%), in future dollars · vs $500 recent' });
  });

  it('(d) Goal House, Rainy Day ($9,000 on Jun 1, $12,000 on Dec 1, 4%) + Index Fund ($100 logged each month): vs $570 recent, partly from balance changes; Projected $32,923; On track (on main: vs $100 recent, $21,705, Off track) (at rate / 12; Q46 re-pins)', () => {
    prime({
      goals: [goal(1, { name: 'House', targetAmount: 30_000, targetDate: '2028-12-01', linkedAccountIds: [1, 3] })],
      accounts: [account(1, 'Rainy Day', SAVINGS, 0.04), account(3, 'Index Fund', BROKERAGE)],
      snapshots: [[1, '2026-06-01', 9_000], [1, '2026-12-01', 12_000], [3, '2026-12-01', 5_000]],
      contributions: ['2026-07-05', '2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].map((d) => [3, d, 100] as [number, string, number]),
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    const house = reads('House');
    expect(house.subLine).toBe('at a blended rate (4.59%), in future dollars · vs $570 recent, partly from balance changes');
    expect(house.projected).toBe('$32,923');
    expect(house.badge).toBe('On track');
    expect(house.bar).toBe('green');
  });

  it('a withdrawal, Rainy Day $12,000 to $9,000 at 4%, reads vs $0 recent, from balance changes, and no minus sign appears anywhere on the card', () => {
    prime({
      goals: [goal(1, { name: 'Rainy goal', linkedAccountIds: [1] })],
      accounts: [account(1, 'Rainy Day', SAVINGS, 0.04)],
      snapshots: [[1, '2026-06-01', 12_000], [1, '2026-12-01', 9_000]],
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(reads('Rainy goal').subLine).toBe('at your cash rate (4%), in future dollars · vs $0 recent, from balance changes');
    expect(card('Rainy goal').textContent).not.toMatch(/[-−]\s*\$/);
  });

  it('a checking-only goal whose balance rose $3,000 reads vs $0 recent with no label', () => {
    prime({
      goals: [goal(1, { name: 'Checking goal', linkedAccountIds: [1] })],
      accounts: [account(1, 'Goal Checking', CHECKING)],
      snapshots: [[1, '2026-06-01', 10_000], [1, '2026-12-20', 13_000]],
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(reads('Checking goal').subLine).toBe('at your cash rate (0%), in future dollars · vs $0 recent');
  });
});

describe('GOALS-PACE: the balance window starts on the LOCAL day, as the contribution window does (Goals.test.tsx A-2′)', () => {
  const ORIGINAL_TZ = process.env.TZ;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    seedResolvedStores([{ store: usePersonsStore, collections: { persons: [] } }]);
  });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });

  it('Los Angeles, Tue Mar 31 20:00 PDT (UTC day Apr 1): the window starts Sep 30, so the Sep 30 balance is Base: (12,000 - 9,000) / 6 = $500 (the UTC day would start it Oct 1: $417)', () => {
    process.env.TZ = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-04-01T03:00:00Z'));
    prime({
      goals: [goal(1, { name: 'Trip', targetAmount: 20_000, targetDate: '2026-06-01', linkedAccountIds: [1] })],
      accounts: [account(1, 'Trip Savings', SAVINGS)],
      snapshots: [[1, '2025-09-30', 9_000], [1, '2025-10-01', 9_500], [1, '2026-03-31', 12_000]],
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(reads('Trip').subLine).toBe('at your cash rate (0%), in future dollars · vs $500 recent, from balance changes');
  });

  it('Pacific/Auckland, Sun Mar 1 11:00 NZDT (UTC day Feb 28): the window starts Sep 1, so the Aug 30 balance is Base: (12,000 - 9,300) / 7 = $386 (the UTC day would start it Aug 28: $429)', () => {
    process.env.TZ = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2026-02-28T22:00:00Z'));
    prime({
      goals: [goal(1, { name: 'Trip', targetAmount: 20_000, targetDate: '2026-06-01', linkedAccountIds: [1] })],
      accounts: [account(1, 'Trip Savings', SAVINGS)],
      snapshots: [[1, '2025-08-27', 9_000], [1, '2025-08-30', 9_300], [1, '2026-03-01', 12_000]],
    });
    render(<MemoryRouter><Goals /></MemoryRouter>);
    expect(reads('Trip').subLine).toBe('at your cash rate (0%), in future dollars · vs $386 recent, from balance changes');
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { useAssetValueSnapshotsStore } from '@/stores/asset-value-snapshots-store';
import { usePersonsStore } from '@/stores/persons-store';
import { AccountType, PropertyType, SnapshotSource } from '@/types/enums';
import type {
  Account,
  AccountSnapshot,
  AssetValueSnapshot,
  Property,
  Vehicle,
} from '@/types/schema';

// Recharts in jsdom doesn't render real wedges; mock the Pie so we can
// assert on slice contents. Mirrors DonutChartCard.test.tsx + SectorDonut.test.tsx.
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="rc-responsive">{children}</div>
  ),
  PieChart: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="rc-piechart">{children}</div>
  ),
  Pie: ({
    data,
    children,
  }: {
    data: Array<{ name: string; value: number; color?: string }>;
    children?: React.ReactNode;
  }) => (
    <div data-testid="rc-pie">
      {data.map((d) => (
        <span
          key={d.name}
          data-testid={`slice-${d.name}`}
          data-value={d.value}
          data-color={d.color ?? ''}
        >
          {d.name}:{d.value}
        </span>
      ))}
      {children}
    </div>
  ),
  Cell: () => null,
  Tooltip: () => null,
  Legend: () => null,
}));

import AssetsDonut from '@/components/charts/AssetsDonut';

function mkAccount(
  id: number,
  name: string,
  overrides: Partial<Account> = {},
): Account {
  return {
    id,
    householdId: 1,
    ownerPersonId: null,
    beneficiaryDependentId: null,
    name,
    institution: null,
    type: AccountType.ACCOUNT_BROKERAGE,
    cryptoWalletAddress: null,
    autoFetchEnabled: false,
    excludedFromNetWorth: false,
    allowMargin: false,
    stateOfPlan: null,
    accentColor: null,
    hasEmployerMatch: null,
    employerMatchPct: null,
    employerMatchLimitPct: null,
    allowsMegaBackdoorRollover: null,
    hasHighFees: null,
    apyRate: null,
    ...overrides,
  };
}

function mkSnapshot(
  id: number,
  accountId: number,
  date: string,
  value: number,
): AccountSnapshot {
  return {
    id,
    accountId,
    snapshotDate: date,
    totalValue: value,
    source: SnapshotSource.MANUAL,
  };
}

function mkProperty(
  id: number,
  name: string,
  overrides: Partial<Property> = {},
): Property {
  return {
    id,
    householdId: 1,
    ownerPersonId: null,
    name,
    type: PropertyType.PRIMARY_RESIDENCE,
    address: null,
    purchaseDate: null,
    purchasePrice: null,
    currentEstimatedValue: 400000,
    linkedLoanId: null,
    excludedFromNetWorth: false,
    ...overrides,
  };
}

function mkVehicle(
  id: number,
  name: string,
  overrides: Partial<Vehicle> = {},
): Vehicle {
  return {
    id,
    householdId: 1,
    ownerPersonId: null,
    name,
    year: 2020,
    make: 'Toyota',
    model: 'Camry',
    purchaseDate: null,
    purchasePrice: null,
    currentEstimatedValue: 22000,
    linkedLoanId: null,
    excludedFromNetWorth: false,
    ...overrides,
  };
}

function resetStores() {
  useAccountsStore.setState({ accounts: [], isLoading: false, error: null });
  useSnapshotsStore.setState({ snapshots: [], isLoading: false, error: null });
  usePropertiesStore.setState({ properties: [], isLoading: false, error: null });
  useVehiclesStore.setState({ vehicles: [], isLoading: false, error: null });
  useAssetValueSnapshotsStore.setState({
    assetValueSnapshots: [],
    isLoading: false,
    error: null,
  });
}

describe('AssetsDonut', () => {
  beforeEach(() => {
    resetStores();
  });

  it('renders the card title', () => {
    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
    expect(screen.getByText('Assets')).toBeInTheDocument();
  });

  it('renders one slice per asset entity using latest values', () => {
    useAccountsStore.setState({
      accounts: [
        mkAccount(1, 'Brokerage'),
        mkAccount(2, 'Roth IRA'),
      ],
      isLoading: false,
      error: null,
    });
    useSnapshotsStore.setState({
      snapshots: [
        mkSnapshot(1, 1, '2026-01-15', 5000),
        mkSnapshot(2, 1, '2026-03-15', 6000),
        mkSnapshot(3, 2, '2026-03-15', 3400),
      ],
      isLoading: false,
      error: null,
    });
    usePropertiesStore.setState({
      properties: [mkProperty(10, 'Home', { currentEstimatedValue: 500000 })],
      isLoading: false,
      error: null,
    });
    useVehiclesStore.setState({
      vehicles: [mkVehicle(20, 'Camry', { currentEstimatedValue: 22000 })],
      isLoading: false,
      error: null,
    });

    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);

    // Latest snapshot for account 1 = 6000, for account 2 = 3400.
    expect(screen.getByTestId('slice-Brokerage')).toHaveAttribute('data-value', '6000');
    expect(screen.getByTestId('slice-Roth IRA')).toHaveAttribute('data-value', '3400');
    expect(screen.getByTestId('slice-Home')).toHaveAttribute('data-value', '500000');
    expect(screen.getByTestId('slice-Camry')).toHaveAttribute('data-value', '22000');
  });

  it('uses the latest asset_value_snapshot for properties/vehicles when present', () => {
    usePropertiesStore.setState({
      properties: [mkProperty(10, 'Home', { currentEstimatedValue: 500000 })],
      isLoading: false,
      error: null,
    });
    const assetSnaps: AssetValueSnapshot[] = [
      { id: 1, ownerType: 'PROPERTY', ownerId: 10, snapshotDate: '2026-01-15', value: 510000 },
      { id: 2, ownerType: 'PROPERTY', ownerId: 10, snapshotDate: '2026-04-10', value: 525000 },
    ];
    useAssetValueSnapshotsStore.setState({
      assetValueSnapshots: assetSnaps,
      isLoading: false,
      error: null,
    });

    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);

    expect(screen.getByTestId('slice-Home')).toHaveAttribute('data-value', '525000');
  });

  it('falls back to currentEstimatedValue when no asset_value_snapshot exists', () => {
    usePropertiesStore.setState({
      properties: [mkProperty(10, 'Home', { currentEstimatedValue: 400000 })],
      isLoading: false,
      error: null,
    });
    useVehiclesStore.setState({
      vehicles: [mkVehicle(20, 'Camry', { currentEstimatedValue: 22000 })],
      isLoading: false,
      error: null,
    });

    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);

    expect(screen.getByTestId('slice-Home')).toHaveAttribute('data-value', '400000');
    expect(screen.getByTestId('slice-Camry')).toHaveAttribute('data-value', '22000');
  });

  it('excludes properties and vehicles marked excludedFromNetWorth', () => {
    usePropertiesStore.setState({
      properties: [
        mkProperty(10, 'Home', { currentEstimatedValue: 400000 }),
        mkProperty(11, 'Rental', {
          currentEstimatedValue: 300000,
          excludedFromNetWorth: true,
        }),
      ],
      isLoading: false,
      error: null,
    });
    useVehiclesStore.setState({
      vehicles: [
        mkVehicle(20, 'Camry'),
        mkVehicle(21, 'Beater', {
          currentEstimatedValue: 2000,
          excludedFromNetWorth: true,
        }),
      ],
      isLoading: false,
      error: null,
    });

    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);

    expect(screen.queryByTestId('slice-Home')).toBeInTheDocument();
    expect(screen.queryByTestId('slice-Camry')).toBeInTheDocument();
    expect(screen.queryByTestId('slice-Rental')).not.toBeInTheDocument();
    expect(screen.queryByTestId('slice-Beater')).not.toBeInTheDocument();
  });

  it('skips entities whose latest value is <= 0', () => {
    useAccountsStore.setState({
      accounts: [
        mkAccount(1, 'Brokerage'),
        // No snapshot at all -> latest value = 0 -> skip.
        mkAccount(2, 'No snapshots'),
      ],
      isLoading: false,
      error: null,
    });
    useSnapshotsStore.setState({
      snapshots: [mkSnapshot(1, 1, '2026-03-15', 6000)],
      isLoading: false,
      error: null,
    });
    usePropertiesStore.setState({
      // null currentEstimatedValue and no snapshots -> skip.
      properties: [mkProperty(10, 'Unvalued', { currentEstimatedValue: null })],
      isLoading: false,
      error: null,
    });

    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);

    expect(screen.queryByTestId('slice-Brokerage')).toBeInTheDocument();
    expect(screen.queryByTestId('slice-No snapshots')).not.toBeInTheDocument();
    expect(screen.queryByTestId('slice-Unvalued')).not.toBeInTheDocument();
  });

  it('shows an empty-state hint when no entities to chart', () => {
    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
    expect(screen.getByText(/no assets recorded/i)).toBeInTheDocument();
  });

  describe('entity picker', () => {
    beforeEach(() => {
      localStorage.clear();
    });

    function seedThreeAssets() {
      useAccountsStore.setState({
        accounts: [mkAccount(1, 'Brokerage'), mkAccount(2, 'Roth IRA')],
        isLoading: false,
        error: null,
      });
      useSnapshotsStore.setState({
        snapshots: [
          mkSnapshot(1, 1, '2026-04-01', 6000),
          mkSnapshot(2, 2, '2026-04-01', 3400),
        ],
        isLoading: false,
        error: null,
      });
      usePropertiesStore.setState({
        properties: [mkProperty(10, 'Home', { currentEstimatedValue: 500000 })],
        isLoading: false,
        error: null,
      });
    }

    it('renders an Entities picker button with the count of visible entities', () => {
      seedThreeAssets();
      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      expect(
        screen.getByRole('button', { name: /Included · 3 of 3/ }),
      ).toBeInTheDocument();
    });

    it('each slice carries a resolved color (not empty)', () => {
      seedThreeAssets();
      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      for (const name of ['Brokerage', 'Roth IRA', 'Home']) {
        expect(
          screen.getByTestId(`slice-${name}`).getAttribute('data-color'),
          name,
        ).toMatch(/^#[0-9a-f]{6}$/i);
      }
    });

    it('a kept slice keeps its color after another entity is hidden (no legend desync)', async () => {
      seedThreeAssets();
      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      // Home is the LAST entity in insertion order; hiding the FIRST entity
      // (Brokerage) would reindex Home under the old positional fallback.
      const before = screen.getByTestId('slice-Home').getAttribute('data-color');
      expect(before).toMatch(/^#[0-9a-f]{6}$/i);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: /Included ·/ }));
      await user.click(screen.getByRole('checkbox', { name: /Brokerage/ }));
      expect(screen.queryByTestId('slice-Brokerage')).not.toBeInTheDocument();
      expect(screen.getByTestId('slice-Home').getAttribute('data-color')).toBe(before);
    });

    it('honors a per-account accent override on the wedge color', () => {
      useAccountsStore.setState({
        accounts: [
          mkAccount(1, 'Brokerage', { accentColor: '#123456' }),
          mkAccount(2, 'Roth IRA'),
        ],
        isLoading: false,
        error: null,
      });
      useSnapshotsStore.setState({
        snapshots: [
          mkSnapshot(1, 1, '2026-04-01', 6000),
          mkSnapshot(2, 2, '2026-04-01', 3400),
        ],
        isLoading: false,
        error: null,
      });
      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      expect(screen.getByTestId('slice-Brokerage').getAttribute('data-color')).toBe('#123456');
    });

    it('share % stays anchored to the full asset universe when an entity is hidden', async () => {
      // Brokerage 6000, Roth IRA 3400, Home 500000 → full total 509400.
      // Hide Roth IRA: Brokerage's legend share must still read 1.2%
      // (6000/509400), NOT 6000/506000 ≈ 1.2%… use Home instead for a
      // discriminating number: Home stays 98.2% (500000/509400), NOT 98.8%.
      seedThreeAssets();
      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: /Included ·/ }));
      await user.click(screen.getByRole('checkbox', { name: /Roth IRA/ }));
      expect(screen.getByText(/\$500,000 · 98\.2%/)).toBeInTheDocument();
      expect(screen.queryByText(/98\.8%/)).not.toBeInTheDocument();
    });

    it('picker lives in the card header, not an absolute overlay', () => {
      seedThreeAssets();
      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      const trigger = screen.getByRole('button', { name: /Included ·/ });
      expect(trigger.closest('[class*="absolute"]')).toBeNull();
    });

    it('hiding an entity removes its slice from the donut', async () => {
      seedThreeAssets();
      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      // All three slices present at start.
      expect(screen.getByTestId('slice-Brokerage')).toBeInTheDocument();
      expect(screen.getByTestId('slice-Roth IRA')).toBeInTheDocument();
      expect(screen.getByTestId('slice-Home')).toBeInTheDocument();

      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: /Included ·/ }));
      await user.click(screen.getByRole('checkbox', { name: /Roth IRA/ }));

      expect(screen.queryByTestId('slice-Roth IRA')).not.toBeInTheDocument();
      expect(screen.getByTestId('slice-Brokerage')).toBeInTheDocument();
      expect(screen.getByTestId('slice-Home')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /Included · 2 of 3/ }),
      ).toBeInTheDocument();
    });

    it('persists hidden selection across remount', async () => {
      seedThreeAssets();
      const { unmount } = render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: /Included ·/ }));
      await user.click(screen.getByRole('checkbox', { name: /Roth IRA/ }));
      expect(screen.queryByTestId('slice-Roth IRA')).not.toBeInTheDocument();
      unmount();

      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      expect(screen.queryByTestId('slice-Roth IRA')).not.toBeInTheDocument();
      expect(screen.getByTestId('slice-Brokerage')).toBeInTheDocument();
      expect(screen.getByTestId('slice-Home')).toBeInTheDocument();
    });

    it('hides exactly one wedge when two entities share a display label', async () => {
      // Same label "Nest Egg" on an account AND a property. Their picker keys
      // are entity-keyed (account:1 vs property:1), so they must be
      // independently toggleable — the old name-keyed filter collapsed both
      // under one key and removed/kept them together.
      useAccountsStore.setState({
        accounts: [mkAccount(1, 'Nest Egg')],
        isLoading: false,
        error: null,
      });
      useSnapshotsStore.setState({
        snapshots: [mkSnapshot(1, 1, '2026-04-01', 6000)],
        isLoading: false,
        error: null,
      });
      usePropertiesStore.setState({
        properties: [mkProperty(1, 'Nest Egg', { currentEstimatedValue: 500000 })],
        isLoading: false,
        error: null,
      });

      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      // Both wedges render under the shared label.
      expect(screen.getAllByTestId('slice-Nest Egg')).toHaveLength(2);

      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: /Included ·/ }));
      // Two checkboxes, both labelled "Nest Egg"; hide the SECOND (the account).
      const boxes = screen.getAllByRole('checkbox', { name: /Nest Egg/ });
      expect(boxes).toHaveLength(2);
      await user.click(boxes[1]);

      // Exactly one wedge remains — the property (500000), not both.
      const remaining = screen.getAllByTestId('slice-Nest Egg');
      expect(remaining).toHaveLength(1);
      expect(remaining[0]).toHaveAttribute('data-value', '500000');
    });

    it('shows the all-hidden message when every entity is hidden', async () => {
      seedThreeAssets();
      render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: /Included ·/ }));
      await user.click(screen.getByRole('button', { name: /hide all/i }));
      expect(screen.getByText(/all entities hidden/i)).toBeInTheDocument();
      // Picker button still visible so the user can recover.
      expect(
        screen.getByRole('button', { name: /Included · 0 of 3/ }),
      ).toBeInTheDocument();
    });
  });
});

// v1.7.0 R4 smoke (reader half): each wedge is the latest value on or before
// "today", and today was the UTC day of the wall clock. The writers stamp the
// LOCAL day, so an Auckland-morning balance (local ahead of UTC) was missing
// from the donut until local noon, and a New York evening counted a row dated
// the NEXT local day. Today is the local day.
describe('AssetsDonut — "latest on or before today" is the LOCAL day', () => {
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

  function seed(accountRows: Array<[string, number]>, propertyRows: Array<[string, number]>) {
    useAccountsStore.setState({ accounts: [mkAccount(1, 'Brokerage')], isLoading: false, error: null });
    useSnapshotsStore.setState({
      snapshots: accountRows.map(([d, v], i) => mkSnapshot(i + 1, 1, d, v)),
      isLoading: false, error: null,
    });
    usePropertiesStore.setState({
      properties: [mkProperty(10, 'Home', { currentEstimatedValue: 400000 })],
      isLoading: false, error: null,
    });
    useAssetValueSnapshotsStore.setState({
      assetValueSnapshots: propertyRows.map(([snapshotDate, value], i) => (
        { id: i + 1, ownerType: 'PROPERTY', ownerId: 10, snapshotDate, value } as AssetValueSnapshot
      )),
      isLoading: false, error: null,
    });
    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
  }

  it('Pacific/Auckland, 09:00 NZST (21:00 UTC the previous day): the local 25th\'s values are the wedges', () => {
    process.env.TZ = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2026-09-24T21:00:00Z'));
    seed([['2026-09-20', 100000], ['2026-09-25', 120000]], [['2026-09-20', 500000], ['2026-09-25', 520000]]);
    expect(screen.getByTestId('slice-Brokerage')).toHaveAttribute('data-value', '120000');
    expect(screen.getByTestId('slice-Home')).toHaveAttribute('data-value', '520000');
  });

  it('New York, 23:33 EDT (03:33 UTC the next day): the local 24th\'s values, not the next day\'s', () => {
    process.env.TZ = 'America/New_York';
    vi.setSystemTime(new Date('2026-09-25T03:33:00Z'));
    seed(
      [['2026-09-20', 100000], ['2026-09-24', 120000], ['2026-09-25', 150000]],
      [['2026-09-20', 500000], ['2026-09-24', 520000], ['2026-09-25', 550000]],
    );
    expect(screen.getByTestId('slice-Brokerage')).toHaveAttribute('data-value', '120000');
    expect(screen.getByTestId('slice-Home')).toHaveAttribute('data-value', '520000');
  });
});

describe('AssetsDonut lists the biggest first and gives a home or car a colour no account uses (C111)', () => {
  const ACCOUNT_ROWS: Array<[number, string, number | null, number]> = [
    [1, 'Brokerage', 1, 285000],
    [2, 'Roth IRA', 1, 92000],
    [3, '401(k)', 1, 410000],
    [4, 'Partner Brokerage', 2, 118000],
    [5, 'Savings', 2, 22000],
    [6, 'Checking', null, 31000],
    [7, 'College 529', 1, 18000],
  ];

  function seedHousehold(accountOverrides: Record<number, Partial<Account>> = {}) {
    usePersonsStore.setState({
      persons: [{ id: 1, name: 'Alice' } as never, { id: 2, name: 'Bob' } as never],
      isLoading: false, error: null, load: async () => {},
    } as never);
    useAccountsStore.setState({
      accounts: ACCOUNT_ROWS.map(([id, name, owner]) => mkAccount(id, name, { ownerPersonId: owner, ...accountOverrides[id] })),
      isLoading: false, error: null,
    });
    useSnapshotsStore.setState({
      snapshots: ACCOUNT_ROWS.map(([id, , , value]) => mkSnapshot(id, id, '2026-04-01', value)),
      isLoading: false, error: null,
    });
    usePropertiesStore.setState({
      properties: [mkProperty(1, 'Home', { currentEstimatedValue: 850000 })],
      isLoading: false, error: null,
    });
    useVehiclesStore.setState({
      vehicles: [mkVehicle(1, 'Car', { ownerPersonId: 2, currentEstimatedValue: 24000 })],
      isLoading: false, error: null,
    });
  }

  const colorOf = (name: string) => screen.getByTestId(`slice-${name}`).getAttribute('data-color');

  beforeEach(() => {
    resetStores();
    localStorage.clear();
  });

  it('the wedges, the legend and the picker run biggest first, so the home is in the collapsed legend', async () => {
    seedHousehold();
    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
    expect(screen.getAllByTestId(/^slice-/).map((s) => s.textContent?.split(':')[0])).toEqual([
      'Home', '401(k)', 'Brokerage', 'Partner Brokerage', 'Roth IRA', 'Checking', 'Car', 'Savings', 'College 529',
    ]);
    const legend = within(screen.getByRole('list', { name: 'Chart legend' }));
    expect(legend.getAllByRole('listitem').map((li) => li.textContent?.split(' — ')[0])).toEqual([
      'Home', '401(k)', 'Brokerage', 'Partner Brokerage', 'Roth IRA',
    ]);
    expect(screen.getByRole('button', { name: 'Show all (9)' })).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Included ·/ }));
    expect(screen.getAllByRole('checkbox').map((c) => c.closest('li')?.textContent?.trim())).toEqual([
      'Home', '401(k)', 'Brokerage', 'Partner Brokerage', 'Roth IRA', 'Checking', 'Car', 'Savings', 'College 529',
    ]);
  });

  it('the home walks past the account colours to the first free one; the car keeps its own free slot; no account changes', () => {
    seedHousehold();
    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
    expect(ACCOUNT_ROWS.map(([, name]) => colorOf(name))).toEqual([
      '#d55e00', '#009e73', '#cc79a7', '#e69f00', '#56b4e9', '#b8860b', '#9d755d',
    ]);
    expect(colorOf('Home')).toBe('#7b3294');
    expect(colorOf('Car')).toBe('#6b7280');
  });

  it('the home keeps its colour whoever is in view and whatever is hidden', async () => {
    seedHousehold();
    const joint = render(<MemoryRouter initialEntries={['/net-worth?view=joint']}><AssetsDonut /></MemoryRouter>);
    expect(screen.queryByTestId('slice-Roth IRA')).not.toBeInTheDocument();
    expect(colorOf('Home')).toBe('#7b3294');
    joint.unmount();
    const bob = render(<MemoryRouter initialEntries={['/net-worth?view=p2']}><AssetsDonut /></MemoryRouter>);
    expect(colorOf('Car')).toBe('#6b7280');
    bob.unmount();
    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Included ·/ }));
    await user.click(screen.getByRole('checkbox', { name: /Roth IRA/ }));
    expect(screen.queryByTestId('slice-Roth IRA')).not.toBeInTheDocument();
    expect(colorOf('Home')).toBe('#7b3294');
  });

  it('each pick is taken for the homes and cars after it', () => {
    useAccountsStore.setState({ accounts: [mkAccount(1, 'Brokerage'), mkAccount(2, 'Roth IRA')], isLoading: false, error: null });
    useSnapshotsStore.setState({ snapshots: [mkSnapshot(1, 1, '2026-04-01', 6000), mkSnapshot(2, 2, '2026-04-01', 3400)], isLoading: false, error: null });
    usePropertiesStore.setState({
      properties: [mkProperty(1, 'Home', { currentEstimatedValue: 500000 }), mkProperty(2, 'Cabin', { currentEstimatedValue: 200000 })],
      isLoading: false, error: null,
    });
    useVehiclesStore.setState({
      vehicles: [mkVehicle(1, 'Car', { currentEstimatedValue: 22000 }), mkVehicle(2, 'Truck', { currentEstimatedValue: 18000 })],
      isLoading: false, error: null,
    });
    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
    expect([colorOf('Brokerage'), colorOf('Roth IRA'), colorOf('Home'), colorOf('Cabin'), colorOf('Car'), colorOf('Truck')]).toEqual([
      '#d55e00', '#009e73', '#cc79a7', '#e69f00', '#6b7280', '#7b3294',
    ]);
  });

  it('an account left out of net worth takes no colour; an account with no balance yet still does', () => {
    useAccountsStore.setState({
      accounts: [mkAccount(1, 'Brokerage'), mkAccount(2, 'Old 401(k)', { excludedFromNetWorth: true }), mkAccount(3, 'New Savings')],
      isLoading: false, error: null,
    });
    useSnapshotsStore.setState({ snapshots: [mkSnapshot(1, 1, '2026-04-01', 6000), mkSnapshot(2, 2, '2026-04-01', 7000)], isLoading: false, error: null });
    usePropertiesStore.setState({
      properties: [mkProperty(1, 'Home', { currentEstimatedValue: 500000 }), mkProperty(2, 'Cabin', { currentEstimatedValue: 200000 })],
      isLoading: false, error: null,
    });
    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
    expect(colorOf('Home')).toBe('#009e73');
    expect(colorOf('Cabin')).toBe('#e69f00');
  });

  it("an account's own pick counts as taken and its default slot is free", () => {
    seedHousehold({ 3: { accentColor: '#7B3294' } });
    render(<MemoryRouter><AssetsDonut /></MemoryRouter>);
    expect(colorOf('401(k)')).toBe('#7B3294');
    expect(colorOf('Home')).toBe('#cc79a7');
  });
});

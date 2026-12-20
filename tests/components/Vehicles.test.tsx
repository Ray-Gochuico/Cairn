import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { useLoansStore } from '@/stores/loans-store';
import { useHouseholdStore } from '@/stores/household-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { useCategoriesStore } from '@/stores/categories-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useAssetValueSnapshotsStore } from '@/stores/asset-value-snapshots-store';
import { useVehicleLeasesStore } from '@/stores/vehicle-leases-store';
import {
  FilingStatus,
  RefreshCadence,
  FiPillsPosition,
  ProjectionDetailLevel,
  CompoundingFrequency,
  CategoryType,
} from '@/types/enums';
import type { AppSettings, Category, Transaction } from '@/types/schema';
import Vehicles from '@/pages/Vehicles';

// Round-3 T21 (chip task_0f86067f part 4): the page computes its 12-mo rolling
// windows against the clock, so the fixed expense fixtures below silently age
// OUT of the window as the calendar advances. Freeze time file-wide; every
// fixture date is a literal inside the frozen window. shouldAdvanceTime keeps
// userEvent's internal timers alive (EquityValueCard.test.tsx pattern).
beforeAll(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2026-07-08T12:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});


function makeSettings(patch: Partial<AppSettings> = {}): AppSettings {
  return {
    id: 1,
    sidebarLayout: null,
    notificationsEnabled: true,
    notificationDay: 1,
    refreshCadence: RefreshCadence.EVERY_LAUNCH,
    lastRefreshAt: null,
    statementsFolderPath: null,
    defaultInflation: null,
    defaultReturnRate: null,
    defaultFiPillsPosition: FiPillsPosition.ABOVE,
    defaultProjectionDetailLevel: ProjectionDetailLevel.TAX_BUCKET,
    defaultCashApy: null,
    defaultCompoundingFrequency: CompoundingFrequency.MONTHLY,
    propertyUtilitiesCategoryIds: null,
    vehicleGasCategoryIds: null,
    ...patch,
  };
}

function resetStores() {
  useVehiclesStore.setState({ vehicles: [], isLoading: false, error: null, load: async () => {} });
  useLoansStore.setState({ loans: [], isLoading: false, error: null, load: async () => {} });
  useHouseholdStore.setState({
    household: {
      filingStatus: FilingStatus.SINGLE,
      state: 'CA',
      city: null,
      monthlyExpenseBaseline: 5000,
      withdrawalRate: 0.04,
      inflationAssumption: 0.03,
      growthScenarios: [],
    },
    isLoading: false,
    error: null,
  });
  usePersonsStore.setState({ persons: [], isLoading: false, error: null, load: async () => {} });
  useTransactionsStore.setState({ transactions: [], isLoading: false, error: null, load: async () => {} });
  useCategoriesStore.setState({ categories: [], isLoading: false, error: null, load: async () => {} });
  useSettingsStore.setState({
    settings: makeSettings(),
    isLoading: false,
    error: null,
    load: async () => {},
    update: async () => {},
  } as never);
  useAssetValueSnapshotsStore.setState({
    assetValueSnapshots: [],
    isLoading: false,
    error: null,
    load: async () => {},
  });
  useVehicleLeasesStore.setState({
    vehicleLeases: [],
    isLoading: false,
    error: null,
    load: async () => {},
  } as never);
}

const baseCat = (overrides: Partial<Category>): Category => ({
  id: 0,
  name: '',
  parentCategoryId: null,
  color: null,
  icon: null,
  type: CategoryType.NEED,
  isCapital: false,
  systemManaged: false,
  monthlyBudget: null,
  ...overrides,
});

const VEHICLES_AND_GAS: Category[] = [
  baseCat({ id: 2, name: 'Vehicles' }),
  baseCat({ id: 17, name: 'Gas/Fuel', parentCategoryId: 2 }),
  baseCat({ id: 18, name: 'Auto Insurance', parentCategoryId: 2 }),
];

function seedVehicleWithGas(): void {
  useVehiclesStore.setState({
    vehicles: [
      {
        id: 5,
        householdId: 1,
        ownerPersonId: null,
        name: 'My Car',
        make: 'Toyota',
        model: 'RAV4',
        year: 2022,
        purchasePrice: 35000,
        purchaseDate: '2022-03-01',
        currentEstimatedValue: 28000,
        linkedLoanId: null,
        excludedFromNetWorth: false,
        notes: null,
      } as never,
    ],
    isLoading: false,
    error: null,
    load: async () => {},
  } as never);
  useCategoriesStore.setState({
    categories: VEHICLES_AND_GAS,
    isLoading: false,
    error: null,
    load: async () => {},
  } as never);
}

function seedGasTransactions(transactions: Transaction[]): void {
  useTransactionsStore.setState({
    transactions,
    isLoading: false,
    error: null,
    load: async () => {},
  } as never);
}

function makeGasTx(
  id: number,
  date: string,
  amount: number,
  categoryId: number,
): Transaction {
  return {
    id,
    householdId: 1,
    date,
    merchant: 'Gas Station',
    merchantRaw: 'Gas Station',
    amount,
    categoryId,
    sourceAccountId: null,
    propertyId: null,
    vehicleId: 5,
    personId: null,
    sourcePdfFilename: null,
    reimbursable: false,
    reimbursedAt: null,
    reimbursedAmount: null,
    isRecurring: false,
    notes: null,
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <Vehicles />
    </MemoryRouter>,
  );
}

describe('Vehicles page', () => {
  beforeEach(() => {
    resetStores();
  });

  it('shows empty-state with an in-place "Add a vehicle" that opens the drawer (W14)', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.getAllByText(/Vehicles/i).length).toBeGreaterThan(0);
    // Normalized EmptyState primitive (Design M-1): title + CTA.
    expect(screen.getByText(/No vehicles yet/i)).toBeInTheDocument();
    // W14: the CTA opens the create drawer in place — no /inputs deflection.
    expect(screen.queryByRole('link', { name: /add a vehicle/i })).toBeNull();
    expect(screen.queryByText(/in inputs/i)).toBeNull();
    await user.click(screen.getByRole('button', { name: /add a vehicle/i }));
    expect(await screen.findByRole('dialog', { name: /add vehicle/i })).toBeInTheDocument();
  });

  it('shows the loading skeleton, not "No vehicles yet", while stores load (W10 T1)', () => {
    useVehiclesStore.setState({ vehicles: [], isLoading: true, error: null, load: async () => {} } as never);
    renderPage();
    expect(screen.getByRole('status', { name: /loading page/i })).toBeInTheDocument();
    expect(screen.queryByText(/No vehicles yet/i)).not.toBeInTheDocument();
  });

  it('prices the card from the latest value snapshot, not the stale manual estimate (W10 F7)', () => {
    useVehiclesStore.setState({
      vehicles: [{
        id: 7, householdId: 1, ownerPersonId: null, name: 'Car', make: 'Toyota', model: 'Camry',
        year: 2020, purchasePrice: null, purchaseDate: '2020-01-01', currentEstimatedValue: 30000,
        linkedLoanId: null, excludedFromNetWorth: false, notes: null,
      }],
      isLoading: false, error: null, load: async () => {},
    } as never);
    useAssetValueSnapshotsStore.setState({
      assetValueSnapshots: [
        { id: 1, ownerType: 'VEHICLE', ownerId: 7, snapshotDate: '2020-01-02', value: 21500 },
      ],
      isLoading: false, error: null, load: async () => {},
    } as never);
    renderPage();
    // Snapshot ($21,500) wins the current-value + equity; the stale $30,000
    // estimate is never shown.
    expect(screen.getAllByText('$21,500').length).toBeGreaterThan(0);
    expect(screen.queryByText('$30,000')).not.toBeInTheDocument();
  });

  it('renders "—" equity — not a fabricated negative — when the value is unknown (W10 F7)', () => {
    useLoansStore.setState({
      loans: [{
        id: 99, householdId: 1, obligorPersonId: null, name: 'Auto loan', type: 'AUTO',
        originalAmount: 25000, currentBalance: 18000, interestRate: 0.05, termMonths: 60,
        firstPaymentDate: '2024-01-01', monthlyPayment: 400, extraPaymentDefault: 0,
        linkedPropertyId: null, linkedVehicleId: 8,
      }],
      isLoading: false, error: null, load: async () => {},
    } as never);
    useVehiclesStore.setState({
      vehicles: [{
        id: 8, householdId: 1, ownerPersonId: null, name: 'Truck', make: 'Ford', model: 'F150',
        year: 2019, purchasePrice: 40000, purchaseDate: '2019-01-01', currentEstimatedValue: null,
        linkedLoanId: 99, excludedFromNetWorth: false, notes: null,
      }],
      isLoading: false, error: null, load: async () => {},
    } as never);
    renderPage();
    const equityRow = screen.getByText('Equity').closest('div') as HTMLElement;
    expect(within(equityRow).getByText('—')).toBeInTheDocument();
    expect(screen.queryByText(/[-−]\$18,000/)).not.toBeInTheDocument(); // v1.7.1 M1: either glyph — a fabricated equity now prints U+2212
  });

  it('an underwater vehicle prints its negative equity with one true minus (v1.7.1 M1 — the control that keeps the anti-pin above non-vacuous)', () => {
    useLoansStore.setState({
      loans: [{
        id: 99, householdId: 1, obligorPersonId: null, name: 'Auto loan', type: 'AUTO',
        originalAmount: 25000, currentBalance: 18000, interestRate: 0.05, termMonths: 60,
        firstPaymentDate: '2024-01-01', monthlyPayment: 400, extraPaymentDefault: 0,
        linkedPropertyId: null, linkedVehicleId: 8,
      }],
      isLoading: false, error: null, load: async () => {},
    } as never);
    useVehiclesStore.setState({
      vehicles: [{
        id: 8, householdId: 1, ownerPersonId: null, name: 'Truck', make: 'Ford', model: 'F150',
        year: 2019, purchasePrice: 40000, purchaseDate: '2019-01-01', currentEstimatedValue: 12_000,
        linkedLoanId: 99, excludedFromNetWorth: false, notes: null,
      }],
      isLoading: false, error: null, load: async () => {},
    } as never);
    renderPage();
    const equityRow = screen.getByText('Equity').closest('div') as HTMLElement;
    expect(equityRow.textContent).toBe('Equity−$6,000');
    expect(within(equityRow).getByText('−$6,000')).toHaveClass('text-destructive-soft-foreground');
  });

  it('renders a vehicle card with name and current value', () => {
    useVehiclesStore.setState({
      vehicles: [
        {
          id: 1,
          householdId: 1,
          ownerPersonId: null,
          name: 'Family SUV',
          make: 'Toyota',
          model: 'RAV4',
          year: 2022,
          purchasePrice: 35000,
          purchaseDate: '2022-03-01',
          currentEstimatedValue: 28000,
          linkedLoanId: null,
          excludedFromNetWorth: false,
          notes: null,
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    });

    renderPage();

    // The vehicle name now appears in three cards: the Asset card title and
    // the Expenses/Gas card descriptions.
    expect(screen.getAllByText('Family SUV').length).toBeGreaterThan(0);
    expect(screen.getAllByText('$28,000').length).toBeGreaterThan(0);
    expect(screen.getByText('2022 Toyota RAV4')).toBeInTheDocument();
  });

  it('renders equity row with correct value', () => {
    useVehiclesStore.setState({
      vehicles: [
        {
          id: 2,
          householdId: 1,
          ownerPersonId: null,
          name: 'Sedan',
          make: 'Honda',
          model: 'Accord',
          year: 2021,
          purchasePrice: 28000,
          purchaseDate: '2021-01-01',
          currentEstimatedValue: 20000,
          linkedLoanId: null,
          excludedFromNetWorth: false,
          notes: null,
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    });

    renderPage();

    expect(screen.getAllByText(/equity/i).length).toBeGreaterThan(0);
    // $20,000 equity (no loan linked)
    expect(screen.getAllByText('$20,000').length).toBeGreaterThan(0);
  });

  it('shows rolling-12-month expense from vehicle-linked transactions', () => {
    useVehiclesStore.setState({
      vehicles: [
        {
          id: 5,
          householdId: 1,
          ownerPersonId: null,
          name: 'SUV',
          make: 'Ford',
          model: 'Explorer',
          year: 2023,
          purchasePrice: 42000,
          purchaseDate: '2023-01-01',
          currentEstimatedValue: 38000,
          linkedLoanId: null,
          excludedFromNetWorth: false,
          notes: null,
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    });

    useTransactionsStore.setState({
      transactions: [
        {
          id: 1,
          householdId: 1,
          date: '2026-01-10',
          merchant: 'Auto Service',
          merchantRaw: 'Auto Service',
          amount: 350,
          categoryId: null,
          sourceAccountId: null,
          propertyId: null,
          vehicleId: 5,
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

    renderPage();

    // The Expenses card surfaces both the rolling-12mo and annual-average
    // stats. The label was renamed from "12-mo expense" to "12-mo rolling"
    // when the Vehicle card was split into Asset / Expenses / Gas.
    // Scope to the 12-mo rolling stat's own value cell — the unscoped
    // getAllByText idiom could match a stray $350 anywhere on the page.
    const label = screen.getByText(/12-mo rolling/i);
    // $350 linked to vehicle 5, dated inside the frozen 12-month window.
    expect(label.nextElementSibling).toHaveTextContent('$350');
  });

  it('renders the Value history section per vehicle', () => {
    useVehiclesStore.setState({
      vehicles: [
        {
          id: 17,
          householdId: 1,
          ownerPersonId: null,
          name: 'Family SUV',
          make: 'Toyota',
          model: 'RAV4',
          year: 2022,
          purchasePrice: 35000,
          purchaseDate: '2022-03-01',
          currentEstimatedValue: 28000,
          linkedLoanId: null,
          excludedFromNetWorth: false,
        } as never,
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    });

    renderPage();

    // Empty-state copy from ValueHistorySection
    expect(screen.getByText(/Using current estimated value/i)).toBeInTheDocument();
    expect(screen.getByText(/Value history \(0\)/i)).toBeInTheDocument();
  });

  it('renders a lease card and total monthly obligation when vehicle leases exist', async () => {
    useVehicleLeasesStore.setState({
      vehicleLeases: [
        {
          id: 1,
          householdId: 1,
          ownerPersonId: null,
          name: 'Tesla Model 3',
          monthlyAmount: 599,
          startDate: '2025-01-01',
          endDate: '2028-12-31',
        },
        {
          id: 2,
          householdId: 1,
          ownerPersonId: null,
          name: 'BMW i4',
          monthlyAmount: 700,
          startDate: '2025-06-01',
          endDate: null,
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    } as never);

    renderPage();

    expect(await screen.findByText('Tesla Model 3')).toBeInTheDocument();
    expect(screen.getByText('BMW i4')).toBeInTheDocument();
    // 599 + 700 = 1299
    expect(screen.getByText(/Total recurring vehicle/i)).toBeInTheDocument();
    expect(screen.getByText(/\$1,299/)).toBeInTheDocument();
  });

  it('counts only active leases and badges ended ones (Wave 11 T18)', async () => {
    useVehicleLeasesStore.setState({
      vehicleLeases: [
        {
          id: 1, householdId: 1, ownerPersonId: null, name: 'Active Lease',
          monthlyAmount: 700, startDate: '2025-06-01', endDate: null,
        },
        {
          id: 2, householdId: 1, ownerPersonId: null, name: 'Ended Lease',
          monthlyAmount: 599, startDate: '2019-01-01', endDate: '2020-01-01',
        },
      ],
      isLoading: false, error: null, load: async () => {},
    } as never);

    renderPage();

    // Caption counts only the active lease (not 2); the total excludes the ended one.
    expect(await screen.findByText(/1 active lease/i)).toBeInTheDocument();
    expect(screen.getAllByText(/\$700/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/\$1,299/)).not.toBeInTheDocument();
    // The ended lease's card shows a humanized "Ended <date>" badge.
    expect(screen.getByText(/Ended Jan 1, 2020/)).toBeInTheDocument();
  });

  it('renders the owner person tag on a lease card', async () => {
    usePersonsStore.setState({
      persons: [
        { id: 1, name: 'Alex' },
        { id: 2, name: 'Sam' },
      ] as never,
      isLoading: false,
      error: null,
      load: async () => {},
    });
    useVehicleLeasesStore.setState({
      vehicleLeases: [
        {
          id: 1,
          householdId: 1,
          ownerPersonId: 2,
          name: 'Commuter EV',
          monthlyAmount: 450,
          startDate: '2025-03-01',
          endDate: '2028-02-28',
        },
        {
          id: 2,
          householdId: 1,
          ownerPersonId: null,
          name: 'Work van',
          monthlyAmount: 600,
          startDate: '2025-01-01',
          endDate: null,
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    } as never);

    renderPage();

    expect(await screen.findByText('Commuter EV')).toBeInTheDocument();
    expect(screen.getByText('Sam')).toBeInTheDocument();
    expect(screen.getByText('Joint')).toBeInTheDocument();
  });

  it('lease Edit opens a prefilled VehicleLeaseForm drawer; saving calls update (W14)', async () => {
    const updateSpy = vi.fn(async () => {});
    useVehicleLeasesStore.setState({
      vehicleLeases: [
        {
          id: 1,
          householdId: 1,
          ownerPersonId: null,
          name: 'Commuter EV',
          monthlyAmount: 450,
          startDate: '2025-03-01',
          endDate: '2028-02-28',
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
      update: updateSpy,
    } as never);

    const user = userEvent.setup();
    renderPage();

    await screen.findByText('Commuter EV');
    // W14: no /inputs deflection remains on the card.
    expect(screen.queryByRole('link', { name: /edit lease/i })).toBeNull();
    await user.click(screen.getByRole('button', { name: /edit lease/i }));
    const dialog = await screen.findByRole('dialog', { name: /edit vehicle lease/i });
    expect(within(dialog).getByLabelText(/^label$/i)).toHaveValue('Commuter EV');
    await user.click(within(dialog).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    expect(updateSpy).toHaveBeenCalledWith(1, expect.objectContaining({ name: 'Commuter EV' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: /^Remove$/i })).toBeInTheDocument();
  });

  it('deleting a lease is gated behind a confirm dialog', async () => {
    const removeSpy = vi.fn(async () => {});
    useVehicleLeasesStore.setState({
      vehicleLeases: [
        {
          id: 1,
          householdId: 1,
          ownerPersonId: null,
          name: 'Commuter EV',
          monthlyAmount: 450,
          startDate: '2025-03-01',
          endDate: '2028-02-28',
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
      remove: removeSpy,
    } as never);

    const user = userEvent.setup();
    renderPage();

    await screen.findByText('Commuter EV');
    // Clicking Remove opens a confirm — store.remove is NOT called yet.
    await user.click(screen.getByRole('button', { name: /^Remove$/i }));
    expect(removeSpy).not.toHaveBeenCalled();
    expect(await screen.findByText(/delete commuter ev\?/i)).toBeInTheDocument();

    // Confirm fires the store remove.
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^delete$/i }));
    await waitFor(() => expect(removeSpy).toHaveBeenCalledWith(1));
  });

  it('renders the leases total as an aggregate card with a per-mo figure and meta', async () => {
    useVehicleLeasesStore.setState({
      vehicleLeases: [
        {
          id: 1,
          householdId: 1,
          ownerPersonId: null,
          name: 'Commuter EV',
          monthlyAmount: 450,
          startDate: '2025-03-01',
          endDate: '2028-02-28',
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    } as never);

    renderPage();

    await screen.findByText('Commuter EV');
    expect(screen.getByText(/Total recurring vehicle/i)).toBeInTheDocument();
    expect(screen.getByText(/feeds Spending/i)).toBeInTheDocument();
    expect(screen.getAllByText(/\$450/).length).toBeGreaterThan(0);
  });

  it('the Add lease tile opens the create drawer in place (W14)', async () => {
    useVehicleLeasesStore.setState({
      vehicleLeases: [
        {
          id: 1,
          householdId: 1,
          ownerPersonId: null,
          name: 'Commuter EV',
          monthlyAmount: 450,
          startDate: '2025-03-01',
          endDate: '2028-02-28',
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    } as never);

    const user = userEvent.setup();
    renderPage();

    await screen.findByText('Commuter EV');
    expect(screen.queryByRole('link', { name: /add lease/i })).toBeNull();
    await user.click(screen.getByRole('button', { name: /add lease/i }));
    expect(await screen.findByRole('dialog', { name: /add vehicle lease/i })).toBeInTheDocument();
  });

  it('vehicle card "Edit details" opens a prefilled VehicleForm drawer; saving calls update (W14)', async () => {
    const updateSpy = vi.fn(async () => {});
    usePersonsStore.setState({
      persons: [{ id: 1, name: 'Alex' }] as never,
      isLoading: false,
      error: null,
      load: async () => {},
    });
    seedVehicleWithGas();
    useVehiclesStore.setState({ update: updateSpy } as never);

    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText('My Car');
    await user.click(screen.getByRole('button', { name: /edit details for my car/i }));
    const dialog = await screen.findByRole('dialog', { name: /edit vehicle/i });
    expect(within(dialog).getByLabelText(/^name$/i)).toHaveValue('My Car');
    await user.click(within(dialog).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    expect(updateSpy).toHaveBeenCalledWith(5, expect.objectContaining({ name: 'My Car' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('vehicle drawer delete confirms with the tab\'s exact copy (W14)', async () => {
    usePersonsStore.setState({
      persons: [{ id: 1, name: 'Alex' }] as never,
      isLoading: false,
      error: null,
      load: async () => {},
    });
    seedVehicleWithGas();

    const user = userEvent.setup();
    renderPage();

    await screen.findAllByText('My Car');
    await user.click(screen.getByRole('button', { name: /edit details for my car/i }));
    const dialog = await screen.findByRole('dialog', { name: /edit vehicle/i });
    await user.click(within(dialog).getByRole('button', { name: /delete vehicle/i }));
    expect(
      await screen.findByText(/this permanently removes this vehicle/i),
    ).toBeInTheDocument();
  });

  it('exports the full vehicles table to CSV with the owner name resolved', async () => {
    usePersonsStore.setState({
      persons: [
        { id: 1, name: 'Alex' },
        { id: 2, name: 'Sam' },
      ] as never,
      isLoading: false,
      error: null,
      load: async () => {},
    });
    useVehiclesStore.setState({
      vehicles: [
        {
          id: 1,
          householdId: 1,
          ownerPersonId: 2,
          name: 'Family SUV',
          make: 'Toyota',
          model: 'RAV4',
          year: 2022,
          purchaseDate: '2022-03-01',
          purchasePrice: 35000,
          currentEstimatedValue: 28000,
          linkedLoanId: null,
          excludedFromNetWorth: false,
        },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    });

    let capturedCsv = '';
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      void (b as Blob).text().then((t) => {
        capturedCsv = t;
      });
      return 'blob:mock';
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    renderPage();
    await userEvent.click(screen.getByRole('button', { name: /export csv/i }));
    await Promise.resolve();

    expect(capturedCsv.split('\n')[0]).toBe(
      'name,year,make,model,purchase date,purchase price,current value,owner',
    );
    expect(capturedCsv.split('\n')[1]).toBe(
      'Family SUV,2022,Toyota,RAV4,2022-03-01,35000,28000,Sam',
    );

    createSpy.mockRestore();
    revokeSpy.mockRestore();
  });
});

describe('Wave A: count-aware empties, partial strips, declarations (D1/D6 C18/C19)', () => {
  const mkVehicle = (id: number, name: string, ownerPersonId: number | null) => ({
    id, householdId: 1, ownerPersonId, name, make: 'Toyota', model: 'RAV4', year: 2022,
    purchasePrice: 35000, purchaseDate: '2022-03-01', currentEstimatedValue: 28000,
    linkedLoanId: null, excludedFromNetWorth: false, notes: null,
  });
  const mkLease = (id: number, name: string, ownerPersonId: number | null) => ({
    id, householdId: 1, ownerPersonId, name, monthlyAmount: 400,
    startDate: '2024-01-01', endDate: null,
  });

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

  it('count-aware explainer replaces the "belongs to someone else" copy', () => {
    useVehiclesStore.setState({
      vehicles: [mkVehicle(1, 'Joint Car', null)] as never,
      isLoading: false, error: null, load: async () => {},
    } as never);
    useVehicleLeasesStore.setState({
      vehicleLeases: [mkLease(1, 'Bob Lease', 2)] as never,
      isLoading: false, error: null, load: async () => {},
    } as never);
    render(<MemoryRouter initialEntries={['/vehicles?view=p1']}><Vehicles /></MemoryRouter>);
    expect(screen.queryByText(/belongs to someone else/)).not.toBeInTheDocument();
    expect(screen.getByText("No vehicles or leases in Alice's name")).toBeInTheDocument();
    expect(screen.getByText('1 joint and 1 owned by Bob not shown.')).toBeInTheDocument();
  });

  it('partial strip: leases hidden but vehicles showing keeps the Leases section with a note', () => {
    useVehiclesStore.setState({
      vehicles: [mkVehicle(1, 'Alice Car', 1)] as never,
      isLoading: false, error: null, load: async () => {},
    } as never);
    useVehicleLeasesStore.setState({
      vehicleLeases: [mkLease(1, 'Bob Lease', 2)] as never,
      isLoading: false, error: null, load: async () => {},
    } as never);
    render(<MemoryRouter initialEntries={['/vehicles?view=p1']}><Vehicles /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Leases' })).toBeInTheDocument();
    expect(screen.getByText('1 lease not shown in this view.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add lease' })).toBeInTheDocument(); // entry point restored
  });

  it('C18/C19: person view declares full-lien equity and all-payer expenses', () => {
    useVehiclesStore.setState({
      vehicles: [mkVehicle(1, 'Alice Car', 1)] as never,
      isLoading: false, error: null, load: async () => {},
    } as never);
    render(<MemoryRouter initialEntries={['/vehicles?view=p1']}><Vehicles /></MemoryRouter>);
    expect(screen.getByText(/Liens are counted in full, including joint loans\./)).toBeInTheDocument();
    expect(screen.getAllByText(/· all payers/).length).toBeGreaterThan(0);
  });

  it('owner chip renders on VehicleAssetCard (parity with LeaseCard)', () => {
    useVehiclesStore.setState({
      vehicles: [mkVehicle(1, 'Joint Car', null), mkVehicle(2, 'Alice Car', 1)] as never,
      isLoading: false, error: null, load: async () => {},
    } as never);
    render(<MemoryRouter initialEntries={['/vehicles']}><Vehicles /></MemoryRouter>);
    expect(screen.getByText('Joint')).toBeInTheDocument();   // chip on the joint vehicle card
    expect(screen.getByText('Alice')).toBeInTheDocument();   // chip on Alice's
  });
});

describe('Vehicles page — gas card with configurable category set', () => {
  beforeEach(() => {
    resetStores();
  });

  it('uses the seeded "Vehicles > Gas/Fuel" when vehicleGasCategoryIds is null', () => {
    seedVehicleWithGas();
    // Single $40 gas tx today (this month) → avg $40/mo over 1 month.
    seedGasTransactions([makeGasTx(1, '2026-05-15', 40, 17)]);
    useSettingsStore.setState({
      settings: makeSettings({ vehicleGasCategoryIds: null }),
      isLoading: false,
      error: null,
      load: async () => {},
      update: async () => {},
    } as never);

    renderPage();

    // Card title "Gas" appears as text + $40 in the card body.
    expect(screen.getAllByText(/^Gas$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('$40').length).toBeGreaterThan(0);
  });

  it('sums across multiple configured gas categories', () => {
    seedVehicleWithGas();
    // Pin both transactions to the same recent month → total $90 / 1 month.
    seedGasTransactions([
      makeGasTx(1, '2026-05-15', 40, 17),
      makeGasTx(2, '2026-05-15', 50, 18),
    ]);
    useSettingsStore.setState({
      settings: makeSettings({ vehicleGasCategoryIds: [17, 18] }),
      isLoading: false,
      error: null,
      load: async () => {},
      update: async () => {},
    } as never);

    renderPage();

    expect(screen.getAllByText('$90').length).toBeGreaterThan(0);
  });

  it('shows the empty state when vehicleGasCategoryIds = []', () => {
    seedVehicleWithGas();
    useSettingsStore.setState({
      settings: makeSettings({ vehicleGasCategoryIds: [] }),
      isLoading: false,
      error: null,
      load: async () => {},
      update: async () => {},
    } as never);

    renderPage();

    expect(screen.getByText(/no categories configured/i)).toBeInTheDocument();
  });

  it('renders an inline picker that opens an inline popover with gas categories', async () => {
    const user = userEvent.setup();
    seedVehicleWithGas();
    useSettingsStore.setState({
      settings: makeSettings(),
      isLoading: false,
      error: null,
      load: async () => {},
      update: async () => {},
    } as never);

    renderPage();

    const trigger = screen.getByRole('button', { name: /edit gas categories/i });
    expect(trigger).toBeInTheDocument();
    await user.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Gas\/Fuel$/)).toBeInTheDocument();
  });

  it('saves an inline picker selection to the settings store', async () => {
    const user = userEvent.setup();
    seedVehicleWithGas();
    const update = vi.fn().mockResolvedValue(undefined);
    useSettingsStore.setState({
      settings: makeSettings(),
      isLoading: false,
      error: null,
      load: async () => {},
      update,
    } as never);

    renderPage();

    await user.click(screen.getByRole('button', { name: /edit gas categories/i }));
    await user.click(screen.getByLabelText(/^Auto Insurance$/));
    expect(update).toHaveBeenCalledWith({ vehicleGasCategoryIds: [18] });
  });
});

describe('Vehicles page — a linked loan counts from either side (v1.8.0 app-r15 F2, C028)', () => {
  beforeEach(() => {
    resetStores();
  });

  const mkLoan = (overrides: Record<string, unknown>) => ({
    id: 99, householdId: 1, obligorPersonId: null, name: 'SUV loan', type: 'AUTO',
    originalAmount: 20000, currentBalance: 18000, interestRate: 0.05, termMonths: 60,
    firstPaymentDate: '2026-01-01', monthlyPayment: 377.42, extraPaymentDefault: 0,
    linkedPropertyId: null, linkedVehicleId: null,
    ...overrides,
  });

  function renderSuv(linkedLoanId: number | null, loans: Record<string, unknown>[]) {
    useVehiclesStore.setState({
      vehicles: [{
        id: 8, householdId: 1, ownerPersonId: null, name: 'Family SUV', year: null, make: null, model: null,
        purchaseDate: null, purchasePrice: 30000, currentEstimatedValue: 24000,
        linkedLoanId, excludedFromNetWorth: false,
      }] as never,
      isLoading: false, error: null, load: async () => {},
    } as never);
    useLoansStore.setState({
      loans: loans.map(mkLoan) as never,
      isLoading: false, error: null, load: async () => {},
    } as never);
    renderPage();
    const balance = screen.getByText('Auto-loan balance').nextElementSibling as HTMLElement;
    const equity = screen.getByText('Equity').closest('div') as HTMLElement;
    return [balance.textContent, equity.textContent];
  }

  it('a loan linked in the loan form only', () => {
    expect(renderSuv(null, [{ linkedVehicleId: 8 }])).toEqual(['$18,000', 'Equity$6,000']);
  });

  it('a loan linked in the vehicle form only', () => {
    expect(renderSuv(99, [{}])).toEqual(['$18,000', 'Equity$6,000']);
  });

  it('a loan linked in both forms counts once', () => {
    expect(renderSuv(99, [{ linkedVehicleId: 8 }])).toEqual(['$18,000', 'Equity$6,000']);
  });

  it('two loans on one vehicle add up', () => {
    expect(renderSuv(99, [{}, { id: 100, currentBalance: 2500, linkedVehicleId: 8 }])).toEqual([
      '$20,500',
      'Equity$3,500',
    ]);
  });

  it('a linked loan that is not an Auto loan counts too', () => {
    expect(renderSuv(null, [{ type: 'PERSONAL', linkedVehicleId: 8 }])).toEqual(['$18,000', 'Equity$6,000']);
  });

  it('with no loan linked the balance is a dash and the equity is the value', () => {
    expect(renderSuv(null, [{}, { id: 100, linkedVehicleId: 7 }, { id: 101, linkedPropertyId: 8 }])).toEqual([
      '—',
      'Equity$24,000',
    ]);
  });
});

describe('Vehicles page — drawer create submits (W14 page-level create coverage)', () => {
  beforeEach(() => {
    resetStores();
  });

  it('filling the create drawer calls create and closes', async () => {
    const create = vi.fn(async () => 1);
    useVehiclesStore.setState({ create } as never);
    usePersonsStore.setState({
      persons: [{ id: 1, householdId: 1, name: 'Alex' }],
      isLoading: false,
      error: null,
      load: async () => {},
    } as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: /add a vehicle/i }));
    const dialog = await screen.findByRole('dialog', { name: /add vehicle/i });
    await user.type(within(dialog).getByLabelText(/^name$/i), 'Family SUV');
    // Year is filled because the untouched-null year currently trips the
    // form's setValueAs (Number(null) === 0 < 1900) — tracked separately.
    await user.type(within(dialog).getByLabelText(/^year \(optional\)$/i), '2022');
    await user.click(within(dialog).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Family SUV' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('Vehicles page — the vehicle and lease card headings keep their words beside their buttons (v1.8.0 app-r8 B1)', () => {
  beforeEach(() => {
    resetStores();
  });

  it('the vehicle name heading is never cut with an ellipsis, and its buttons may move below it', () => {
    seedVehicleWithGas();
    renderPage();
    const editDetails = screen.getByRole('button', { name: 'Edit details for My Car' });
    const row = editDetails.parentElement!.parentElement!;
    const heading = within(row).getByText('My Car');
    expect(heading).not.toHaveClass('truncate');
    expect(heading).toHaveClass('break-words');
    expect(row).toHaveClass('flex-wrap');
  });

  it('the lease name heading is never cut with an ellipsis, and its Edit and Remove buttons may move below it', () => {
    const name = 'Family minivan leased for the long summer road trips we take';
    useVehicleLeasesStore.setState({
      vehicleLeases: [
        { id: 1, householdId: 1, ownerPersonId: null, name, monthlyAmount: 450, startDate: '2026-01-01', endDate: null },
      ],
      isLoading: false,
      error: null,
      load: async () => {},
    } as never);
    renderPage();
    const edit = screen.getByRole('button', { name: 'Edit lease' });
    const row = edit.parentElement!.parentElement!;
    const heading = within(row).getByText(name);
    expect(heading).not.toHaveClass('truncate');
    expect(heading).toHaveClass('break-words');
    expect(row).toHaveClass('flex-wrap');
    expect(within(row).getByRole('button', { name: 'Remove' })).toBeEnabled();
  });
});

describe('Vehicles page — the Gas and Expenses card subtitles keep their words (v1.8.0 app-r9 C1)', () => {
  beforeEach(() => {
    resetStores();
  });

  it('the Gas card subtitle is never cut with an ellipsis: it wraps in the heading column without widening it, and the categories button may move below the title', () => {
    seedVehicleWithGas();
    renderPage();
    const picker = screen.getByRole('button', { name: 'Edit gas categories (0/2)' });
    const row = picker.closest('.justify-between') as HTMLElement;
    const subtitle = within(row).getByText('My Car · all payers');
    expect(subtitle).not.toHaveClass('truncate');
    expect(subtitle).toHaveClass('break-words', 'w-0', 'min-w-full');
    expect(subtitle.parentElement).toHaveClass('min-w-0', 'grow');
    expect(row).toHaveClass('flex-wrap');
    expect(picker).toBeEnabled();
  });

  it('the Expenses card subtitle is never cut with an ellipsis: a long name wraps', () => {
    seedVehicleWithGas();
    renderPage();
    const header = screen.getByText('Expenses', { selector: 'div' }).parentElement as HTMLElement;
    const subtitle = within(header).getByText('My Car · all payers');
    expect(subtitle).not.toHaveClass('truncate');
    expect(subtitle).toHaveClass('break-words');
  });
});

const askedWidthRem = (el: HTMLElement): number | null => {
  for (const name of Array.from(el.classList)) {
    const scale = /^basis-(\d+(?:\.\d+)?)$/.exec(name);
    if (scale) return Number(scale[1]) / 4;
    const rem = /^basis-\[(\d+(?:\.\d+)?)rem\]$/.exec(name);
    if (rem) return Number(rem[1]);
  }
  return null;
};

describe('Vehicles page — the Gas card subtitle keeps a readable column beside its categories button (v1.8.0 app-r10 D2)', () => {
  beforeEach(() => {
    resetStores();
  });

  it('the title column asks for 10 to 12rem, so the button moves below the title before the column beside it is narrower, and it can still shrink in a narrow card', () => {
    seedVehicleWithGas();
    renderPage();
    const picker = screen.getByRole('button', { name: 'Edit gas categories (0/2)' });
    const row = picker.closest('.justify-between') as HTMLElement;
    const column = within(row).getByText('My Car · all payers').parentElement as HTMLElement;
    const rem = askedWidthRem(column);
    expect(rem, `the title column ("${column.className}") asks for no width, so the button keeps its place beside the title and squeezes the subtitle into a column a few letters wide`).not.toBeNull();
    expect(rem).toBeGreaterThanOrEqual(10);
    expect(rem).toBeLessThanOrEqual(12);
    expect(column).toHaveClass('min-w-0', 'grow');
    expect(row).toHaveClass('flex', 'flex-wrap');
    expect(picker).toBeEnabled();
  });
});

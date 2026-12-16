import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLoadGate } from '@/lib/use-load-gate';
import PageLoadingSpinner from '@/components/layout/PageLoadingSpinner';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { useLoansStore } from '@/stores/loans-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { useCategoriesStore } from '@/stores/categories-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useVehicleLeasesStore } from '@/stores/vehicle-leases-store';
import { useAssetValueSnapshotsStore } from '@/stores/asset-value-snapshots-store';
import { latestAssetValue } from '@/lib/latest-value';
import { AssetSnapshotOwnerType } from '@/types/enums';
import { filterByOwnerPersonId } from '@/lib/filter-by-view';
import { useViewFilter } from '@/lib/use-view-filter';
import { useViewScope } from '@/lib/use-view-scope';
import { partitionHidden } from '@/lib/view-scope';
import { FilteredEmptyState } from '@/components/layout/FilteredEmptyState';
import { ScopeCaption } from '@/components/layout/ScopeCaption';
import { resolveUtilityCategoryIds } from '@/lib/category-config';
import { monthlyLeaseObligation, isActiveOn } from '@/lib/recurring-obligations';
import { useLocalToday } from '@/lib/use-local-today';
import { formatDate } from '@/lib/format';
import { CategoryMultiSelect } from '@/components/categories/CategoryMultiSelect';
import { LoanType } from '@/types/enums';
import {
  rollingExpense,
  linkedSpendingTransactions,
  allLinkedSpending,
  averageMonthlySpending,
} from '@/lib/cost-basis';
import type {
  Vehicle,
  Transaction,
  Category,
  VehicleLease,
} from '@/types/schema';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Car } from 'lucide-react';
import { PageContainer } from '@/components/layout/PageContainer';
import { StoreErrorBanner } from '@/components/layout/StoreErrorBanner';
import { EmptyState } from '@/components/layout/EmptyState';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ValueEditor, EquityRow } from '@/components/AssetCardParts';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import ValueHistorySection from '@/components/inputs/ValueHistorySection';
import type { CsvColumn } from '@/lib/csv';
import VehicleForm, { DEFAULT_VEHICLE } from '@/components/forms/VehicleForm';
import VehicleLeaseForm, { DEFAULT_VEHICLE_LEASE } from '@/components/forms/VehicleLeaseForm';
import { EditDrawer } from '@/components/layout/EditDrawer';
import { ImportCsvButton } from '@/components/import/ImportCsvButton';

/**
 * Vehicles page — Phase 4 split of the former "Property & Vehicles" combined
 * page. Displays equity cards per vehicle. Rolling-12mo expense is wired in
 * Part B.
 */

const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

function formatCurrency(value: number): string {
  return currencyFormatter.format(value);
}

function formatCurrencyOrDash(value: number | null | undefined): string {
  if (value == null) return '—';
  return formatCurrency(value);
}

/** Format a vehicle's year/make/model into a single human line, omitting blanks. */
function describeVehicle(v: Vehicle): string {
  const parts = [
    v.year != null ? String(v.year) : null,
    v.make,
    v.model,
  ].filter((s): s is string => Boolean(s));
  return parts.join(' ');
}

interface VehicleAssetCardProps {
  vehicle: Vehicle;
  loanBalance: number | null;
  /** W10 F7: snapshot-first value; null when unknown (no snapshot + no estimate). */
  knownValue: number | null;
  /** W10 F7: null when the value is unknown — never a fabricated negative. */
  equity: number | null;
  isEditing: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSaveValue: (value: number | null) => Promise<void>;
  /** W14 one-place-per-thing: opens the page's VehicleForm EditDrawer. */
  onEditDetails: () => void;
  /** Wave A: 'Joint' | owner name — the same chip LeaseCard carries. */
  ownerLabel?: string;
}

function VehicleAssetCard({
  vehicle,
  loanBalance,
  knownValue,
  equity,
  isEditing,
  onEdit,
  onCancelEdit,
  onSaveValue,
  onEditDetails,
  ownerLabel,
}: VehicleAssetCardProps) {
  const description = describeVehicle(vehicle);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 grow">
            <CardTitle className="text-base break-words">{vehicle.name}</CardTitle>
            {description ? (
              <CardDescription className="text-xs">{description}</CardDescription>
            ) : null}
            {/* Wave A: owner chip — parity with LeaseCard, all views. */}
            {ownerLabel ? (
              <span className="mt-1 inline-flex items-center gap-1.5 rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
                {ownerLabel}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" onClick={onEdit}>
              Edit value
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={`Edit details for ${vehicle.name}`}
              onClick={onEditDetails}
            >
              Edit details
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <div className="text-xs uppercase tracking-wider text-muted-foreground">
            Current value
          </div>
          <div className="text-2xl font-semibold">
            {formatCurrencyOrDash(knownValue)}
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              Auto-loan balance
            </dt>
            <dd className="font-mono">
              {loanBalance != null ? formatCurrency(loanBalance) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              Purchase price
            </dt>
            <dd className="font-mono">
              {formatCurrencyOrDash(vehicle.purchasePrice)}
            </dd>
          </div>
        </dl>

        <EquityRow label="Equity" value={equity} />

        {isEditing ? (
          <ValueEditor
            initialValue={vehicle.currentEstimatedValue}
            onSave={onSaveValue}
            onCancel={onCancelEdit}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}

interface VehicleExpensesCardProps {
  vehicleName: string;
  rolling12moExpense: number;
  annualAverage: number;
  linkedTransactions: Transaction[];
}

function VehicleExpensesCard({
  vehicleName,
  rolling12moExpense,
  annualAverage,
  linkedTransactions,
}: VehicleExpensesCardProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Expenses</CardTitle>
        {/* Wave A C19: linked spending sums every payer, in every view. */}
        <CardDescription className="text-xs break-words">{vehicleName} · all payers</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              12-mo rolling
            </dt>
            <dd className="font-mono text-lg">{formatCurrency(rolling12moExpense)}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              Annual average
            </dt>
            <dd className="font-mono text-lg">{formatCurrency(annualAverage)}</dd>
            <dd className="text-xs text-muted-foreground">
              over full history
            </dd>
          </div>
        </dl>

        <details className="text-sm">
          <summary className="cursor-pointer text-xs uppercase tracking-wider text-muted-foreground hover:text-foreground">
            Linked transactions ({linkedTransactions.length})
          </summary>
          {linkedTransactions.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              No transactions linked to this vehicle in the last 12 months.
              Edit a transaction on the Spending page and select this vehicle
              to link it here.
            </p>
          ) : (
            <ul className="mt-2 space-y-1 max-h-56 overflow-y-auto pr-1">
              {linkedTransactions.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-3 text-xs"
                >
                  <span className="text-muted-foreground tabular-nums">{t.date}</span>
                  <span className="flex-1 truncate">{t.merchant}</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(t.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </details>
      </CardContent>
    </Card>
  );
}

interface VehicleGasCardProps {
  vehicleName: string;
  gasCategoryFound: boolean;
  avgMonthlyGas: number;
  gasTxCount: number;
  categories: Category[];
  selectedGasIds: number[];
  onSelectedGasIdsChange: (ids: number[]) => void;
}

function VehicleGasCard({
  vehicleName,
  gasCategoryFound,
  avgMonthlyGas,
  gasTxCount,
  categories,
  selectedGasIds,
  onSelectedGasIdsChange,
}: VehicleGasCardProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 grow basis-44">
            <CardTitle className="text-base">Gas</CardTitle>
            {/* Wave A C19: linked spending sums every payer, in every view. */}
            <CardDescription className="text-xs break-words w-0 min-w-full">{vehicleName} · all payers</CardDescription>
          </div>
          <CategoryMultiSelect
            categories={categories}
            selected={selectedGasIds}
            onChange={onSelectedGasIdsChange}
            label="Edit gas categories"
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <div className="text-xs uppercase tracking-wider text-muted-foreground">
            Average monthly
          </div>
          <div className="font-mono text-2xl">
            {gasCategoryFound ? formatCurrency(avgMonthlyGas) : '—'}
          </div>
          <div className="text-xs text-muted-foreground">
            {!gasCategoryFound
              ? 'No categories configured. Click the picker to choose some, or set defaults in Settings → Advanced.'
              : gasTxCount === 0
                ? 'No gas-categorized transactions linked to this vehicle.'
                : `Across ${gasTxCount} linked transaction${gasTxCount === 1 ? '' : 's'}`}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

interface LeaseCardProps {
  lease: VehicleLease;
  ownerLabel: string;
  today: string;
  onRemove: () => void | Promise<void>;
  /** W14 one-place-per-thing: opens the page's VehicleLeaseForm EditDrawer. */
  onEdit: () => void;
}

function LeaseCard({ lease, ownerLabel, today, onRemove, onEdit }: LeaseCardProps) {
  const ended = !isActiveOn(lease, today);
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 grow">
            <CardTitle className="text-base break-words">{lease.name}</CardTitle>
            <CardDescription className="text-xs">
              Lease
              {ended && lease.endDate ? (
                <span className="ml-2 text-muted-foreground">
                  Ended {formatDate(lease.endDate)}
                </span>
              ) : null}
            </CardDescription>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" aria-label="Edit lease" onClick={onEdit}>
              Edit
            </Button>
            <Button size="sm" variant="destructive" onClick={onRemove}>
              Remove
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <div className="text-xs uppercase tracking-wider text-muted-foreground">
            Monthly
          </div>
          <div className="text-2xl font-semibold">
            {formatCurrency(lease.monthlyAmount)}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              From
            </dt>
            <dd className="font-mono">{lease.startDate}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              Until
            </dt>
            <dd className="font-mono">{lease.endDate ?? 'ongoing'}</dd>
          </div>
        </dl>
        <div className="pt-3 border-t">
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
            {ownerLabel}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

type EditTarget = null | { id: number };

export default function Vehicles() {
  const { filter, persons } = useViewFilter();

  const vehicles = useVehiclesStore((s) => s.vehicles);
  const loadVehicles = useVehiclesStore((s) => s.load);
  const vehiclesError = useVehiclesStore((s) => s.error);
  const vehiclesLoading = useVehiclesStore((s) => s.isLoading);
  const updateVehicle = useVehiclesStore((s) => s.update);
  const createVehicle = useVehiclesStore((s) => s.create);
  const removeVehicle = useVehiclesStore((s) => s.remove);

  const loans = useLoansStore((s) => s.loans);
  const loadLoans = useLoansStore((s) => s.load);
  const loansError = useLoansStore((s) => s.error);
  const loansLoading = useLoansStore((s) => s.isLoading);

  const transactions = useTransactionsStore((s) => s.transactions);
  const loadTransactions = useTransactionsStore((s) => s.load);
  const transactionsError = useTransactionsStore((s) => s.error);
  const transactionsLoading = useTransactionsStore((s) => s.isLoading);

  const categories = useCategoriesStore((s) => s.categories);
  const loadCategories = useCategoriesStore((s) => s.load);
  const categoriesError = useCategoriesStore((s) => s.error);
  const categoriesLoading = useCategoriesStore((s) => s.isLoading);

  const settings = useSettingsStore((s) => s.settings);
  const loadSettings = useSettingsStore((s) => s.load);
  const settingsError = useSettingsStore((s) => s.error);
  const settingsLoading = useSettingsStore((s) => s.isLoading);
  const updateSettings = useSettingsStore((s) => s.update);

  const vehicleLeases = useVehicleLeasesStore((s) => s.vehicleLeases);
  const loadVehicleLeases = useVehicleLeasesStore((s) => s.load);
  const vehicleLeasesError = useVehicleLeasesStore((s) => s.error);
  const vehicleLeasesLoading = useVehicleLeasesStore((s) => s.isLoading);
  const createVehicleLease = useVehicleLeasesStore((s) => s.create);
  const updateVehicleLease = useVehicleLeasesStore((s) => s.update);
  const removeVehicleLease = useVehicleLeasesStore((s) => s.remove);

  // W10 F7: price vehicle cards latest-snapshot-first, like AssetsDonut.
  const assetValueSnapshots = useAssetValueSnapshotsStore((s) => s.assetValueSnapshots);
  const loadAssetValueSnapshots = useAssetValueSnapshotsStore((s) => s.load);
  const assetValueSnapshotsError = useAssetValueSnapshotsStore((s) => s.error);
  const assetValueSnapshotsLoading = useAssetValueSnapshotsStore((s) => s.isLoading);
  const { confirm, dialog } = useConfirm();

  const [editing, setEditing] = useState<EditTarget>(null);

  // W14 "one place per thing": entity CRUD happens here via EditDrawers —
  // one per entity on this page (vehicle details + vehicle leases).
  const [vehicleDrawer, setVehicleDrawer] = useState<'closed' | 'create' | { type: 'edit'; id: number }>('closed');
  const [leaseDrawer, setLeaseDrawer] = useState<'closed' | 'create' | { type: 'edit'; id: number }>('closed');

  const reload = useCallback(() => {
    loadVehicles();
    loadLoans();
    loadTransactions();
    loadCategories();
    loadSettings();
    loadVehicleLeases();
    loadAssetValueSnapshots();
  }, [loadVehicles, loadLoans, loadTransactions, loadCategories, loadSettings, loadVehicleLeases, loadAssetValueSnapshots]);

  const storeErrors = [
    vehiclesError,
    loansError,
    transactionsError,
    categoriesError,
    settingsError,
    vehicleLeasesError,
    assetValueSnapshotsError,
  ];
  const hasStoreError = storeErrors.some((e) => e != null);

  // W10 T1: never flash "No vehicles yet" while the loads are in flight.
  const gate = useLoadGate(
    [vehiclesLoading, loansLoading, transactionsLoading, categoriesLoading, settingsLoading, vehicleLeasesLoading, assetValueSnapshotsLoading],
    storeErrors,
    reload,
  );

  const todayIso = useLocalToday();

  const visibleVehicles = useMemo(
    () => filterByOwnerPersonId(vehicles, filter, persons),
    [vehicles, filter, persons],
  );

  const visibleLeases = useMemo(
    () => filterByOwnerPersonId(vehicleLeases, filter, persons),
    [vehicleLeases, filter, persons],
  );

  // Wave A: caption vocabulary + exclusion counts (reads only).
  const { isFiltered } = useViewScope();
  const vehiclesAndLeasesPartition = useMemo(
    () =>
      partitionHidden(
        [...vehicles, ...vehicleLeases],
        [...visibleVehicles, ...visibleLeases],
        (r) => r.ownerPersonId,
      ),
    [vehicles, vehicleLeases, visibleVehicles, visibleLeases],
  );

  const today = todayIso;
  const totalMonthlyLeaseObligation = useMemo(
    () => monthlyLeaseObligation(visibleLeases, today),
    [visibleLeases, today],
  );
  // Wave 11 T18: the count uses the same active predicate as the dollar total.
  const activeLeases = useMemo(
    () => visibleLeases.filter((l) => isActiveOn(l, today)),
    [visibleLeases, today],
  );

  // Resolve the effective category-id set for the Gas card from the user's
  // saved configuration in app_settings (or the seeded "Vehicles > Gas/Fuel"
  // fallback when nothing is configured). See src/lib/category-config.ts for
  // precedence rules.
  const gasIds = useMemo(
    () =>
      resolveUtilityCategoryIds(
        settings?.vehicleGasCategoryIds ?? null,
        categories,
        'vehicle_gas',
      ),
    [settings?.vehicleGasCategoryIds, categories],
  );
  const gasIdSet = useMemo(() => new Set(gasIds), [gasIds]);

  const autoLoanById = useMemo(() => {
    const map = new Map<number, number>();
    for (const l of loans) {
      if (l.type === LoanType.AUTO && l.id != null) {
        map.set(l.id, l.currentBalance);
      }
    }
    return map;
  }, [loans]);

  const personNameById = useMemo(
    () =>
      new Map(
        persons.filter((p) => p.id != null).map((p) => [p.id as number, p.name]),
      ),
    [persons],
  );

  const csvColumns = useMemo<CsvColumn<Vehicle>[]>(
    () => [
      { header: 'name', value: (v) => v.name },
      { header: 'year', value: (v) => v.year },
      { header: 'make', value: (v) => v.make },
      { header: 'model', value: (v) => v.model },
      { header: 'purchase date', value: (v) => v.purchaseDate },
      { header: 'purchase price', value: (v) => v.purchasePrice },
      { header: 'current value', value: (v) => v.currentEstimatedValue },
      {
        header: 'owner',
        value: (v) =>
          v.ownerPersonId != null
            ? (personNameById.get(v.ownerPersonId) ?? '')
            : '',
      },
    ],
    [personNameById],
  );

  useEffect(() => {
    if (editing == null) return;
    if (!visibleVehicles.some((v) => v.id === editing.id)) {
      setEditing(null);
    }
  }, [editing, visibleVehicles]);

  // W14 drawer wiring — copied from VehiclesTab / VehicleLeasesTab verbatim
  // (same DEFAULT_* presets, same initial mappings, same option lists, same
  // delete confirm copy). `open` derives from `editing != null` so an entity
  // deleted out from under an open drawer closes it safely.
  const personOptions = persons.map((p) => ({ id: p.id!, name: p.name }));
  const autoLoanOptions = loans
    .filter((l) => l.type === LoanType.AUTO)
    .map((l) => ({ id: l.id!, name: l.name }));

  const renderDrawers = () => {
    const editingVehicle =
      typeof vehicleDrawer === 'object' ? vehicles.find((v) => v.id === vehicleDrawer.id) : undefined;
    const vehicleOpen = vehicleDrawer === 'create' || editingVehicle != null;
    const editingLease =
      typeof leaseDrawer === 'object' ? vehicleLeases.find((l) => l.id === leaseDrawer.id) : undefined;
    const leaseOpen = leaseDrawer === 'create' || editingLease != null;
    return (
      <>
        <EditDrawer
          open={vehicleOpen}
          onClose={() => setVehicleDrawer('closed')}
          title={vehicleDrawer === 'create' ? 'Add vehicle' : 'Edit vehicle'}
          description={vehicleDrawer === 'create' ? 'Cars, trucks, motorcycles, boats — with optional auto-loan linkage.' : undefined}
        >
          <VehicleForm
            initial={editingVehicle ? {
              householdId: editingVehicle.householdId,
              ownerPersonId: editingVehicle.ownerPersonId,
              name: editingVehicle.name,
              year: editingVehicle.year,
              make: editingVehicle.make,
              model: editingVehicle.model,
              purchaseDate: editingVehicle.purchaseDate,
              purchasePrice: editingVehicle.purchasePrice,
              currentEstimatedValue: editingVehicle.currentEstimatedValue,
              linkedLoanId: editingVehicle.linkedLoanId,
              excludedFromNetWorth: editingVehicle.excludedFromNetWorth,
            } : DEFAULT_VEHICLE}
            persons={personOptions}
            autoLoans={autoLoanOptions}
            onSubmit={async (v) => {
              if (editingVehicle) await updateVehicle(editingVehicle.id!, v);
              else await createVehicle(v);
              setVehicleDrawer('closed');
            }}
            onCancel={() => setVehicleDrawer('closed')}
          />
          {editingVehicle && (
            <div className="mt-6 border-t pt-4">
              <Button
                variant="destructive"
                size="sm"
                onClick={async () => {
                  const ok = await confirm({
                    title: `Delete ${editingVehicle.name}?`,
                    description: 'This permanently removes this vehicle. This can’t be undone.',
                  });
                  if (ok) { await removeVehicle(editingVehicle.id!); setVehicleDrawer('closed'); }
                }}
              >
                Delete vehicle
              </Button>
            </div>
          )}
        </EditDrawer>
        <EditDrawer
          open={leaseOpen}
          onClose={() => setLeaseDrawer('closed')}
          title={leaseDrawer === 'create' ? 'Add vehicle lease' : 'Edit vehicle lease'}
          description={leaseDrawer === 'create' ? "Recurring monthly lease payment for a vehicle you don't own." : undefined}
        >
          <VehicleLeaseForm
            initial={editingLease ? {
              householdId: editingLease.householdId,
              ownerPersonId: editingLease.ownerPersonId,
              name: editingLease.name,
              monthlyAmount: editingLease.monthlyAmount,
              startDate: editingLease.startDate,
              endDate: editingLease.endDate,
            } : DEFAULT_VEHICLE_LEASE}
            persons={personOptions}
            onSubmit={async (v) => {
              if (editingLease) await updateVehicleLease(editingLease.id!, v);
              else await createVehicleLease(v);
              setLeaseDrawer('closed');
            }}
            onCancel={() => setLeaseDrawer('closed')}
          />
          {editingLease && (
            <div className="mt-6 border-t pt-4">
              <Button
                variant="destructive"
                size="sm"
                onClick={async () => {
                  const ok = await confirm({
                    title: `Delete ${editingLease.name}?`,
                    description: 'This permanently removes this lease. This can’t be undone.',
                  });
                  if (ok) { await removeVehicleLease(editingLease.id!); setLeaseDrawer('closed'); }
                }}
              >
                Delete lease
              </Button>
            </div>
          )}
        </EditDrawer>
      </>
    );
  };

  if (!gate.settled) {
    return (
      <PageContainer className="space-y-6">
        <PageLoadingSpinner />
      </PageContainer>
    );
  }

  if (vehicles.length === 0 && vehicleLeases.length === 0) {
    return (
      <PageContainer className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold mb-1">Vehicles</h1>
          <p className="text-sm text-muted-foreground">
            Equity at a glance for each vehicle.
          </p>
        </div>
        {hasStoreError ? (
          <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
        ) : (
          <EmptyState
            icon={Car}
            title="No vehicles yet"
            description="Add a vehicle or lease to see equity at a glance."
          >
            <div className="flex items-center justify-center gap-2">
              <Button onClick={() => setVehicleDrawer('create')}>Add a vehicle</Button>
              <Button variant="outline" onClick={() => setLeaseDrawer('create')}>Add a lease</Button>
            </div>
          </EmptyState>
        )}
        {renderDrawers()}
        {dialog}
      </PageContainer>
    );
  }

  async function handleSaveVehicle(id: number, value: number | null) {
    await updateVehicle(id, { currentEstimatedValue: value });
    setEditing(null);
  }

  return (
    <PageContainer className="space-y-6">
      <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold mb-1">Vehicles</h1>
          {/* Wave A C18: person views declare that liens count in full. */}
          <p className="text-sm text-muted-foreground">
            {isFiltered
              ? 'Equity = current value − linked-loan balance. Liens are counted in full, including joint loans.'
              : 'Equity = current value − linked-loan balance.'}
          </p>
          <ScopeCaption noun="vehicles and leases" partition={vehiclesAndLeasesPartition} />
        </div>
        <div className="flex items-center gap-2">
          <ExportCsvButton baseName="vehicles" columns={csvColumns} rows={vehicles} householdScopeNote />
          <ImportCsvButton entity="vehicle" />
          <Button size="sm" onClick={() => setVehicleDrawer('create')}>Add vehicle</Button>
        </div>
      </div>

      {visibleVehicles.length === 0 && visibleLeases.length === 0 && (
        // Wave A D6 (supersedes W10 T7's count-free copy): vehicles/leases
        // exist, but the person filter stripped them all — count-aware
        // explainer with the View-household recovery.
        <FilteredEmptyState bare noun="vehicles or leases" partition={vehiclesAndLeasesPartition} />
      )}

      {/* Wave A partial strip: vehicles hidden but leases showing — declare
          the hidden vehicles instead of silently dropping the grid. */}
      {visibleVehicles.length === 0 && vehicles.length > 0 && visibleLeases.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {`${vehicles.length - visibleVehicles.length} vehicle${vehicles.length - visibleVehicles.length === 1 ? '' : 's'} not shown in this view.`}
        </p>
      )}

      <div className="space-y-6">
        {visibleVehicles.map((v) => {
          const loanBalance = v.linkedLoanId != null
            ? autoLoanById.get(v.linkedLoanId) ?? null
            : null;
          // W10 F7: latest-snapshot-first. No snapshot AND no manual estimate ⇒
          // the value is UNKNOWN — never coerce to $0 and fabricate equity from
          // a real loan.
          const hasSnapshot = assetValueSnapshots.some(
            (s) => s.ownerType === AssetSnapshotOwnerType.VEHICLE && s.ownerId === v.id,
          );
          const knownValue: number | null =
            hasSnapshot || v.currentEstimatedValue != null
              ? latestAssetValue(assetValueSnapshots, AssetSnapshotOwnerType.VEHICLE, v.id!, todayIso, v.currentEstimatedValue)
              : null;
          const equity: number | null = knownValue === null ? null : knownValue - (loanBalance ?? 0);
          const isEditing = editing?.id === v.id;
          const linkedTransactions = linkedSpendingTransactions(transactions, { vehicleId: v.id! }, 12, categories);
          const rolling12moExpense = rollingExpense(transactions, { vehicleId: v.id! }, 12, categories);
          const allLinked = allLinkedSpending(transactions, { vehicleId: v.id! }, categories);
          const annualAverage = averageMonthlySpending(allLinked) * 12;
          const gasTx = allLinked.filter(
            (t) => t.categoryId != null && gasIdSet.has(t.categoryId),
          );
          const avgMonthlyGas = averageMonthlySpending(gasTx);
          return (
            <div key={v.id} className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <VehicleAssetCard
                  vehicle={v}
                  loanBalance={loanBalance}
                  knownValue={knownValue}
                  equity={equity}
                  isEditing={isEditing}
                  onEdit={() => setEditing({ id: v.id! })}
                  onCancelEdit={() => setEditing(null)}
                  onSaveValue={(val) => handleSaveVehicle(v.id!, val)}
                  onEditDetails={() => setVehicleDrawer({ type: 'edit', id: v.id! })}
                  ownerLabel={
                    v.ownerPersonId == null
                      ? 'Joint'
                      : (personNameById.get(v.ownerPersonId) ?? 'Unknown')
                  }
                />
                <VehicleExpensesCard
                  vehicleName={v.name}
                  rolling12moExpense={rolling12moExpense}
                  annualAverage={annualAverage}
                  linkedTransactions={linkedTransactions}
                />
                <VehicleGasCard
                  vehicleName={v.name}
                  gasCategoryFound={gasIds.length > 0}
                  avgMonthlyGas={avgMonthlyGas}
                  gasTxCount={gasTx.length}
                  categories={categories}
                  selectedGasIds={settings?.vehicleGasCategoryIds ?? []}
                  onSelectedGasIdsChange={(ids) =>
                    void updateSettings({
                      vehicleGasCategoryIds: ids.length === 0 ? null : ids,
                    })
                  }
                />
              </div>
              {v.id != null ? (
                <ValueHistorySection
                  ownerType="VEHICLE"
                  ownerId={v.id}
                  fallbackValue={v.currentEstimatedValue}
                />
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Wave A partial strip: when the VIEW hid every lease but the
          household has some (and vehicles still show), the section stays
          mounted with the count + the Add-lease entry point. */}
      {visibleLeases.length === 0 && vehicleLeases.length > 0 && visibleVehicles.length > 0 && (
        <section aria-label="Leases" className="space-y-3">
          <h2 className="text-xl font-semibold">Leases</h2>
          <p className="text-sm text-muted-foreground">
            {`${vehicleLeases.length - visibleLeases.length} lease${vehicleLeases.length - visibleLeases.length === 1 ? '' : 's'} not shown in this view.`}
          </p>
          <button
            type="button"
            onClick={() => setLeaseDrawer('create')}
            aria-label="Add lease"
            className="flex min-h-[64px] w-full items-center justify-center gap-2 rounded-lg border border-dashed text-sm font-medium text-primary transition-colors hover:bg-accent"
          >
            <span aria-hidden="true" className="text-lg leading-none">+</span>
            Add lease
          </button>
        </section>
      )}

      {visibleLeases.length > 0 && (
        <section aria-label="Leases" className="space-y-3">
          <h2 className="text-xl font-semibold">Leases</h2>
          <Card>
            <CardContent className="flex items-center justify-between gap-4 py-4">
              <div>
                <div className="text-xs uppercase tracking-wider text-muted-foreground">
                  Total recurring vehicle
                </div>
                <div className="text-2xl font-semibold tabular-nums">
                  {formatCurrency(totalMonthlyLeaseObligation)}
                  <span className="ml-1 text-sm font-medium text-muted-foreground">
                    /mo
                  </span>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {activeLeases.length} active lease
                  {activeLeases.length === 1 ? '' : 's'} · feeds Spending &amp;
                  What-If projection
                </div>
              </div>
            </CardContent>
          </Card>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {visibleLeases.map((l) => (
              <LeaseCard
                key={l.id}
                lease={l}
                today={today}
                ownerLabel={
                  l.ownerPersonId == null
                    ? 'Joint'
                    : (personNameById.get(l.ownerPersonId) ?? 'Unknown')
                }
                onRemove={async () => {
                  const ok = await confirm({
                    title: `Delete ${l.name}?`,
                    description: 'This permanently removes this lease. This can’t be undone.',
                  });
                  if (ok) await useVehicleLeasesStore.getState().remove(l.id!);
                }}
                onEdit={() => setLeaseDrawer({ type: 'edit', id: l.id! })}
              />
            ))}
            <button
              type="button"
              onClick={() => setLeaseDrawer('create')}
              aria-label="Add lease"
              className="flex min-h-[96px] w-full items-center justify-center gap-2 rounded-lg border border-dashed text-sm font-medium text-primary transition-colors hover:bg-accent"
            >
              <span aria-hidden="true" className="text-lg leading-none">+</span>
              Add lease
            </button>
          </div>
        </section>
      )}
      {renderDrawers()}
      {dialog}
    </PageContainer>
  );
}

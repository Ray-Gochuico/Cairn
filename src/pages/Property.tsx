import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLoadGate } from '@/lib/use-load-gate';
import PageLoadingSpinner from '@/components/layout/PageLoadingSpinner';
import { usePropertiesStore } from '@/stores/properties-store';
import { useLoansStore } from '@/stores/loans-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { useCategoriesStore } from '@/stores/categories-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useHousingPaymentsStore } from '@/stores/housing-payments-store';
import { useAssetValueSnapshotsStore } from '@/stores/asset-value-snapshots-store';
import { latestAssetValue } from '@/lib/latest-value';
import { AssetSnapshotOwnerType, LoanType } from '@/types/enums';
import { filterByOwnerPersonId } from '@/lib/filter-by-view';
import { useViewFilter } from '@/lib/use-view-filter';
import { useViewScope } from '@/lib/use-view-scope';
import { partitionHidden } from '@/lib/view-scope';
import { FilteredEmptyState } from '@/components/layout/FilteredEmptyState';
import { ScopeCaption } from '@/components/layout/ScopeCaption';
import { resolveUtilityCategoryIds } from '@/lib/category-config';
import { monthlyHousingObligation, isActiveOn } from '@/lib/recurring-obligations';
import { useLocalToday } from '@/lib/use-local-today';
import { formatDate } from '@/lib/format';
import { CategoryMultiSelect } from '@/components/categories/CategoryMultiSelect';
import PropertyForm, { DEFAULT_PROPERTY, PROPERTY_TYPE_LABELS } from '@/components/forms/PropertyForm';
import HousingPaymentForm, { DEFAULT_HOUSING_PAYMENT } from '@/components/forms/HousingPaymentForm';
import { EditDrawer } from '@/components/layout/EditDrawer';
import { ImportCsvButton } from '@/components/import/ImportCsvButton';
import {
  propertyCostBasis,
  rollingExpense,
  linkedSpendingTransactions,
  allLinkedSpending,
  averageMonthlySpending,
} from '@/lib/cost-basis';
import type {
  Property,
  Transaction,
  Category,
  HousingPayment,
} from '@/types/schema';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Home } from 'lucide-react';
import { PageContainer } from '@/components/layout/PageContainer';
import { StoreErrorBanner } from '@/components/layout/StoreErrorBanner';
import { EmptyState } from '@/components/layout/EmptyState';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ValueEditor, EquityRow } from '@/components/AssetCardParts';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import ValueHistorySection from '@/components/inputs/ValueHistorySection';
import type { CsvColumn } from '@/lib/csv';

/**
 * Property page — Phase 4 split of the former "Property & Vehicles" combined
 * page. Displays equity cards per property. Cost basis and rolling-12mo
 * expense are wired in Part B.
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

interface PropertyAssetCardProps {
  property: Property;
  mortgageBalance: number | null;
  /** W10 F7: snapshot-first value; null when unknown (no snapshot + no estimate). */
  knownValue: number | null;
  /** W10 F7: null when the value is unknown — never a fabricated negative. */
  equity: number | null;
  costBasis: number;
  isEditing: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSaveValue: (value: number | null) => Promise<void>;
  /** W14 one-place-per-thing: opens the page's PropertyForm EditDrawer. */
  onEditDetails: () => void;
  /** Wave A: 'Joint' | owner name — the same chip RentalCard carries. */
  ownerLabel?: string;
}

function PropertyAssetCard({
  property,
  mortgageBalance,
  knownValue,
  equity,
  costBasis,
  isEditing,
  onEdit,
  onCancelEdit,
  onSaveValue,
  onEditDetails,
  ownerLabel,
}: PropertyAssetCardProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 grow">
            <CardTitle className="text-base break-words">{property.name}</CardTitle>
            <CardDescription className="text-xs">
              {PROPERTY_TYPE_LABELS[property.type]}
            </CardDescription>
            {/* Wave A: owner chip — parity with RentalCard, all views. */}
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
              aria-label={`Edit details for ${property.name}`}
              onClick={onEditDetails}
            >
              Edit details
            </Button>
          </div>
        </div>
        {property.address ? (
          <div className="text-xs text-muted-foreground mt-1">
            {property.address}
          </div>
        ) : null}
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
              Mortgage balance
            </dt>
            <dd className="font-mono">
              {mortgageBalance != null ? formatCurrency(mortgageBalance) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              Purchase price
            </dt>
            <dd className="font-mono">
              {formatCurrencyOrDash(property.purchasePrice)}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              Cost basis
            </dt>
            <dd className="font-mono">
              {formatCurrency(costBasis)}
              <span className="ml-1 text-xs text-muted-foreground">
                (purchase price + capital improvements)
              </span>
            </dd>
          </div>
        </dl>

        <EquityRow label="Equity" value={equity} />

        {isEditing ? (
          <ValueEditor
            initialValue={property.currentEstimatedValue}
            onSave={onSaveValue}
            onCancel={onCancelEdit}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}

interface PropertyExpensesCardProps {
  propertyName: string;
  rolling12moExpense: number;
  annualAverage: number;
  linkedTransactions: Transaction[];
}

function PropertyExpensesCard({
  propertyName,
  rolling12moExpense,
  annualAverage,
  linkedTransactions,
}: PropertyExpensesCardProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Expenses</CardTitle>
        {/* Wave A C19: linked spending sums every payer, in every view. */}
        <CardDescription className="text-xs break-words">{propertyName} · all payers</CardDescription>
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
              No transactions linked to this property in the last 12 months.
              Edit a transaction on the Spending page and select this property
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

interface PropertyUtilitiesCardProps {
  propertyName: string;
  utilitiesCategoryFound: boolean;
  avgMonthlyUtilities: number;
  utilitiesTxCount: number;
  categories: Category[];
  selectedUtilityIds: number[];
  onSelectedUtilityIdsChange: (ids: number[]) => void;
}

function PropertyUtilitiesCard({
  propertyName,
  utilitiesCategoryFound,
  avgMonthlyUtilities,
  utilitiesTxCount,
  categories,
  selectedUtilityIds,
  onSelectedUtilityIdsChange,
}: PropertyUtilitiesCardProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 grow basis-44">
            <CardTitle className="text-base">Utilities</CardTitle>
            {/* Wave A C19: linked spending sums every payer, in every view. */}
            <CardDescription className="text-xs break-words w-0 min-w-full">{propertyName} · all payers</CardDescription>
          </div>
          <CategoryMultiSelect
            categories={categories}
            selected={selectedUtilityIds}
            onChange={onSelectedUtilityIdsChange}
            label="Edit utilities categories"
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <div className="text-xs uppercase tracking-wider text-muted-foreground">
            Average monthly
          </div>
          <div className="font-mono text-2xl">
            {utilitiesCategoryFound ? formatCurrency(avgMonthlyUtilities) : '—'}
          </div>
          <div className="text-xs text-muted-foreground">
            {!utilitiesCategoryFound
              ? 'No categories configured. Click the picker to choose some, or set defaults in Settings → Advanced.'
              : utilitiesTxCount === 0
                ? 'No utilities-categorized transactions linked to this property.'
                : `Across ${utilitiesTxCount} linked transaction${utilitiesTxCount === 1 ? '' : 's'}`}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

interface RentalCardProps {
  rental: HousingPayment;
  ownerLabel: string;
  today: string;
  onRemove: () => void | Promise<void>;
  /** W14 one-place-per-thing: opens the page's HousingPaymentForm EditDrawer. */
  onEdit: () => void;
}

function RentalCard({ rental, ownerLabel, today, onRemove, onEdit }: RentalCardProps) {
  const ended = !isActiveOn(rental, today);
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 grow">
            <CardTitle className="text-base break-words">{rental.name}</CardTitle>
            <CardDescription className="text-xs">
              Rent
              {ended && rental.endDate ? (
                <span className="ml-2 text-muted-foreground">
                  Ended {formatDate(rental.endDate)}
                </span>
              ) : null}
            </CardDescription>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" aria-label="Edit rental" onClick={onEdit}>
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
            {formatCurrency(rental.monthlyAmount)}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              From
            </dt>
            <dd className="font-mono">{rental.startDate}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wider text-muted-foreground">
              Until
            </dt>
            <dd className="font-mono">{rental.endDate ?? 'ongoing'}</dd>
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

export default function Property() {
  const { filter, persons } = useViewFilter();

  const properties = usePropertiesStore((s) => s.properties);
  const loadProperties = usePropertiesStore((s) => s.load);
  const propertiesError = usePropertiesStore((s) => s.error);
  const propertiesLoading = usePropertiesStore((s) => s.isLoading);
  const updateProperty = usePropertiesStore((s) => s.update);
  const createProperty = usePropertiesStore((s) => s.create);
  const removeProperty = usePropertiesStore((s) => s.remove);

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

  const housingPayments = useHousingPaymentsStore((s) => s.housingPayments);
  const loadHousingPayments = useHousingPaymentsStore((s) => s.load);
  const housingPaymentsError = useHousingPaymentsStore((s) => s.error);
  const housingPaymentsLoading = useHousingPaymentsStore((s) => s.isLoading);
  const createHousingPayment = useHousingPaymentsStore((s) => s.create);
  const updateHousingPayment = useHousingPaymentsStore((s) => s.update);
  const removeHousingPayment = useHousingPaymentsStore((s) => s.remove);

  // W10 F7: price property cards latest-snapshot-first, like AssetsDonut.
  const assetValueSnapshots = useAssetValueSnapshotsStore((s) => s.assetValueSnapshots);
  const loadAssetValueSnapshots = useAssetValueSnapshotsStore((s) => s.load);
  const assetValueSnapshotsError = useAssetValueSnapshotsStore((s) => s.error);
  const assetValueSnapshotsLoading = useAssetValueSnapshotsStore((s) => s.isLoading);
  const { confirm, dialog } = useConfirm();

  const [editing, setEditing] = useState<EditTarget>(null);

  // W14 "one place per thing": entity CRUD happens here via EditDrawers —
  // one per entity on this page (property details + rent/housing payments).
  const [propertyDrawer, setPropertyDrawer] = useState<'closed' | 'create' | { type: 'edit'; id: number }>('closed');
  const [rentalDrawer, setRentalDrawer] = useState<'closed' | 'create' | { type: 'edit'; id: number }>('closed');

  const reload = useCallback(() => {
    loadProperties();
    loadLoans();
    loadTransactions();
    loadCategories();
    loadSettings();
    loadHousingPayments();
    loadAssetValueSnapshots();
  }, [loadProperties, loadLoans, loadTransactions, loadCategories, loadSettings, loadHousingPayments, loadAssetValueSnapshots]);

  const storeErrors = [
    propertiesError,
    loansError,
    transactionsError,
    categoriesError,
    settingsError,
    housingPaymentsError,
    assetValueSnapshotsError,
  ];
  const hasStoreError = storeErrors.some((e) => e != null);

  // W10 T1: never flash "No properties yet" while the loads are in flight.
  const gate = useLoadGate(
    [propertiesLoading, loansLoading, transactionsLoading, categoriesLoading, settingsLoading, housingPaymentsLoading, assetValueSnapshotsLoading],
    storeErrors,
    reload,
  );

  const todayIso = useLocalToday();

  const visibleProperties = useMemo(
    () => filterByOwnerPersonId(properties, filter, persons),
    [properties, filter, persons],
  );

  const visibleRentals = useMemo(
    () => filterByOwnerPersonId(housingPayments, filter, persons),
    [housingPayments, filter, persons],
  );

  // Wave A: caption vocabulary + exclusion counts (reads only).
  const { isFiltered } = useViewScope();
  const propertiesAndRentalsPartition = useMemo(
    () =>
      partitionHidden(
        [...properties, ...housingPayments],
        [...visibleProperties, ...visibleRentals],
        (r) => r.ownerPersonId,
      ),
    [properties, housingPayments, visibleProperties, visibleRentals],
  );

  const today = todayIso;
  const totalMonthlyHousingObligation = useMemo(
    () => monthlyHousingObligation(visibleRentals, today),
    [visibleRentals, today],
  );
  // Wave 11 T18: the count uses the same active predicate as the dollar total.
  const activeRentals = useMemo(
    () => visibleRentals.filter((r) => isActiveOn(r, today)),
    [visibleRentals, today],
  );

  // Resolve the effective category-id set for the Utilities card from the
  // user's saved configuration in app_settings (or the seeded
  // "Home > Utilities" fallback when nothing is configured). See
  // src/lib/category-config.ts for precedence rules.
  const utilitiesIds = useMemo(
    () =>
      resolveUtilityCategoryIds(
        settings?.propertyUtilitiesCategoryIds ?? null,
        categories,
        'property_utilities',
      ),
    [settings?.propertyUtilitiesCategoryIds, categories],
  );
  const utilitiesIdSet = useMemo(() => new Set(utilitiesIds), [utilitiesIds]);

  // Wave-9 M12: the schema stores BOTH link directions (property.linkedLoanId
  // set on PropertyForm; loan.linkedPropertyId set on LoanForm) and any loan
  // type can be explicitly collateralized against a property. Resolve the
  // linked balance from either edge, any type, summing multiple liens and
  // deduping loans linked via both edges at once.
  const linkedLoanBalanceByPropertyId = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of properties) {
      if (p.id == null) continue;
      const seen = new Set<number>();
      let sum = 0;
      let any = false;
      for (const l of loans) {
        const linked =
          (p.linkedLoanId != null && l.id === p.linkedLoanId) ||
          (l.linkedPropertyId != null && l.linkedPropertyId === p.id);
        if (!linked || l.id == null || seen.has(l.id)) continue;
        seen.add(l.id);
        sum += l.currentBalance;
        any = true;
      }
      if (any) map.set(p.id, sum);
    }
    return map;
  }, [properties, loans]);

  const personNameById = useMemo(
    () =>
      new Map(
        persons.filter((p) => p.id != null).map((p) => [p.id as number, p.name]),
      ),
    [persons],
  );

  const csvColumns = useMemo<CsvColumn<Property>[]>(
    () => [
      { header: 'name', value: (p) => p.name },
      { header: 'type', value: (p) => PROPERTY_TYPE_LABELS[p.type] },
      { header: 'address', value: (p) => p.address },
      { header: 'purchase date', value: (p) => p.purchaseDate },
      { header: 'purchase price', value: (p) => p.purchasePrice },
      { header: 'current value', value: (p) => p.currentEstimatedValue },
      {
        header: 'owner',
        value: (p) =>
          p.ownerPersonId != null
            ? (personNameById.get(p.ownerPersonId) ?? '')
            : '',
      },
    ],
    [personNameById],
  );

  useEffect(() => {
    if (editing == null) return;
    if (!visibleProperties.some((p) => p.id === editing.id)) {
      setEditing(null);
    }
  }, [editing, visibleProperties]);

  // W14 drawer wiring — copied from PropertiesTab / HousingPaymentsTab
  // verbatim (same DEFAULT_* presets, same initial mappings, same option
  // lists, same delete confirm copy). `open` derives from `editing != null`
  // so an entity deleted out from under an open drawer closes it safely.
  const personOptions = persons.map((p) => ({ id: p.id!, name: p.name }));
  const mortgageLoanOptions = loans
    .filter((l) => l.type === LoanType.MORTGAGE)
    .map((l) => ({ id: l.id!, name: l.name }));

  const renderDrawers = () => {
    const editingProperty =
      typeof propertyDrawer === 'object' ? properties.find((p) => p.id === propertyDrawer.id) : undefined;
    const propertyOpen = propertyDrawer === 'create' || editingProperty != null;
    const editingRental =
      typeof rentalDrawer === 'object' ? housingPayments.find((p) => p.id === rentalDrawer.id) : undefined;
    const rentalOpen = rentalDrawer === 'create' || editingRental != null;
    return (
      <>
        <EditDrawer
          open={propertyOpen}
          onClose={() => setPropertyDrawer('closed')}
          title={propertyDrawer === 'create' ? 'Add property' : 'Edit property'}
          description={propertyDrawer === 'create' ? 'Primary residence, rental, vacation home, or land.' : undefined}
        >
          <PropertyForm
            initial={editingProperty ? {
              householdId: editingProperty.householdId,
              ownerPersonId: editingProperty.ownerPersonId,
              name: editingProperty.name,
              type: editingProperty.type,
              address: editingProperty.address,
              purchaseDate: editingProperty.purchaseDate,
              purchasePrice: editingProperty.purchasePrice,
              currentEstimatedValue: editingProperty.currentEstimatedValue,
              linkedLoanId: editingProperty.linkedLoanId,
              excludedFromNetWorth: editingProperty.excludedFromNetWorth,
            } : DEFAULT_PROPERTY}
            persons={personOptions}
            mortgageLoans={mortgageLoanOptions}
            onSubmit={async (v) => {
              if (editingProperty) await updateProperty(editingProperty.id!, v);
              else await createProperty(v);
              setPropertyDrawer('closed');
            }}
            onCancel={() => setPropertyDrawer('closed')}
          />
          {editingProperty && (
            <div className="mt-6 border-t pt-4">
              <Button
                variant="destructive"
                size="sm"
                onClick={async () => {
                  const ok = await confirm({
                    title: `Delete ${editingProperty.name}?`,
                    description: 'This permanently removes this property. This can’t be undone.',
                  });
                  if (ok) { await removeProperty(editingProperty.id!); setPropertyDrawer('closed'); }
                }}
              >
                Delete property
              </Button>
            </div>
          )}
        </EditDrawer>
        <EditDrawer
          open={rentalOpen}
          onClose={() => setRentalDrawer('closed')}
          title={rentalDrawer === 'create' ? 'Add rent / housing payment' : 'Edit rent / housing payment'}
          description={rentalDrawer === 'create' ? "Recurring monthly rent if you don't own your home." : undefined}
        >
          <HousingPaymentForm
            initial={editingRental ? {
              householdId: editingRental.householdId,
              ownerPersonId: editingRental.ownerPersonId,
              name: editingRental.name,
              monthlyAmount: editingRental.monthlyAmount,
              startDate: editingRental.startDate,
              endDate: editingRental.endDate,
            } : DEFAULT_HOUSING_PAYMENT}
            persons={personOptions}
            onSubmit={async (v) => {
              if (editingRental) await updateHousingPayment(editingRental.id!, v);
              else await createHousingPayment(v);
              setRentalDrawer('closed');
            }}
            onCancel={() => setRentalDrawer('closed')}
          />
          {editingRental && (
            <div className="mt-6 border-t pt-4">
              <Button
                variant="destructive"
                size="sm"
                onClick={async () => {
                  const ok = await confirm({
                    title: 'Delete this rent/housing payment?',
                    description: 'This permanently removes the payment record. This can’t be undone.',
                  });
                  if (ok) { await removeHousingPayment(editingRental.id!); setRentalDrawer('closed'); }
                }}
              >
                Delete rental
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

  if (properties.length === 0 && housingPayments.length === 0) {
    return (
      <PageContainer className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold mb-1">Property</h1>
          <p className="text-sm text-muted-foreground">
            Equity at a glance for each home.
          </p>
        </div>
        {hasStoreError ? (
          <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
        ) : (
          <EmptyState
            icon={Home}
            title="No properties yet"
            description="Add a property or rental to see equity at a glance."
          >
            <div className="flex items-center justify-center gap-2">
              <Button onClick={() => setPropertyDrawer('create')}>Add a property</Button>
              <Button variant="outline" onClick={() => setRentalDrawer('create')}>Add a rental</Button>
            </div>
          </EmptyState>
        )}
        {renderDrawers()}
        {dialog}
      </PageContainer>
    );
  }

  async function handleSaveProperty(id: number, value: number | null) {
    await updateProperty(id, { currentEstimatedValue: value });
    setEditing(null);
  }

  return (
    <PageContainer className="space-y-6">
      <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold mb-1">Property</h1>
          {/* Wave A C18: person views declare that liens count in full. */}
          <p className="text-sm text-muted-foreground">
            {isFiltered
              ? 'Equity = current value − linked-loan balance. Liens are counted in full, including joint loans.'
              : 'Equity = current value − linked-loan balance.'}
          </p>
          <ScopeCaption noun="properties and rentals" partition={propertiesAndRentalsPartition} />
        </div>
        <div className="flex items-center gap-2">
          <ExportCsvButton baseName="properties" columns={csvColumns} rows={properties} householdScopeNote />
          <ImportCsvButton entity="property" />
          <Button size="sm" onClick={() => setPropertyDrawer('create')}>Add property</Button>
        </div>
      </div>

      {visibleProperties.length === 0 && visibleRentals.length === 0 && (
        // Wave A D6: properties/rentals exist, but the person filter stripped
        // them all — count-aware explainer instead of a header over a blank body.
        <FilteredEmptyState bare noun="properties or rentals" partition={propertiesAndRentalsPartition} />
      )}

      {/* Wave A partial strip: properties hidden but rentals showing. */}
      {visibleProperties.length === 0 && properties.length > 0 && visibleRentals.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {`${properties.length - visibleProperties.length} propert${properties.length - visibleProperties.length === 1 ? 'y' : 'ies'} not shown in this view.`}
        </p>
      )}

      <div className="space-y-6">
        {visibleProperties.map((p) => {
          const mortgageBalance =
            p.id != null ? linkedLoanBalanceByPropertyId.get(p.id) ?? null : null;
          // W10 F7: latest-snapshot-first, like AssetsDonut. No snapshot AND no
          // manual estimate ⇒ UNKNOWN value — never coerce to $0 + fabricate equity.
          const hasSnapshot = assetValueSnapshots.some(
            (s) => s.ownerType === AssetSnapshotOwnerType.PROPERTY && s.ownerId === p.id,
          );
          const knownValue: number | null =
            hasSnapshot || p.currentEstimatedValue != null
              ? latestAssetValue(assetValueSnapshots, AssetSnapshotOwnerType.PROPERTY, p.id!, todayIso, p.currentEstimatedValue)
              : null;
          const equity: number | null = knownValue === null ? null : knownValue - (mortgageBalance ?? 0);
          const isEditing = editing?.id === p.id;
          const costBasis = propertyCostBasis(p.purchasePrice, p.id!, transactions, categories);
          const linkedTransactions = linkedSpendingTransactions(transactions, { propertyId: p.id! }, 12, categories);
          const rolling12moExpense = rollingExpense(transactions, { propertyId: p.id! }, 12, categories);
          const allLinked = allLinkedSpending(transactions, { propertyId: p.id! }, categories);
          const annualAverage = averageMonthlySpending(allLinked) * 12;
          const utilitiesTx = allLinked.filter(
            (t) => t.categoryId != null && utilitiesIdSet.has(t.categoryId),
          );
          const avgMonthlyUtilities = averageMonthlySpending(utilitiesTx);
          return (
            <div key={p.id} className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <PropertyAssetCard
                  property={p}
                  mortgageBalance={mortgageBalance}
                  knownValue={knownValue}
                  equity={equity}
                  costBasis={costBasis}
                  isEditing={isEditing}
                  onEdit={() => setEditing({ id: p.id! })}
                  onCancelEdit={() => setEditing(null)}
                  onSaveValue={(v) => handleSaveProperty(p.id!, v)}
                  onEditDetails={() => setPropertyDrawer({ type: 'edit', id: p.id! })}
                  ownerLabel={
                    p.ownerPersonId == null
                      ? 'Joint'
                      : (personNameById.get(p.ownerPersonId) ?? 'Unknown')
                  }
                />
                <PropertyExpensesCard
                  propertyName={p.name}
                  rolling12moExpense={rolling12moExpense}
                  annualAverage={annualAverage}
                  linkedTransactions={linkedTransactions}
                />
                <PropertyUtilitiesCard
                  propertyName={p.name}
                  utilitiesCategoryFound={utilitiesIds.length > 0}
                  avgMonthlyUtilities={avgMonthlyUtilities}
                  utilitiesTxCount={utilitiesTx.length}
                  categories={categories}
                  selectedUtilityIds={settings?.propertyUtilitiesCategoryIds ?? []}
                  onSelectedUtilityIdsChange={(ids) =>
                    void updateSettings({
                      propertyUtilitiesCategoryIds: ids.length === 0 ? null : ids,
                    })
                  }
                />
              </div>
              {p.id != null ? (
                <ValueHistorySection
                  ownerType="PROPERTY"
                  ownerId={p.id}
                  fallbackValue={p.currentEstimatedValue}
                />
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Wave A partial strip: the VIEW hid every rental but the household
          has some (and properties still show) — keep the section with the
          count + the Add-rental entry point. */}
      {visibleRentals.length === 0 && housingPayments.length > 0 && visibleProperties.length > 0 && (
        <section aria-label="Rentals" className="space-y-3">
          <h2 className="text-xl font-semibold">Rentals</h2>
          <p className="text-sm text-muted-foreground">
            {`${housingPayments.length - visibleRentals.length} rental${housingPayments.length - visibleRentals.length === 1 ? '' : 's'} not shown in this view.`}
          </p>
          <button
            type="button"
            onClick={() => setRentalDrawer('create')}
            aria-label="Add rental"
            className="flex min-h-[64px] w-full items-center justify-center gap-2 rounded-lg border border-dashed text-sm font-medium text-primary transition-colors hover:bg-accent"
          >
            <span aria-hidden="true" className="text-lg leading-none">+</span>
            Add rental
          </button>
        </section>
      )}

      {visibleRentals.length > 0 && (
        <section aria-label="Rentals" className="space-y-3">
          <h2 className="text-xl font-semibold">Rentals</h2>
          <Card>
            <CardContent className="flex items-center justify-between gap-4 py-4">
              <div>
                <div className="text-xs uppercase tracking-wider text-muted-foreground">
                  Total recurring housing
                </div>
                <div className="text-2xl font-semibold tabular-nums">
                  {formatCurrency(totalMonthlyHousingObligation)}
                  <span className="ml-1 text-sm font-medium text-muted-foreground">
                    /mo
                  </span>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {activeRentals.length} active rental
                  {activeRentals.length === 1 ? '' : 's'} · feeds Spending &amp;
                  What-If projection
                </div>
              </div>
            </CardContent>
          </Card>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {visibleRentals.map((r) => (
              <RentalCard
                key={r.id}
                rental={r}
                today={today}
                ownerLabel={
                  r.ownerPersonId == null
                    ? 'Joint'
                    : (personNameById.get(r.ownerPersonId) ?? 'Unknown')
                }
                onRemove={async () => {
                  const ok = await confirm({
                    title: `Delete ${r.name}?`,
                    description: 'This permanently removes this rent/housing payment. This can’t be undone.',
                  });
                  if (ok) await useHousingPaymentsStore.getState().remove(r.id!);
                }}
                onEdit={() => setRentalDrawer({ type: 'edit', id: r.id! })}
              />
            ))}
            <button
              type="button"
              onClick={() => setRentalDrawer('create')}
              aria-label="Add rental"
              className="flex min-h-[96px] w-full items-center justify-center gap-2 rounded-lg border border-dashed text-sm font-medium text-primary transition-colors hover:bg-accent"
            >
              <span aria-hidden="true" className="text-lg leading-none">+</span>
              Add rental
            </button>
          </div>
        </section>
      )}
      {renderDrawers()}
      {dialog}
    </PageContainer>
  );
}

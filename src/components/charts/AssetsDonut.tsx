import { useMemo } from 'react';
import DonutChartCard, { type DonutSlice } from './DonutChartCard';
import { DonutEntityPicker, useDonutSelected, type DonutEntityPickerItem } from './DonutEntityPicker';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { useAssetValueSnapshotsStore } from '@/stores/asset-value-snapshots-store';
import { localTodayISO } from '@/lib/dates';
import {
  latestAssetValue,
  latestSnapshotForAccount,
} from '@/lib/latest-value';
import { formatCurrency } from '@/lib/format';
import { useViewScope } from '@/lib/use-view-scope';
import { filterByOwnerPersonId } from '@/lib/filter-by-view';
import { partitionHidden } from '@/lib/view-scope';
import { entityKey } from '@/lib/entity-key';
import { colorForAccount, colorForEntityKey } from '@/lib/chart-colors';
import { WEDGE_PALETTE, paletteColorAt } from './palette';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const STORAGE_KEY = 'donut.assets.hidden';

/**
 * Per-entity composition of the household's assets at the current moment.
 * One slice per account / property / vehicle that has a positive latest
 * value (latest account_snapshot ≤ today for accounts; latest
 * asset_value_snapshot ≤ today or `currentEstimatedValue` fallback for
 * properties and vehicles).
 *
 * Excludes properties/vehicles marked `excludedFromNetWorth=true` per the
 * spec § "Two donuts". Sits alongside `LiabilitiesDonut` on the Net Worth
 * page below the time-series chart.
 *
 * Picker: a header popover lets the user hide individual entities; the
 * hidden set persists in localStorage under `donut.assets.hidden`. Keys
 * use `entityKey(kind, id)` so account/property/vehicle ids never collide.
 */
export default function AssetsDonut() {
  // Wave A D4 (supersedes W10 T7): this donut GENUINELY filters by the
  // person view now — every input entity (account/property/vehicle) is
  // ownable, so the data is scoped and the '· Household' suffix is gone.
  // A filtered-to-empty view names the hidden counts (C27) instead of the
  // onboarding copy. (PerTickerDonut/SectorDonut stay household — protected.)
  const { filter, isFiltered, personName, persons } = useViewScope();
  const title = 'Assets';
  const accounts = useAccountsStore((s) => s.accounts);
  const snapshots = useSnapshotsStore((s) => s.snapshots);
  const properties = usePropertiesStore((s) => s.properties);
  const vehicles = useVehiclesStore((s) => s.vehicles);
  const assetValueSnapshots = useAssetValueSnapshotsStore(
    (s) => s.assetValueSnapshots,
  );

  // Wave A D4: the slice universe honors the ?view person filter.
  const visibleAccounts = useMemo(
    () => filterByOwnerPersonId(accounts, filter, persons),
    [accounts, filter, persons],
  );
  const visibleProperties = useMemo(
    () => filterByOwnerPersonId(properties, filter, persons),
    [properties, filter, persons],
  );
  const visibleVehicles = useMemo(
    () => filterByOwnerPersonId(vehicles, filter, persons),
    [vehicles, filter, persons],
  );
  // Exclusion counts for the C27 filtered-empty line (full entity lists —
  // an owned-but-zero-value entity is still an item the view is hiding).
  const hiddenPartition = useMemo(() => {
    const parts = [
      partitionHidden(accounts, visibleAccounts, (a) => a.ownerPersonId),
      partitionHidden(properties, visibleProperties, (p) => p.ownerPersonId),
      partitionHidden(vehicles, visibleVehicles, (v) => v.ownerPersonId),
    ];
    return parts.reduce((acc, p) => ({
      total: acc.total + p.total, visibleCount: acc.visibleCount + p.visibleCount,
      hiddenCount: acc.hiddenCount + p.hiddenCount, jointCount: acc.jointCount + p.jointCount,
      otherCount: acc.otherCount + p.otherCount,
    }));
  }, [accounts, visibleAccounts, properties, visibleProperties, vehicles, visibleVehicles]);

  const homeAndCarColors = useMemo(() => {
    const taken = new Set(
      accounts
        .filter((a) => a.id != null && !a.excludedFromNetWorth)
        .map((a) => colorForAccount(a.id!, a.accentColor).toLowerCase()),
    );
    const colors = new Map<string, string>();
    const keys = [
      ...properties.filter((p) => p.id != null && !p.excludedFromNetWorth).map((p) => entityKey('property', p.id!)),
      ...vehicles.filter((v) => v.id != null && !v.excludedFromNetWorth).map((v) => entityKey('vehicle', v.id!)),
    ];
    for (const key of keys) {
      const own = colorForEntityKey(key);
      const start = WEDGE_PALETTE.findIndex((c) => c === own);
      const color = WEDGE_PALETTE.map((_, i) => paletteColorAt(start + i)).find((c) => !taken.has(c)) ?? own;
      taken.add(color);
      colors.set(key, color);
    }
    return colors;
  }, [accounts, properties, vehicles]);

  // Build the donut slices AND the parallel picker items in one pass so the
  // slice name and the picker key stay perfectly aligned. The picker key
  // uses `entityKey(kind, id)` because account/property/vehicle ids can
  // collide (`account:1` vs `property:1`); the slice name keeps the
  // user-facing label.
  const { slices, pickerItems } = useMemo<{
    slices: DonutSlice[];
    pickerItems: DonutEntityPickerItem[];
  }>(() => {
    const today = localTodayISO(); // LOCAL calendar day (v1.7.0 R4 smoke) — the writers' day
    const sl: DonutSlice[] = [];

    // Attach a deterministic, ENTITY-keyed color to BOTH the slice and the
    // picker item from one source. Keying on the entity (account id /
    // entityKey) rather than the running insertion index means a kept wedge's
    // color never shifts when another entity is hidden and the list reindexes
    // — so wedge == legend == picker swatch by construction (the I9 desync
    // fix). Accounts also honor the user's per-account accent override here,
    // which the old positional path silently dropped on the donut. The slice
    // carries `entityKey` so the picker filter can hide entities that share a
    // display label independently.
    function push(name: string, value: number, key: string, color: string) {
      sl.push({ name, value, color, entityKey: key });
    }

    for (const acc of visibleAccounts) {
      if (acc.id == null) continue;
      if (acc.excludedFromNetWorth) continue;
      const value = latestSnapshotForAccount(acc.id, snapshots, today);
      if (value > 0) {
        push(
          acc.name,
          value,
          entityKey('account', acc.id),
          colorForAccount(acc.id, acc.accentColor),
        );
      }
    }
    for (const p of visibleProperties) {
      if (p.id == null) continue;
      if (p.excludedFromNetWorth) continue;
      const value = latestAssetValue(
        assetValueSnapshots,
        'PROPERTY',
        p.id,
        today,
        p.currentEstimatedValue,
      );
      if (value > 0) {
        const key = entityKey('property', p.id);
        push(p.name, value, key, homeAndCarColors.get(key) ?? colorForEntityKey(key));
      }
    }
    for (const v of visibleVehicles) {
      if (v.id == null) continue;
      if (v.excludedFromNetWorth) continue;
      const value = latestAssetValue(
        assetValueSnapshots,
        'VEHICLE',
        v.id,
        today,
        v.currentEstimatedValue,
      );
      if (value > 0) {
        const key = entityKey('vehicle', v.id);
        push(v.name, value, key, homeAndCarColors.get(key) ?? colorForEntityKey(key));
      }
    }
    sl.sort((a, b) => b.value - a.value);
    return { slices: sl, pickerItems: sl.map((s) => ({ key: s.entityKey!, label: s.name, color: s.color })) };
  }, [visibleAccounts, snapshots, visibleProperties, visibleVehicles, assetValueSnapshots, homeAndCarColors]);

  const allKeys = useMemo(() => pickerItems.map((i) => i.key), [pickerItems]);
  const selected = useDonutSelected(STORAGE_KEY, allKeys);

  const filteredSlices = useMemo(
    () =>
      slices.filter((s) => s.entityKey !== undefined && selected.has(s.entityKey)),
    [slices, selected],
  );

  // Full-universe denominator (hidden entities included) so hiding one
  // never re-normalizes the shares that remain.
  const fullTotal = useMemo(() => slices.reduce((s, x) => s + x.value, 0), [slices]);

  // When there's nothing to chart, render a calm empty-state card. Two-tier
  // (Wave A C27): a view that hid everything names the counts; only a truly
  // empty household gets the onboarding copy. Picker would have nothing to
  // select so we skip it.
  if (slices.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          {isFiltered && hiddenPartition.hiddenCount > 0
            ? filter === 'joint'
              ? `No joint assets — ${hiddenPartition.otherCount} individually owned not shown.`
              : `No assets in ${personName}'s name — ${hiddenPartition.hiddenCount} household item${hiddenPartition.hiddenCount === 1 ? '' : 's'} not shown.`
            : 'No assets recorded yet.'}
        </CardContent>
      </Card>
    );
  }

  const picker = (
    <DonutEntityPicker localStorageKey={STORAGE_KEY} items={pickerItems} />
  );

  // All entities hidden — keep the picker visible so the user can re-show.
  if (filteredSlices.length === 0) {
    return (
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>{title}</CardTitle>
            {picker}
          </div>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground py-8 text-center">
            All entities hidden. Open the picker above to show at least one.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <DonutChartCard
      title={title}
      data={filteredSlices}
      shareTotal={fullTotal}
      valueFormatter={formatCurrency}
      headerRight={picker}
    />
  );
}

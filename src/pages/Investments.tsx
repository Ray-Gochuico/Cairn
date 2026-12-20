import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useLoadGate } from '@/lib/use-load-gate';
import { pickModerateRate } from '@/lib/growth-scenario';
import PageLoadingSpinner from '@/components/layout/PageLoadingSpinner';
import { useAccountsStore } from '@/stores/accounts-store';
import { useHoldingsStore } from '@/stores/holdings-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { useContributionsStore } from '@/stores/contributions-store';
import { useDependentsStore } from '@/stores/dependents-store';
import { useHouseholdStore } from '@/stores/household-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useTickersStore } from '@/stores/tickers-store';
import { useFundHoldingsStore } from '@/stores/fund-holdings-store';
import { useFundSectorsStore } from '@/stores/fund-sectors-store';
import { applyCardLayout, type InvestmentsCardEntry } from '@/lib/investments-card-layout';
import { getDatabase } from '@/db/db';
import { AccountType, AssetClass } from '@/types/enums';
import { filterByOwnerPersonId } from '@/lib/filter-by-view';
import { includedAccountIds } from '@/lib/account-inclusion';
import { useViewFilter } from '@/lib/use-view-filter';
import { useViewScope } from '@/lib/use-view-scope';
import { partitionHidden, withViewSearch } from '@/lib/view-scope';
import { FilteredEmptyState } from '@/components/layout/FilteredEmptyState';
import { ScopeCaption } from '@/components/layout/ScopeCaption';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import CardEditFrame from '@/components/investments/CardEditFrame';
import ManageSurface from '@/components/investments/manage/ManageSurface';
import { DataHealthPopover } from '@/components/investments/DataHealthPopover';
import { AssetClassTargetsForm } from '@/components/investments/AssetClassTargetsForm';
import AllocationCard from '@/components/investments/AllocationCard';
import DriftCard from '@/components/investments/DriftCard';
import ConcentrationHealthCard from '@/components/investments/ConcentrationHealthCard';
import Plans529Card from '@/components/investments/Plans529Card';
import { ASSET_CLASS_LABEL } from '@/lib/asset-class-labels';
import type { CardLayoutEntry, AssetClassTarget } from '@/types/schema';
import ContributionsByBucketChart from '@/components/charts/ContributionsByBucketChart';
import { useDonutSelected, type DonutEntityPickerItem } from '@/components/charts/DonutEntityPicker';
import { paletteColorAt } from '@/components/charts/palette';
import PerTickerDonut from '@/components/charts/PerTickerDonut';
import SectorDonut from '@/components/charts/SectorDonut';
import GrowthCard from '@/components/charts/GrowthCard';
import AccountBreakdownCard from '@/components/charts/AccountBreakdownCard';
import {
  computeHorizonGrowth,
  sumLatestOnOrBefore,
} from '@/lib/growth-horizons';
import { computeAccountBreakdown } from '@/lib/account-breakdown';
import { colorForAccount } from '@/lib/chart-colors';
import { useLocalToday } from '@/lib/use-local-today';
import { dateFromLocalISO, utcNoonOf } from '@/lib/dates';
import { useConcentration } from '@/lib/use-concentration';
import { valueHoldings, type HoldingValuation } from '@/lib/holdings-value';
import { classTargetVsActual } from '@/lib/allocation-hierarchy';
import { buildPositions, type PriceCacheRow } from '@/lib/positions';
import type { Dependent, AccountSnapshot, Holding } from '@/types/schema';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { TermTooltip } from '@/components/ui/glossary-tooltip';
import { FreshnessBadge } from '@/components/ui/freshness-badge';
import type { CsvColumn } from '@/lib/csv';
import { PieChart } from 'lucide-react';
import { PageContainer } from '@/components/layout/PageContainer';
import { StoreErrorBanner } from '@/components/layout/StoreErrorBanner';
import { EmptyState } from '@/components/layout/EmptyState';
import { YahooClient } from '@/market/yahoo-client';
import { TickersRepo } from '@/domain/tickers';
import { FundHoldingsRepo } from '@/domain/fund-holdings';
import { FundSectorsRepo } from '@/domain/fund-sectors';
import { HoldingsRepo } from '@/domain/holdings';
import { syncStaleFunds } from '@/market/fund-holdings-sync';
import { prefKey } from '@/lib/explore-mode';

/**
 * Investments page — Phase 2 visualization surface.
 *
 * For each holding, we look up its asset_class via the `tickers` table.
 * Tickers not in the seed list fall back to AssetClass.OTHER (the Phase 2
 * plan's stated stance — a Tickers admin tab lands in Phase 3). Holding
 * dollar value is approximated by distributing each account's latest
 * snapshot.totalValue proportionally across that account's holdings
 * (weighted by share count) — a deliberate simplification while
 * PriceCache.currentPrice still requires Yahoo connectivity.
 */

// localStorage key for the Portfolio-by-account "Investable only" toggle.
// Module scope so the useCallback below can close over it with an empty
// dep array (round-2 C1).
//
// W4 smoke D1: composed through prefKey() at every touch — the toggle hides
// cash-like accounts from the card, its bar AND its % denominator, so a
// sample-session choice would go on filtering the user's real portfolio after
// they leave. isExploreMode() is a boot constant, so the composed key is as
// stable as the literal (the empty dep array stays honest).
const INVESTABLE_ONLY_KEY = 'investments.byAccount.investableOnly';

/**
 * Load asset_class for each ticker from the `tickers` table. Missing rows
 * fall back to AssetClass.OTHER. We use IN (?,?,...) rather than a
 * per-ticker query to keep this cheap when a portfolio has many tickers.
 */
async function loadTickerAssetClasses(tickers: string[]): Promise<Map<string, AssetClass>> {
  const result = new Map<string, AssetClass>();
  if (tickers.length === 0) return result;
  const placeholders = tickers.map(() => '?').join(',');
  const rows = await getDatabase().select<{ ticker: string; asset_class: string }>(
    `SELECT ticker, asset_class FROM tickers WHERE ticker IN (${placeholders})`,
    tickers,
  );
  for (const row of rows) {
    // The asset_class column has no DB-level CHECK, so we defend at the
    // read boundary — if a future ingestion writes an unrecognized value,
    // we fall back to OTHER rather than crash the page.
    const cls = row.asset_class as AssetClass;
    if (cls in ASSET_CLASS_LABEL) {
      result.set(row.ticker, cls);
    }
  }
  return result;
}

/**
 * Each given ticker's newest two cached price rows (Positions table, D-PT2).
 * Unbounded by date: "Last price" is the latest cached price of ANY age —
 * the as-of caption carries the honesty (D-P6). Read-only; the
 * two-user-controlled-network-calls guarantee is untouched.
 */
async function loadPriceRows(tickers: string[]): Promise<PriceCacheRow[]> {
  if (tickers.length === 0) return [];
  const placeholders = tickers.map(() => '?').join(',');
  return getDatabase().select<PriceCacheRow>(
    `SELECT ticker, date, price, fetched_at FROM (
       SELECT ticker, date, price, fetched_at,
              ROW_NUMBER() OVER (PARTITION BY ticker ORDER BY date DESC) AS nth
       FROM price_cache
       WHERE ticker IN (${placeholders})
     ) WHERE nth <= 2
     ORDER BY ticker ASC, date ASC`,
    tickers,
  );
}

function latestSnapshotPerAccount(
  snapshots: AccountSnapshot[],
): Map<number, number> {
  const latest = new Map<number, AccountSnapshot>();
  for (const s of snapshots) {
    const existing = latest.get(s.accountId);
    if (!existing || existing.snapshotDate < s.snapshotDate) {
      latest.set(s.accountId, s);
    }
  }
  const result = new Map<number, number>();
  for (const [accountId, snap] of latest.entries()) {
    result.set(accountId, snap.totalValue);
  }
  return result;
}

function aggregateByAssetClass(
  valuations: HoldingValuation[],
): { name: string; value: number; color: string }[] {
  const buckets = new Map<AssetClass, number>();
  for (const v of valuations) {
    buckets.set(v.assetClass, (buckets.get(v.assetClass) ?? 0) + v.value);
  }
  // Sort desc by value FIRST, then attach a color by sorted index so the
  // largest class gets the most-separated hue (idx 0). The color is the single
  // source for BOTH the donut slice and the picker item, so the wedge, legend,
  // and picker swatch can't diverge when a class is hidden and the list
  // reindexes (the I9 desync fix). Assigning over WEDGE_PALETTE also keeps any
  // class off the near-white band.
  return [...buckets.entries()]
    .map(([cls, value]) => ({ name: ASSET_CLASS_LABEL[cls], value }))
    .filter((b) => b.value > 0)
    .sort((a, b) => b.value - a.value)
    .map((b, idx) => ({ ...b, color: paletteColorAt(idx) }));
}


function renderCardFlow(cards: InvestmentsCardEntry[]): ReactNode[] {
  // Group consecutive `compact` cards into the existing 3-up donut grid; render
  // `wide` cards full-width. Preserves today's layout when the three donuts
  // are visible and adjacent — a wide card between them simply splits the grid.
  // Every card wrapper carries id={card.id} as an anchor target for deep
  // links (#concentration) and the warning->donut scroll buttons.
  const out: ReactNode[] = [];
  let compactRun: InvestmentsCardEntry[] = [];
  const flushCompact = () => {
    if (compactRun.length === 0) return;
    out.push(
      <div key={`grid-${compactRun[0].id}`} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* min-w-0 (Wave A item 5b, D-WA9): grid items default to
            min-width:auto — a card's min-content width can force the track,
            and therefore `main`, wider at the 1024px floor. Layout-only. */}
        {compactRun.map((c) => <div key={c.id} id={c.id} className="min-w-0">{c.render()}</div>)}
      </div>,
    );
    compactRun = [];
  };
  for (const card of cards) {
    if (card.size === 'compact') { compactRun.push(card); continue; }
    flushCompact();
    out.push(<div key={card.id} id={card.id}>{card.render()}</div>);
  }
  flushCompact();
  return out;
}

export default function Investments() {
  const { filter, persons } = useViewFilter();
  // Wave A: caption vocabulary (reads only — no store loads).
  const { isFiltered, personName } = useViewScope();
  const location = useLocation();

  const [editMode, setEditMode] = useState(false);

  // W14: in-place deflections into the Manage region below. Writing
  // ?manage=<panel> selects the sub-tab and ManageSurface scrolls itself
  // into view; `replace: true` keeps Back-button history calm.
  const [, setSearchParams] = useSearchParams();
  const openManage = useCallback(
    (panel: 'accounts' | 'holdings' | 'contributions' | 'tickers') => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('manage', panel);
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const accounts = useAccountsStore((s) => s.accounts);
  const loadAccounts = useAccountsStore((s) => s.load);
  const accountsError = useAccountsStore((s) => s.error);
  const accountsLoading = useAccountsStore((s) => s.isLoading);
  const holdings = useHoldingsStore((s) => s.holdings);
  const loadHoldings = useHoldingsStore((s) => s.load);
  const holdingsError = useHoldingsStore((s) => s.error);
  const holdingsLoading = useHoldingsStore((s) => s.isLoading);
  const snapshots = useSnapshotsStore((s) => s.snapshots);
  const loadSnapshots = useSnapshotsStore((s) => s.load);
  const snapshotsError = useSnapshotsStore((s) => s.error);
  const snapshotsLoading = useSnapshotsStore((s) => s.isLoading);
  const contributions = useContributionsStore((s) => s.contributions);
  const loadContributions = useContributionsStore((s) => s.load);
  const contributionsError = useContributionsStore((s) => s.error);
  const contributionsLoading = useContributionsStore((s) => s.isLoading);
  const dependents = useDependentsStore((s) => s.dependents);
  const loadDependents = useDependentsStore((s) => s.load);
  const dependentsError = useDependentsStore((s) => s.error);
  const dependentsLoading = useDependentsStore((s) => s.isLoading);
  const household = useHouseholdStore((s) => s.household);
  const loadHousehold = useHouseholdStore((s) => s.load);
  const householdError = useHouseholdStore((s) => s.error);
  const householdLoading = useHouseholdStore((s) => s.isLoading);
  // Settings drives the Investments card-layout overlay (id order + hidden
  // flags). null === default flow; see applyCardLayout() for semantics.
  const settings = useSettingsStore((s) => s.settings);
  const loadSettings = useSettingsStore((s) => s.load);
  const settingsError = useSettingsStore((s) => s.error);
  const settingsLoading = useSettingsStore((s) => s.isLoading);
  const updateSettings = useSettingsStore((s) => s.update);
  // Tickers + fund holdings power the Concentration Health section below.
  // Loaded here so useConcentration() sees populated stores on first paint.
  const tickers = useTickersStore((s) => s.tickers);
  const loadTickers = useTickersStore((s) => s.load);
  const loadFundHoldings = useFundHoldingsStore((s) => s.load);
  const loadFundSectors = useFundSectorsStore((s) => s.load);

  const reload = useCallback(() => {
    loadAccounts();
    loadHoldings();
    loadSnapshots();
    loadContributions();
    loadDependents();
    loadHousehold();
    loadSettings();
    loadTickers();
    loadFundHoldings();
    loadFundSectors();
  }, [
    loadAccounts,
    loadHoldings,
    loadSnapshots,
    loadContributions,
    loadDependents,
    loadHousehold,
    loadSettings,
    loadTickers,
    loadFundHoldings,
    loadFundSectors,
  ]);
  // Errors from the core investment data stores (page-level only — does NOT
  // touch the concentration/donut data flow). Surfaced as a banner so a load
  // failure reads as recoverable, and the empty-state copy below is suppressed
  // when set.
  const storeErrors = [
    accountsError,
    holdingsError,
    snapshotsError,
    contributionsError,
    dependentsError,
    householdError,
    settingsError,
  ];
  const hasStoreError = storeErrors.some((e) => e != null);

  // W10 T1: never flash "No investment holdings yet" while loads are in flight.
  const gate = useLoadGate(
    [accountsLoading, holdingsLoading, snapshotsLoading, contributionsLoading, dependentsLoading, householdLoading, settingsLoading],
    storeErrors,
    reload,
  );

  // Filter accounts by the household / p1 / p2 / joint dropdown. Holdings,
  // snapshots, and contributions all scope to "visible accounts" — they
  // have no person field of their own, only an accountId, so ownership
  // flows down from the account.
  const visibleAccounts = useMemo(
    () => filterByOwnerPersonId(accounts, filter, persons),
    [accounts, filter, persons],
  );
  const visibleAccountIds = useMemo(
    () => new Set(visibleAccounts.map((a) => a.id).filter((id): id is number => id != null)),
    [visibleAccounts],
  );
  const visibleHoldings = useMemo(
    () => (filter === 'household' ? holdings : holdings.filter((h) => visibleAccountIds.has(h.accountId))),
    [holdings, filter, visibleAccountIds],
  );

  // Unclassified-tickers banner inputs. A ticker counts as unclassified when
  // it has no row in the `tickers` store, or its row is the enrichment-
  // failure stub (name === null AND assetClass === 'OTHER', the exact shape
  // ticker-enrichment writes when Yahoo errors) — only those states mean the
  // donut groupings can't trust the asset_class column. name === null alone
  // is NOT a failure: equities/crypto enrich successfully with a null name
  // by construction (Yahoo's Morningstar category is null for quoteType
  // EQUITY), so flagging on name alone branded every non-seeded stock
  // "couldn't be auto-classified" forever (W19).
  // Building a Map once keeps the per-holding lookup O(1) across re-renders.
  const tickerByName = useMemo(
    () => new Map(tickers.map((t) => [t.ticker, t])),
    [tickers],
  );

  // Positions table price rows (D-PT2). The `snapshots` dep is the refeed
  // signal — the refresh's snapshot branch reloads that store right after
  // currentPrice wrote fresh price_cache rows; lastRefreshAt covers the
  // manual FreshnessBadge path when no snapshot row changed. (The 52-week
  // fields refeed separately via the tickers-store reload — D-PT14.)
  // null = SELECT not yet resolved (m3): buildPositions marks the result
  // unresolved so the as-of caption (CP-3/CP-8) is withheld — the initial-[]
  // version flashed "No cached prices yet" falsely for one frame.
  const [priceRows, setPriceRows] = useState<PriceCacheRow[] | null>(null);
  const visibleTickerKey = useMemo(
    () => Array.from(new Set(visibleHoldings.map((h) => h.ticker))).sort().join(','),
    [visibleHoldings],
  );
  const lastRefreshAt = settings?.lastRefreshAt ?? null;
  useEffect(() => {
    void lastRefreshAt; // refeed keys — values unused in the body by design
    void snapshots;
    const tickers = visibleTickerKey === '' ? [] : visibleTickerKey.split(',');
    if (tickers.length === 0) {
      setPriceRows([]);
      return;
    }
    let cancelled = false;
    loadPriceRows(tickers)
      .then((rows) => {
        if (!cancelled) setPriceRows(rows);
      })
      .catch(() => {
        if (!cancelled) setPriceRows([]);
      });
    return () => {
      cancelled = true;
    };
  }, [visibleTickerKey, lastRefreshAt, snapshots]);

  // Ticker display facts for the builder (name + fetched 52-week range +
  // day-change facts, Wave B 0055).
  const tickerInfo = useMemo(
    () =>
      new Map(
        [...tickerByName].map(([t, row]) => [
          t,
          {
            name: row.name,
            fiftyTwoWeekLow: row.fiftyTwoWeekLow,
            fiftyTwoWeekHigh: row.fiftyTwoWeekHigh,
            regularMarketChange: row.regularMarketChange,
            regularMarketPreviousClose: row.regularMarketPreviousClose,
          },
        ]),
      ),
    [tickerByName],
  );
  const positions = useMemo(
    () => buildPositions(visibleAccounts, visibleHoldings, tickerInfo, priceRows),
    [visibleAccounts, visibleHoldings, tickerInfo, priceRows],
  );
  // Wave A D7: the banner input is deliberately HOUSEHOLD-wide (all holdings,
  // not the view-visible slice) — it protects exactly what the protected
  // household-wide donuts (Per-company/Sector) consume, so a hidden person's
  // unclassified ticker must still surface in every view.
  const unclassifiedTickers = useMemo(() => {
    const set = new Set<string>();
    for (const h of holdings) {
      const row = tickerByName.get(h.ticker);
      if (!row || (row.name === null && row.assetClass === 'OTHER')) set.add(h.ticker);
    }
    return [...set].sort();
  }, [holdings, tickerByName]);

  // CSV export. accountId resolves to the account name via accountById; a
  // null id, or one with no matching account, becomes ''. targetAllocationPct
  // is the stored 0..1 fraction and is exported raw (no ×100) — hence the
  // header 'target allocation' rather than 'target allocation %'. The rows
  // are the full `holdings` array; the export stays household-complete BY
  // RULING (Wave A D5) — a person-view session must never produce a
  // silently-partial backup. The owner column (D5) makes each row
  // self-describing ('Joint' for null-owner accounts), mirroring
  // EquityGrants' owner column.
  const accountById = useMemo(
    () => new Map(accounts.filter((a) => a.id != null).map((a) => [a.id as number, a.name])),
    [accounts],
  );
  const personNameById = useMemo(
    () => new Map(persons.filter((p) => p.id != null).map((p) => [p.id as number, p.name])),
    [persons],
  );
  const ownerByAccountId = useMemo(
    () =>
      new Map(
        accounts
          .filter((a) => a.id != null)
          .map((a) => [
            a.id as number,
            a.ownerPersonId == null ? null : (personNameById.get(a.ownerPersonId) ?? ''),
          ]),
      ),
    [accounts, personNameById],
  );
  const csvColumns = useMemo<CsvColumn<Holding>[]>(
    () => [
      {
        header: 'account',
        value: (h) => accountById.get(h.accountId) ?? '',
      },
      {
        header: 'owner',
        value: (h) => {
          const owner = ownerByAccountId.get(h.accountId);
          return owner === null ? 'Joint' : owner ?? '';
        },
      },
      { header: 'ticker', value: (h) => h.ticker },
      { header: 'share count', value: (h) => h.shareCount },
      { header: 'cost basis', value: (h) => h.costBasis },
      { header: 'target allocation', value: (h) => h.targetAllocationPct },
    ],
    [accountById, ownerByAccountId],
  );

  const visibleSnapshots = useMemo(
    () => (filter === 'household' ? snapshots : snapshots.filter((s) => visibleAccountIds.has(s.accountId))),
    [snapshots, filter, visibleAccountIds],
  );
  const visibleContributions = useMemo(
    () => (filter === 'household' ? contributions : contributions.filter((c) => visibleAccountIds.has(c.accountId))),
    [contributions, filter, visibleAccountIds],
  );

  // Growth-card universe == the AssetValueChart 'investments' surface's
  // universe (round-2 A2): every view-visible account that isn't excluded
  // from net worth — deliberately NOT narrowed to investment account types
  // (the chart's parity tests pin cash/savings inclusion), so the two
  // stacked cards can never disagree. The chart's extra "has ≥1 snapshot"
  // eligibility clause is a summing no-op here (sumLatestOnOrBefore yields
  // nothing for snapshot-less accounts). The chart's transient "Included"
  // picker deliberately does NOT drive this card: the picker is an
  // exploratory focus tool; this card describes the surface's full eligible
  // set, matching the chart's "Total investments" header.
  const growthAccountIds = useMemo(
    () => includedAccountIds(visibleAccounts),
    [visibleAccounts],
  );

  // Growth across the five horizons (1d…1y). sumLatestOnOrBefore reads the
  // full snapshots array and scopes to the chart universe via the id set;
  // forward-only history means most horizons resolve to null today and the
  // card shows "Not enough history yet" for them — that's expected.
  // Live LOCAL day (Wave 11 T9): every clock-derived memo on this page keys
  // on it, re-deriving at the midnight/month flip.
  const todayISO = useLocalToday();
  const investmentsGrowth = useMemo(
    () =>
      computeHorizonGrowth(
        (iso) => sumLatestOnOrBefore(snapshots, iso, growthAccountIds),
        // The local day's UTC-noon bridge (v1.7.0 R4 smoke): the helper reads
        // UTC accessors; a local-midnight Date is the previous UTC day east of UTC.
        utcNoonOf(todayISO),
      ),
    [snapshots, growthAccountIds, todayISO],
  );

  // Concentration health is intentionally household-wide regardless of the
  // person filter — concentration semantics ("is one ticker too big a share
  // of *the portfolio*?") don't change when you focus on one owner. Keeping
  // the card hook unconditional keeps the section stable across filter flips.
  const concentration = useConcentration();

  const [assetClassByTicker, setAssetClassByTicker] = useState<Map<string, AssetClass>>(
    () => new Map(),
  );

  // "Investable only" toggle for the Portfolio-by-account card. When ON it
  // drops cash-like accounts (CASH/SAVINGS) from the rows, the composition
  // bar, AND the % denominator. Default OFF so % sums to 100% across
  // everything held. Persisted in localStorage (a single boolean — simpler
  // than the donut pickers' hidden-set shape) so the choice survives reloads;
  // the lazy initializer reads it once and guards against unavailable storage.
  const [investableOnly, setInvestableOnly] = useState<boolean>(() => {
    try {
      return localStorage.getItem(prefKey(INVESTABLE_ONLY_KEY)) === '1';
    } catch {
      return false;
    }
  });
  // useCallback with [] — setInvestableOnly is a stable setState and
  // INVESTABLE_ONLY_KEY is module-scope. Without this, the fresh function
  // identity sat in the cardRegistry memo's dep array and recomputed the
  // entire 480-line registry on every render (round-2 C1). The other 24
  // registry deps were audited stable — see the wave-6 plan, Task 11.
  const handleToggleInvestableOnly = useCallback((next: boolean) => {
    setInvestableOnly(next);
    try {
      if (next) localStorage.setItem(prefKey(INVESTABLE_ONLY_KEY), '1');
      else localStorage.removeItem(prefKey(INVESTABLE_ONLY_KEY));
    } catch {
      // Private-mode / disabled storage: keep the in-memory toggle working.
    }
  }, []);

  // One-shot sector backfill on first mount when the user holds funds but
  // the fund_sectors table is empty. Covers existing users whose
  // last_refresh_at is recent (so the launch refresh in init.ts is gated off)
  // but whose fund_sectors never got populated because migration 0021 landed
  // *after* their last sync. Runs in the background — Yahoo unreachable is
  // logged and swallowed, identical posture to runMarketDataRefresh.
  const fundSectors = useFundSectorsStore((s) => s.fundSectors);
  const fundHoldings = useFundHoldingsStore((s) => s.fundHoldings);
  const [didAutoBackfill, setDidAutoBackfill] = useState(false);

  useEffect(() => {
    if (didAutoBackfill) return;
    // Wait until both stores have loaded at least once. We can't tell "loaded
    // and empty" from "still loading" without a load flag, so we use
    // fundHoldings as a proxy: if the user holds funds the launch refresh
    // populated fundHoldings, and an empty fund_sectors next to a non-empty
    // fund_holdings is exactly the regression we're patching here.
    if (fundHoldings.length === 0) return;
    if (fundSectors.length > 0) return;
    setDidAutoBackfill(true);
    void (async () => {
      try {
        const db = getDatabase();
        await syncStaleFunds({
          yahoo: new YahooClient(),
          fundHoldings: new FundHoldingsRepo(db),
          fundSectors: new FundSectorsRepo(db),
          tickers: new TickersRepo(db),
          holdings: new HoldingsRepo(db),
        });
        await loadFundSectors();
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[investments] auto sector backfill failed:', err);
      }
    })();
  }, [fundHoldings, fundSectors, didAutoBackfill, loadFundSectors]);

  // Look up asset classes whenever the set of tickers changes. The tickers
  // table starts empty in Phase 2; this lookup gracefully resolves to an
  // empty map and every holding falls back to AssetClass.OTHER.
  // Wave A: keyed on ALL holdings (not the view-visible slice) so the
  // household-level class-targets gate below classifies hidden holdings
  // correctly; the map is ticker-keyed, so extra entries are harmless to
  // every view-scoped lookup.
  useEffect(() => {
    const tickers = Array.from(new Set(holdings.map((h) => h.ticker))).sort();
    if (tickers.length === 0) {
      setAssetClassByTicker(new Map());
      return;
    }
    let cancelled = false;
    loadTickerAssetClasses(tickers).then((map) => {
      if (!cancelled) setAssetClassByTicker(map);
    }).catch(() => {
      if (!cancelled) setAssetClassByTicker(new Map());
    });
    return () => {
      cancelled = true;
    };
  }, [holdings]);

  const latestPerAccount = useMemo(
    () => latestSnapshotPerAccount(visibleSnapshots),
    [visibleSnapshots],
  );

  const valuations = useMemo(
    () => valueHoldings(visibleAccounts, visibleHoldings, latestPerAccount, assetClassByTicker),
    [visibleAccounts, visibleHoldings, latestPerAccount, assetClassByTicker],
  );

  const allocation = useMemo(
    () => aggregateByAssetClass(valuations),
    [valuations],
  );

  // Distinct asset classes the HOUSEHOLD actually holds — drives the
  // AssetClassTargetsForm (only show classes with at least one held position)
  // and gates the 'class-targets' card's `applicable`. Wave A D2: the form
  // edits HOUSEHOLD-level targets, so its class universe must not shrink (or
  // vanish) under a person view — under `filter === 'household'` everything
  // short-circuits to the existing objects (zero extra work).
  const latestPerAccountAll = useMemo(
    () => (filter === 'household' ? null : latestSnapshotPerAccount(snapshots)),
    [filter, snapshots],
  );
  const householdValuations = useMemo(
    () =>
      filter === 'household' || latestPerAccountAll === null
        ? valuations
        : valueHoldings(accounts, holdings, latestPerAccountAll, assetClassByTicker),
    [filter, valuations, accounts, holdings, latestPerAccountAll, assetClassByTicker],
  );
  const heldClasses = useMemo(() => {
    const set = new Set<AssetClass>();
    for (const v of householdValuations) set.add(v.assetClass);
    return [...set];
  }, [householdValuations]);

  // Asset-allocation donut entity picker. Keys are the asset-class display
  // labels (already unique by definition); persisted under
  // `donut.assetAllocation.hidden`. The picker renders in the card header
  // via DonutChartCard's headerRight slot (Wave 3) — the old
  // absolute-positioned overlay workaround is retired.
  const allocationPickerItems = useMemo<DonutEntityPickerItem[]>(
    () =>
      allocation.map((s) => ({
        key: s.name,
        label: s.name,
        // Same resolved color the slice carries (aggregateByAssetClass) so the
        // picker swatch == wedge == legend swatch through any hide/reindex.
        color: s.color,
      })),
    [allocation],
  );
  const allocationKeys = useMemo(
    () => allocationPickerItems.map((i) => i.key),
    [allocationPickerItems],
  );
  const allocationSelected = useDonutSelected(
    'donut.assetAllocation.hidden',
    allocationKeys,
  );
  const filteredAllocation = useMemo(
    () => allocation.filter((s) => allocationSelected.has(s.name)),
    [allocation, allocationSelected],
  );
  // Full-universe denominator (hidden classes included) so hiding a class
  // never re-normalizes the shares that remain.
  const allocationTotal = useMemo(
    () => allocation.reduce((s, x) => s + x.value, 0),
    [allocation],
  );

  // Class drift is household-level (I10), consuming the household class
  // targets from settings. (The old within-class holding drift table was
  // replaced by the Positions section — D-P1; `positions` is built above.)
  const classRows = useMemo(
    () => classTargetVsActual(valuations, settings?.assetClassTargetAllocations ?? null),
    [valuations, settings?.assetClassTargetAllocations],
  );

  const currentMonth = todayISO.slice(0, 7);

  // 12-month window for the stacked-by-bucket contributions chart, the sole
  // contributions chart on the page. The stack height reads as the monthly
  // total, so a separate single-series totals chart isn't needed.
  const contribRange = useMemo(() => {
    const [y, m] = currentMonth.split('-').map(Number);
    const from = new Date(Date.UTC(y - 1, m - 1, 1));
    return { from: from.toISOString().slice(0, 7), to: currentMonth };
  }, [currentMonth]);

  // 529 section derivations. We keep these out of the JSX body so the
  // section can short-circuit when there are no 529 accounts without
  // wasting work on the typical case (most households have none). 529s
  // belonging to filtered-out persons disappear automatically because
  // visibleAccounts already honours the view filter.
  const plans529 = useMemo(
    () => visibleAccounts.filter((a) => a.type === AccountType.ACCOUNT_529),
    [visibleAccounts],
  );

  const dependentById = useMemo<Map<number, Dependent>>(
    () => new Map(dependents.filter((d) => d.id != null).map((d) => [d.id!, d])),
    [dependents],
  );

  // Latest snapshot per account by snapshotDate. We need the full snapshot
  // (not just totalValue, like latestPerAccount above) so the 529 card can
  // surface the snapshot date if we ever want to. Today only the value is
  // displayed but keeping the row makes future tweaks cheap.
  const latestSnapByAccount = useMemo(() => {
    const map = new Map<number, AccountSnapshot>();
    for (const s of visibleSnapshots) {
      const prev = map.get(s.accountId);
      if (!prev || s.snapshotDate > prev.snapshotDate) map.set(s.accountId, s);
    }
    return map;
  }, [visibleSnapshots]);

  const today529 = useMemo(() => dateFromLocalISO(todayISO), [todayISO]);
  const moderateRate = useMemo(() => pickModerateRate(household), [household]);

  // Top-level card registry. Each `render` returns the same JSX the page used
  // to render inline — the registry is a 1:1 move so default behavior (layout
  // null) is byte-identical to the prior inline order. The 529 card uses its
  // existing has-529 guard as `applicable`; the rest render unconditionally
  // today (drift / contributions / by-account always render with their own
  // empty-state messages when there's nothing to show), so they're always
  // applicable. Layout overlay is applied via applyCardLayout below.
  // Portfolio-by-account breakdown — % of portfolio, current value, change
  // vs last month per account. Built off the *visible* account + snapshot
  // sets the rest of the page uses, so the view filter (household /
  // p1 / p2 / joint) flows through; the helper applies the
  // excludedFromNetWorth and investable-only rules itself. `new Date()` is the
  // injected "now" — the helper is otherwise pure/deterministic.
  const accountBreakdown = useMemo(
    () =>
      // UTC-noon bridge, as above (v1.7.0 R4 smoke).
      computeAccountBreakdown(visibleAccounts, visibleSnapshots, utcNoonOf(todayISO), {
        investableOnly,
      }),
    [visibleAccounts, visibleSnapshots, investableOnly, todayISO],
  );

  // Per-account swatch/segment colors for the breakdown card. Resolved here
  // (not in the presentational card) so each account's accent_color override
  // wins, falling back to the deterministic palette-by-id default.
  const breakdownColors = useMemo(() => {
    const map = new Map<number, string>();
    for (const a of visibleAccounts) {
      if (a.id != null) map.set(a.id, colorForAccount(a.id, a.accentColor));
    }
    return map;
  }, [visibleAccounts]);

  // Latest snapshot date across the *visible* accounts — the "as of" line on
  // the breakdown card. Snapshot dates are ISO YYYY-MM-DD so a lexical max is
  // chronological. Null when there are no snapshots yet.
  const breakdownAsOf = useMemo(() => {
    let max: string | null = null;
    for (const s of visibleSnapshots) {
      if (max === null || s.snapshotDate > max) max = s.snapshotDate;
    }
    return max;
  }, [visibleSnapshots]);

  // Default order only — customized users keep their saved order
  // (applyCardLayout orders by saved index and appends unknown ids). The
  // donut trio (allocation, per-company, sector) stays adjacent as one 3-up
  // compact row with Concentration Health directly beneath its inputs;
  // class-targets sits next to drift, which consumes the targets.
  const cardRegistry: InvestmentsCardEntry[] = useMemo(
    () => [
      // W14: the 'time-series' hero card is RETIRED — the investments balance
      // chart now lives on Net Worth as its "Investment accounts" hero tab
      // (/net-worth?chart=investments; header link below). Saved
      // investments_card_layout rows still naming 'time-series' are ignored
      // by applyCardLayout (unknown-saved-id tolerance, pinned in
      // tests/lib/investments-card-layout.test.ts).
      {
        id: 'growth',
        label: 'Investments growth',
        size: 'wide',
        applicable: true,
        render: () => (
          /*
           * Investments growth card. Horizon chips (1D…1Y) select the
           * period; fed from the chart-universe as-of sums above so this
           * card and the chart header can't disagree (round-2 A2). Sits
           * above the donut grid so the headline number reads first.
           */
          <GrowthCard
            // Review fix: the digits re-scope with the view — the title
            // names the scope, same treatment as NetWorth's GrowthCard.
            title={`Investments growth${filter === 'household' ? '' : filter === 'joint' ? ' · Joint' : ` · ${personName}`}`}
            horizons={investmentsGrowth}
          />
        ),
      },
      {
        id: 'allocation',
        label: 'Asset allocation',
        size: 'compact',
        applicable: true,
        render: () => (
          <AllocationCard
            allocation={allocation}
            filteredAllocation={filteredAllocation}
            allocationTotal={allocationTotal}
            pickerItems={allocationPickerItems}
          />
        ),
      },
      {
        id: 'per-company',
        label: 'Per-company exposure',
        size: 'compact',
        applicable: true,
        render: () => <PerTickerDonut />,
      },
      {
        id: 'sector',
        label: 'Sector exposure',
        size: 'compact',
        applicable: true,
        render: () => <SectorDonut />,
      },
      {
        id: 'concentration',
        label: 'Concentration Health',
        size: 'wide',
        applicable: true,
        render: () => <ConcentrationHealthCard report={concentration} />,
      },
      {
        id: 'class-targets',
        label: 'Asset-class targets',
        // Wide (round-2 D1): as the only compact card between two wide
        // neighbors it rendered as a one-third-width orphan row. The id is
        // UNCHANGED so saved investments_card_layout rows keep applying.
        size: 'wide',
        applicable: heldClasses.length > 0,
        render: () => (
          <AssetClassTargetsForm
            heldClasses={heldClasses}
            initial={settings?.assetClassTargetAllocations ?? null}
            onSave={async (targets: AssetClassTarget[]) => {
              await updateSettings({ assetClassTargetAllocations: targets });
            }}
          />
        ),
      },
      {
        id: 'drift',
        label: 'Allocation & positions',
        size: 'wide',
        applicable: true,
        render: () => (
          <DriftCard
            classRows={classRows}
            positions={positions}
            // Wave A C16: targets are household settings; Actual follows the view.
            scopeCaption={isFiltered
              ? filter === 'joint'
                ? 'Targets are household-level; Actual is joint holdings only.'
                : `Targets are household-level; Actual is ${personName}'s holdings only.`
              : undefined}
          />
        ),
      },
      {
        id: 'contributions',
        label: 'Contributions by bucket',
        size: 'wide',
        applicable: true,
        render: () => (
          <ContributionsByBucketChart
            accounts={visibleAccounts}
            contributions={visibleContributions}
            fromYyyymm={contribRange.from}
            toYyyymm={contribRange.to}
            // Wave A C17 (D8): contributions keep account-owner scoping —
            // declare the semantics instead of leaving them implicit.
            scopeCaption={isFiltered
              ? filter === 'joint'
                ? 'Contributions into joint accounts only.'
                : `Contributions into ${personName}'s accounts — joint accounts not included.`
              : undefined}
            emptyMessage={isFiltered && contributions.length > 0
              ? `No contributions in ${filter === 'joint' ? 'joint' : `${personName}'s`} accounts in this window — switch to Household to see all.`
              : undefined}
          />
        ),
      },
      {
        id: 'by-account',
        label: 'Portfolio by account',
        size: 'wide',
        applicable: true,
        // Portfolio-by-account breakdown — replaces the old flat "Accounts"
        // list. Shows each account's share of the portfolio (100%-stacked bar
        // + per-row %), current value, and change vs last month, plus a
        // header total. The "View holdings" link from the old card is
        // preserved via viewHoldingsTo. All math comes from
        // computeAccountBreakdown above; this is presentation only.
        render: () => (
          <AccountBreakdownCard
            rows={accountBreakdown.rows}
            total={accountBreakdown.total}
            colorByAccountId={breakdownColors}
            investableOnly={investableOnly}
            onToggleInvestableOnly={handleToggleInvestableOnly}
            asOfDate={breakdownAsOf}
            // Review fix (D9): a same-page link must not drop the ?view=.
            viewHoldingsTo={withViewSearch('/investments?manage=holdings', location.search)}
            // Wave A: a view-emptied list is not "no accounts yet".
            emptyMessage={isFiltered && accounts.length > 0
              ? `No accounts in ${filter === 'joint' ? 'the joint view' : `${personName}'s name`} — switch to Household to see all.`
              : undefined}
          />
        ),
      },
      {
        id: 'plans-529',
        label: '529 Plans',
        size: 'wide',
        applicable: plans529.length > 0,
        render: () => (
          <Plans529Card
            plans={plans529}
            dependentById={dependentById}
            latestSnapByAccount={latestSnapByAccount}
            contributions={visibleContributions}
            today={today529}
            moderateRate={moderateRate}
          />
        ),
      },
    ],
    [
      // Wave A scope declarations (C16/C17 + view-aware empties)
      isFiltered,
      filter,
      personName,
      accounts,
      contributions,
      // Review fix: the View-holdings link preserves ?view=
      location.search,
      // contributions (time-series reads stores itself now)
      visibleAccounts,
      // growth
      investmentsGrowth,
      // allocation
      allocation,
      allocationPickerItems,
      filteredAllocation,
      allocationTotal,
      // class-targets
      heldClasses,
      settings?.assetClassTargetAllocations,
      updateSettings,
      // drift card (class table + Positions section)
      classRows,
      positions,
      // concentration
      concentration,
      // contributions
      visibleContributions,
      contribRange.from,
      contribRange.to,
      // by-account (AccountBreakdownCard wiring)
      accountBreakdown,
      breakdownColors,
      breakdownAsOf,
      investableOnly,
      handleToggleInvestableOnly,
      // plans-529 (also drives `applicable`)
      plans529,
      dependentById,
      latestSnapByAccount,
      today529,
      moderateRate,
    ],
  );

  const cardLayout = settings?.investmentsCardLayout ?? null;
  const visibleCards = useMemo(
    () => applyCardLayout(cardRegistry, cardLayout),
    [cardRegistry, cardLayout],
  );

  // Deep links like /investments#concentration (ConcentrationCard's "See
  // full breakdown") scroll to the target card once cards have rendered.
  // A hidden card (customized layout) simply no-ops — the user's layout wins.
  const { hash } = location;
  useEffect(() => {
    if (!hash) return;
    document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash, visibleCards]);

  // Edit mode needs to render every applicable card (including hidden ones,
  // so the user can re-show them) in stored order. applyCardLayout drops
  // hidden cards, so we derive a parallel list here that keeps them in.
  const applicableCards = useMemo(
    () => cardRegistry.filter((c) => c.applicable),
    [cardRegistry],
  );

  const orderedForEdit = useMemo(() => {
    const layout = settings?.investmentsCardLayout ?? null;
    if (!layout) return applicableCards;
    const idx = new Map(layout.map((e, i) => [e.id, i]));
    const known = applicableCards.filter((c) => idx.has(c.id));
    const unknown = applicableCards.filter((c) => !idx.has(c.id));
    known.sort((a, b) => (idx.get(a.id) ?? 0) - (idx.get(b.id) ?? 0));
    return [...known, ...unknown];
  }, [applicableCards, settings?.investmentsCardLayout]);

  const hiddenSet = useMemo(
    () =>
      new Set(
        (settings?.investmentsCardLayout ?? [])
          .filter((e) => e.hidden)
          .map((e) => e.id),
      ),
    [settings?.investmentsCardLayout],
  );

  // Single source of layout-mutation truth — mirrors SidebarSection.writeLayout.
  // Build a fresh overlay from the current applicable order + hidden set, then
  // hand a `mutate` callback a chance to flip `hidden` or swap entries.
  const writeCardLayout = (mutate: (entries: CardLayoutEntry[]) => CardLayoutEntry[]) => {
    const flat: CardLayoutEntry[] = orderedForEdit.map((c) => ({
      id: c.id,
      hidden: hiddenSet.has(c.id),
    }));
    void updateSettings({ investmentsCardLayout: mutate(flat) });
  };

  const toggleCardHidden = (id: string) =>
    writeCardLayout((entries) =>
      entries.map((e) => (e.id === id ? { ...e, hidden: !e.hidden } : e)),
    );

  const moveCard = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= orderedForEdit.length) return;
    writeCardLayout((entries) => {
      const next = [...entries];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const hasAnyHolding = visibleHoldings.length > 0;
  const hasAnySnapshot = visibleSnapshots.length > 0;
  // Wave A D6 two-tier gate: onboarding copy fires only when the HOUSEHOLD
  // (unfiltered stores) is empty; a view that hid everything gets the
  // count-aware tier-2 state instead.
  const household529Count = accounts.filter((a) => a.type === AccountType.ACCOUNT_529).length;
  const hasAnyHouseholdData =
    holdings.length > 0 || snapshots.length > 0 || household529Count > 0;
  const accountPartition = partitionHidden(accounts, visibleAccounts, (a) => a.ownerPersonId);

  // A user with a 529-only setup (no holdings, no snapshots elsewhere) still
  // wants to see their 529 card, so the empty state only fires when there
  // are also no 529 plans to surface.
  if (!gate.settled) {
    return (
      <PageContainer className="space-y-6">
        <PageLoadingSpinner />
      </PageContainer>
    );
  }

  // Wave A D6 tier 2: the household HAS investment data, the view hid all of
  // it. Counts + View household; the Manage region stays reachable (edit
  // surfaces are view-independent).
  if (
    hasAnyHouseholdData &&
    !hasAnyHolding && !hasAnySnapshot && plans529.length === 0
  ) {
    return (
      <PageContainer className="space-y-6">
        <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
        <div>
          <h1 className="text-2xl font-semibold mb-1">Investments</h1>
          <p className="text-sm text-muted-foreground">
            Asset allocation, <TermTooltip term="DRIFT">drift</TermTooltip> from your targets, and contribution trends.
          </p>
        </div>
        <FilteredEmptyState noun="investment accounts" partition={accountPartition} />
        <ManageSurface />
      </PageContainer>
    );
  }

  if (!hasAnyHolding && !hasAnySnapshot && plans529.length === 0) {
    return (
      <PageContainer className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold mb-1">Investments</h1>
          <p className="text-sm text-muted-foreground">
            Asset allocation, <TermTooltip term="DRIFT">drift</TermTooltip> from your targets, and contribution trends.
          </p>
        </div>
        {/*
         * Distinguish "empty because new" from "empty because the load failed":
         * a consumed-store error shows the recoverable banner; otherwise the
         * normalized EmptyState. W14: the CTA stays ON this page — accounts
         * are managed in the Manage region below, so the button just selects
         * its Accounts panel (?manage=accounts) and lets it scroll into view.
         */}
        {hasStoreError ? (
          <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
        ) : (
          <EmptyState
            icon={PieChart}
            title="No investment holdings yet"
            description="Set up accounts and holdings below to see your asset allocation and drift."
          >
            <Button onClick={() => openManage('accounts')}>Add an account</Button>
          </EmptyState>
        )}

        {/* The Manage region stays reachable on the empty page — it IS the
            way out of the empty state. */}
        <ManageSurface />
      </PageContainer>
    );
  }

  return (
    <PageContainer className="space-y-6">
      <StoreErrorBanner errors={gate.errors} onRetry={gate.retry} />
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 mb-1 flex-wrap">
            <h1 className="text-2xl font-semibold">Investments</h1>
            <FreshnessBadge size="sm" />
            {/* Fund-data debug plumbing lives in this popover (1:1 move
                from the old inline header buttons). */}
            <DataHealthPopover />
          </div>
          <p className="text-sm text-muted-foreground">
            Allocation across asset classes,{' '}
            <TermTooltip term="DRIFT">drift</TermTooltip> from your targets, and contribution trends.
          </p>
          {/* Wave A C2: nonempty filtered views declare what the filter hid. */}
          <ScopeCaption noun="accounts" partition={accountPartition} />
        </div>
        <div className="flex items-center gap-2">
          {/* W14: the balance-history hero moved to Net Worth's
              "Investment accounts" tab — link there from its old home. */}
          <Link
            to="/net-worth?chart=investments"
            className="text-sm underline text-muted-foreground hover:text-foreground"
          >
            Balance history → Net Worth
          </Link>
          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
          >
            {editMode ? 'Done' : 'Customize'}
          </button>
          <ExportCsvButton baseName="holdings" columns={csvColumns} rows={holdings} householdScopeNote />
        </div>
      </div>

      {/*
       * Unclassified-tickers banner. Surfaces when at least one held ticker
       * is missing from the tickers store (or has name === null) so the user
       * knows the donuts may bucket those positions as OTHER. Uses the same
       * warning-soft palette as DisclosureBanner — the closest existing
       * pattern in the codebase. We deliberately list every ticker rather
       * than truncating: the typical missing-ticker case is one or two
       * single stocks, and silently hiding the rest would obscure the fix.
       * Pre-customization this banner sat between the growth card and the
       * donut grid; it now sits above the customizable card flow so card
       * reordering never strands it next to an unrelated card.
       */}
      {unclassifiedTickers.length > 0 && (
        <div
          className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-foreground"
          role="note"
          data-testid="unclassified-tickers-banner"
        >
          {unclassifiedTickers.length} holding{unclassifiedTickers.length === 1 ? '' : 's'} couldn't be auto-classified:{' '}
          <span className="font-mono">{unclassifiedTickers.join(', ')}</span>. Set their asset class manually in{' '}
          <button
            type="button"
            className="underline hover:no-underline"
            onClick={() => openManage('tickers')}
          >
            Manage → Tickers
          </button>{' '}
          below.
        </div>
      )}

      {editMode ? (
        <div className="space-y-4">
          {orderedForEdit.map((card, i) => (
            <CardEditFrame
              key={card.id}
              label={card.label}
              hidden={hiddenSet.has(card.id)}
              canMoveUp={i > 0}
              canMoveDown={i < orderedForEdit.length - 1}
              onToggleHidden={() => toggleCardHidden(card.id)}
              onMoveUp={() => moveCard(i, -1)}
              onMoveDown={() => moveCard(i, 1)}
            >
              {card.render()}
            </CardEditFrame>
          ))}
        </div>
      ) : visibleCards.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            All cards hidden — click Customize to bring some back.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">{renderCardFlow(visibleCards)}</div>
      )}

      {/* W14 "one place per thing": accounts/holdings/contributions/tickers
          CRUD lives HERE, below the analysis cards. Deliberately outside the
          customizable card registry — managing data isn't a hideable widget. */}
      <ManageSurface />
    </PageContainer>
  );
}

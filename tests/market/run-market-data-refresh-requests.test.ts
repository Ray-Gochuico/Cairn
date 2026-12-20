import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { runMigrations, loadAllMigrations } from '@/db/migrations';
import { AccountsRepo } from '@/domain/accounts';
import { HoldingsRepo } from '@/domain/holdings';
import { TickersRepo } from '@/domain/tickers';
import { AccountType } from '@/types/enums';
import type { AssetClass } from '@/types/schema';
import { partialWarning } from '@/components/settings/RefreshSection';
import { runMarketDataRefresh } from '@/market/run-market-data-refresh';
import { fetchMarketDataOnAdd } from '@/market/fetch-on-add';

type Network = 'answers' | 'slow' | 'silent' | 'offline' | 'refused';

const ANSWER_TIMEOUT_MS = 30_000;
const SLOW_MS = 1_000;

describe('v1.8.0 r19: what a refresh sends, with the plugin\'s own code and a made-up Rust side', () => {
  let db: SqliteAdapter;
  let network: (request: string) => Network;
  let sent: string[];
  let charts: Array<{ ticker: string; connectTimeout: number | undefined; cancel: () => void; read: boolean }>;
  let cancelled: string[];
  let unanswered: string[];
  let twiceAtOnce: string[];

  function answer<T>(request: string, value: T): T | Promise<T> {
    if (network(request) !== 'slow') return value;
    if (unanswered.includes(request)) twiceAtOnce.push(request);
    unanswered.push(request);
    return new Promise((resolve) => {
      setTimeout(() => {
        unanswered.splice(unanswered.indexOf(request), 1);
        resolve(value);
      }, SLOW_MS);
    });
  }

  function rustSide(cmd: string, payload: unknown): unknown {
    const args = payload as { ticker: string; modules: string[]; rid: number; clientConfig: { url: string; connectTimeout?: number } };
    if (cmd === 'yahoo_quote_summary') {
      const request = `${args.ticker} ${args.modules.join('+')}`;
      sent.push(request);
      switch (network(request)) {
        case 'silent':
          return new Promise((_, reject) => {
            setTimeout(() => reject('yahoo quoteSummary network error: operation timed out'), ANSWER_TIMEOUT_MS);
          });
        case 'offline':
          return Promise.reject('yahoo getcrumb network error: error trying to connect');
        case 'refused':
          return Promise.reject(`yahoo quoteSummary ${args.ticker} failed: 429 Too Many Requests`);
        default:
          return answer(request, JSON.stringify({
            quoteSummary: { result: [{ assetProfile: { sector: 'Utilities', industry: 'Regulated Electric' }, price: { quoteType: 'EQUITY' } }], error: null },
          }));
      }
    }
    if (cmd === 'plugin:http|fetch') {
      const ticker = args.clientConfig.url.split('/chart/')[1].split('?')[0];
      charts.push({ ticker, connectTimeout: args.clientConfig.connectTimeout, cancel: () => {}, read: false });
      return charts.length - 1;
    }
    const chart = charts[args.rid];
    if (cmd === 'plugin:http|fetch_send') {
      sent.push(`${chart.ticker} price`);
      const how = network(`${chart.ticker} price`);
      if (how === 'silent') return new Promise((_, reject) => { chart.cancel = () => reject('Request canceled'); });
      if (how === 'offline') return Promise.reject('error sending request for url');
      return answer(`${chart.ticker} price`, { status: how === 'refused' ? 429 : 200, statusText: '', url: '', headers: [], rid: args.rid });
    }
    if (cmd === 'plugin:http|fetch_cancel') {
      cancelled.push(chart.ticker);
      chart.cancel();
      return null;
    }
    if (cmd === 'plugin:http|fetch_read_body') {
      if (chart.read) return [1];
      chart.read = true;
      const body = { chart: { result: [{ meta: { regularMarketPrice: 100 }, indicators: { quote: [{ close: [100] }] } }], error: null } };
      return [...new TextEncoder().encode(JSON.stringify(body)), 0];
    }
    return null;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, await loadAllMigrations());
    network = () => 'answers';
    sent = [];
    charts = [];
    cancelled = [];
    unanswered = [];
    twiceAtOnce = [];
    mockIPC(rustSide);
  });

  afterEach(async () => {
    vi.useRealTimers();
    clearMocks();
    await db.close();
  });

  async function account(name: string, tickers: string[]): Promise<number> {
    const accountId = await new AccountsRepo(db).create({
      householdId: 1, ownerPersonId: null, beneficiaryDependentId: null, name, institution: null,
      type: AccountType.ACCOUNT_BROKERAGE, cryptoWalletAddress: null, autoFetchEnabled: false,
      excludedFromNetWorth: false, stateOfPlan: null, accentColor: null,
    });
    for (const ticker of tickers) await hold(accountId, ticker);
    return accountId;
  }

  async function hold(accountId: number, ticker: string): Promise<void> {
    await new HoldingsRepo(db).create({ accountId, ticker, shareCount: 10, targetAllocationPct: null, costBasis: null });
  }

  async function classify(ticker: string, name: string, assetClass: AssetClass, sector: string | null): Promise<void> {
    await new TickersRepo(db).upsert({
      ticker, name, assetClass, leverageFactor: 1, direction: 'LONG', userAdded: false, accentColor: null, sector, industry: sector,
    });
  }

  async function household(): Promise<void> {
    await classify('VTI', 'Large Blend', 'US_TOTAL_MARKET', null);
    await classify('BND', 'Intermediate Core Bond', 'US_BONDS', null);
    await classify('AAPL', 'Apple Inc', 'SINGLE_STOCK', 'Technology');
    await account('Brokerage', ['VTI', 'QNEW', 'AAPL']);
    await account('IRA', ['BND', 'QXYZ', 'VTI']);
  }

  const rowsOf = (tickers: string[]) =>
    db.select<{ ticker: string; name: string | null; asset_class: string; sector: string | null }>(
      `SELECT ticker, name, asset_class, sector FROM tickers WHERE ticker IN (${tickers.map(() => '?').join(',')}) ORDER BY ticker`,
      tickers,
    );
  const count = async (table: string) => (await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0].n;

  async function ends<T>(run: Promise<T>): Promise<{ seconds: number; result: T }> {
    const start = Date.now();
    let seconds = -1;
    void run.then(() => { seconds = (Date.now() - start) / 1000; });
    for (let i = 0; i < 600 && seconds < 0; i++) await vi.advanceTimersByTimeAsync(1_000);
    if (seconds < 0) throw new Error(`still refreshing after 10 minutes; sent ${JSON.stringify(sent)}`);
    return { seconds, result: await run };
  }

  describe('when Yahoo cannot be reached (C080)', () => {
    it('a network that never answers ends the refresh after 30 seconds, with one request sent by each of its three parts', async () => {
      await household();
      network = () => 'silent';
      const { seconds, result } = await ends(runMarketDataRefresh(db));

      expect([...sent].sort()).toEqual(['VTI price', 'VTI summaryDetail+price', 'VTI topHoldings']);
      expect(seconds).toBe(30);
      expect(charts.map((c) => c.connectTimeout)).toEqual([10_000]);
      expect(cancelled).toEqual(['VTI']);

      expect(result.snapshot).toMatchObject({ status: 'ok', result: { upserted: [], partial: [1, 2] } });
      expect(partialWarning(result)).toBe("Couldn't price VTI, QNEW, AAPL, BND, QXYZ — 2 accounts' totals were left unchanged.");
      expect(result.fundSync).toMatchObject({ status: 'ok', result: { refreshed: [], errors: [expect.stringMatching(/^VTI: /), expect.stringMatching(/^BND: /)] } });

      expect(await rowsOf(['QNEW', 'QXYZ'])).toEqual([
        { ticker: 'QNEW', name: null, asset_class: 'OTHER', sector: null },
        { ticker: 'QXYZ', name: null, asset_class: 'OTHER', sector: null },
      ]);
      expect(await count('price_cache')).toBe(0);
      expect(await count('account_snapshots')).toBe(0);
    });

    it('summaries without an answer do not keep the prices from being read', async () => {
      await household();
      network = (request) => (request.endsWith(' price') ? 'answers' : 'silent');
      const { seconds, result } = await ends(runMarketDataRefresh(db));

      expect(seconds).toBe(30);
      expect([...sent].sort()).toEqual([
        'AAPL price', 'BND price', 'QNEW price', 'QXYZ price', 'VTI price', 'VTI summaryDetail+price', 'VTI topHoldings',
      ]);
      expect(result.snapshot).toMatchObject({ status: 'ok', result: { upserted: [1, 2], partial: [], errors: [] } });
      expect(await db.select('SELECT account_id, total_value FROM account_snapshots ORDER BY account_id')).toEqual([
        { account_id: 1, total_value: 3000 },
        { account_id: 2, total_value: 3000 },
      ]);
      expect(await rowsOf(['QNEW', 'QXYZ'])).toEqual([
        { ticker: 'QNEW', name: null, asset_class: 'OTHER', sector: null },
        { ticker: 'QXYZ', name: null, asset_class: 'OTHER', sector: null },
      ]);
    });

    it('without a connection each part tries once, and every fund and price it left out is reported', async () => {
      await household();
      network = () => 'offline';
      const { result } = await ends(runMarketDataRefresh(db));
      expect([...sent].sort()).toEqual(['VTI price', 'VTI summaryDetail+price', 'VTI topHoldings']);
      expect(partialWarning(result)).toBe("Couldn't price VTI, QNEW, AAPL, BND, QXYZ — 2 accounts' totals were left unchanged.");
    });

    it('every held ticker out of reach gets an Other row it can be given a class in, only the first is asked, and the next refresh asks for both', async () => {
      await account('Brokerage', ['QNEW', 'QXYZ']);
      network = () => 'offline';
      await ends(runMarketDataRefresh(db));
      expect([...sent].sort()).toEqual(['QNEW assetProfile', 'QNEW fundProfile+price', 'QNEW price']);
      expect(await rowsOf(['QNEW', 'QXYZ'])).toEqual([
          { ticker: 'QNEW', name: null, asset_class: 'OTHER', sector: null },
          { ticker: 'QXYZ', name: null, asset_class: 'OTHER', sector: null },
        ]);

      network = () => 'answers';
      sent = [];
      await ends(runMarketDataRefresh(db));
      expect([...sent].sort()).toEqual([
        'QNEW assetProfile', 'QNEW fundProfile+price', 'QNEW price', 'QNEW summaryDetail+price',
        'QXYZ assetProfile', 'QXYZ fundProfile+price', 'QXYZ price', 'QXYZ summaryDetail+price',
      ]);
      expect(await rowsOf(['QNEW', 'QXYZ'])).toEqual([
        { ticker: 'QNEW', name: null, asset_class: 'SINGLE_STOCK', sector: 'Utilities' },
        { ticker: 'QXYZ', name: null, asset_class: 'SINGLE_STOCK', sector: 'Utilities' },
      ]);
    });

    it('a refusal is an answer: with every request refused, each one is still sent', async () => {
      await household();
      network = () => 'refused';
      const { result } = await ends(runMarketDataRefresh(db));
      expect([...sent].sort()).toEqual([
        'AAPL price', 'AAPL summaryDetail+price',
        'BND price', 'BND summaryDetail+price', 'BND topHoldings',
        'QNEW assetProfile', 'QNEW fundProfile+price', 'QNEW price', 'QNEW summaryDetail+price',
        'QXYZ assetProfile', 'QXYZ fundProfile+price', 'QXYZ price', 'QXYZ summaryDetail+price',
        'VTI price', 'VTI price', 'VTI summaryDetail+price', 'VTI topHoldings',
      ]);
      expect(partialWarning(result)).toBe("Couldn't price VTI, QNEW, AAPL, BND, QXYZ — 2 accounts' totals were left unchanged.");
      expect(await rowsOf(['QNEW', 'QXYZ'])).toEqual([
        { ticker: 'QNEW', name: null, asset_class: 'OTHER', sector: null },
        { ticker: 'QXYZ', name: null, asset_class: 'OTHER', sector: null },
      ]);
    });
  });

  describe('when one is asked for while another runs (C081)', () => {
    const FIRST_REFRESH = [
      'AAPL price', 'AAPL summaryDetail+price',
      'BND price', 'BND summaryDetail+price', 'BND topHoldings', 'BND topHoldings',
      'QNEW assetProfile', 'QNEW fundProfile+price', 'QNEW price', 'QNEW summaryDetail+price',
      'QXYZ assetProfile', 'QXYZ fundProfile+price', 'QXYZ price', 'QXYZ summaryDetail+price',
      'VTI price', 'VTI summaryDetail+price', 'VTI topHoldings', 'VTI topHoldings',
    ];
    const NEXT_REFRESH = [
      'AAPL summaryDetail+price', 'BND summaryDetail+price', 'BND topHoldings', 'BND topHoldings',
      'QNEW summaryDetail+price', 'QXYZ summaryDetail+price', 'VTI summaryDetail+price', 'VTI topHoldings', 'VTI topHoldings',
    ];

    it('it joins that one: every request is sent once and both get its result', async () => {
      await household();
      network = () => 'slow';
      const first = runMarketDataRefresh(db);
      await vi.advanceTimersByTimeAsync(2_500);
      const { result: [a, b] } = await ends(Promise.all([first, runMarketDataRefresh(db)]));

      expect([...sent].sort()).toEqual(FIRST_REFRESH);
      expect(twiceAtOnce).toEqual([]);
      expect(b).toBe(a);
      expect(a.snapshot).toMatchObject({ status: 'ok', result: { upserted: [1, 2], partial: [] } });
    });

    it('one that has ended is not answered from memory', async () => {
      await household();
      const { result: first } = await ends(runMarketDataRefresh(db));
      sent = [];
      const { result: second } = await ends(runMarketDataRefresh(db));
      expect([...sent].sort()).toEqual(NEXT_REFRESH);
      expect(second).not.toBe(first);
    });

    it('a holding added meanwhile is read by one more run after it, however many ask', async () => {
      const accountId = await account('Brokerage', ['QNEW']);
      network = () => 'slow';
      const first = runMarketDataRefresh(db);
      await vi.advanceTimersByTimeAsync(500);
      await hold(accountId, 'QXYZ');
      const asked = [1, 2, 3].map(() => runMarketDataRefresh(db, { afterCurrent: true }));
      const { result } = await ends(Promise.all([first, ...asked]));

      expect(sent.slice(0, 4).sort()).toEqual(['QNEW assetProfile', 'QNEW fundProfile+price', 'QNEW price', 'QNEW summaryDetail+price']);
      expect(sent.slice(4).sort()).toEqual([
        'QNEW summaryDetail+price', 'QXYZ assetProfile', 'QXYZ fundProfile+price', 'QXYZ price', 'QXYZ summaryDetail+price',
      ]);
      expect(twiceAtOnce).toEqual([]);
      expect(result[1]).not.toBe(result[0]);
      expect(result[2]).toBe(result[1]);
      expect(result[3]).toBe(result[1]);
      expect(await rowsOf(['QNEW', 'QXYZ'])).toHaveLength(2);
      expect(await db.select('SELECT total_value FROM account_snapshots')).toEqual([{ total_value: 2000 }]);
    });

    it('a holding added during that run gets one more', async () => {
      const accountId = await account('Brokerage', ['QNEW']);
      network = () => 'slow';
      const first = runMarketDataRefresh(db);
      const second = runMarketDataRefresh(db, { afterCurrent: true });
      await ends(first);
      await vi.advanceTimersByTimeAsync(500);
      await hold(accountId, 'QXYZ');
      const third = runMarketDataRefresh(db, { afterCurrent: true });
      await ends(Promise.all([second, third]));
      expect(sent.filter((r) => r === 'QNEW summaryDetail+price')).toHaveLength(3);
      expect(sent.filter((r) => r === 'QXYZ price')).toHaveLength(1);
    });

    it('with none running, a refresh asked for because of a new holding starts at once', async () => {
      await account('Brokerage', ['QNEW']);
      const run = runMarketDataRefresh(db, { afterCurrent: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toContain('QNEW price');
      await ends(run);
    });

    it('a refresh of another database is another refresh', async () => {
      await account('Brokerage', ['QNEW']);
      const other = new SqliteAdapter(':memory:');
      await runMigrations(other, await loadAllMigrations());
      network = () => 'slow';
      const { result: [here, there] } = await ends(Promise.all([runMarketDataRefresh(db), runMarketDataRefresh(other)]));
      expect(here.snapshot).toMatchObject({ status: 'ok', result: { upserted: [1] } });
      expect(there.snapshot).toMatchObject({ status: 'ok', result: { upserted: [] } });
      await other.close();
    });

    it('holdings added a few seconds apart are asked for by one run after the other', async () => {
      await household();
      network = () => 'slow';
      fetchMarketDataOnAdd(db);
      await vi.advanceTimersByTimeAsync(2_500);
      await hold(1, 'QADD');
      fetchMarketDataOnAdd(db);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(twiceAtOnce).toEqual([]);
      expect([...sent].sort()).toEqual([
        ...FIRST_REFRESH, ...NEXT_REFRESH, 'QADD assetProfile', 'QADD fundProfile+price', 'QADD price', 'QADD summaryDetail+price',
      ].sort());
      expect(await db.select('SELECT total_value FROM account_snapshots WHERE account_id = 1')).toEqual([{ total_value: 4000 }]);
    });
  });
});

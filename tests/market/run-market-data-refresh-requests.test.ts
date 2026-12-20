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

type Network = 'answers' | 'silent' | 'offline' | 'refused';

const ANSWER_TIMEOUT_MS = 30_000;

describe('v1.8.0 r19: what a refresh sends, with the plugin\'s own code and a made-up Rust side', () => {
  let db: SqliteAdapter;
  let network: (request: string) => Network;
  let sent: string[];
  let charts: Array<{ ticker: string; connectTimeout: number | undefined; cancel: () => void; read: boolean }>;
  let cancelled: string[];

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
          return JSON.stringify({
            quoteSummary: { result: [{ assetProfile: { sector: 'Utilities', industry: 'Regulated Electric' }, price: { quoteType: 'EQUITY' } }], error: null },
          });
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
      return { status: how === 'refused' ? 429 : 200, statusText: '', url: '', headers: [], rid: args.rid };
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

      expect(await rowsOf(['QNEW', 'QXYZ'])).toEqual([]);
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
      expect(await rowsOf(['QNEW', 'QXYZ'])).toEqual([]);
    });

    it('without a connection each part tries once, and every fund and price it left out is reported', async () => {
      await household();
      network = () => 'offline';
      const { result } = await ends(runMarketDataRefresh(db));
      expect([...sent].sort()).toEqual(['VTI price', 'VTI summaryDetail+price', 'VTI topHoldings']);
      expect(partialWarning(result)).toBe("Couldn't price VTI, QNEW, AAPL, BND, QXYZ — 2 accounts' totals were left unchanged.");
    });

    it('the ticker that was asked keeps its row of a ticker out of reach, the one that was not gets none, and the next refresh asks for both', async () => {
      await account('Brokerage', ['QNEW', 'QXYZ']);
      network = () => 'offline';
      await ends(runMarketDataRefresh(db));
      expect([...sent].sort()).toEqual(['QNEW assetProfile', 'QNEW fundProfile+price', 'QNEW price']);
      expect(await rowsOf(['QNEW', 'QXYZ'])).toEqual([{ ticker: 'QNEW', name: null, asset_class: 'OTHER', sector: null }]);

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
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Mock @tauri-apps/api/core before importing the module under test.
// `quoteSummary` now goes through the Rust `yahoo_quote_summary` command
// via `invoke` — see `src-tauri/src/yahoo.rs` for the full auth flow
// (cookie pre-flight + cached crumb). The JS side just hands ticker +
// modules to Rust and parses the returned JSON body string, so the
// cookie/crumb auth flow is not testable from Vitest. The Rust command
// is verified by the user running `npm run tauri dev` and clicking
// "Refresh fund data".
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

// The chart path (`quote()` / `historical()`) transports through
// @tauri-apps/plugin-http's `fetch` (Rust shell, no CORS) — NOT the global
// fetch — so failure-path tests mock the module seam. Default: unset; only
// the failure tests program it (no earlier test touches charts).
const mockFetch = vi.fn();
vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: (...args: unknown[]) => mockFetch(...args),
}));

import { invoke } from '@tauri-apps/api/core';
import { YahooClient } from '@/market/yahoo-client';

const mockInvoke = invoke as unknown as ReturnType<typeof vi.fn>;

const topHoldingsFixture = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/yahoo-topholdings-vti.json'), 'utf-8')
);

const fundProfileFixture = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/yahoo-fundprofile-vti.json'), 'utf-8')
);

describe('YahooClient', () => {
  let client: YahooClient;

  beforeEach(() => {
    client = new YahooClient();
    vi.clearAllMocks();
  });

  describe('quoteSummary', () => {
    it('invokes the Rust command with ticker + modules and parses the returned JSON', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify(topHoldingsFixture));

      const result = await client.quoteSummary('VTI', ['topHoldings']);

      expect(mockInvoke).toHaveBeenCalledOnce();
      expect(mockInvoke).toHaveBeenCalledWith('yahoo_quote_summary', {
        ticker: 'VTI',
        modules: ['topHoldings'],
      });
      expect(result).toEqual(topHoldingsFixture);
    });

    it('passes tickers verbatim (Rust handles URL encoding)', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify({}));

      await client.quoteSummary('BRK-B', ['topHoldings']);

      expect(mockInvoke).toHaveBeenCalledWith('yahoo_quote_summary', {
        ticker: 'BRK-B',
        modules: ['topHoldings'],
      });
    });

    it('passes multiple modules as an array (Rust joins them with a comma)', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify({}));

      await client.quoteSummary('VTI', ['fundProfile', 'price']);

      expect(mockInvoke).toHaveBeenCalledWith('yahoo_quote_summary', {
        ticker: 'VTI',
        modules: ['fundProfile', 'price'],
      });
    });

    it('propagates Rust errors as thrown errors', async () => {
      // Tauri's `invoke` rejects with the Result::Err string when the Rust
      // command returns Err. We forward that to the caller unchanged.
      mockInvoke.mockRejectedValueOnce('yahoo quoteSummary BOGUS failed: 404 Not Found');

      await expect(client.quoteSummary('BOGUS', ['topHoldings'])).rejects.toEqual(
        'yahoo quoteSummary BOGUS failed: 404 Not Found'
      );
    });
  });

  describe('fundTopHoldings', () => {
    it('returns mapped holdings with symbol, weight, and name from fixture', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify(topHoldingsFixture));

      const result = await client.fundTopHoldings('VTI');

      expect(result.holdings).toHaveLength(2);
      expect(result.holdings[0]).toEqual({ symbol: 'AAPL', weight: 0.0762, name: 'Apple Inc' });
      expect(result.holdings[1]).toEqual({ symbol: 'MSFT', weight: 0.0651, name: 'Microsoft Corp' });
      // asOf should be today's date in YYYY-MM-DD format
      expect(result.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('falls back to name=null when holdingName is absent', async () => {
      const noNameResponse = {
        quoteSummary: {
          result: [{ topHoldings: { holdings: [{ symbol: 'NVDA', holdingPercent: { raw: 0.05 } }] } }],
          error: null,
        },
      };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(noNameResponse));

      const result = await client.fundTopHoldings('VTI');

      expect(result.holdings[0]).toEqual({ symbol: 'NVDA', weight: 0.05, name: null });
    });

    it('returns empty holdings when Yahoo returns no topHoldings block', async () => {
      const emptyResponse = { quoteSummary: { result: [{}], error: null } };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(emptyResponse));

      const result = await client.fundTopHoldings('VTI');

      expect(result.holdings).toEqual([]);
      expect(result.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('returns empty holdings when result array is null', async () => {
      const noResultResponse = { quoteSummary: { result: null, error: null } };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(noResultResponse));

      const result = await client.fundTopHoldings('VTI');

      expect(result.holdings).toEqual([]);
    });

    it('invokes the Rust command with modules=[topHoldings]', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify(topHoldingsFixture));

      await client.fundTopHoldings('VTI');

      expect(mockInvoke).toHaveBeenCalledWith('yahoo_quote_summary', {
        ticker: 'VTI',
        modules: ['topHoldings'],
      });
    });
  });

  describe('fundProfile', () => {
    it('returns category and quoteType from fixture', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify(fundProfileFixture));

      const result = await client.fundProfile('VTI');

      expect(result).toEqual({ category: 'Large Blend', quoteType: 'ETF' });
    });

    it('returns nulls when fields are missing', async () => {
      const emptyResponse = { quoteSummary: { result: [{}], error: null } };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(emptyResponse));

      const result = await client.fundProfile('VTI');

      expect(result).toEqual({ category: null, quoteType: null });
    });

    it('invokes the Rust command with modules=[fundProfile, price]', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify(fundProfileFixture));

      await client.fundProfile('VTI');

      expect(mockInvoke).toHaveBeenCalledWith('yahoo_quote_summary', {
        ticker: 'VTI',
        modules: ['fundProfile', 'price'],
      });
    });
  });

  describe('fundSectorWeightings', () => {
    it('returns mapped sectors with human-readable names and weights', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify(topHoldingsFixture));

      const result = await client.fundSectorWeightings('VTI');

      // Yahoo returns 11 GICS sectors as `[{snake_case: {raw: 0.xxx}}, ...]`.
      // We map snake_case → "Title Case" so the donut labels look like the
      // assetProfile-driven sectors for individual equities (e.g. "Technology"
      // not "technology"). Verifies a few representative rows.
      const tech = result.sectors.find((s) => s.sector === 'Technology');
      const fin = result.sectors.find((s) => s.sector === 'Financial Services');
      const real = result.sectors.find((s) => s.sector === 'Real Estate');
      const comm = result.sectors.find((s) => s.sector === 'Communication Services');
      expect(tech?.weight).toBeCloseTo(0.2865, 4);
      expect(fin?.weight).toBeCloseTo(0.1402, 4);
      expect(real?.weight).toBeCloseTo(0.0291, 4);
      expect(comm?.weight).toBeCloseTo(0.0813, 4);
      expect(result.sectors).toHaveLength(11);
      expect(result.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('returns empty sectors when Yahoo omits sectorWeightings', async () => {
      const noSectorsResponse = {
        quoteSummary: { result: [{ topHoldings: { holdings: [] } }], error: null },
      };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(noSectorsResponse));

      const result = await client.fundSectorWeightings('VTI');

      expect(result.sectors).toEqual([]);
      expect(result.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('returns empty sectors when result array is null', async () => {
      const noResultResponse = { quoteSummary: { result: null, error: null } };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(noResultResponse));

      const result = await client.fundSectorWeightings('VTI');

      expect(result.sectors).toEqual([]);
    });

    it('drops entries with zero weight (Yahoo emits these for non-equity funds)', async () => {
      const zeroWeightResponse = {
        quoteSummary: {
          result: [{
            topHoldings: {
              sectorWeightings: [
                { technology: { raw: 0.3 } },
                { healthcare: { raw: 0 } },
                { financial_services: { raw: 0.2 } },
              ],
            },
          }],
          error: null,
        },
      };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(zeroWeightResponse));

      const result = await client.fundSectorWeightings('VTI');

      expect(result.sectors).toHaveLength(2);
      expect(result.sectors.map((s) => s.sector).sort()).toEqual([
        'Financial Services', 'Technology',
      ]);
    });

    it('invokes the Rust command with modules=[topHoldings]', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify(topHoldingsFixture));

      await client.fundSectorWeightings('VTI');

      expect(mockInvoke).toHaveBeenCalledWith('yahoo_quote_summary', {
        ticker: 'VTI',
        modules: ['topHoldings'],
      });
    });
  });

  describe('assetProfile', () => {
    it('returns sector and industry from Yahoo quoteSummary assetProfile module', async () => {
      const response = {
        quoteSummary: {
          result: [{ assetProfile: { sector: 'Technology', industry: 'Software—Infrastructure' } }],
          error: null,
        },
      };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(response));

      const result = await client.assetProfile('AAPL');

      expect(result).toEqual({ sector: 'Technology', industry: 'Software—Infrastructure' });
    });

    it('returns nulls when fields are missing', async () => {
      const emptyResponse = { quoteSummary: { result: [{ assetProfile: {} }], error: null } };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(emptyResponse));

      const result = await client.assetProfile('XYZ');

      expect(result).toEqual({ sector: null, industry: null });
    });

    it('returns nulls when assetProfile module is missing entirely', async () => {
      const noModuleResponse = { quoteSummary: { result: [{}], error: null } };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(noModuleResponse));

      const result = await client.assetProfile('XYZ');

      expect(result).toEqual({ sector: null, industry: null });
    });

    it('returns nulls when result array is null', async () => {
      const noResultResponse = { quoteSummary: { result: null, error: null } };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(noResultResponse));

      const result = await client.assetProfile('XYZ');

      expect(result).toEqual({ sector: null, industry: null });
    });

    it('invokes the Rust command with modules=[assetProfile]', async () => {
      const response = {
        quoteSummary: {
          result: [{ assetProfile: { sector: 'Technology', industry: 'Software—Infrastructure' } }],
          error: null,
        },
      };
      mockInvoke.mockResolvedValueOnce(JSON.stringify(response));

      await client.assetProfile('AAPL');

      expect(mockInvoke).toHaveBeenCalledWith('yahoo_quote_summary', {
        ticker: 'AAPL',
        modules: ['assetProfile'],
      });
    });
  });

  describe('quoteFacts', () => {
    it('unwraps {raw} numerics from BOTH modules and invokes with modules=[summaryDetail, price]', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify({
        quoteSummary: {
          result: [{
            summaryDetail: {
              fiftyTwoWeekLow: { raw: 61.1, fmt: '61.10' },
              fiftyTwoWeekHigh: { raw: 78.9, fmt: '78.90' },
            },
            price: {
              regularMarketChange: { raw: 1.2, fmt: '1.20' },
              regularMarketPreviousClose: { raw: 237.6, fmt: '237.60' },
            },
          }],
          error: null,
        },
      }));
      const result = await client.quoteFacts('VTI');
      expect(result).toEqual({
        fiftyTwoWeekLow: 61.1, fiftyTwoWeekHigh: 78.9,
        regularMarketChange: 1.2, regularMarketPreviousClose: 237.6,
      });
      expect(mockInvoke).toHaveBeenCalledWith('yahoo_quote_summary', {
        ticker: 'VTI',
        modules: ['summaryDetail', 'price'],
      });
    });

    it('a NEGATIVE regularMarketChange raw passes through signed', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify({
        quoteSummary: {
          result: [{ price: { regularMarketChange: { raw: -0.57 }, regularMarketPreviousClose: { raw: 154.8 } } }],
          error: null,
        },
      }));
      const result = await client.quoteFacts('FXAIX');
      expect(result.regularMarketChange).toBe(-0.57);
      expect(result.fiftyTwoWeekLow).toBeNull(); // summaryDetail module absent → 52-week group null
    });

    it('nulls fields absent from a module (partial summaryDetail)', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify({
        quoteSummary: {
          result: [{ summaryDetail: { fiftyTwoWeekLow: { raw: 61.1, fmt: '61.10' } } }],
          error: null,
        },
      }));
      const result = await client.quoteFacts('VTI');
      expect(result).toEqual({
        fiftyTwoWeekLow: 61.1, fiftyTwoWeekHigh: null,
        regularMarketChange: null, regularMarketPreviousClose: null,
      });
    });

    it('missing price module → day-change group null while the 52-week group parses', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify({
        quoteSummary: {
          result: [{ summaryDetail: { fiftyTwoWeekLow: { raw: 61.1 }, fiftyTwoWeekHigh: { raw: 78.9 } } }],
          error: null,
        },
      }));
      const result = await client.quoteFacts('VTI');
      expect(result).toEqual({
        fiftyTwoWeekLow: 61.1, fiftyTwoWeekHigh: 78.9,
        regularMarketChange: null, regularMarketPreviousClose: null,
      });
    });

    it('empty result → all four null (no throw)', async () => {
      mockInvoke.mockResolvedValueOnce(JSON.stringify({ quoteSummary: { result: [{}], error: null } }));
      expect(await client.quoteFacts('VTI')).toEqual({
        fiftyTwoWeekLow: null, fiftyTwoWeekHigh: null,
        regularMarketChange: null, regularMarketPreviousClose: null,
      });
    });
  });

  describe('failure paths (round-2 D4)', () => {
    afterEach(() => {
      mockFetch.mockReset();
    });

    it('chart fetch surfaces a non-ok response as a thrown error with ticker + status', async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 429, statusText: 'Too Many Requests' });
      await expect(client.quote('VTI')).rejects.toThrow(
        'Yahoo chart fetch failed for VTI: 429 Too Many Requests',
      );
    });

    it('chart fetch propagates a transport-level rejection (offline)', async () => {
      mockFetch.mockRejectedValue(new TypeError('Load failed'));
      await expect(client.quote('VTI')).rejects.toThrow('Load failed');
    });

    it('malformed invoke JSON rejects quoteSummary with a SyntaxError (JSON.parse path)', async () => {
      // quoteSummary console.errors before rethrowing — silence for a clean run.
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockInvoke.mockResolvedValueOnce('{not json');
      await expect(client.quoteSummary('VTI', ['topHoldings'])).rejects.toThrow(SyntaxError);
      expect(errSpy).toHaveBeenCalled();
      errSpy.mockRestore();
    });
  });
});

describe('v1.8.0 r19 (C080): a request to Yahoo is given up in time, and one that gets no answer is the last of its client', () => {
  let client: YahooClient;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockInvoke.mockReset();
    mockFetch.mockReset();
    client = new YahooClient();
  });
  afterEach(() => {
    vi.useRealTimers();
    mockInvoke.mockReset();
    mockFetch.mockReset();
  });

  const chart = (price: number) => ({
    chart: { result: [{ meta: { regularMarketPrice: price }, indicators: { quote: [{ close: [price] }] } }], error: null },
  });
  const response = (json: () => Promise<unknown>, status = 200) => ({ ok: status === 200, status, statusText: 'x', json });
  const untilCancelled = (init: RequestInit) =>
    new Promise<never>((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('Request cancelled')));
    });

  async function endsAfter(request: Promise<unknown>): Promise<{ seconds: number; outcome: unknown }> {
    const start = Date.now();
    let ended: { seconds: number; outcome: unknown } | null = null;
    const end = (outcome: unknown) => { ended = { seconds: (Date.now() - start) / 1000, outcome }; };
    request.then(end, end);
    for (let second = 0; second < 600 && ended === null; second++) await vi.advanceTimersByTimeAsync(1_000);
    if (ended === null) throw new Error('still waiting after 10 minutes');
    return ended;
  }

  it.each([
    ['quote', (c: YahooClient) => c.quote('VTI')],
    ['historical', (c: YahooClient) => c.historical('VTI', '2026-06-30')],
  ])('%s allows 10 seconds to connect and passes a signal to cancel by', async (_name, ask) => {
    mockFetch.mockResolvedValue(response(async () => chart(100)));
    await ask(client);
    expect(mockFetch.mock.calls).toEqual([
      [expect.stringContaining('/chart/VTI?'), { method: 'GET', connectTimeout: 10_000, signal: expect.any(AbortSignal) }],
    ]);
  });

  it('gives up a price request that gets no answer after 30 seconds', async () => {
    mockFetch.mockImplementation((_url: string, init: RequestInit) => untilCancelled(init));
    expect(await endsAfter(client.quote('VTI'))).toEqual({ seconds: 30, outcome: new Error('Request cancelled') });
  });

  it('counts the 30 seconds for the whole answer, its body included', async () => {
    mockFetch.mockImplementation(async (_url: string, init: RequestInit) => {
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      return response(() => untilCancelled(init));
    });
    expect(await endsAfter(client.quote('VTI'))).toEqual({ seconds: 30, outcome: new Error('Request cancelled') });
  });

  it('waits for an answer that takes 29 seconds', async () => {
    mockFetch.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 29_000));
      return response(async () => chart(100));
    });
    expect(await endsAfter(client.quote('VTI'))).toMatchObject({ seconds: 29, outcome: { price: 100 } });
  });

  it.each([
    ['a price', () => Promise.resolve(response(async () => chart(100)))],
    ['an HTTP error', () => Promise.resolve(response(async () => ({}), 429))],
    ['a body that is not JSON', () => Promise.resolve(response(async () => JSON.parse('<html>')))],
    ['a failed connection', () => Promise.reject(new TypeError('Load failed'))],
  ])('stops the clock once it has %s', async (_name, answer) => {
    mockFetch.mockImplementation(answer);
    await client.quote('VTI').catch(() => {});
    expect(vi.getTimerCount()).toBe(0);
    expect(mockFetch.mock.calls[0][1]).toMatchObject({ signal: { aborted: false } });
  });

  it.each([
    ['a price request that cannot connect', () => {
      mockFetch.mockRejectedValueOnce(new TypeError('Load failed'));
      return client.quote('VTI');
    }],
    ['a price request that is given up', () => {
      mockFetch.mockImplementationOnce((_url: string, init: RequestInit) => untilCancelled(init));
      return client.quote('VTI');
    }],
    ['a summary request that could not connect or was given up', () => {
      mockInvoke.mockRejectedValueOnce('yahoo quoteSummary network error: error sending request');
      return client.assetProfile('VTI');
    }],
    ['a summary request refused because the crumb request got no answer', () => {
      mockInvoke.mockRejectedValueOnce('yahoo getcrumb rate-limited (last error: yahoo getcrumb network error: timed out); retry available in 599s');
      return client.assetProfile('VTI');
    }],
  ])('sends nothing more after %s, and every later request fails with the same error', async (_name, ask) => {
    const { outcome } = await endsAfter(ask());
    mockFetch.mockResolvedValue(response(async () => chart(100)));
    mockInvoke.mockResolvedValue('{}');
    const later = await Promise.allSettled([
      client.quote('AAPL'), client.historical('AAPL', '2026-06-30'), client.quoteFacts('AAPL'), client.fundTopHoldings('BND'),
    ]);
    expect(mockFetch.mock.calls.length + mockInvoke.mock.calls.length).toBe(1);
    expect(later).toEqual(Array(4).fill({ status: 'rejected', reason: outcome }));
    expect(client.unreachable).toBe(true);

    await expect(new YahooClient().quote('AAPL')).resolves.toMatchObject({ price: 100 });
  });

  it.each([
    ['an HTTP error', () => Promise.resolve(response(async () => ({}), 429))],
    ['an error in the chart answer', () => Promise.resolve(response(async () => ({ chart: { result: null, error: { code: 'Not Found', description: 'No data found' } } })))],
    ['an answer without a price', () => Promise.resolve(response(async () => ({ chart: { result: null, error: null } })))],
    ['a body that is not JSON', () => Promise.resolve(response(async () => JSON.parse('<html>')))],
    ['a body that is cut off', () => Promise.resolve(response(async () => { throw new TypeError('Load failed'); }))],
  ])('%s is an answer: the next price is asked for', async (_name, answer) => {
    mockFetch.mockImplementationOnce(answer);
    await expect(client.quote('VTI')).rejects.toBeDefined();
    mockFetch.mockResolvedValue(response(async () => chart(100)));
    await expect(client.quote('AAPL')).resolves.toMatchObject({ price: 100 });
  });

  it('a summary that is not JSON is an answer: the next one is asked for', async () => {
    mockInvoke.mockResolvedValueOnce('{not json');
    await expect(client.assetProfile('VTI')).rejects.toThrow(SyntaxError);
    mockInvoke.mockResolvedValueOnce('{}');
    await expect(client.assetProfile('AAPL')).resolves.toEqual({ sector: null, industry: null });
  });

  it('of the errors the Rust client can give, only after its network errors is nothing more sent', async () => {
    const source = readFileSync(resolve(__dirname, '../../src-tauri/src/yahoo.rs'), 'utf-8').split('#[cfg(test)]')[0];
    const messages = [...new Set([...source.matchAll(/"(yahoo [^"]*)"/g)].map((m) => m[1]))].sort();
    const noAnswer: string[] = [];
    for (const message of messages) {
      const each = new YahooClient();
      mockInvoke.mockReset();
      mockInvoke.mockRejectedValue(message);
      await expect(each.assetProfile('VTI')).rejects.toBe(message);
      await expect(each.assetProfile('AAPL')).rejects.toBe(message);
      if (mockInvoke.mock.calls.length === 1) noAnswer.push(message);
    }
    expect(noAnswer).toEqual([
      'yahoo getcrumb network error',
      'yahoo getcrumb network error: {}',
      'yahoo quoteSummary network error',
      'yahoo quoteSummary network error: {}',
    ]);
    expect(messages.filter((m) => !noAnswer.includes(m))).toEqual([
      'yahoo getcrumb body error',
      'yahoo getcrumb failed: {}',
      'yahoo getcrumb rate-limited (last error: {}); retry available in {}s',
      'yahoo getcrumb returned empty body',
      'yahoo quoteSummary body error',
      'yahoo quoteSummary retry body error',
      'yahoo quoteSummary {} failed after retry: {}',
      'yahoo quoteSummary {} failed: {}',
    ]);
  });
});

describe('v1.8.0 A-2′: YahooClient stamps asOf on the LOCAL calendar day (the freshness gate\'s calendar)', () => {
  const ORIGINAL_TZ = process.env.TZ;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });

  // The three stamps: holdings present (:190), no topHoldings block (:179), sectors (:214).
  async function threeAsOfs(): Promise<string[]> {
    const client = new YahooClient();
    mockInvoke.mockResolvedValueOnce(JSON.stringify(topHoldingsFixture));
    const withHoldings = await client.fundTopHoldings('VTI');
    mockInvoke.mockResolvedValueOnce(JSON.stringify({ quoteSummary: { result: [{}], error: null } }));
    const noBlock = await client.fundTopHoldings('VTI');
    mockInvoke.mockResolvedValueOnce(JSON.stringify(topHoldingsFixture));
    const sectors = await client.fundSectorWeightings('VTI');
    return [withHoldings.asOf, noBlock.asOf, sectors.asOf];
  }

  it('Los Angeles, Dec 31 19:00 PST (UTC day Jan 1): 2025-12-31 ×3', async () => {
    process.env.TZ = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-01-01T03:00:00Z'));
    expect(await threeAsOfs()).toEqual(['2025-12-31', '2025-12-31', '2025-12-31']);
  });

  it('Pacific/Auckland, Jan 1 09:00 NZDT (UTC day Dec 31): 2026-01-01 ×3', async () => {
    process.env.TZ = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2025-12-31T20:00:00Z'));
    expect(await threeAsOfs()).toEqual(['2026-01-01', '2026-01-01', '2026-01-01']);
  });
});

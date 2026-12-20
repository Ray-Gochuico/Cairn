import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { YahooClient } from '@/market/yahoo-client';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { TickersRepo } from '@/domain/tickers';
import { AssetClass, type Ticker } from '@/types/schema';
import { FUND_ASSET_CLASSES } from '@/market/fund-holdings-sync';
import { enrichTickerIfMissing, updateTicker52WeekAndDayChange } from '@/market/ticker-enrichment';

function makeYahooMock(
  overrides: Partial<{
    fundProfile: ReturnType<typeof vi.fn>;
    assetProfile: ReturnType<typeof vi.fn>;
    quoteFacts: ReturnType<typeof vi.fn>;
  }> = {},
): YahooClient {
  return {
    fundProfile: vi.fn().mockResolvedValue({ category: null, quoteType: null }),
    assetProfile: vi.fn().mockResolvedValue({ sector: null, industry: null }),
    quoteFacts: vi.fn().mockResolvedValue({
      fiftyTwoWeekLow: null, fiftyTwoWeekHigh: null,
      regularMarketChange: null, regularMarketPreviousClose: null,
    }),
    ...overrides,
  } as unknown as YahooClient;
}

function makeTickersMock(
  overrides: Partial<{
    lookup: ReturnType<typeof vi.fn>;
    upsert: ReturnType<typeof vi.fn>;
    insertIfAbsent: ReturnType<typeof vi.fn>;
    setSectorIndustry: ReturnType<typeof vi.fn>;
    set52Week: ReturnType<typeof vi.fn>;
    setDayChange: ReturnType<typeof vi.fn>;
  }> = {},
): TickersRepo {
  return {
    lookup: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue(undefined),
    insertIfAbsent: vi.fn().mockResolvedValue(true),
    setSectorIndustry: vi.fn().mockResolvedValue(true),
    set52Week: vi.fn().mockResolvedValue(undefined),
    setDayChange: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as TickersRepo;
}

function expectNothingWritten(tickers: TickersRepo): void {
  expect(tickers.upsert).not.toHaveBeenCalled();
  expect(tickers.insertIfAbsent).not.toHaveBeenCalled();
  expect(tickers.setSectorIndustry).not.toHaveBeenCalled();
}

const existingTicker: Ticker = {
  ticker: 'VTI',
  name: 'Vanguard Total Stock Market ETF',
  assetClass: 'US_TOTAL_MARKET',
  leverageFactor: 1,
  direction: 'LONG',
  userAdded: false,
  accentColor: null,
  sector: null,
  industry: null,
};

const existingStock: Ticker = { ...existingTicker, ticker: 'AAPL', name: 'Apple Inc', assetClass: 'SINGLE_STOCK' };

describe('enrichTickerIfMissing', () => {
  it('returns immediately when ticker already exists and sector is set', async () => {
    const yahoo = makeYahooMock();
    const tickers = makeTickersMock({
      lookup: vi.fn().mockResolvedValue({
        ...existingTicker,
        sector: 'Technology',
        industry: 'Software—Infrastructure',
      }),
    });

    await enrichTickerIfMissing('VTI', { yahoo, tickers });

    expect(tickers.lookup).toHaveBeenCalledWith('VTI');
    expect(yahoo.fundProfile).not.toHaveBeenCalled();
    expect(yahoo.assetProfile).not.toHaveBeenCalled();
    expectNothingWritten(tickers);
  });

  it('fetches Yahoo fundProfile + assetProfile and inserts a row when ticker is missing', async () => {
    const yahoo = makeYahooMock({
      fundProfile: vi.fn().mockResolvedValue({ category: 'Large Blend', quoteType: 'ETF' }),
      assetProfile: vi.fn().mockResolvedValue({
        sector: 'Technology',
        industry: 'Software—Infrastructure',
      }),
    });
    const tickers = makeTickersMock();

    await enrichTickerIfMissing('VTI', { yahoo, tickers });

    expect(yahoo.fundProfile).toHaveBeenCalledWith('VTI');
    expect(yahoo.assetProfile).toHaveBeenCalledWith('VTI');
    expect(tickers.insertIfAbsent).toHaveBeenCalledWith(
      expect.objectContaining({
        ticker: 'VTI',
        assetClass: 'US_LARGE_CAP',
        leverageFactor: 1,
        direction: 'LONG',
        userAdded: false,
        sector: 'Technology',
        industry: 'Software—Infrastructure',
      }),
    );
  });

  it('re-enriches existing ticker when sector is null, preserving name/assetClass/leverage', async () => {
    const yahoo = makeYahooMock({
      assetProfile: vi.fn().mockResolvedValue({
        sector: 'Technology',
        industry: 'Software—Infrastructure',
      }),
    });
    const tickers = makeTickersMock({
      lookup: vi.fn().mockResolvedValue(existingStock),
    });

    await enrichTickerIfMissing('AAPL', { yahoo, tickers });

    // assetProfile fills in sector; fundProfile NOT called since other fields are already set
    expect(yahoo.assetProfile).toHaveBeenCalledWith('AAPL');
    expect(yahoo.fundProfile).not.toHaveBeenCalled();
    expect(tickers.setSectorIndustry).toHaveBeenCalledTimes(1);
    expect(tickers.setSectorIndustry).toHaveBeenCalledWith('AAPL', 'Technology', 'Software—Infrastructure');
    expect(tickers.upsert).not.toHaveBeenCalled();
    expect(tickers.insertIfAbsent).not.toHaveBeenCalled();
  });

  it('retries assetProfile on every call for a stock when Yahoo returns null sector (best-effort)', async () => {
    const yahoo = makeYahooMock({
      assetProfile: vi.fn().mockResolvedValue({ sector: null, industry: null }),
    });
    const tickers = makeTickersMock({
      lookup: vi.fn().mockResolvedValue(existingStock),
    });

    await enrichTickerIfMissing('AAPL', { yahoo, tickers });
    await enrichTickerIfMissing('AAPL', { yahoo, tickers });

    // Both calls attempted enrichment — sector-null means "retry next refresh"
    expect(yahoo.assetProfile).toHaveBeenCalledTimes(2);
    expectNothingWritten(tickers);
  });

  it('never asks Yahoo for the sector of a fund, which has none', async () => {
    const yahoo = makeYahooMock();
    const tickers = makeTickersMock({
      lookup: vi.fn().mockResolvedValue(existingTicker),
    });

    await expect(enrichTickerIfMissing('VTI', { yahoo, tickers })).resolves.toBe(false);
    await expect(enrichTickerIfMissing('VTI', { yahoo, tickers })).resolves.toBe(false);

    expect(yahoo.assetProfile).not.toHaveBeenCalled();
    expect(yahoo.fundProfile).not.toHaveBeenCalled();
    expectNothingWritten(tickers);
  });

  it('asks for a missing sector of every class but the eleven fund classes', async () => {
    const asked: string[] = [];
    for (const assetClass of Object.values(AssetClass)) {
      const yahoo = makeYahooMock();
      const tickers = makeTickersMock({ lookup: vi.fn().mockResolvedValue({ ...existingTicker, assetClass }) });
      await enrichTickerIfMissing('VTI', { yahoo, tickers });
      if (vi.mocked(yahoo.assetProfile).mock.calls.length > 0) asked.push(assetClass);
    }
    expect(asked.sort()).toEqual(['CASH', 'CRYPTO', 'OTHER', 'SINGLE_STOCK']);
    expect([...FUND_ASSET_CLASSES].sort()).toEqual([
      'COMMODITIES', 'EMERGING_MARKETS', 'INTL_BONDS', 'INTL_DEVELOPED', 'REAL_ESTATE', 'TIPS',
      'US_BONDS', 'US_LARGE_CAP', 'US_MID_CAP', 'US_SMALL_CAP', 'US_TOTAL_MARKET',
    ]);
  });

  it('maps Yahoo categoryName to AssetClass', async () => {
    const cases: Array<[string, string]> = [
      ['Large Blend', 'US_LARGE_CAP'],
      ['Large Growth', 'US_LARGE_CAP'],
      ['Large Value', 'US_LARGE_CAP'],
      ['Mid-Cap Blend', 'US_MID_CAP'],
      ['Small-Cap Value', 'US_SMALL_CAP'],
      ['Total Stock Market', 'US_TOTAL_MARKET'],
      ['Foreign Large Blend', 'INTL_DEVELOPED'],
      ['International Small', 'INTL_DEVELOPED'],
      ['Diversified Developed Markets', 'INTL_DEVELOPED'],
      ['Diversified Emerging Markets', 'EMERGING_MARKETS'],
      ['Intermediate-Term Bond', 'US_BONDS'],
      ['Inflation-Protected Bond (TIPS)', 'TIPS'],
      ['Real Estate', 'REAL_ESTATE'],
      ['Commodities Focused', 'COMMODITIES'],
    ];

    for (const [category, expectedClass] of cases) {
      const yahoo = makeYahooMock({
        fundProfile: vi.fn().mockResolvedValue({ category, quoteType: 'ETF' }),
      });
      const tickers = makeTickersMock();

      await enrichTickerIfMissing('TEST', { yahoo, tickers });

      expect(tickers.insertIfAbsent).toHaveBeenCalledWith(
        expect.objectContaining({ assetClass: expectedClass }),
      );
      vi.clearAllMocks();
    }
  });

  it('falls back to OTHER for unrecognized Yahoo category', async () => {
    const yahoo = makeYahooMock({
      fundProfile: vi.fn().mockResolvedValue({
        category: 'Some Weird Specialty Fund',
        quoteType: 'ETF',
      }),
    });
    const tickers = makeTickersMock();

    await enrichTickerIfMissing('WEIRD', { yahoo, tickers });

    expect(tickers.insertIfAbsent).toHaveBeenCalledWith(
      expect.objectContaining({ assetClass: 'OTHER' }),
    );
  });

  it('uses leverage-detection on ticker symbol when adding leveraged ETFs', async () => {
    // TQQQ → 3X leverage from symbol; category maps to OTHER (not a standard category)
    const yahoo = makeYahooMock({
      fundProfile: vi.fn().mockResolvedValue({
        category: 'Triple Leveraged Energy',
        quoteType: 'ETF',
      }),
    });
    const tickers = makeTickersMock();

    await enrichTickerIfMissing('NEWXX', { yahoo, tickers });

    // 'Triple Leveraged Energy' → TRIPLE_NAME regex picks up leverageFactor=3
    expect(tickers.insertIfAbsent).toHaveBeenCalledWith(
      expect.objectContaining({
        ticker: 'NEWXX',
        leverageFactor: 3,
        assetClass: 'OTHER', // category doesn't map to any known class
      }),
    );
  });

  it('inserts a stub row when Yahoo fails for an unknown ticker (best-effort)', async () => {
    const yahoo = makeYahooMock({
      fundProfile: vi.fn().mockRejectedValue(new Error('Yahoo network failure')),
    });
    const tickers = makeTickersMock();

    // Should not throw
    // (round-2 C2: now reports the stub write so callers refeed the store)
    await expect(enrichTickerIfMissing('BAD', { yahoo, tickers })).resolves.toBe(true);

    // Contract: an unclassified holding is detected by row-missing OR
    // name === null. The stub here lets the UI surface "needs attention"
    // without depending on Yahoo coming back.
    expect(tickers.insertIfAbsent).toHaveBeenCalledTimes(1);
    expect(tickers.insertIfAbsent).toHaveBeenCalledWith({
      ticker: 'BAD',
      name: null,
      assetClass: 'OTHER',
      leverageFactor: 1.0,
      direction: 'LONG',
      userAdded: false,
      accentColor: null,
      sector: null,
      industry: null,
    });
  });

  it('does NOT stub when Yahoo fails for an EXISTING ticker (preserves real metadata)', async () => {
    const yahoo = makeYahooMock({
      assetProfile: vi.fn().mockRejectedValue(new Error('Yahoo network failure')),
    });
    const tickers = makeTickersMock({
      lookup: vi.fn().mockResolvedValue(existingStock),
    });

    // (round-2 C2: nothing written for an existing row on failure → false)
    await expect(enrichTickerIfMissing('AAPL', { yahoo, tickers })).resolves.toBe(false);

    expect(yahoo.assetProfile).toHaveBeenCalledTimes(1);
    expectNothingWritten(tickers);
  });

  it('handles equity quoteType as SINGLE_STOCK', async () => {
    const yahoo = makeYahooMock({
      fundProfile: vi.fn().mockResolvedValue({ category: null, quoteType: 'EQUITY' }),
    });
    const tickers = makeTickersMock();

    await enrichTickerIfMissing('AAPL', { yahoo, tickers });

    expect(tickers.insertIfAbsent).toHaveBeenCalledWith(
      expect.objectContaining({ assetClass: 'SINGLE_STOCK' }),
    );
  });

  it('handles crypto quoteType as CRYPTO', async () => {
    const yahoo = makeYahooMock({
      fundProfile: vi.fn().mockResolvedValue({ category: null, quoteType: 'CRYPTOCURRENCY' }),
    });
    const tickers = makeTickersMock();

    await enrichTickerIfMissing('BTC-USD', { yahoo, tickers });

    expect(tickers.insertIfAbsent).toHaveBeenCalledWith(
      expect.objectContaining({ assetClass: 'CRYPTO' }),
    );
  });
});

const FULL_ROW: Ticker = {
  ticker: 'QSTK', name: null, assetClass: 'SINGLE_STOCK', leverageFactor: 1, direction: 'LONG',
  userAdded: false, accentColor: null, sector: null, industry: null,
  fiftyTwoWeekLow: null, fiftyTwoWeekHigh: null, regularMarketChange: null, regularMarketPreviousClose: null,
};

describe('v1.8.0 r19: what a refresh writes, against the real tickers table', () => {
  let db: SqliteAdapter;
  let repo: TickersRepo;

  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, await loadAllMigrations());
    repo = new TickersRepo(db);
  });

  afterEach(async () => {
    await db.close();
  });

  async function enrichWhile(
    answers: { asset: () => Promise<unknown>; fund?: () => Promise<unknown> },
    meanwhile: () => Promise<void>,
  ): Promise<boolean> {
    let goOn!: () => void;
    const gate = new Promise<void>((resolve) => { goOn = resolve; });
    const yahoo = makeYahooMock({
      assetProfile: vi.fn(async () => { await gate; return answers.asset(); }),
      fundProfile: vi.fn(async () => { await gate; return answers.fund?.(); }),
    });
    const run = enrichTickerIfMissing('QSTK', { yahoo, tickers: repo });
    await vi.waitFor(() => expect(yahoo.assetProfile).toHaveBeenCalled());
    await meanwhile();
    goOn();
    return run;
  }

  const technology = async () => ({ sector: 'Technology', industry: 'Software' });
  const nothing = async () => ({ sector: null, industry: null });
  const equity = async () => ({ category: null, quoteType: 'EQUITY' });
  const refuse = async () => { throw new Error('yahoo quoteSummary QSTK failed: 429 Too Many Requests'); };

  describe('C042: an edit made during the wait stands', () => {
    it('what a person saved during the wait stands; only the sector and industry are added to it', async () => {
      await repo.upsert(FULL_ROW);
      const saved: Ticker = {
        ...FULL_ROW, name: 'Named by hand', assetClass: 'US_LARGE_CAP', leverageFactor: 2, direction: 'SHORT',
        accentColor: '#54a24b', fiftyTwoWeekLow: 10, fiftyTwoWeekHigh: 20, regularMarketChange: -1, regularMarketPreviousClose: 15,
      };
      expect(await enrichWhile({ asset: technology }, () => repo.upsert(saved))).toBe(true);
      expect(await repo.lookup('QSTK')).toEqual({ ...saved, sector: 'Technology', industry: 'Software' });
    });

    it('a ticker deleted during the wait stays deleted', async () => {
      await repo.upsert(FULL_ROW);
      expect(await enrichWhile({ asset: technology }, () => repo.delete('QSTK'))).toBe(false);
      expect(await repo.lookup('QSTK')).toBeNull();
    });

    const byHand: Ticker = { ...FULL_ROW, name: 'Made by hand', assetClass: 'INTL_DEVELOPED', userAdded: true };

    it('a ticker made by hand during its first refresh stands', async () => {
      expect(await enrichWhile({ asset: technology, fund: equity }, () => repo.upsert(byHand))).toBe(false);
      expect(await repo.lookup('QSTK')).toEqual(byHand);
    });

    it('a ticker made by hand during its first refresh stands when the refresh fails', async () => {
      expect(await enrichWhile({ asset: refuse, fund: refuse }, () => repo.upsert(byHand))).toBe(false);
      expect(await repo.lookup('QSTK')).toEqual(byHand);
    });

    it('an answer without a sector writes nothing', async () => {
      await repo.upsert(FULL_ROW);
      const writes = vi.spyOn(db, 'execute');
      expect(await enrichWhile({ asset: nothing }, async () => {})).toBe(false);
      expect(writes).not.toHaveBeenCalled();
      expect(await repo.lookup('QSTK')).toEqual(FULL_ROW);
    });

    it('with no row and nobody else writing one, the new row holds everything learned', async () => {
      expect(await enrichWhile({ asset: technology, fund: equity }, async () => {})).toBe(true);
      expect(await repo.lookup('QSTK')).toEqual({ ...FULL_ROW, sector: 'Technology', industry: 'Software' });
    });
  });

  describe('C070: a ticker first added while Yahoo could not be reached is asked again in full', () => {
    const UNREACHED: Ticker = { ...FULL_ROW, assetClass: 'OTHER' };
    const largeValue = async () => ({ category: 'Large Value', quoteType: 'ETF' });

    const enrich = async (asset: () => Promise<unknown>, fund: () => Promise<unknown>) => {
      const yahoo = makeYahooMock({ assetProfile: vi.fn(asset), fundProfile: vi.fn(fund) });
      const wrote = await enrichTickerIfMissing('QSTK', { yahoo, tickers: repo });
      const asked = [
        ...vi.mocked(yahoo.assetProfile).mock.calls.map(() => 'sector'),
        ...vi.mocked(yahoo.fundProfile).mock.calls.map(() => 'class'),
      ];
      return { wrote, asked, row: await repo.lookup('QSTK') };
    };

    it('a fund gets its name and class on the next refresh that is answered', async () => {
      expect(await enrich(refuse, refuse)).toEqual({ wrote: true, asked: ['sector', 'class'], row: UNREACHED });
      expect(await enrich(nothing, largeValue)).toEqual({
        wrote: true, asked: ['sector', 'class'], row: { ...UNREACHED, name: 'Large Value', assetClass: 'US_LARGE_CAP' },
      });
    });

    it('a stock that has its sector is still asked for its class', async () => {
      await repo.upsert({ ...UNREACHED, sector: 'Technology', industry: 'Software' });
      const classified = { ...UNREACHED, assetClass: 'SINGLE_STOCK', sector: 'Technology', industry: 'Software' };
      expect(await enrich(technology, equity)).toEqual({ wrote: true, asked: ['sector', 'class'], row: classified });
      expect(await enrich(technology, equity)).toEqual({ wrote: false, asked: [], row: classified });
    });

    it('one request failing does not throw the other answer away, the first time or later', async () => {
      const sectorOnly = { ...UNREACHED, sector: 'Technology', industry: 'Software' };
      const classOnly = { ...UNREACHED, name: 'Large Value', assetClass: 'US_LARGE_CAP' };
      expect((await enrich(technology, refuse)).row).toEqual(sectorOnly);
      await repo.delete('QSTK');
      expect((await enrich(refuse, largeValue)).row).toEqual(classOnly);

      await repo.upsert(UNREACHED);
      expect(await enrich(technology, refuse)).toMatchObject({ wrote: true, row: sectorOnly });
      await repo.upsert(UNREACHED);
      expect(await enrich(refuse, largeValue)).toMatchObject({ wrote: true, row: classOnly });
    });

    it.each<[string, Partial<Ticker>]>([
      ['a class', { assetClass: 'REAL_ESTATE' }],
      ['a leverage', { leverageFactor: 2 }],
      ['a direction', { direction: 'SHORT' }],
      ['a name', { name: 'Named by hand' }],
    ])('%s set by a person while the app asks again wins', async (_what, edit) => {
      await repo.upsert(UNREACHED);
      const saved = { ...UNREACHED, ...edit };
      expect(await enrichWhile({ asset: technology, fund: largeValue }, () => repo.upsert(saved))).toBe(false);
      expect(await repo.lookup('QSTK')).toEqual(saved);
    });

    it('a ticker deleted while the app asks again stays deleted', async () => {
      await repo.upsert(UNREACHED);
      expect(await enrichWhile({ asset: technology, fund: largeValue }, () => repo.delete('QSTK'))).toBe(false);
      expect(await repo.lookup('QSTK')).toBeNull();
    });

    it.each<[string, Partial<Ticker>]>([
      ['a class', { assetClass: 'SINGLE_STOCK' }],
      ['a leverage', { leverageFactor: 2 }],
      ['a direction', { direction: 'SHORT' }],
      ['a name', { name: 'Named by hand' }],
    ])('a row that has %s is not asked for its class', async (_what, known) => {
      await repo.upsert({ ...UNREACHED, ...known });
      expect((await enrich(nothing, largeValue)).asked).toEqual(['sector']);
    });

    it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
      ['both requests fail', refuse, refuse],
      ['the answers hold nothing', nothing, async () => ({ category: null, quoteType: null })],
      ['the answers hold only what is saved', technology, refuse],
      ['a fund comes back without a category', nothing, async () => ({ category: null, quoteType: 'ETF' })],
    ])('nothing is written when %s', async (_what, asset, fund) => {
      const saved = { ...UNREACHED, sector: 'Technology', industry: 'Software' };
      await repo.upsert(saved);
      const writes = vi.spyOn(db, 'execute');
      expect(await enrich(asset, fund)).toEqual({ wrote: false, asked: ['sector', 'class'], row: saved });
      expect(writes).not.toHaveBeenCalled();
    });

    it('a symbol known to be leveraged is asked again until an answer gives its class', async () => {
      const noCategory = async () => ({ category: null, quoteType: 'ETF' });
      const twoTimesOil = async () => ({ category: 'Trading--Leveraged Commodities', quoteType: 'ETF' });
      const ask = (fund: () => Promise<unknown>) => enrichTickerIfMissing('UCO', {
        yahoo: makeYahooMock({ assetProfile: vi.fn(nothing), fundProfile: vi.fn(fund) }), tickers: repo,
      });
      await repo.upsert({ ...UNREACHED, ticker: 'UCO' });
      expect(await ask(noCategory)).toBe(false);
      expect(await repo.lookup('UCO')).toEqual({ ...UNREACHED, ticker: 'UCO' });
      expect(await ask(twoTimesOil)).toBe(true);
      expect(await repo.lookup('UCO')).toEqual({
        ...UNREACHED, ticker: 'UCO', name: 'Trading--Leveraged Commodities', assetClass: 'COMMODITIES', leverageFactor: 2,
      });
    });
  });
});

describe('enrichTickerIfMissing return value (round-2 C2: did a row get written?)', () => {
  // Reuses the file's makeYahooMock/makeTickersMock/existingTicker fixtures
  // rather than duplicating them (the plan's deps()/row() fixtures are the
  // same shapes).
  it('returns false on the already-enriched early skip (no write)', async () => {
    const yahoo = makeYahooMock();
    const tickers = makeTickersMock({
      lookup: vi.fn().mockResolvedValue({ ...existingTicker, sector: 'Technology' }),
    });
    await expect(enrichTickerIfMissing('VTI', { yahoo, tickers })).resolves.toBe(false);
  });

  it('returns true when it re-enriches an existing sector-less row', async () => {
    const yahoo = makeYahooMock({
      assetProfile: vi.fn().mockResolvedValue({ sector: 'Technology', industry: 'Software' }),
    });
    const tickers = makeTickersMock({ lookup: vi.fn().mockResolvedValue({ ...existingStock }) });
    await expect(enrichTickerIfMissing('AAPL', { yahoo, tickers })).resolves.toBe(true);
  });

  it('returns true when it creates a brand-new enriched row', async () => {
    const yahoo = makeYahooMock({
      assetProfile: vi.fn().mockResolvedValue({ sector: 'Technology', industry: 'Software' }),
      fundProfile: vi.fn().mockResolvedValue({ category: 'Large Blend', quoteType: 'ETF' }),
    });
    const tickers = makeTickersMock();
    await expect(enrichTickerIfMissing('NEWT', { yahoo, tickers })).resolves.toBe(true);
  });

  it('returns true when Yahoo fails but the unclassified stub row is written', async () => {
    const yahoo = makeYahooMock({ assetProfile: vi.fn().mockRejectedValue(new Error('429')) });
    const tickers = makeTickersMock();
    await expect(enrichTickerIfMissing('NEWT', { yahoo, tickers })).resolves.toBe(true);
  });

  it('returns false when Yahoo fails for an EXISTING row (nothing written)', async () => {
    const yahoo = makeYahooMock({ assetProfile: vi.fn().mockRejectedValue(new Error('429')) });
    const tickers = makeTickersMock({ lookup: vi.fn().mockResolvedValue({ ...existingStock }) });
    await expect(enrichTickerIfMissing('AAPL', { yahoo, tickers })).resolves.toBe(false);
  });
});

describe('updateTicker52WeekAndDayChange (D-PT14 / Wave B D-WB6)', () => {
  it('fetches quoteFacts and writes via set52Week', async () => {
    const yahoo = makeYahooMock({
      quoteFacts: vi.fn().mockResolvedValue({
        fiftyTwoWeekLow: 61.1, fiftyTwoWeekHigh: 78.9,
        regularMarketChange: null, regularMarketPreviousClose: null,
      }),
    });
    const tickers = makeTickersMock();

    const wrote = await updateTicker52WeekAndDayChange('VTI', { yahoo, tickers });

    expect(wrote).toBe(true);
    expect(yahoo.quoteFacts).toHaveBeenCalledWith('VTI');
    expect(tickers.set52Week).toHaveBeenCalledWith('VTI', 61.1, 78.9);
    // Group independence (D-WB6): a null day group never writes.
    expect(tickers.setDayChange).not.toHaveBeenCalled();
  });

  it('writes a partial range (one field null) — better than dropping the fetched half', async () => {
    const yahoo = makeYahooMock({
      quoteFacts: vi.fn().mockResolvedValue({
        fiftyTwoWeekLow: 61.1, fiftyTwoWeekHigh: null,
        regularMarketChange: null, regularMarketPreviousClose: null,
      }),
    });
    const tickers = makeTickersMock();

    const wrote = await updateTicker52WeekAndDayChange('VTI', { yahoo, tickers });

    expect(wrote).toBe(true);
    expect(tickers.set52Week).toHaveBeenCalledWith('VTI', 61.1, null);
    expect(tickers.setDayChange).not.toHaveBeenCalled();
  });

  it('a both-null 52-week response with no day facts writes NOTHING (never clobbers stored values)', async () => {
    const yahoo = makeYahooMock({
      quoteFacts: vi.fn().mockResolvedValue({
        fiftyTwoWeekLow: null, fiftyTwoWeekHigh: null,
        regularMarketChange: null, regularMarketPreviousClose: null,
      }),
    });
    const tickers = makeTickersMock();

    const wrote = await updateTicker52WeekAndDayChange('VTI', { yahoo, tickers });

    expect(wrote).toBe(false);
    expect(tickers.set52Week).not.toHaveBeenCalled();
  });

  it('is best-effort: a Yahoo error returns false and writes nothing', async () => {
    const yahoo = makeYahooMock({
      quoteFacts: vi.fn().mockRejectedValue(new Error('429')),
    });
    const tickers = makeTickersMock();

    const wrote = await updateTicker52WeekAndDayChange('VTI', { yahoo, tickers });

    expect(wrote).toBe(false);
    expect(tickers.set52Week).not.toHaveBeenCalled();
    expect(tickers.setDayChange).not.toHaveBeenCalled();
  });

  it('is best-effort: a set52Week write failure returns false (never throws)', async () => {
    const yahoo = makeYahooMock({
      quoteFacts: vi.fn().mockResolvedValue({
        fiftyTwoWeekLow: 61.1, fiftyTwoWeekHigh: 78.9,
        regularMarketChange: null, regularMarketPreviousClose: null,
      }),
    });
    const tickers = makeTickersMock({
      set52Week: vi.fn().mockRejectedValue(new Error('locked')),
    });

    await expect(updateTicker52WeekAndDayChange('VTI', { yahoo, tickers })).resolves.toBe(false);
  });

  it('a day-change-only response writes via setDayChange and NOT set52Week', async () => {
    const yahoo = makeYahooMock({
      quoteFacts: vi.fn().mockResolvedValue({
        fiftyTwoWeekLow: null, fiftyTwoWeekHigh: null,
        regularMarketChange: 1.2, regularMarketPreviousClose: 237.6,
      }),
    });
    const tickers = makeTickersMock();
    const wrote = await updateTicker52WeekAndDayChange('VTI', { yahoo, tickers });
    expect(wrote).toBe(true);
    expect(tickers.setDayChange).toHaveBeenCalledWith('VTI', 1.2, 237.6);
    expect(tickers.set52Week).not.toHaveBeenCalled();
  });

  it('both groups present → both targeted writes fire', async () => {
    const yahoo = makeYahooMock({
      quoteFacts: vi.fn().mockResolvedValue({
        fiftyTwoWeekLow: 61.1, fiftyTwoWeekHigh: 78.9,
        regularMarketChange: -0.57, regularMarketPreviousClose: 154.8,
      }),
    });
    const tickers = makeTickersMock();
    const wrote = await updateTicker52WeekAndDayChange('VTI', { yahoo, tickers });
    expect(wrote).toBe(true);
    expect(tickers.set52Week).toHaveBeenCalledWith('VTI', 61.1, 78.9);
    expect(tickers.setDayChange).toHaveBeenCalledWith('VTI', -0.57, 154.8);
  });

  it('a partial day group (change only) still writes — the shipped partial-52-week semantics, per group', async () => {
    const yahoo = makeYahooMock({
      quoteFacts: vi.fn().mockResolvedValue({
        fiftyTwoWeekLow: null, fiftyTwoWeekHigh: null,
        regularMarketChange: 1.2, regularMarketPreviousClose: null,
      }),
    });
    const tickers = makeTickersMock();
    const wrote = await updateTicker52WeekAndDayChange('VTI', { yahoo, tickers });
    expect(wrote).toBe(true);
    expect(tickers.setDayChange).toHaveBeenCalledWith('VTI', 1.2, null);
  });

  it('an all-four-null response writes NOTHING (never clobbers either group)', async () => {
    const yahoo = makeYahooMock(); // default mock: all four null
    const tickers = makeTickersMock();
    const wrote = await updateTicker52WeekAndDayChange('VTI', { yahoo, tickers });
    expect(wrote).toBe(false);
    expect(tickers.set52Week).not.toHaveBeenCalled();
    expect(tickers.setDayChange).not.toHaveBeenCalled();
  });

  it('is best-effort: a setDayChange write failure returns false (never throws)', async () => {
    const yahoo = makeYahooMock({
      quoteFacts: vi.fn().mockResolvedValue({
        fiftyTwoWeekLow: null, fiftyTwoWeekHigh: null,
        regularMarketChange: 1.2, regularMarketPreviousClose: 237.6,
      }),
    });
    const tickers = makeTickersMock({ setDayChange: vi.fn().mockRejectedValue(new Error('locked')) });
    await expect(updateTicker52WeekAndDayChange('VTI', { yahoo, tickers })).resolves.toBe(false);
  });
});

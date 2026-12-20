import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { runMigrations } from '@/db/migrations';
import { TickersRepo } from '@/domain/tickers';
import type { Ticker } from '@/types/schema';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const loadInitialMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0001_initial.sql'), 'utf-8');

const loadSeedTickersMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0006_seed_tickers.sql'), 'utf-8');

const loadAccentColorsMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0015_add_accent_colors.sql'), 'utf-8');

const loadSectorIndustryMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0016_add_ticker_sector_industry.sql'), 'utf-8');

const loadTicker52WeekMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0053_ticker_52_week.sql'), 'utf-8');

const loadTickerDayChangeMigration = () =>
  readFileSync(resolve(__dirname, '../../src/db/migrations/0055_ticker_day_change.sql'), 'utf-8');

const sampleTicker = (): Ticker => ({
  ticker: 'VTI',
  name: 'Vanguard Total Stock Market ETF',
  assetClass: 'US_TOTAL_MARKET',
  leverageFactor: 1.0,
  direction: 'LONG',
  userAdded: false,
  accentColor: null,
  sector: null,
  industry: null,
});

describe('TickersRepo', () => {
  let db: SqliteAdapter;
  let repo: TickersRepo;

  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, [
      { version: '0001_initial', sql: loadInitialMigration() },
      { version: '0015_add_accent_colors', sql: loadAccentColorsMigration() },
      { version: '0016_add_ticker_sector_industry', sql: loadSectorIndustryMigration() },
      // 0053 is required since upsert writes the 52-week columns (deviation #5).
      { version: '0053_ticker_52_week', sql: loadTicker52WeekMigration() },
      // 0055 is required since upsert writes the day-change columns (same class).
      { version: '0055_ticker_day_change', sql: loadTickerDayChangeMigration() },
    ]);
    repo = new TickersRepo(db);
  });

  afterEach(async () => {
    await db.close();
  });

  it('returns empty array on fresh schema', async () => {
    const all = await repo.list();
    expect(all).toEqual([]);
  });

  it('lookup returns null when no match', async () => {
    const result = await repo.lookup('NONEXISTENT');
    expect(result).toBeNull();
  });

  it('lookup returns parsed Ticker after upsert', async () => {
    await repo.upsert(sampleTicker());
    const found = await repo.lookup('VTI');
    expect(found).not.toBeNull();
    expect(found?.ticker).toBe('VTI');
    expect(found?.name).toBe('Vanguard Total Stock Market ETF');
    expect(found?.assetClass).toBe('US_TOTAL_MARKET');
    expect(found?.leverageFactor).toBe(1.0);
    expect(found?.direction).toBe('LONG');
    expect(found?.userAdded).toBe(false);
  });

  it('upsert inserts a new ticker and it appears in list()', async () => {
    await repo.upsert(sampleTicker());
    const all = await repo.list();
    expect(all).toHaveLength(1);
    expect(all[0].ticker).toBe('VTI');
  });

  it('upsert updates an existing ticker (replace path)', async () => {
    await repo.upsert(sampleTicker());
    await repo.upsert({ ...sampleTicker(), name: 'Updated Name', leverageFactor: 2.0 });
    const all = await repo.list();
    expect(all).toHaveLength(1);
    expect(all[0].name).toBe('Updated Name');
    expect(all[0].leverageFactor).toBe(2.0);
  });

  it('delete removes the ticker', async () => {
    await repo.upsert(sampleTicker());
    await repo.delete('VTI');
    const all = await repo.list();
    expect(all).toEqual([]);
  });

  it('delete is a no-op for nonexistent ticker', async () => {
    await expect(repo.delete('NONEXISTENT')).resolves.toBeUndefined();
  });

  it('listUserAdded returns only user_added=true rows', async () => {
    const seedTicker: Ticker = { ...sampleTicker(), ticker: 'VTI', userAdded: false };
    const userAddedTicker: Ticker = {
      ticker: 'CUSTOM',
      name: 'Custom Fund',
      assetClass: 'OTHER',
      leverageFactor: 1.0,
      direction: 'LONG',
      userAdded: true,
      accentColor: null,
      sector: null,
      industry: null,
    };

    await repo.upsert(seedTicker);
    await repo.upsert(userAddedTicker);

    const userAdded = await repo.listUserAdded();
    expect(userAdded).toHaveLength(1);
    expect(userAdded[0].ticker).toBe('CUSTOM');
    expect(userAdded[0].userAdded).toBe(true);
  });

  it('listUserAdded returns empty when no user-added tickers', async () => {
    await repo.upsert(sampleTicker());
    const userAdded = await repo.listUserAdded();
    expect(userAdded).toEqual([]);
  });

  it('upsert rejects invalid ticker schema', async () => {
    await expect(
      repo.upsert({
        ticker: '',
        name: null,
        assetClass: 'US_TOTAL_MARKET',
        leverageFactor: 1.0,
        direction: 'LONG',
        userAdded: false,
        accentColor: null,
        sector: null,
        industry: null,
      })
    ).rejects.toThrow();
  });

  it('upsert handles nullable name', async () => {
    await repo.upsert({ ...sampleTicker(), name: null });
    const found = await repo.lookup('VTI');
    expect(found?.name).toBeNull();
  });

  it('round-trips accentColor through upsert', async () => {
    await repo.upsert({ ...sampleTicker(), accentColor: '#f58518' });
    expect((await repo.lookup('VTI'))?.accentColor).toBe('#f58518');
  });

  it('setAccentColor changes only the color column', async () => {
    await repo.upsert(sampleTicker());
    await repo.setAccentColor('VTI', '#54a24b');
    const t = await repo.lookup('VTI');
    expect(t?.accentColor).toBe('#54a24b');
    expect(t?.name).toBe('Vanguard Total Stock Market ETF'); // unchanged
    expect(t?.assetClass).toBe('US_TOTAL_MARKET'); // unchanged
    await repo.setAccentColor('VTI', null);
    expect((await repo.lookup('VTI'))?.accentColor).toBeNull();
  });

  it('round-trips sector and industry through upsert', async () => {
    await repo.upsert({
      ...sampleTicker(),
      sector: 'Technology',
      industry: 'Software—Infrastructure',
    });
    const found = await repo.lookup('VTI');
    expect(found?.sector).toBe('Technology');
    expect(found?.industry).toBe('Software—Infrastructure');
  });

  it('round-trips null sector and industry through upsert', async () => {
    await repo.upsert({
      ...sampleTicker(),
      sector: 'Technology',
      industry: 'Software',
    });
    // Now clear them.
    await repo.upsert({ ...sampleTicker(), sector: null, industry: null });
    const found = await repo.lookup('VTI');
    expect(found?.sector).toBeNull();
    expect(found?.industry).toBeNull();
  });
});

describe('TickersRepo: the small writes of a market-data refresh (v1.8.0 r19, C042)', () => {
  let db: SqliteAdapter;
  let repo: TickersRepo;

  const full = (): Ticker => ({
    ...sampleTicker(),
    name: 'Named by hand', assetClass: 'INTL_DEVELOPED', leverageFactor: 2, direction: 'SHORT', userAdded: true,
    accentColor: '#54a24b', sector: 'Technology', industry: 'Software',
    fiftyTwoWeekLow: 10, fiftyTwoWeekHigh: 20, regularMarketChange: -1, regularMarketPreviousClose: 15,
  });

  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, [
      { version: '0001_initial', sql: loadInitialMigration() },
      { version: '0015_add_accent_colors', sql: loadAccentColorsMigration() },
      { version: '0016_add_ticker_sector_industry', sql: loadSectorIndustryMigration() },
      { version: '0053_ticker_52_week', sql: loadTicker52WeekMigration() },
      { version: '0055_ticker_day_change', sql: loadTickerDayChangeMigration() },
    ]);
    repo = new TickersRepo(db);
  });

  afterEach(async () => {
    await db.close();
  });

  it('insertIfAbsent writes a new row whole and says so', async () => {
    expect(await repo.insertIfAbsent(full())).toBe(true);
    expect(await repo.lookup('VTI')).toEqual(full());
  });

  it('insertIfAbsent leaves a row that is there as it is and says so', async () => {
    await repo.upsert(full());
    expect(await repo.insertIfAbsent(sampleTicker())).toBe(false);
    expect(await repo.lookup('VTI')).toEqual(full());
  });

  it('insertIfAbsent rejects an invalid ticker as upsert does', async () => {
    await expect(repo.insertIfAbsent({ ...sampleTicker(), leverageFactor: -1 })).rejects.toThrow();
    expect(await repo.lookup('VTI')).toBeNull();
  });

  it('setSectorIndustry writes those two columns and no other', async () => {
    await repo.upsert(full());
    await repo.upsert({ ...full(), ticker: 'OTHR' });
    expect(await repo.setSectorIndustry('VTI', 'Energy', 'Oil & Gas')).toBe(true);
    expect(await repo.lookup('VTI')).toEqual({ ...full(), sector: 'Energy', industry: 'Oil & Gas' });
    expect(await repo.lookup('OTHR')).toEqual({ ...full(), ticker: 'OTHR' });
  });

  it('setSectorIndustry keeps what is saved where the answer had nothing', async () => {
    await repo.upsert(full());
    await repo.setSectorIndustry('VTI', null, 'Semiconductors');
    expect(await repo.lookup('VTI')).toEqual({ ...full(), industry: 'Semiconductors' });
    await repo.setSectorIndustry('VTI', 'Energy', null);
    expect(await repo.lookup('VTI')).toEqual({ ...full(), sector: 'Energy', industry: 'Semiconductors' });
  });

  it('setSectorIndustry makes no row for a ticker that is not there and says so', async () => {
    expect(await repo.setSectorIndustry('GONE', 'Energy', 'Oil & Gas')).toBe(false);
    expect(await repo.lookup('GONE')).toBeNull();
  });

  const unreached = (): Ticker => ({ ...full(), name: null, assetClass: 'OTHER', leverageFactor: 1, direction: 'LONG' });
  const learned = {
    name: 'Large Value', assetClass: 'US_LARGE_CAP', leverageFactor: 3, direction: 'SHORT', sector: 'Energy', industry: 'Oil & Gas',
  } as const;

  it('fillUnreached writes what was learned into a row nobody has classified, and no other column (C070)', async () => {
    await repo.upsert(unreached());
    await repo.upsert({ ...unreached(), ticker: 'OTHR' });
    expect(await repo.fillUnreached('VTI', learned)).toBe(true);
    expect(await repo.lookup('VTI')).toEqual({ ...unreached(), ...learned });
    expect(await repo.lookup('OTHR')).toEqual({ ...unreached(), ticker: 'OTHR' });
  });

  it('fillUnreached keeps a saved sector and industry where the answer had none', async () => {
    await repo.upsert(unreached());
    await repo.fillUnreached('VTI', { ...learned, sector: null, industry: null });
    expect(await repo.lookup('VTI')).toEqual({ ...unreached(), ...learned, sector: 'Technology', industry: 'Software' });
  });

  it.each<[string, Partial<Ticker>]>([
    ['name', { name: 'Named by hand' }],
    ['class', { assetClass: 'REAL_ESTATE' }],
    ['leverage', { leverageFactor: 2 }],
    ['direction', { direction: 'SHORT' }],
  ])('fillUnreached leaves a row that has a %s as it is and says so', async (_what, known) => {
    await repo.upsert({ ...unreached(), ...known });
    expect(await repo.fillUnreached('VTI', learned)).toBe(false);
    expect(await repo.lookup('VTI')).toEqual({ ...unreached(), ...known });
  });

  it('fillUnreached makes no row for a ticker that is not there and says so', async () => {
    expect(await repo.fillUnreached('GONE', learned)).toBe(false);
    expect(await repo.lookup('GONE')).toBeNull();
  });
});

describe('TickersRepo — 52-week (0053) + day-change (0055) fields', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, [
      { version: '0001_initial', sql: loadInitialMigration() },
      { version: '0015_add_accent_colors', sql: loadAccentColorsMigration() },
      { version: '0016_add_ticker_sector_industry', sql: loadSectorIndustryMigration() },
      { version: '0053_ticker_52_week', sql: loadTicker52WeekMigration() },
      { version: '0055_ticker_day_change', sql: loadTickerDayChangeMigration() },
    ]);
  });

  afterEach(async () => {
    await db.close();
  });

  it('round-trips the 52-week fields and defaults them null when omitted (0053)', async () => {
    const repo = new TickersRepo(db);
    await repo.upsert({
      ticker: 'RNG', name: null, assetClass: 'OTHER', leverageFactor: 1.0,
      direction: 'LONG', userAdded: false, accentColor: null, sector: null, industry: null,
      fiftyTwoWeekLow: 61.1, fiftyTwoWeekHigh: 78.9,
    });
    expect(await repo.lookup('RNG')).toMatchObject({ fiftyTwoWeekLow: 61.1, fiftyTwoWeekHigh: 78.9 });
    // Omitted on input → Zod default(null) fills them (the leverageFactor precedent).
    await repo.upsert({
      ticker: 'OMIT', name: null, assetClass: 'OTHER', leverageFactor: 1.0,
      direction: 'LONG', userAdded: false, accentColor: null, sector: null, industry: null,
    });
    expect(await repo.lookup('OMIT')).toMatchObject({ fiftyTwoWeekLow: null, fiftyTwoWeekHigh: null });
  });

  it('set52Week updates in place; a full-object re-upsert preserves the fields (deviation #5)', async () => {
    const repo = new TickersRepo(db);
    await repo.upsert({
      ticker: 'KEEP', name: null, assetClass: 'OTHER', leverageFactor: 1.0,
      direction: 'LONG', userAdded: false, accentColor: null, sector: null, industry: null,
    });
    await repo.set52Week('KEEP', 10.5, 20.25);
    expect(await repo.lookup('KEEP')).toMatchObject({ fiftyTwoWeekLow: 10.5, fiftyTwoWeekHigh: 20.25 });
    // The enrichment idiom: spread the existing row, overwrite sector/industry.
    const existing = (await repo.lookup('KEEP'))!;
    await repo.upsert({ ...existing, sector: 'Technology', industry: 'Software' });
    expect(await repo.lookup('KEEP')).toMatchObject({
      fiftyTwoWeekLow: 10.5, fiftyTwoWeekHigh: 20.25, sector: 'Technology',
    });
    // set52Week on a missing ticker is a no-op, never an insert.
    await repo.set52Week('GHOST', 1, 2);
    expect(await repo.lookup('GHOST')).toBeNull();
  });

  it('round-trips the day-change fields — SIGNED change — and defaults them null when omitted (0055)', async () => {
    const repo = new TickersRepo(db);
    await repo.upsert({
      ticker: 'DAY', name: null, assetClass: 'OTHER', leverageFactor: 1.0,
      direction: 'LONG', userAdded: false, accentColor: null, sector: null, industry: null,
      regularMarketChange: -0.57, regularMarketPreviousClose: 154.8,
    });
    expect(await repo.lookup('DAY')).toMatchObject({
      regularMarketChange: -0.57, regularMarketPreviousClose: 154.8,
    });
    await repo.upsert({
      ticker: 'OMIT2', name: null, assetClass: 'OTHER', leverageFactor: 1.0,
      direction: 'LONG', userAdded: false, accentColor: null, sector: null, industry: null,
    });
    expect(await repo.lookup('OMIT2')).toMatchObject({
      regularMarketChange: null, regularMarketPreviousClose: null,
    });
  });

  it('setDayChange updates in place; a full-object re-upsert preserves the fields (deviation-#5 class)', async () => {
    const repo = new TickersRepo(db);
    await repo.upsert({
      ticker: 'KEEP2', name: null, assetClass: 'OTHER', leverageFactor: 1.0,
      direction: 'LONG', userAdded: false, accentColor: null, sector: null, industry: null,
    });
    await repo.setDayChange('KEEP2', 1.2, 237.6);
    expect(await repo.lookup('KEEP2')).toMatchObject({
      regularMarketChange: 1.2, regularMarketPreviousClose: 237.6,
    });
    // The enrichment idiom: spread the existing row, overwrite sector/industry —
    // must NOT clobber the day-change fields (13-column upsert).
    const existing = (await repo.lookup('KEEP2'))!;
    await repo.upsert({ ...existing, sector: 'Technology', industry: 'Software' });
    expect(await repo.lookup('KEEP2')).toMatchObject({
      regularMarketChange: 1.2, regularMarketPreviousClose: 237.6, sector: 'Technology',
    });
    // setDayChange on a missing ticker is a no-op, never an insert.
    await repo.setDayChange('GHOST2', 1, 2);
    expect(await repo.lookup('GHOST2')).toBeNull();
  });

  it('set52Week and setDayChange are independent — neither write touches the other group', async () => {
    const repo = new TickersRepo(db);
    await repo.upsert({
      ticker: 'IND', name: null, assetClass: 'OTHER', leverageFactor: 1.0,
      direction: 'LONG', userAdded: false, accentColor: null, sector: null, industry: null,
    });
    await repo.set52Week('IND', 200, 250);
    await repo.setDayChange('IND', 1.2, 237.6);
    expect(await repo.lookup('IND')).toMatchObject({
      fiftyTwoWeekLow: 200, fiftyTwoWeekHigh: 250,
      regularMarketChange: 1.2, regularMarketPreviousClose: 237.6,
    });
    await repo.setDayChange('IND', -0.3, 239.1);
    expect(await repo.lookup('IND')).toMatchObject({
      fiftyTwoWeekLow: 200, fiftyTwoWeekHigh: 250,   // untouched by the day write
      regularMarketChange: -0.3, regularMarketPreviousClose: 239.1,
    });
  });
});

describe('TickersRepo with seed migration', () => {
  let db: SqliteAdapter;
  let repo: TickersRepo;

  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, [
      { version: '0001_initial', sql: loadInitialMigration() },
      { version: '0006_seed_tickers', sql: loadSeedTickersMigration() },
      { version: '0015_add_accent_colors', sql: loadAccentColorsMigration() },
      { version: '0016_add_ticker_sector_industry', sql: loadSectorIndustryMigration() },
      // 0053 is required since upsert writes the 52-week columns (deviation #5).
      { version: '0053_ticker_52_week', sql: loadTicker52WeekMigration() },
      // 0055 is required since upsert writes the day-change columns (same class).
      { version: '0055_ticker_day_change', sql: loadTickerDayChangeMigration() },
    ]);
    repo = new TickersRepo(db);
  });

  afterEach(async () => {
    await db.close();
  });

  it('seeds VTI as US_TOTAL_MARKET', async () => {
    const t = await repo.lookup('VTI');
    expect(t).not.toBeNull();
    expect(t!.assetClass).toBe('US_TOTAL_MARKET');
    expect(t!.leverageFactor).toBe(1.0);
  });

  it('seeds TQQQ as US_LARGE_CAP with leverage 3x', async () => {
    const t = await repo.lookup('TQQQ');
    expect(t!.leverageFactor).toBe(3.0);
    expect(t!.direction).toBe('LONG');
  });

  it('seeds BTC-USD as CRYPTO', async () => {
    const t = await repo.lookup('BTC-USD');
    expect(t!.assetClass).toBe('CRYPTO');
  });

  it('seeds SPY as US_LARGE_CAP with userAdded false', async () => {
    const t = await repo.lookup('SPY');
    expect(t).not.toBeNull();
    expect(t!.assetClass).toBe('US_LARGE_CAP');
    expect(t!.userAdded).toBe(false);
  });

  it('seeds BND as US_BONDS with userAdded false', async () => {
    const t = await repo.lookup('BND');
    expect(t).not.toBeNull();
    expect(t!.assetClass).toBe('US_BONDS');
    expect(t!.userAdded).toBe(false);
  });

  it('seeds AAPL as SINGLE_STOCK with userAdded false', async () => {
    const t = await repo.lookup('AAPL');
    expect(t).not.toBeNull();
    expect(t!.assetClass).toBe('SINGLE_STOCK');
    expect(t!.leverageFactor).toBe(1.0);
    expect(t!.userAdded).toBe(false);
  });

  it('seeds SQQQ as SHORT direction', async () => {
    const t = await repo.lookup('SQQQ');
    expect(t).not.toBeNull();
    expect(t!.direction).toBe('SHORT');
  });

  it('seeds GLD as COMMODITIES', async () => {
    const t = await repo.lookup('GLD');
    expect(t).not.toBeNull();
    expect(t!.assetClass).toBe('COMMODITIES');
  });

  it('list() returns at least 150 rows from seed', async () => {
    const all = await repo.list();
    expect(all.length).toBeGreaterThanOrEqual(150);
  });

  it('seed is idempotent (running migration twice does not throw)', async () => {
    const sql = loadSeedTickersMigration();
    await expect(
      runMigrations(db, [{ version: '0006_seed_tickers_dup', sql }])
    ).resolves.not.toThrow();
    const all = await repo.list();
    expect(all.length).toBeGreaterThanOrEqual(150);
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { MerchantSeedRepo } from '@/domain/merchant-seed';
import { categorize } from '@/lib/categorize';
import { cleanMerchant } from '@/pdf/layout';
import type { MerchantOverride, MerchantSeed } from '@/types/schema';

let db: SqliteAdapter;
let seeds: MerchantSeed[];
beforeAll(async () => {
  db = new SqliteAdapter(':memory:');
  await runMigrations(db, await loadAllMigrations());
  seeds = await new MerchantSeedRepo(db).list();
});
afterAll(async () => {
  await db.close();
});

const own = (pattern: string, categoryId: number): MerchantOverride => ({
  householdId: 1,
  merchantPattern: pattern,
  categoryId,
});

describe('categorize reads merchant and shipped name as words (G1-09)', () => {
  it('the shipped names spell & as AND', () => {
    const names = seeds.map((s) => s.merchantPattern);
    expect(names).toEqual(expect.arrayContaining(['PG AND E', 'AT AND T', 'PSE AND G', 'H AND M', 'STOP AND SHOP', 'CRATE AND BARREL']));
    expect(names.some((n) => n.includes('&'))).toBe(false);
  });

  it.each([
    ['PG&E/EZ-PAY 800-743-5000 CA', 10],
    ['PG & E UTILITY', 10],
    ['PGANDE WEB ONLINE', 10],
    ['AT&T *PAYMENT 800-288-2020 TX', 35],
    ['PSE&G ELECTRIC 800-436-7734 NJ', 10],
    ['H&M 0123 SAN FRANCISCO CA', 37],
    ['STOP & SHOP 0412 BOSTON MA', 33],
    ['STOP&SHOP 0412', 33],
    ['CRATE & BARREL #4412', 13],
  ])("'&' and AND are the same word: %s -> %i", (raw, categoryId) => {
    expect(categorize(cleanMerchant(raw), [], seeds)).toBe(categoryId);
  });

  it.each([
    ['CITY OF DAVIS UTILITIES', 24],
    ['AAA AUTOMOBILE CLUB', 17],
    ['SUNPASS PREPAY', 41],
    ['CAPITAL ONE MOBILE PMT', 17],
    ['CANVAS PRINTS LLC', 39],
    ['CHILTON MEDICAL CENTER', 23],
  ])('%s holds a shipped name only as part of a longer word, so it is not filed under %i', (merchant, wrong) => {
    expect(categorize(merchant, [], seeds)).not.toBe(wrong);
    expect(categorize(merchant, [], seeds)).toBeNull();
  });

  it.each([
    ['SHELL OIL 57444322', 17],
    ['WENDY\'S #4410', 32],
    ['MCDONALD\'S F1234', 32],
    ['UBER *TRIP HELP.UBER.COM', 34],
    ['UBER EATS SF', 32],
    ['APPLE.COM/BILL', 39],
    ['CHICK-FIL-A #02213', 32],
    ['HEB #455', 33],
    ['TARGET.COM', 37],
    ['STARBUCKS STORE 12345', 32],
  ])('a name that starts a word still matches, the longest first: %s -> %i', (merchant, categoryId) => {
    expect(categorize(cleanMerchant(merchant), [], seeds)).toBe(categoryId);
  });

  it.each([
    ['EXXONMOBIL 4567', 17],
    ['ALDI74001 CHICAGO IL', 33],
    ['SHELL57444322', 17],
  ])('a short name glued to another shipped name or to a store number is still a word: %s -> %i', (merchant, categoryId) => {
    expect(categorize(merchant, [], seeds)).toBe(categoryId);
  });

  it('every shipped name finds its own category in its own spelling', () => {
    const misses = seeds
      .filter((s) => categorize(s.merchantPattern, [], seeds) !== s.categoryId)
      .map((s) => s.merchantPattern);
    expect(misses).toEqual([]);
  });

  it("a household's own rule still comes first and keeps the matches it has today", () => {
    expect(categorize('STARBUCKS RESERVE', [own('BUCKS RES', 25)], seeds)).toBe(25);
    expect(categorize('CITY OF DAVIS UTILITIES', [own('AVIS', 10)], seeds)).toBe(10);
    expect(categorize('PG&E/EZ-PAY 800-743-5000', [own('PG&E/EZ-PAY 800-743-5000', 35)], seeds)).toBe(35);
  });

  it("a household's own rule gains the '&' spelling", () => {
    expect(categorize('STOP & SHOP 0412', [own('STOP AND SHOP 0412', 37)], seeds)).toBe(37);
    expect(categorize('STOP AND SHOP 0412', [own('STOP & SHOP 0412', 37)], seeds)).toBe(37);
    expect(categorize('PG AND E/EZ-PAY', [own('PG&E/EZ-PAY', 35)], seeds)).toBe(35);
    expect(categorize('AT&T WIRELESS', [own('AT AND T', 39)], seeds)).toBe(39);
  });

  it("the '&' spelling does not let a household's rule match letters the AND adds", () => {
    expect(categorize('PG&E', [own('AN', 25)], seeds)).toBe(10);
  });
});

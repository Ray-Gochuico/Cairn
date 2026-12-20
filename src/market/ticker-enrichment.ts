// src/market/ticker-enrichment.ts
import type { YahooClient } from './yahoo-client';
import type { TickersRepo } from '@/domain/tickers';
import { FUND_ASSET_CLASSES } from './fund-holdings-sync';
import { detectLeverage } from '@/lib/leverage-detection';
import type { AssetClass, Ticker } from '@/types/schema';

function mapYahooCategoryToAssetClass(category: string | null, quoteType: string | null): AssetClass {
  if (quoteType === 'CRYPTOCURRENCY') return 'CRYPTO';
  if (quoteType === 'EQUITY') return 'SINGLE_STOCK';
  if (!category) return 'OTHER';
  const c = category.toLowerCase();
  // Check international/foreign before domestic cap-size checks because
  // Morningstar uses names like "Foreign Large Blend" that would otherwise
  // match the "large blend" domestic rule.
  if (c.includes('foreign') || c.includes('international') || c.includes('developed')) return 'INTL_DEVELOPED';
  if (c.includes('emerging')) return 'EMERGING_MARKETS';
  if (c.includes('total stock')) return 'US_TOTAL_MARKET';
  if (c.includes('large blend') || c.includes('large growth') || c.includes('large value')) return 'US_LARGE_CAP';
  if (c.includes('mid')) return 'US_MID_CAP';
  if (c.includes('small')) return 'US_SMALL_CAP';
  if (c.includes('tips')) return 'TIPS';
  if (c.includes('bond')) return 'US_BONDS';
  if (c.includes('real estate')) return 'REAL_ESTATE';
  if (c.includes('commodit')) return 'COMMODITIES';
  return 'OTHER';
}

// Contract (W19): a ticker is "unclassified / needs user attention" if it
// has no row OR (name IS NULL AND asset_class = 'OTHER') — exactly the
// stub shape written below. name IS NULL alone is NOT a failure signal:
// a successful equity/crypto enrichment also leaves name null (Yahoo's
// Morningstar category is null for quoteType EQUITY) while setting a
// real assetClass. The Investments banner mirrors this predicate.
const UNREACHED = { name: null, assetClass: 'OTHER', leverageFactor: 1.0, direction: 'LONG' } as const;

function isUnreached(row: Ticker): boolean {
  return row.name === null && row.assetClass === 'OTHER' && row.leverageFactor === 1 && row.direction === 'LONG';
}

/**
 * Best-effort sector/industry enrichment for one ticker. Returns TRUE when
 * any tickers-table row was written (re-enrichment, first-encounter row, or
 * the unclassified stub on a Yahoo failure) so callers know whether the
 * tickers store needs a refeed (round-2 C2); FALSE when nothing was written.
 */
export async function enrichTickerIfMissing(
  ticker: string,
  deps: { yahoo: YahooClient; tickers: TickersRepo },
): Promise<boolean> {
  const existing = await deps.tickers.lookup(ticker);
  const classified = existing !== null && !isUnreached(existing);
  // A stock's null sector means either (a) it pre-dates migration 0016, or
  // (b) Yahoo couldn't classify it on a previous attempt — either way,
  // retry on the next refresh until something non-null comes back.
  if (classified && (existing.sector || FUND_ASSET_CLASSES.has(existing.assetClass))) return false;
  if (deps.yahoo.unreachable) return false;

  try {
    // A classified ticker only needs assetProfile for the sector backfill.
    // New and unreached tickers need both calls.
    const [assetAnswer, fundAnswer] = await Promise.allSettled([
      deps.yahoo.assetProfile(ticker),
      classified ? null : deps.yahoo.fundProfile(ticker),
    ]);
    const { sector, industry } = assetAnswer.status === 'fulfilled' ? assetAnswer.value : { sector: null, industry: null };
    const fund = fundAnswer.status === 'fulfilled' ? fundAnswer.value : null;
    const kind = fund
      ? {
          name: fund.category,
          assetClass: mapYahooCategoryToAssetClass(fund.category, fund.quoteType),
          ...detectLeverage(ticker, fund.category),
        }
      : UNREACHED;

    if (!existing) {
      return await deps.tickers.insertIfAbsent({ ticker, ...kind, userAdded: false, accentColor: null, sector, industry });
    }
    const learned =
      kind.name !== null || kind.assetClass !== 'OTHER' ||
      (sector ?? existing.sector) !== existing.sector || (industry ?? existing.industry) !== existing.industry;
    if (!learned) return false;
    return classified
      ? await deps.tickers.setSectorIndustry(ticker, sector, industry)
      : await deps.tickers.fillUnreached(ticker, { ...kind, sector, industry });
  } catch {
    // Swallow — function must remain best-effort.
    return false;
  }
}

/**
 * Refresh the 52-week range AND regular-market day change for one ticker
 * (D-P4 revised / D-PT14 / Wave B D-WB6). Runs on EVERY refresh — both fact
 * groups drift daily/weekly, so fetch-if-missing would silently stale-date
 * them; every-refresh also auto-backfills rows that pre-date migrations
 * 0053/0055. ONE quoteFacts call (modules summaryDetail + price — the same
 * single network request the 52-week fetch already made), then TWO
 * group-independent targeted writes: a group writes only when at least one
 * of its fields came back, so a missing Yahoo module for one group never
 * clobbers the other group's stored values. Partial groups write (the
 * shipped partial-52-week semantics, applied per group). Best-effort like
 * enrichTickerIfMissing: errors are swallowed → false. Row creation stays
 * enrichTickerIfMissing's job — both writes are missing-row no-ops.
 */
export async function updateTicker52WeekAndDayChange(
  ticker: string,
  deps: { yahoo: YahooClient; tickers: TickersRepo },
): Promise<boolean> {
  try {
    const facts = await deps.yahoo.quoteFacts(ticker);
    let wrote = false;
    if (facts.fiftyTwoWeekLow !== null || facts.fiftyTwoWeekHigh !== null) {
      await deps.tickers.set52Week(ticker, facts.fiftyTwoWeekLow, facts.fiftyTwoWeekHigh);
      wrote = true;
    }
    if (facts.regularMarketChange !== null || facts.regularMarketPreviousClose !== null) {
      await deps.tickers.setDayChange(ticker, facts.regularMarketChange, facts.regularMarketPreviousClose);
      wrote = true;
    }
    return wrote;
  } catch {
    return false;
  }
}

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { AccountsRepo } from '@/domain/accounts';
import { HoldingsRepo } from '@/domain/holdings';
import { commitHoldingImport } from '@/lib/import/commit/holding';
import type { HoldingResolved } from '@/lib/import/validators/holding';
import type { PreviewRow, RawRow } from '@/lib/import/types';
import { AccountType } from '@/types/enums';

function makeRow(
  rowId: number,
  status: PreviewRow['status'],
  resolved: HoldingResolved,
  existingId?: number,
  raw: RawRow = {},
): PreviewRow<HoldingResolved> {
  return { rowId, raw, resolved, status, errors: [], existingId };
}

describe('commitHoldingImport', () => {
  let db: SqliteAdapter;
  let accountsRepo: AccountsRepo;
  let holdingsRepo: HoldingsRepo;
  let accountId: number;

  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, await loadAllMigrations());
    accountsRepo = new AccountsRepo(db);
    holdingsRepo = new HoldingsRepo(db);
    accountId = await accountsRepo.create({
      householdId: 1,
      ownerPersonId: null,
      beneficiaryDependentId: null,
      name: 'Brokerage',
      institution: null,
      type: AccountType.ACCOUNT_BROKERAGE,
      cryptoWalletAddress: null,
      autoFetchEnabled: false,
      excludedFromNetWorth: false,
      allowMargin: false,
      stateOfPlan: null,
      accentColor: null,
      hasEmployerMatch: null,
      employerMatchPct: null,
      employerMatchLimitPct: null,
      allowsMegaBackdoorRollover: null,
      hasHighFees: null,
      apyRate: null,
    });
  });

  afterEach(async () => {
    await db.close();
  });

  it('inserts new holdings', async () => {
    const res = await commitHoldingImport(
      [
        makeRow(0, 'new', { accountId, ticker: 'AAPL', shareCount: 10, costBasis: 150, targetAllocationPct: null }),
        makeRow(1, 'new', { accountId, ticker: 'VTI', shareCount: 250, costBasis: 200, targetAllocationPct: null }),
      ],
      { db, holdings: holdingsRepo },
    );
    expect(res.inserted).toBe(2);
    const all = await holdingsRepo.listAll();
    expect(all.map((h) => h.ticker).sort()).toEqual(['AAPL', 'VTI']);
  });

  it('updates an existing holding on status=update', async () => {
    const id = await holdingsRepo.create({ accountId, ticker: 'AAPL', shareCount: 5, costBasis: null, targetAllocationPct: null });
    const res = await commitHoldingImport(
      [makeRow(0, 'update', { accountId, ticker: 'AAPL', shareCount: 12, costBasis: 160, targetAllocationPct: null }, id, {
        account_name: 'Brokerage', ticker: 'AAPL', share_count: '12', cost_basis_per_share: '160',
      })],
      { db, holdings: holdingsRepo },
    );
    expect(res.updated).toBe(1);
    const found = await holdingsRepo.findById(id);
    expect(found?.shareCount).toBe(12);
    expect(found?.costBasis).toBe(160);
  });

  it('skips error rows', async () => {
    const res = await commitHoldingImport(
      [makeRow(0, 'error', { accountId, ticker: '', shareCount: 0, costBasis: null, targetAllocationPct: null })],
      { db, holdings: holdingsRepo },
    );
    expect(res.skipped).toBe(1);
    expect(res.inserted).toBe(0);
  });

  it('rolls back on a write failure', async () => {
    await expect(
      commitHoldingImport(
        [
          makeRow(0, 'new', { accountId, ticker: 'GOOD', shareCount: 1, costBasis: null, targetAllocationPct: null }),
          // Empty ticker fails Zod's min(1) at repo level → throws
          makeRow(1, 'new', { accountId, ticker: '', shareCount: 1, costBasis: null, targetAllocationPct: null }),
        ],
        { db, holdings: holdingsRepo },
      ),
    ).rejects.toThrow();
    const all = await holdingsRepo.listAll();
    expect(all).toHaveLength(0);
  });

  it('rolls back a VALID earlier UPDATE when a later row fails at SQL time (executeBatch atomicity)', async () => {
    // The empty-ticker case above aborts during statement collection (Zod,
    // before any write). This proves the atomic primitive itself across a
    // MIXED update+insert batch: row 0 updates an existing holding (a write
    // inside the batch), row 1 inserts with a non-existent account_id which
    // passes Zod but fails the FK constraint WHEN THE BATCH RUNS. Because both
    // statements run on one connection inside a real transaction, the FK error
    // rolls back row 0's update too — the holding must keep its original value.
    const id = await holdingsRepo.create({ accountId, ticker: 'AAPL', shareCount: 5, costBasis: null, targetAllocationPct: null });
    await expect(
      commitHoldingImport(
        [
          makeRow(0, 'update', { accountId, ticker: 'AAPL', shareCount: 99, costBasis: 160, targetAllocationPct: null }, id, {
            account_name: 'Brokerage', ticker: 'AAPL', share_count: '99', cost_basis_per_share: '160',
          }),
          makeRow(1, 'new', { accountId: 999999, ticker: 'VTI', shareCount: 1, costBasis: null, targetAllocationPct: null }),
        ],
        { db, holdings: holdingsRepo },
      ),
    ).rejects.toThrow();
    const found = await holdingsRepo.findById(id);
    expect(found?.shareCount, 'the earlier UPDATE must be rolled back by the failed batch').toBe(5);
    const all = await holdingsRepo.listAll();
    expect(all, 'no new holding should survive the failed batch').toHaveLength(1);
  });
});

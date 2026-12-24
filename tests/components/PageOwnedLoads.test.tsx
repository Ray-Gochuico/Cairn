import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ComponentType } from 'react';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { AccountsRepo } from '@/domain/accounts';
import { AccountSnapshotsRepo } from '@/domain/snapshots';
import { SnapshotSource } from '@/types/enums';
import Dashboard from '@/pages/Dashboard';
import NetWorth from '@/pages/NetWorth';
import { makeAccount } from '../factories';

const FULL_READS: Record<string, string> = {
  accounts: 'SELECT * FROM accounts ORDER BY id ASC',
  account_snapshots: 'SELECT * FROM account_snapshots ORDER BY snapshot_date ASC, id ASC',
  properties: 'SELECT * FROM properties ORDER BY id ASC',
  vehicles: 'SELECT * FROM vehicles ORDER BY id ASC',
  loans: 'SELECT * FROM loans ORDER BY id ASC',
  asset_value_snapshots:
    'SELECT id, owner_type, owner_id, snapshot_date, value FROM asset_value_snapshots ORDER BY snapshot_date DESC, id DESC',
};
const ONCE_EACH = Object.fromEntries(Object.keys(FULL_READS).map((table) => [table, 1]));

let db: SqliteAdapter;

async function visit(Page: ComponentType, cardTitles: string[]): Promise<Record<string, number>> {
  const spy = vi.spyOn(db, 'select');
  render(
    <MemoryRouter>
      <Page />
    </MemoryRouter>,
  );
  await screen.findByRole('heading', { level: 1 }, { timeout: 30_000 });
  for (const title of cardTitles) await screen.findAllByText(title, undefined, { timeout: 30_000 });
  for (let i = 0; i < 10; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  const reads = spy.mock.calls.map(([sql]) => String(sql).replace(/\s+/g, ' ').trim());
  spy.mockRestore();
  cleanup();
  return Object.fromEntries(
    Object.entries(FULL_READS).map(([table, sql]) => [table, reads.filter((r) => r === sql).length]),
  );
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-14T12:00:00'));
  db = new SqliteAdapter(':memory:');
  await runMigrations(db, await loadAllMigrations());
  setDatabase(db);
  for (const name of ['Brokerage', 'Savings']) {
    const accountId = await new AccountsRepo(db).create(makeAccount({ name }));
    for (const [snapshotDate, totalValue] of [['2026-09-30', 10_000], ['2026-10-31', 10_500], ['2026-11-13', 11_000]] as const) {
      await new AccountSnapshotsRepo(db).upsert({ accountId, snapshotDate, totalValue, source: SnapshotSource.USER_CONFIRMED });
    }
  }
}, 60_000);

afterAll(async () => {
  vi.useRealTimers();
  await db.close();
});

describe('Net Worth and the Dashboard read each of their tables once per visit; the charts on them only read the stores (C083)', () => {
  it('a visit to Net Worth, with its chart and both donuts, reads each table once', { timeout: 60_000 }, async () => {
    expect(await visit(NetWorth, ['Assets', 'Liabilities'])).toEqual(ONCE_EACH);
  });

  it('a visit to the Dashboard, with its net worth chart, reads each table once', { timeout: 60_000 }, async () => {
    expect(await visit(Dashboard, [])).toEqual(ONCE_EACH);
  });

  it('coming back to each page reads each table once again, not twice', { timeout: 60_000 }, async () => {
    expect(await visit(NetWorth, ['Assets', 'Liabilities'])).toEqual(ONCE_EACH);
    expect(await visit(Dashboard, [])).toEqual(ONCE_EACH);
  });
});

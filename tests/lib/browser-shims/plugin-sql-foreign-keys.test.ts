// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TauriAdapter } from '@/db/tauri-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { AccountsRepo } from '@/domain/accounts';
import { PersonsRepo } from '@/domain/persons';
import { stripComments } from '../../policy/source-walker';

vi.mock('@tauri-apps/plugin-sql', async () => await import('@/lib/browser-shims/plugin-sql'));

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SAVE_WARNING = '[browser-shim/sql] IDB persist failed; data will not survive reload:';

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  const wasm = readFileSync(path.join(ROOT, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'));
  vi.stubGlobal('fetch', async () => new Response(wasm));
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const saves = () => warn.mock.calls.filter((call: unknown[]) => call[0] === SAVE_WARNING).length;

const save = async () => {
  const before = saves();
  await vi.advanceTimersByTimeAsync(300);
  expect(saves()).toBe(before + 1);
};

const foreignKeys = async (db: TauriAdapter) =>
  (await db.select<{ foreign_keys: number }>('PRAGMA foreign_keys'))[0].foreign_keys;

const count = async (db: TauriAdapter, sql: string, params: unknown[] = []) =>
  (await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`, params))[0].n;

const insert = async (db: TauriAdapter, sql: string, params: unknown[]) =>
  (await db.execute(sql, params)).lastInsertId as number;

const addAccount = async (db: TauriAdapter, owner: number | null = null) => {
  const account = await insert(
    db,
    `INSERT INTO accounts (household_id, owner_person_id, name, type) VALUES (1, ?, 'Brokerage', 'ACCOUNT_BROKERAGE')`,
    [owner],
  );
  await db.execute(`INSERT INTO holdings (account_id, ticker, share_count) VALUES (?, 'VTI', 10)`, [account]);
  await db.execute(
    `INSERT INTO account_snapshots (account_id, snapshot_date, total_value, source) VALUES (?, '2026-01-01', 100, 'MANUAL')`,
    [account],
  );
  return account;
};

const ENFORCED = {
  setting: 1,
  holdingsOfTheDeletedAccount: 0,
  balancesOfTheDeletedAccount: 0,
  holdingsOfTheOtherAccount: 1,
  accountsStillOwnedByTheDeletedPerson: 0,
  holdingOfNoAccount: 'refused',
  rowsPointingAtNothing: 0,
};

const deletesAndReads = async (db: TauriAdapter) => {
  const setting = await foreignKeys(db);
  const person = await insert(
    db,
    `INSERT INTO persons (household_id, name, date_of_birth, target_retirement_age) VALUES (1, 'Pat', '1990-01-01', 65)`,
    [],
  );
  const gone = await addAccount(db);
  const kept = await addAccount(db, person);
  await new AccountsRepo(db).delete(gone);
  await new PersonsRepo(db).delete(person);
  const holdingOfNoAccount = await db
    .execute(`INSERT INTO holdings (account_id, ticker, share_count) VALUES (999999, 'VTI', 10)`)
    .then(() => 'saved', () => 'refused');
  return {
    setting,
    holdingsOfTheDeletedAccount: await count(db, 'holdings WHERE account_id = ?', [gone]),
    balancesOfTheDeletedAccount: await count(db, 'account_snapshots WHERE account_id = ?', [gone]),
    holdingsOfTheOtherAccount: await count(db, 'holdings WHERE account_id = ?', [kept]),
    accountsStillOwnedByTheDeletedPerson: await count(db, 'accounts WHERE owner_person_id = ?', [person]),
    holdingOfNoAccount,
    rowsPointingAtNothing: (await db.select('PRAGMA foreign_key_check')).length,
  };
};

describe('browser-shim plugin-sql — foreign keys', () => {
  it('stay on, and a delete takes its rows with it, after the first save and after the fifth', async () => {
    const db = await TauriAdapter.load('sqlite:foreign-keys.db');
    await runMigrations(db, await loadAllMigrations());
    expect(await deletesAndReads(db)).toEqual(ENFORCED);
    for (let n = 1; n <= 5; n += 1) {
      await save();
      expect({ save: n, ...(await deletesAndReads(db)) }).toEqual({ save: n, ...ENFORCED });
    }
  });

  it('migration 0033 still turns them off for its own batch, between two saves', async () => {
    const db = await TauriAdapter.load('sqlite:migration-0033.db');
    const all = await loadAllMigrations();
    const at = all.findIndex((m) => m.version === '0033_fix_disclosure_acceptance_fk_actions');
    await runMigrations(db, all.slice(0, at));
    await db.execute(
      `INSERT INTO disclosure_acceptances (household_id, document_id, version, accepted_at)
       VALUES (1, 'app_wide', '1.0', '2026-05-27T00:00:00Z')`,
    );
    await db.execute(
      `INSERT INTO roadmap_node_overrides (household_id, node_id, override_status, set_at)
       VALUES (1, 'NX', 'complete', '2026-05-27T00:00:00Z')`,
    );
    await save();
    await runMigrations(db, all.slice(0, at + 1));
    await save();

    expect(await foreignKeys(db)).toBe(1);
    expect(await count(db, `disclosure_acceptances WHERE document_id = 'app_wide'`)).toBe(1);
    expect(await count(db, `roadmap_node_overrides WHERE node_id = 'NX'`)).toBe(1);
    for (const table of ['disclosure_acceptances', 'roadmap_node_overrides']) {
      const keys = await db.select<{ table: string; on_delete: string }>(`PRAGMA foreign_key_list('${table}')`);
      expect(keys.map((k) => [k.table, k.on_delete])).toEqual([['household', 'CASCADE']]);
    }

    await db.executeBatch(
      [
        { sql: 'PRAGMA foreign_keys = OFF' },
        { sql: `INSERT INTO holdings (account_id, ticker, share_count) VALUES (999999, 'VTI', 10)` },
        { sql: 'DELETE FROM holdings WHERE account_id = 999999' },
        { sql: 'PRAGMA foreign_keys = ON' },
      ],
      { transaction: false },
    );
    await save();
    expect(await foreignKeys(db)).toBe(1);
  });

  it('every export that leaves the database open goes through saveOpenDatabase', () => {
    const source = stripComments(
      readFileSync(path.join(ROOT, 'src', 'lib', 'browser-shims', 'plugin-sql.ts'), 'utf8'),
    );
    const open = source.match(/function saveOpenDatabase\([\s\S]*?\n\}/)?.[0] ?? '';
    expect(open).toMatch(/db\.export\(\)[\s\S]*db\.exec\('PRAGMA foreign_keys = ON'\)/);
    const close = source.match(/async close\(\): Promise<void> \{[\s\S]*?\n {2}\}/)?.[0] ?? '';
    expect(close).toMatch(/this\.db\.export\(\)\);\s*this\.db\.close\(\);/);
    expect(source.replace(open, '').replace(close, '')).not.toMatch(/\.export\(/);
  });
});

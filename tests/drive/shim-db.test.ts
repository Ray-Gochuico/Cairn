import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import { describe, expect, it } from 'vitest';
import { DB_URL } from '../../src/lib/backup-restore';
import { SHIM_IDB_NAME, SHIM_IDB_STORE, shimKeyForDbUrl } from '../../src/lib/browser-shims/shim-db-constants';
import { SHIM_DATABASE, formatRows, queryCopy } from '../../scripts/drive/shim-db';

async function sampleBytes(): Promise<Uint8Array> {
  const wasmBinary = readFileSync(createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm'));
  const SQL = await initSqlJs({ wasmBinary });
  const db = new SQL.Database();
  db.run("CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT, balance REAL); INSERT INTO accounts (name, balance) VALUES ('Joint Checking', 5200.5), ('Roth IRA', 81000);");
  const bytes = db.export();
  db.close();
  return bytes;
}

describe('SHIM_DATABASE', () => {
  it('reads the same IndexedDB record the browser shim writes the app database to', () => {
    expect(SHIM_DATABASE).toEqual({ name: SHIM_IDB_NAME, store: SHIM_IDB_STORE, key: shimKeyForDbUrl(DB_URL) });
  });
});

describe('queryCopy', () => {
  it('returns the rows of a SELECT against a copy of the database', async () => {
    const result = await queryCopy(await sampleBytes(), 'SELECT name, balance FROM accounts ORDER BY name');
    expect(result).toEqual({
      ok: true,
      columns: ['name', 'balance'],
      rows: [
        { name: 'Joint Checking', balance: 5200.5 },
        { name: 'Roth IRA', balance: 81000 },
      ],
    });
  });

  it("passes on SQLite's refusal with a way to list the tables", async () => {
    const result = await queryCopy(await sampleBytes(), 'SELECT * FROM nope');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/no such table: nope[\s\S]*sqlite_master/);
  });
});

describe('formatRows', () => {
  it('prints one JSON row per line and says how many more are in the saved file', () => {
    expect(formatRows([], 2)).toEqual(['[]']);
    expect(formatRows([{ a: 1 }, { a: 2 }, { a: 3 }], 2)).toEqual(['[', '  {"a":1},', '  {"a":2},', '  ... 1 more rows in the saved file', ']']);
  });
});

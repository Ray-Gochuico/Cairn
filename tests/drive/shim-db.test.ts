import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import { describe, expect, it } from 'vitest';
import { DB_URL } from '../../src/lib/backup-restore';
import { SHIM_IDB_NAME, SHIM_IDB_STORE, shimKeyForDbUrl } from '../../src/lib/browser-shims/shim-db-constants';
import type { Page } from '@playwright/test';
import { SHIM_DATABASE, formatRows, queryCopy, readSavedDatabase } from '../../scripts/drive/shim-db';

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

describe('readSavedDatabase', () => {
  const pageReading = (copies: Array<string | null>): Page => {
    const queue = [...copies];
    return {
      evaluate: async () => (queue.length > 1 ? queue.shift() : queue[0]) ?? null,
      waitForTimeout: async () => undefined,
    } as unknown as Page;
  };
  const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('utf8');
  const b64 = (value: string) => Buffer.from(value).toString('base64');

  it('waits for two equal reads in a row, so a save still landing is not read half way', async () => {
    const read = await readSavedDatabase(pageReading([b64('old'), b64('saving'), b64('new'), b64('new')]));
    expect(read.ok && text(read.bytes)).toBe('new');
  });

  it('gives up with a plain reason while the app keeps writing, or before it saved anything', async () => {
    const busy = await readSavedDatabase(pageReading(Array.from({ length: 12 }, (_, i) => b64(`write ${i}`))));
    expect(!busy.ok && busy.reason).toMatch(/kept writing to its database[\s\S]*no settled copy/);
    const none = await readSavedDatabase(pageReading([null]));
    expect(!none.ok && none.reason).toMatch(/has not saved a database yet/);
  });
});

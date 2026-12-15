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

describe('readSavedDatabase while the app writes faster than its save delay', () => {
  const MARKS = '__cairnDriveShim';
  const burstPage = (everyMs: number) => {
    let now = 0;
    const writes = () => 1 + Math.floor(now / everyMs);
    return {
      memory: writes,
      page: {
        evaluate: async (_fn: unknown, arg: unknown) => {
          if (arg === MARKS) {
            return { version: 1, held: 0, delayMs: 0, broken: null, record: { writes: writes(), savedWrites: 0, saves: 1, lastSaveTagged: true } };
          }
          return Buffer.from('copy holding 0').toString('base64');
        },
        waitForTimeout: async (ms: number) => {
          now += ms;
        },
      } as unknown as Page,
    };
  };

  it('never calls a copy settled while writes re-arm the save before it lands, however long the copies stay equal', async () => {
    const { page } = burstPage(200);
    const read = await readSavedDatabase(page, 3_000);
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.reason).toMatch(/writes that have not reached its saved copy/);
  });
});

describe('readSavedDatabase', () => {
  type Marks = { held?: number; writes: number; savedWrites: number; saves?: number; lastSaveTagged?: boolean; broken?: string | null; version?: number };
  const scripted = (steps: Array<{ marks: Marks | null; copy: string | null }>) => {
    let at = 0;
    const current = () => steps[Math.min(at, steps.length - 1)];
    const page = {
      evaluate: async (_fn: unknown, arg: unknown) => {
        if (arg === '__cairnDriveShim') {
          const m = current().marks;
          if (m === null) return null;
          return {
            version: m.version ?? 1,
            held: m.held ?? 0,
            delayMs: 0,
            broken: m.broken ?? null,
            record: { writes: m.writes, savedWrites: m.savedWrites, saves: m.saves ?? m.savedWrites, lastSaveTagged: m.lastSaveTagged ?? true },
          };
        }
        const copy = current().copy;
        return copy === null ? null : Buffer.from(copy).toString('base64');
      },
      waitForTimeout: async () => {
        at += 1;
      },
    } as unknown as Page;
    return page;
  };
  const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('utf8');

  it('reads the copy once every write the app made has reached it and nothing is held', async () => {
    const read = await readSavedDatabase(
      scripted([
        { marks: { writes: 3, savedWrites: 1 }, copy: 'old' },
        { marks: { writes: 3, savedWrites: 3, held: 1 }, copy: 'new' },
        { marks: { writes: 3, savedWrites: 3 }, copy: 'new' },
      ]),
    );
    expect(read.ok && text(read.bytes)).toBe('new');
  });

  it('says why there is no copy: nothing saved yet, no save marks on the page, or marks that are broken', async () => {
    const none = await readSavedDatabase(scripted([{ marks: null, copy: null }]));
    expect(!none.ok && none.reason).toMatch(/has not saved a database yet/);
    const blind = await readSavedDatabase(scripted([{ marks: null, copy: 'bytes' }]));
    expect(!blind.ok && blind.reason).toMatch(/no save marks from the driver[\s\S]*npm run drive -- stop/);
    const broken = await readSavedDatabase(scripted([{ marks: { writes: 1, savedWrites: 1, broken: 'the shim moved its database' }, copy: 'bytes' }]));
    expect(!broken.ok && broken.reason).toMatch(/cannot tell when the app's saves land: the shim moved its database\. Fix scripts\/drive\/shim-hooks/);
    const old = await readSavedDatabase(scripted([{ marks: { writes: 1, savedWrites: 1, version: 0 }, copy: 'bytes' }]));
    expect(!old.ok && old.reason).toMatch(/version 0, not 1/);
  });

  it('gives up with a plain reason while the app keeps writing, while writes are held, or when another writer saved last', async () => {
    const busy = await readSavedDatabase(scripted([{ marks: { writes: 9, savedWrites: 7 }, copy: 'bytes' }]), 1_000);
    expect(!busy.ok && busy.reason).toMatch(/After 1\.0 s the app had made 2 writes that have not reached its saved copy, so there was no settled copy to read/);
    const held = await readSavedDatabase(scripted([{ marks: { writes: 2, savedWrites: 2, held: 1 }, copy: 'bytes' }]), 500);
    expect(!held.ok && held.reason).toMatch(/1 write was still held by delay-writes/);
    const foreign = await readSavedDatabase(scripted([{ marks: { writes: 2, savedWrites: 2, lastSaveTagged: false }, copy: 'bytes' }]), 500);
    expect(!foreign.ok && foreign.reason).toMatch(/the last copy saved came from something other than the app database/);
  });

  it('reads again when a write lands while the copy is being read', async () => {
    const marks = (writes: number) => ({ version: 1, held: 0, delayMs: 0, broken: null, record: { writes, savedWrites: writes, saves: writes, lastSaveTagged: true } });
    const marksReads = [marks(4), marks(5), marks(5), marks(5)];
    const copies = ['between', 'latest'];
    const page = {
      evaluate: async (_fn: unknown, arg: unknown) => (arg === '__cairnDriveShim' ? marksReads.shift() : Buffer.from(copies.shift() ?? 'latest').toString('base64')),
      waitForTimeout: async () => undefined,
    } as unknown as Page;
    const read = await readSavedDatabase(page);
    expect(read.ok && text(read.bytes)).toBe('latest');
  });
});

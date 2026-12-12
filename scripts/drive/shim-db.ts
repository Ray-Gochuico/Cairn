import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';

export const SHIM_DATABASE = { name: 'finance-app-shim', store: 'sqlite', key: 'finance.db' } as const;

export const SHIM_SAVE_DELAY_MS = 250;
const STABLE_GAP_MS = SHIM_SAVE_DELAY_MS + 150;
const STABLE_TRIES = 8;
export const SETTLE_WAIT_MS = STABLE_GAP_MS * STABLE_TRIES;

type Where = typeof SHIM_DATABASE;

async function readOnce(page: Page): Promise<string | null> {
  return page.evaluate(async ({ name, store, key }: Where) => {
    const known = await indexedDB.databases();
    if (!known.some((d) => d.name === name)) return null;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      if (!db.objectStoreNames.contains(store)) return null;
      const bytes = await new Promise<Uint8Array | null>((resolve, reject) => {
        const request = db.transaction(store, 'readonly').objectStore(store).get(key);
        request.onsuccess = () => resolve((request.result as Uint8Array | undefined) ?? null);
        request.onerror = () => reject(request.error);
      });
      if (bytes === null) return null;
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(binary);
    } finally {
      db.close();
    }
  }, SHIM_DATABASE);
}

export type SavedDatabase = { ok: true; bytes: Uint8Array } | { ok: false; reason: string };

export async function readSavedDatabase(page: Page): Promise<SavedDatabase> {
  let previous = await readOnce(page);
  for (let i = 0; i < STABLE_TRIES; i++) {
    await page.waitForTimeout(STABLE_GAP_MS);
    const current = await readOnce(page);
    if (current !== null && current === previous) return { ok: true, bytes: Buffer.from(current, 'base64') };
    previous = current;
  }
  if (previous === null) {
    return {
      ok: false,
      reason:
        'The app has not saved a database yet. On the empty profile the database appears after the first setup step; open a page first, then query again.',
    };
  }
  return {
    ok: false,
    reason: `The app kept writing to its database for ${((STABLE_TRIES * STABLE_GAP_MS) / 1000).toFixed(1)} s, so there was no settled copy to read. Wait for the page to finish (wait-text), then query again.`,
  };
}

export type QueryResult = { ok: true; columns: string[]; rows: Record<string, unknown>[] } | { ok: false; reason: string };

function plain(value: unknown): unknown {
  return value instanceof Uint8Array ? `<blob, ${value.length} bytes>` : value;
}

export async function queryCopy(bytes: Uint8Array, sql: string): Promise<QueryResult> {
  const wasmBinary = readFileSync(createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm'));
  const SQL = await initSqlJs({ wasmBinary });
  const db = new SQL.Database(bytes);
  try {
    const statement = db.prepare(sql);
    try {
      const columns = statement.getColumnNames();
      const rows: Record<string, unknown>[] = [];
      while (statement.step()) {
        const row = statement.getAsObject();
        rows.push(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, plain(v)])));
      }
      return { ok: true, columns, rows };
    } finally {
      statement.free();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      reason: `SQLite refused the query: ${message}. List the tables with: db SELECT name FROM sqlite_master WHERE type = 'table'`,
    };
  } finally {
    db.close();
  }
}

export function formatRows(rows: readonly Record<string, unknown>[], limit: number): string[] {
  if (rows.length === 0) return ['[]'];
  const shownRows = rows.slice(0, limit).map((row, i) => `  ${JSON.stringify(row)}${i < rows.length - 1 ? ',' : ''}`);
  const more = rows.length > limit ? [`  ... ${rows.length - limit} more rows in the saved file`] : [];
  return ['[', ...shownRows, ...more, ']'];
}

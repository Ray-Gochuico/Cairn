import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import { MARKS_KEY, MARKS_VERSION, SHIM_DATABASE, type RecordMarks } from './shim-hooks/marks';

export { SHIM_DATABASE };

export const SETTLE_WAIT_MS = 3_200;
const SETTLE_POLL_MS = 50;

type Where = typeof SHIM_DATABASE;

export interface SaveMarks {
  version: number;
  held: number;
  delayMs: number;
  broken: string | null;
  record: RecordMarks;
}

function readMarksIn(key: string): SaveMarks | null {
  const marks = (window as unknown as Record<string, { version: number; held: number; delayMs: number; broken: string | null; records: Record<string, RecordMarks> } | undefined>)[key];
  if (marks === undefined) return null;
  const record = marks.records['finance.db'] ?? { writes: 0, savedWrites: 0, saves: 0, lastSaveTagged: true };
  return { version: marks.version, held: marks.held, delayMs: marks.delayMs, broken: marks.broken, record: { ...record } };
}

export async function readMarks(page: Page): Promise<SaveMarks | null> {
  return page.evaluate(readMarksIn, MARKS_KEY);
}

export const isSettled = (marks: SaveMarks): boolean => marks.held === 0 && marks.record.lastSaveTagged && marks.record.writes === marks.record.savedWrites;

const sameMarks = (a: SaveMarks, b: SaveMarks): boolean =>
  a.held === b.held && a.record.writes === b.record.writes && a.record.savedWrites === b.record.savedWrites && a.record.saves === b.record.saves;

export const NO_DATABASE_YET =
  'The app has not saved a database yet. On the empty profile the database appears after the first setup step; open a page first, then query again.';

export const NO_MARKS =
  'The page has no save marks from the driver (window.__cairnDriveShim is missing), so the driver cannot tell whether the saved copy holds the latest writes. The dev server may have started before the driver had them: stop it with npm run drive -- stop, then run again.';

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

export type SavedDatabase =
  | { ok: true; bytes: Uint8Array; marks: SaveMarks }
  | { ok: false; why: 'no database' | 'no marks' | 'broken' | 'still writing'; reason: string };

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

function stillWriting(marks: SaveMarks, waitMs: number): string {
  const behind = marks.record.writes - marks.record.savedWrites;
  const held = marks.held > 0 ? `${marks.held} ${marks.held === 1 ? 'write was' : 'writes were'} still held by delay-writes and ` : '';
  const unknown = !marks.record.lastSaveTagged ? 'the last copy saved came from something other than the app database, and ' : '';
  const pending = behind > 0 ? `the app had made ${behind} ${behind === 1 ? 'write' : 'writes'} that have not reached its saved copy` : 'its saved copy had not caught up';
  return `After ${seconds(waitMs)} ${held}${unknown}${pending}, so there was no settled copy to read. Wait for the page to finish (wait-text), or raise --timeout, then query again.`;
}

export async function readSavedDatabase(page: Page, waitMs: number = SETTLE_WAIT_MS): Promise<SavedDatabase> {
  const polls = Math.max(1, Math.ceil(waitMs / SETTLE_POLL_MS));
  let last: SaveMarks | null = null;
  for (let poll = 0; poll <= polls; poll++) {
    if (poll > 0) await page.waitForTimeout(SETTLE_POLL_MS);
    const before = await readMarks(page);
    if (before === null) {
      const copy = await readOnce(page);
      return copy === null ? { ok: false, why: 'no database', reason: NO_DATABASE_YET } : { ok: false, why: 'no marks', reason: NO_MARKS };
    }
    if (before.version !== MARKS_VERSION) {
      return { ok: false, why: 'broken', reason: `The page carries save marks of version ${before.version}, not ${MARKS_VERSION}: the dev server runs older driver code. Stop it with npm run drive -- stop, then run again.` };
    }
    if (before.broken !== null) {
      return { ok: false, why: 'broken', reason: `The driver cannot tell when the app's saves land: ${before.broken}. Fix scripts/drive/shim-hooks/plugin-sql.ts.` };
    }
    last = before;
    if (!isSettled(before)) continue;
    const copy = await readOnce(page);
    const after = await readMarks(page);
    if (after === null || !sameMarks(before, after)) continue;
    if (copy === null) return { ok: false, why: 'no database', reason: NO_DATABASE_YET };
    return { ok: true, bytes: Buffer.from(copy, 'base64'), marks: after };
  }
  return { ok: false, why: 'still writing', reason: last === null ? NO_MARKS : stillWriting(last, waitMs) };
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

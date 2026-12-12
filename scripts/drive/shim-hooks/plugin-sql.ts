import ShimDatabase, { type BatchOptions, type BatchStatement, type QueryResult } from 'cairn-drive-real-shim/plugin-sql';
import { MARKS_KEY, MARKS_VERSION, SHIM_DATABASE, installShimMarks, recordFor, shimMarks, written } from './marks';

export type { BatchOptions, BatchStatement, QueryResult };

installShimMarks({ key: MARKS_KEY, version: MARKS_VERSION, database: SHIM_DATABASE.name, store: SHIM_DATABASE.store });

export const UNHOOKED_EXPORT =
  'the browser shim no longer keeps its sql.js database in a field named db with an export method, so the driver cannot tell which writes a saved copy holds';

interface Exporting {
  export(): Uint8Array;
}

export default class Database {
  private constructor(
    private readonly inner: ShimDatabase,
    private readonly record: string,
  ) {}

  static async load(path: string): Promise<Database> {
    const inner = await ShimDatabase.load(path);
    const record = recordFor(path);
    const marks = shimMarks();
    const raw = (inner as unknown as { db?: Partial<Exporting> }).db;
    if (raw !== undefined && typeof raw.export === 'function') {
      const exportCopy = raw.export.bind(raw);
      raw.export = () => marks.tag(record, exportCopy());
    } else {
      marks.broken = UNHOOKED_EXPORT;
    }
    return new Database(inner, record);
  }

  execute(sql: string, params: unknown[] = []): Promise<QueryResult> {
    return written(shimMarks(), this.record, () => this.inner.execute(sql, params));
  }

  select<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.inner.select<T>(sql, params);
  }

  executeBatch(statements: BatchStatement[], options: BatchOptions = {}): Promise<void> {
    return written(shimMarks(), this.record, () => this.inner.executeBatch(statements, options));
  }

  close(): Promise<void> {
    return this.inner.close();
  }
}

type Surface<T> = { [Name in keyof T]: T[Name] };

export const sameSurfaceAsShim = (database: Database): Surface<ShimDatabase> => database;
export const sameLoadAsShim: (...args: Parameters<typeof ShimDatabase.load>) => Promise<Surface<ShimDatabase>> = Database.load;

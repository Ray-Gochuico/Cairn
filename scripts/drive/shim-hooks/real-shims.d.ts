declare module 'cairn-drive-real-shim/plugin-sql' {
  export interface QueryResult {
    lastInsertId: number | null;
    rowsAffected: number;
  }
  export interface BatchStatement {
    sql: string;
    params?: unknown[];
  }
  export interface BatchOptions {
    transaction?: boolean;
  }
  export default class Database {
    private constructor();
    static load(path: string): Promise<Database>;
    execute(sql: string, params?: unknown[]): Promise<QueryResult>;
    select<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
    executeBatch(statements: BatchStatement[], options?: BatchOptions): Promise<void>;
    close(): Promise<void>;
  }
}

declare module 'cairn-drive-real-shim/plugin-fs' {
  export function writeFile(path: string, bytes: Uint8Array): Promise<void>;
  export function readDir(path: string): Promise<Array<{ name: string }>>;
  export function exists(path: string): Promise<boolean>;
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  export function remove(path: string, options?: { recursive?: boolean }): Promise<void>;
}

export const SHIM_DATABASE = { name: 'finance-app-shim', store: 'sqlite', key: 'finance.db' } as const;
export const REAL_SHIM_PREFIX = 'cairn-drive-real-shim';
export const MARKS_KEY = '__cairnDriveShim';
export const MARKS_VERSION = 1;
export const MAX_WRITE_DELAY_MS = 30_000;

export interface RecordMarks {
  writes: number;
  savedWrites: number;
  saves: number;
  lastSaveTagged: boolean;
}

export interface ShimMarks {
  version: number;
  held: number;
  delayMs: number;
  broken: string | null;
  records: Record<string, RecordMarks>;
  wrote(record: string): void;
  tag(record: string, bytes: Uint8Array): Uint8Array;
}

export interface MarksArgs {
  key: string;
  version: number;
  database: string;
  store: string;
}

export function installShimMarks(args: MarksArgs): void {
  const host = window as unknown as Record<string, unknown>;
  if (host[args.key] !== undefined) return;
  const tagged = new WeakMap<object, { record: string; writes: number }>();
  const records: Record<string, { writes: number; savedWrites: number; saves: number; lastSaveTagged: boolean }> = {};
  const recordOf = (record: string) => (records[record] ??= { writes: 0, savedWrites: 0, saves: 0, lastSaveTagged: true });
  const marks = {
    version: args.version,
    held: 0,
    delayMs: 0,
    broken: null as string | null,
    records,
    wrote(record: string) {
      recordOf(record).writes += 1;
    },
    tag(record: string, bytes: Uint8Array) {
      tagged.set(bytes, { record, writes: recordOf(record).writes });
      return bytes;
    },
  };
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    const request = put.call(this, value, key);
    if (this.name === args.store && typeof key === 'string' && this.transaction.db.name === args.database) {
      const copy = typeof value === 'object' && value !== null ? tagged.get(value) : undefined;
      this.transaction.addEventListener('complete', () => {
        const record = recordOf(key);
        record.saves += 1;
        record.lastSaveTagged = copy !== undefined && copy.record === key;
        if (record.lastSaveTagged && copy !== undefined) record.savedWrites = copy.writes;
      });
    }
    return request;
  };
  host[args.key] = marks;
}

export const recordFor = (url: string): string => url.replace(/^sqlite:/, '');

export function shimMarks(key: string = MARKS_KEY): ShimMarks {
  return (window as unknown as Record<string, ShimMarks>)[key];
}

export function afterHold<T>(marks: ShimMarks, run: () => Promise<T>): Promise<T> {
  const delay = marks.delayMs;
  if (!(delay > 0)) return run();
  marks.held += 1;
  return new Promise<void>((resolve) => setTimeout(resolve, delay))
    .then(run)
    .finally(() => {
      marks.held -= 1;
    });
}

export function written<T>(marks: ShimMarks, record: string, run: () => Promise<T>): Promise<T> {
  return afterHold(marks, () =>
    run().then((result) => {
      marks.wrote(record);
      return result;
    }),
  );
}

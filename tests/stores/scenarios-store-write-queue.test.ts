import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { setDatabase } from '@/db/db';
import type { Database } from '@/db/db';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { ScenariosRepo } from '@/domain/scenarios';
import { useScenariosStore, _resetProjectionCacheForTest } from '@/stores/scenarios-store';

let latency = 0;
let raw: SqliteAdapter;
const delay = () => (latency > 0 ? new Promise<void>((r) => setTimeout(r, latency)) : Promise.resolve());

function slow(db: SqliteAdapter): Database {
  return {
    execute: async (s, p) => { await delay(); return db.execute(s, p); },
    select: async (s, p) => { await delay(); return db.select(s, p); },
    executeBatch: async (s, o) => { await delay(); return db.executeBatch(s, o); },
    close: () => db.close(),
  } as Database;
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function settle<T>(p: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(10_000);
  return p;
}

const store = () => useScenariosStore.getState();
const repo = () => new ScenariosRepo(raw as unknown as Database);

let id: number;
beforeEach(async () => {
  latency = 0;
  raw = new SqliteAdapter(':memory:');
  await runMigrations(raw, await loadAllMigrations());
  setDatabase(slow(raw));
  _resetProjectionCacheForTest();
  useScenariosStore.setState({ scenarios: [], isLoading: false, error: null });
  await store().load();
  id = store().scenarios.find((s) => s.isBaseline)!.id!;
  vi.useFakeTimers({ toFake: ['setTimeout'] });
});
afterEach(() => { vi.useRealTimers(); });

async function saved() {
  const row = (await repo().findById(id))!;
  const lp = row.leverPayload;
  return { age: lp.retirementAgeOverride ?? null, strategy: lp.withdrawalStrategy ?? null, swr: lp.swrOverride ?? null, visible: row.visible, name: row.name };
}

async function addVariant(): Promise<number> {
  return repo().create({
    name: 'Variant', isBaseline: false, color: '#a8c0fb', lineStyle: 'solid', visible: true, isActive: false, sortOrder: 1,
    leverPayload: store().scenarios[0].leverPayload,
  });
}

describe('v1.8.0 r19 (C047): two scenario saves that overlap both land', () => {
  it('Promise.all of two lever edits keeps both (age 62 and the sequential strategy)', async () => {
    latency = 1;
    await settle(Promise.all([
      store().updateLever(id, { retirementAgeOverride: 62 }),
      store().updateLever(id, { withdrawalStrategy: 'sequential' }),
    ]));
    expect(await saved()).toMatchObject({ age: 62, strategy: 'sequential' });
  });

  it('CONTROL: human-paced (the second write starts 50 ms after the first, 2 ms a call): both kept', async () => {
    latency = 2;
    const a = store().updateLever(id, { retirementAgeOverride: 62 });
    await advance(50);
    const b = store().updateLever(id, { withdrawalStrategy: 'sequential' });
    await settle(Promise.all([a, b]));
    expect(await saved()).toMatchObject({ age: 62, strategy: 'sequential' });
  });

  it('the same gesture (1 ms apart, 2 ms a call), two different fields: both kept', async () => {
    latency = 2;
    const a = store().updateLever(id, { retirementAgeOverride: 62 });
    await advance(1);
    const b = store().updateLever(id, { swrOverride: 0.035 });
    await settle(Promise.all([a, b]));
    expect(await saved()).toMatchObject({ age: 62, swr: 0.035 });
  });

  it('a slow database (40 ms a call, writes 50 ms apart): both kept', async () => {
    latency = 40;
    const a = store().updateLever(id, { retirementAgeOverride: 62 });
    await advance(50);
    const b = store().updateLever(id, { withdrawalStrategy: 'sequential' });
    await settle(Promise.all([a, b]));
    expect(await saved()).toMatchObject({ age: 62, strategy: 'sequential' });
  });

  it('a visibility toggle overlapping a lever edit keeps the lever (the whole-row write reads the saved row)', async () => {
    latency = 2;
    const a = store().updateLever(id, { retirementAgeOverride: 62 });
    await advance(1);
    const b = store().toggleVisibility(id);
    await settle(Promise.all([a, b]));
    expect(await saved()).toMatchObject({ age: 62, visible: false });
  });

  it('a rename overlapping a lever edit keeps the lever (rename is queued)', async () => {
    latency = 2;
    const a = store().updateLever(id, { retirementAgeOverride: 62 });
    await advance(1);
    const b = store().rename(id, 'Renamed');
    await settle(Promise.all([a, b]));
    expect(await saved()).toMatchObject({ age: 62, name: 'Renamed' });
  });

  it('an update overlapping a lever edit keeps the lever (update is queued)', async () => {
    latency = 2;
    const a = store().updateLever(id, { retirementAgeOverride: 62 });
    await advance(1);
    const b = store().update(id, { name: 'Renamed' });
    await settle(Promise.all([a, b]));
    expect(await saved()).toMatchObject({ age: 62, name: 'Renamed' });
  });

  it('a rename straight after a switch of the active scenario lands, and only the new one is active (setActive is queued)', async () => {
    const variant = await addVariant();
    latency = 2;
    const a = store().setActive(variant);
    await advance(1);
    const b = store().rename(id, 'Renamed');
    const results = await settle(Promise.allSettled([a, b]));
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const rows = await repo().list();
    expect(rows.filter((r) => r.isActive).map((r) => r.id)).toEqual([variant]);
    expect((await saved()).name).toBe('Renamed');
  });

  it('two quick visibility toggles land in order: hidden, then shown again', async () => {
    latency = 2;
    await settle(Promise.all([
      store().toggleVisibility(id),
      store().toggleVisibility(id),
    ]));
    expect((await saved()).visible).toBe(true);
  });

  it('the store reads what was saved once both writes settle', async () => {
    latency = 1;
    await settle(Promise.all([
      store().updateLever(id, { retirementAgeOverride: 62 }),
      store().updateLever(id, { withdrawalStrategy: 'sequential' }),
    ]));
    const lp = store().scenarios.find((s) => s.id === id)!.leverPayload;
    expect({ age: lp.retirementAgeOverride, strategy: lp.withdrawalStrategy }).toEqual({ age: 62, strategy: 'sequential' });
  });
});

describe('v1.8.0 r19 (C047): a save reads the row as it is in the database, never the store\'s copy', () => {
  async function savedSequentialBehindTheStore() {
    const row = (await repo().findById(id))!;
    await repo().update(id, { leverPayload: { ...row.leverPayload, withdrawalStrategy: 'sequential' } });
  }

  it('a lever edit merges onto the saved payload', async () => {
    await savedSequentialBehindTheStore();
    await store().updateLever(id, { retirementAgeOverride: 62 });
    expect(await saved()).toMatchObject({ age: 62, strategy: 'sequential' });
  });

  it('a visibility toggle flips the saved flag', async () => {
    await repo().update(id, { visible: false });
    await store().toggleVisibility(id);
    expect((await saved()).visible).toBe(true);
  });

  it('a duplicate copies the saved payload', async () => {
    await savedSequentialBehindTheStore();
    const copyId = await store().duplicate(id, 'Copy');
    expect((await repo().findById(copyId))!.leverPayload.withdrawalStrategy).toBe('sequential');
  });

  it('"save as a scenario" copies the saved payload of the active scenario', async () => {
    await savedSequentialBehindTheStore();
    const snapId = await store().saveCurrentAsScenario('Snapshot');
    expect((await repo().findById(snapId))!.leverPayload.withdrawalStrategy).toBe('sequential');
  });
});

describe('v1.8.0 r19 (C047): a save that fails is reported as before and does not hold up the next', () => {
  it('a write that fails rejects to its own caller, and the next write still runs', async () => {
    latency = 1;
    const bad = store().updateLever(999_999, { retirementAgeOverride: 50 });
    const badRejects = expect(bad).rejects.toThrow('Scenario 999999 not found in store');
    const good = store().updateLever(id, { retirementAgeOverride: 62 });
    await settle(good);
    await badRejects;
    expect((await saved()).age).toBe(62);
  });

  it('keeps the error words of every method', async () => {
    const words = (run: () => Promise<unknown>) => run().then(() => 'no error', (e: Error) => e.message);
    expect(await words(() => store().updateLever(999_999, { swrOverride: 0.035 }))).toBe('Scenario 999999 not found in store');
    expect(await words(() => store().toggleVisibility(999_999))).toBe('Scenario 999999 not found in store');
    expect(await words(() => store().duplicate(999_999))).toBe('Scenario 999999 not found in store');
    expect(await words(() => store().rename(999_999, 'x'))).toBe('Scenario 999999 not found');
    expect(await words(() => store().update(999_999, { name: 'x' }))).toBe('Scenario 999999 not found');
    expect(await words(() => store().setActive(999_999))).toBe('Scenario 999999 not found');
    expect(await words(() => store().remove(999_999))).toBe('Scenario 999999 not found');
    expect(await words(() => store().remove(id))).toBe('Cannot delete baseline scenario');
  });

  it('each call returns its own promise: create resolves to the new id while a lever edit queues behind it', async () => {
    latency = 1;
    const created = store().create({
      name: 'Variant', isBaseline: false, color: '#a8c0fb', lineStyle: 'solid', visible: true, isActive: false, sortOrder: 1,
      leverPayload: store().scenarios[0].leverPayload,
    });
    const edit = store().updateLever(id, { retirementAgeOverride: 62 });
    const newId = await settle(created);
    await settle(edit);
    expect(newId).toBeGreaterThan(id);
    expect(store().scenarios.map((s) => s.id)).toContain(newId);
    expect((await saved()).age).toBe(62);
  });

  it('a voided lever edit that fails raises exactly one unhandled rejection, and the next write still lands', async () => {
    latency = 1;
    const seen: unknown[] = [];
    const record = (reason: unknown) => { seen.push(reason); };
    const prior = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    process.on('unhandledRejection', record);
    try {
      void store().updateLever(999_999, { retirementAgeOverride: 50 });
      await settle(store().updateLever(id, { retirementAgeOverride: 62 }));
      await nextMacrotask();
    } finally {
      process.off('unhandledRejection', record);
      for (const listener of prior) process.on('unhandledRejection', listener);
    }
    expect(seen).toHaveLength(1);
    expect((seen[0] as Error).message).toBe('Scenario 999999 not found in store');
    expect((await saved()).age).toBe(62);
  });
});

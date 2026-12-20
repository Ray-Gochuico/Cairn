import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { useScenariosStore, _resetProjectionCacheForTest } from '@/stores/scenarios-store';
import { detectMilestones, emptyLeverPayload, projectScenario } from '@/lib/scenarios';
import { defaultScenarioColor, BASELINE_COLOR } from '@/lib/whatif/scenario-colors';

const resetStore = () => {
  _resetProjectionCacheForTest();
  useScenariosStore.setState({
    scenarios: [],
    isLoading: false,
    error: null,
    horizonMonths: 360,
    inflation: 0.025,
    defaultReturnRate: 0.07,
  });
};

describe('useScenariosStore — load + baseline auto-creation', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    db = new SqliteAdapter();
    await runMigrations(db, await loadAllMigrations());
    setDatabase(db);
    resetStore();
  });

  afterEach(async () => { await db.close(); });

  it('initial in-memory state has the documented defaults', () => {
    const s = useScenariosStore.getState();
    expect(s.scenarios).toEqual([]);
    expect(s.isLoading).toBe(false);
    expect(s.error).toBeNull();
    expect(s.horizonMonths).toBe(360);
    expect(s.inflation).toBeCloseTo(0.025, 4);
    expect(s.defaultReturnRate).toBeCloseTo(0.07, 4);
  });

  it('load() against an empty table auto-creates a baseline scenario', async () => {
    await useScenariosStore.getState().load();
    const { scenarios, error } = useScenariosStore.getState();
    expect(error).toBeNull();
    expect(scenarios).toHaveLength(1);
    expect(scenarios[0].isBaseline).toBe(true);
    expect(scenarios[0].isActive).toBe(true);
    expect(scenarios[0].name).toBe('Baseline');
    expect(scenarios[0].color).toBe('#4f86f7');
    expect(scenarios[0].leverPayload).toEqual(emptyLeverPayload());
  });

  it('load() against a populated table does NOT create a second baseline', async () => {
    await useScenariosStore.getState().load();
    await useScenariosStore.getState().load();
    const { scenarios } = useScenariosStore.getState();
    expect(scenarios.filter((s) => s.isBaseline)).toHaveLength(1);
  });

  it('load() writes DB errors into state.error and does not throw', async () => {
    await db.close();
    await useScenariosStore.getState().load();
    expect(useScenariosStore.getState().error).toBeTruthy();
    expect(useScenariosStore.getState().scenarios).toEqual([]);
  });
});

import type { Scenario } from '@/types/scenario';

const variantInput = (over: Partial<Omit<Scenario, 'id' | 'createdAt' | 'updatedAt'>> = {}) => ({
  name: 'Variant',
  isBaseline: false,
  color: '#a8c0fb',
  lineStyle: 'solid' as const,
  visible: true,
  isActive: false,
  sortOrder: 1,
  leverPayload: emptyLeverPayload(),
  ...over,
});

describe('useScenariosStore — mutators', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    db = new SqliteAdapter();
    await runMigrations(db, await loadAllMigrations());
    setDatabase(db);
    resetStore();
    await useScenariosStore.getState().load();
  });

  afterEach(async () => { await db.close(); });

  it('create() inserts a new scenario and refreshes the cache', async () => {
    const id = await useScenariosStore.getState().create(variantInput({ name: 'Pay-off Auto' }));
    expect(id).toBeGreaterThan(0);
    const list = useScenariosStore.getState().scenarios;
    expect(list).toHaveLength(2);
    expect(list.find((s) => s.id === id)?.name).toBe('Pay-off Auto');
  });

  it('create() rethrows on validation failure', async () => {
    await expect(
      useScenariosStore.getState().create(variantInput({ color: 'reddish' })),
    ).rejects.toThrow();
  });

  it('update() persists a patch and refreshes', async () => {
    const id = await useScenariosStore.getState().create(variantInput());
    await useScenariosStore.getState().update(id, { name: 'Renamed' });
    const list = useScenariosStore.getState().scenarios;
    expect(list.find((s) => s.id === id)?.name).toBe('Renamed');
  });

  it('remove() removes a non-baseline scenario', async () => {
    const id = await useScenariosStore.getState().create(variantInput());
    await useScenariosStore.getState().remove(id);
    expect(useScenariosStore.getState().scenarios.find((s) => s.id === id)).toBeUndefined();
  });

  it('remove() rejects on the baseline scenario', async () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    await expect(useScenariosStore.getState().remove(baselineId)).rejects.toThrow(/cannot delete baseline/i);
  });

  it('setActive() flips the active flag and refreshes', async () => {
    const id = await useScenariosStore.getState().create(variantInput());
    await useScenariosStore.getState().setActive(id);
    const list = useScenariosStore.getState().scenarios;
    expect(list.filter((s) => s.isActive).map((s) => s.id)).toEqual([id]);
  });

  it('updateLever() merges a partial LeverPayload (other slices preserved)', async () => {
    const id = await useScenariosStore.getState().create(variantInput({
      leverPayload: { ...emptyLeverPayload(), lumpSums: [{ when: '2030-06-01', amount: 5000, destination: 'cash' }] },
    }));
    await useScenariosStore.getState().updateLever(id, { extraLoanPayments: [{ loanId: 1, extraMonthly: 300 }] });
    const after = useScenariosStore.getState().scenarios.find((s) => s.id === id)!;
    expect(after.leverPayload.extraLoanPayments).toEqual([{ loanId: 1, extraMonthly: 300 }]);
    expect(after.leverPayload.lumpSums).toHaveLength(1);
  });

  it('duplicate() creates a copy with " (copy)" suffix and sortOrder = source + 1', async () => {
    const id = await useScenariosStore.getState().create(variantInput({ name: 'Aggressive', sortOrder: 3 }));
    const copyId = await useScenariosStore.getState().duplicate(id);
    const copy = useScenariosStore.getState().scenarios.find((s) => s.id === copyId)!;
    expect(copy.name).toBe('Aggressive (copy)');
    expect(copy.isBaseline).toBe(false);
    expect(copy.isActive).toBe(false);
    expect(copy.sortOrder).toBe(4);
  });

  it('duplicate() supports an explicit new name', async () => {
    const id = await useScenariosStore.getState().create(variantInput({ name: 'A' }));
    const copyId = await useScenariosStore.getState().duplicate(id, 'A — variant');
    expect(useScenariosStore.getState().scenarios.find((s) => s.id === copyId)?.name).toBe('A — variant');
  });

  it('duplicate assigns a palette color by the clone sortOrder, not the source color (W10 design)', async () => {
    const id = await useScenariosStore.getState().create(variantInput({ name: 'A', sortOrder: 0, color: BASELINE_COLOR }));
    const copyId = await useScenariosStore.getState().duplicate(id);
    const copy = useScenariosStore.getState().scenarios.find((s) => s.id === copyId)!;
    expect(copy.color).toBe(defaultScenarioColor(copy.sortOrder, false));
    expect(copy.color).not.toBe(BASELINE_COLOR);
  });

  it('rename() updates only the name', async () => {
    const id = await useScenariosStore.getState().create(variantInput());
    await useScenariosStore.getState().rename(id, 'New name');
    expect(useScenariosStore.getState().scenarios.find((s) => s.id === id)?.name).toBe('New name');
  });
});

describe('useScenariosStore — UI-state mutators', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    db = new SqliteAdapter();
    await runMigrations(db, await loadAllMigrations());
    setDatabase(db);
    resetStore();
    await useScenariosStore.getState().load();
  });

  afterEach(async () => { await db.close(); });

  it('setHorizonMonths clamps to [60, 480]', () => {
    useScenariosStore.getState().setHorizonMonths(50);
    expect(useScenariosStore.getState().horizonMonths).toBe(60);
    useScenariosStore.getState().setHorizonMonths(500);
    expect(useScenariosStore.getState().horizonMonths).toBe(480);
    useScenariosStore.getState().setHorizonMonths(240);
    expect(useScenariosStore.getState().horizonMonths).toBe(240);
  });

  it('toggleVisibility persists the visible flag through the DB', async () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    expect(useScenariosStore.getState().scenarios.find((s) => s.id === baselineId)?.visible).toBe(true);
    await useScenariosStore.getState().toggleVisibility(baselineId);
    expect(useScenariosStore.getState().scenarios.find((s) => s.id === baselineId)?.visible).toBe(false);

    const { ScenariosRepo } = await import('@/domain/scenarios');
    const repo = new ScenariosRepo(db);
    const reloaded = await repo.findById(baselineId);
    expect(reloaded?.visible).toBe(false);
  });
});

import type { RealState } from '@/lib/scenarios';

const sampleRealState = (): RealState => ({
  accounts: [],
  holdings: [{ id: 1, accountId: 1, ticker: 'VTI', shareCount: 1000, costBasis: 200000, targetAllocationPct: null } as any],
  loans: [{ id: 1, householdId: 1, name: 'Auto', type: 'AUTO', currentBalance: 18400, interestRate: 0.059, monthlyPayment: 425, termMonths: 60 } as any],
  loanPayments: [],
  household: {
    id: 1,
    filingStatus: 'SINGLE', state: 'CA', city: null,
  } as any,
  persons: [{ id: 1, annualSalaryPretax: 135000 } as any],
  accountsByBucket: { taxAdvantaged: [], brokerage: [], cash: [] },
  initialCash: 0,
  initialInvestmentsByAccount: { 1: 200000 },
  defaults: { inflation: 0.025 },
  startISO: '2026-05',
  taxBrackets: { federal: [], state: [], city: null, standardDeduction: { federal: 0, state: 0, city: 0 } },
});

describe('useScenariosStore.projectedScenarios — memoization', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    db = new SqliteAdapter();
    await runMigrations(db, await loadAllMigrations());
    setDatabase(db);
    resetStore();
    await useScenariosStore.getState().load();
  });

  afterEach(async () => { await db.close(); });

  it('returns a projection per visible scenario keyed by scenario id', () => {
    const result = useScenariosStore.getState().projectedScenarios(sampleRealState());
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    expect(result.has(baselineId)).toBe(true);
    expect(result.get(baselineId)!.length).toBe(360);
  });

  it('caches projections — a second call with the same inputs returns identical references', () => {
    const real = sampleRealState();
    const a = useScenariosStore.getState().projectedScenarios(real);
    const b = useScenariosStore.getState().projectedScenarios(real);
    for (const [id, states] of a) {
      expect(b.get(id)).toBe(states);
    }
  });

  it('skips invisible scenarios entirely', async () => {
    const id = await useScenariosStore.getState().create(variantInput({ visible: false }));
    const result = useScenariosStore.getState().projectedScenarios(sampleRealState());
    expect(result.has(id)).toBe(false);
  });

  it('updateLever invalidates the cache for the affected scenario', async () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const real = sampleRealState();
    const before = useScenariosStore.getState().projectedScenarios(real).get(baselineId)!;
    await useScenariosStore.getState().updateLever(baselineId, { extraLoanPayments: [{ loanId: 1, extraMonthly: 300 }] });
    const after = useScenariosStore.getState().projectedScenarios(real).get(baselineId)!;
    expect(after).not.toBe(before);
    const beforeDebtFree = before.findIndex((s) => Object.values(s.debtByLoan).reduce((a, b) => a + b, 0) === 0);
    const afterDebtFree  = after.findIndex((s) => Object.values(s.debtByLoan).reduce((a, b) => a + b, 0) === 0);
    expect(afterDebtFree).toBeLessThan(beforeDebtFree);
  });

  it('saveCurrentAsScenario snapshots the active scenarios lever payload as a new row', async () => {
    const store = useScenariosStore.getState();
    const baseline = store.scenarios.find((s) => s.isBaseline)!;
    await store.updateLever(baseline.id!, {
      extraLoanPayments: [{ loanId: 9, extraMonthly: 250 }],
    });
    const newId = await useScenariosStore.getState().saveCurrentAsScenario('Snapshot A');
    expect(newId).toBeGreaterThan(0);
    const { scenarios } = useScenariosStore.getState();
    const snap = scenarios.find((s) => s.id === newId)!;
    expect(snap.name).toBe('Snapshot A');
    expect(snap.isBaseline).toBe(false);
    expect(snap.isActive).toBe(false);
    expect(snap.visible).toBe(true);
    expect(snap.leverPayload.extraLoanPayments).toEqual([{ loanId: 9, extraMonthly: 250 }]);
    expect(snap.sortOrder).toBeGreaterThan(baseline.sortOrder);
  });

  it('setHorizonMonths invalidates the entire cache', () => {
    const real = sampleRealState();
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const before = useScenariosStore.getState().projectedScenarios(real).get(baselineId)!;
    useScenariosStore.getState().setHorizonMonths(120);
    const after = useScenariosStore.getState().projectedScenarios(real).get(baselineId)!;
    expect(after).not.toBe(before);
    expect(after.length).toBe(120);
  });

  it('W5.1: the display basis lives OUTSIDE this store — the private basis field is gone and projections are basis-blind', () => {
    const real = sampleRealState();
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const nominal = useScenariosStore.getState().projectedScenarios(real).get(baselineId)!;
    // Split-concat so this assertion cannot itself trip the grep-zero ratchet
    // (tests/policy/dollar-basis-policy.test.ts scans tests/ too) — the same
    // idiom DOOMED_RE uses to name a dead identifier without resurrecting it.
    expect(('dollar' + 'Mode') in useScenariosStore.getState()).toBe(false);
    expect(('setDollar' + 'Mode') in useScenariosStore.getState()).toBe(false);
    expect(useScenariosStore.getState().projectedScenarios(real).get(baselineId)).toBe(nominal);
  });
});

describe('useScenariosStore.projectedScenarios — RealState fingerprint (NEW-W7-WI2)', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    db = new SqliteAdapter();
    await runMigrations(db, await loadAllMigrations());
    setDatabase(db);
    resetStore();
    await useScenariosStore.getState().load();
  });

  afterEach(async () => { await db.close(); });

  it('invalidates cached projection when an account is added to RealState', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const realA = sampleRealState();
    const before = useScenariosStore.getState().projectedScenarios(realA).get(baselineId)!;

    // Mutate: add an account (length changes).
    const realB: RealState = {
      ...realA,
      accounts: [{ id: 99, type: 'BROKERAGE', name: 'New' } as any],
    };
    const after = useScenariosStore.getState().projectedScenarios(realB).get(baselineId)!;
    expect(after).not.toBe(before);
  });

  it('invalidates cached projection when a holding/snapshot balance changes (initialInvestmentsByAccount sum delta)', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const realA = sampleRealState();
    const before = useScenariosStore.getState().projectedScenarios(realA).get(baselineId)!;

    const realB: RealState = {
      ...realA,
      initialInvestmentsByAccount: { 1: 250_000 }, // was 200_000
    };
    const after = useScenariosStore.getState().projectedScenarios(realB).get(baselineId)!;
    expect(after).not.toBe(before);
  });

  it('invalidates cached projection when a loan balance changes', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const realA = sampleRealState();
    const before = useScenariosStore.getState().projectedScenarios(realA).get(baselineId)!;

    const realB: RealState = {
      ...realA,
      loans: [{ ...realA.loans[0], currentBalance: 15000 } as any],
    };
    const after = useScenariosStore.getState().projectedScenarios(realB).get(baselineId)!;
    expect(after).not.toBe(before);
  });

  it('invalidates cached projection when persons.length changes', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const realA = sampleRealState();
    const before = useScenariosStore.getState().projectedScenarios(realA).get(baselineId)!;

    const realB: RealState = {
      ...realA,
      persons: [...realA.persons, { id: 2, annualSalaryPretax: 95000 } as any],
    };
    const after = useScenariosStore.getState().projectedScenarios(realB).get(baselineId)!;
    expect(after).not.toBe(before);
  });

  it('invalidates cached projection when household.monthlyExpenseBaseline changes', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const realA: RealState = {
      ...sampleRealState(),
      household: {
        id: 1, filingStatus: 'SINGLE', state: 'CA', city: null,
        monthlyExpenseBaseline: 4500,
      } as any,
    };
    const before = useScenariosStore.getState().projectedScenarios(realA).get(baselineId)!;

    const realB: RealState = {
      ...realA,
      household: { ...realA.household, monthlyExpenseBaseline: 6000 },
    };
    const after = useScenariosStore.getState().projectedScenarios(realB).get(baselineId)!;
    expect(after).not.toBe(before);
  });

  // R1 review (MINOR 5): the Feature-B expense bases are engine inputs at the
  // expense seam, but the fingerprint hashed nothing transaction-derived — a
  // mid-month import that moved the complete-month average (or its count) left
  // the popover stating a new base beside a chart still projecting the old one.
  const withBasis = (latestMonth: number, rolling12m: number, rolling12mMonths: number): RealState => ({
    ...sampleRealState(),
    expenseBasis: { latestMonth, rolling12m, rolling12mMonths },
  });

  it('invalidates cached projection when expenseBasis.rolling12m changes', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const before = useScenariosStore.getState().projectedScenarios(withBasis(5200, 4800, 3)).get(baselineId)!;
    const after = useScenariosStore.getState().projectedScenarios(withBasis(5200, 5100, 3)).get(baselineId)!;
    expect(after).not.toBe(before);
  });

  it('invalidates cached projection when expenseBasis.rolling12mMonths changes (the stated count)', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const before = useScenariosStore.getState().projectedScenarios(withBasis(5200, 4800, 3)).get(baselineId)!;
    const after = useScenariosStore.getState().projectedScenarios(withBasis(5200, 4800, 4)).get(baselineId)!;
    expect(after).not.toBe(before);
  });

  it('invalidates cached projection when expenseBasis.latestMonth changes', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const before = useScenariosStore.getState().projectedScenarios(withBasis(5200, 4800, 3)).get(baselineId)!;
    const after = useScenariosStore.getState().projectedScenarios(withBasis(5900, 4800, 3)).get(baselineId)!;
    expect(after).not.toBe(before);
  });

  it('an identical expenseBasis still hits the cache (the fingerprint stays structural)', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const a = useScenariosStore.getState().projectedScenarios(withBasis(5200, 4800, 3)).get(baselineId)!;
    const b = useScenariosStore.getState().projectedScenarios(withBasis(5200, 4800, 3)).get(baselineId)!;
    expect(b).toBe(a);
  });

  it('a RealState with NO expenseBasis fingerprints without throwing (back-compat contract)', () => {
    const legacy = sampleRealState(); // sampleRealState omits expenseBasis by design
    expect(() => useScenariosStore.getState().projectedScenarios(legacy)).not.toThrow();
  });

  // v1.8.0 A-3a (CR-A3-7): defaults.returnRate left the fingerprint with the field.
  // It was never an engine input (the premise pin below), so it never changed a
  // projection: a key that no longer carries it cannot serve a stale one. The
  // cache itself is a module-level Map — never persisted — so an upgrade starts
  // with it empty and no pre-upgrade key survives to be compared.
  it('A-3a: a stray legacy defaults.returnRate is not a cache-key input — the same cached states come back', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const real = sampleRealState();
    const a = useScenariosStore.getState().projectedScenarios(real).get(baselineId)!;
    const stray = { ...real, defaults: { ...real.defaults, returnRate: 0.12 } } as RealState;
    expect(useScenariosStore.getState().projectedScenarios(stray).get(baselineId)).toBe(a);
  });

  it('A-3a premise (CR-A3-7): the engine never read defaults.returnRate — a stray one changes no projected state', () => {
    const real = sampleRealState();
    const horizon = { startISO: real.startISO, months: 360 };
    const at = (returnRate: number) =>
      projectScenario({ ...real, defaults: { ...real.defaults, returnRate } } as RealState, emptyLeverPayload(), horizon);
    expect(at(0.12)).toEqual(at(0.02));
  });

  // v1.8.0 A-3a (code review MINOR, MXstart): the m4 law's production premise.
  // The chart's toReal deflates from real.startISO (WhatIf.tsx) while the
  // milestone stamp counts from states[0] (milestones.ts), so the two agree
  // only because the store projects FROM real.startISO. The m4 pins set both
  // by hand; this pins the store itself.
  it("A-3a premise (m4 law): the store's projection starts AT real.startISO — its 30-year mark is startISO + 359 months", () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const real = sampleRealState();
    const states = useScenariosStore.getState().projectedScenarios(real).get(baselineId)!;
    expect(states[0].monthISO).toBe(real.startISO);
    expect(states).toHaveLength(360);
    expect(states[359].monthISO).toBe('2056-04'); // 2026-05 + 359 months = 29 years 11 months
    expect(detectMilestones(states, { withdrawalRate: 0.04 }).netWorth30yElapsedMonths).toBe(359);
  });

  it('still returns cached references when RealState is unchanged', () => {
    const baselineId = useScenariosStore.getState().scenarios.find((s) => s.isBaseline)!.id!;
    const real = sampleRealState();
    const a = useScenariosStore.getState().projectedScenarios(real).get(baselineId)!;
    // A second call with the same (fresh-but-equivalent) RealState object
    // — the fingerprint is structural, so caching survives reference change.
    const real2 = sampleRealState();
    const b = useScenariosStore.getState().projectedScenarios(real2).get(baselineId)!;
    expect(b).toBe(a);
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { AccountsRepo } from '@/domain/accounts';
import { AssetValueSnapshotsRepo } from '@/domain/asset-value-snapshots';
import { DependentsRepo } from '@/domain/dependents';
import { EquityGrantsRepo } from '@/domain/equity-grants';
import { HoldingsRepo } from '@/domain/holdings';
import { LoansRepo } from '@/domain/loans';
import { PersonsRepo } from '@/domain/persons';
import { PropertiesRepo } from '@/domain/properties';
import { VehiclesRepo } from '@/domain/vehicles';
import { commitAccountImport } from '@/lib/import/commit/account';
import { commitEquityGrantImport } from '@/lib/import/commit/equity-grant';
import { commitHoldingImport } from '@/lib/import/commit/holding';
import { commitLoanImport } from '@/lib/import/commit/loan';
import { commitPropertyImport } from '@/lib/import/commit/property';
import { commitVehicleImport } from '@/lib/import/commit/vehicle';
import {
  buildAccountConflictMap,
  buildEquityGrantConflictMap,
  buildHoldingConflictMap,
  buildLoanConflictMap,
  buildPropertyConflictMap,
  buildVehicleConflictMap,
} from '@/lib/import/conflict-detector';
import type { ImportEntity, PreviewRow, RawRow, ValidationContext } from '@/lib/import/types';
import { createImportPreviewStore } from '@/stores/import-preview-store';
import { AccountType, DependentType, GrantType, LoanType, PropertyType } from '@/types/enums';

const TODAY_ISO = '2026-07-07';

interface World {
  db: SqliteAdapter;
  alice: number;
  bob: number;
  riley: number;
  home: number;
  car: number;
  loan: number;
  brokerage: number;
}

type SavedRow = Record<string, unknown>;
type AnyRows = ReadonlyArray<PreviewRow<never>>;

interface Case {
  entity: ImportEntity;
  table: string;
  save(w: World): Promise<number>;
  ctx(w: World): Promise<Partial<ValidationContext>>;
  commit(w: World, rows: AnyRows): Promise<unknown>;
  cells: RawRow;
  required: string[];
  choice: RawRow;
  chosen(w: World): SavedRow;
  blank: string;
  cleared: SavedRow;
  savedElsewhere: string;
}

const person = (name: string) => ({
  householdId: 1,
  name,
  dateOfBirth: '1990-01-01',
  targetRetirementAge: 65,
  annualSalaryPretax: 100000,
  expectedBonus: 0,
  expectedBonusFrequency: 'ANNUAL' as const,
  bonusIsConsistent: true,
  expectedCommission: 0,
  expectedCommissionFrequency: 'MONTHLY' as const,
  employmentType: 'SALARY_NO_OT' as const,
  hourlyRate: null,
  regularHoursPerWeek: 40,
  otThresholdHoursPerWeek: null,
  pretax401kPct: 0,
  healthInsuranceMonthlyPremium: 0,
  dependentCareFsaMonthly: 0,
  hsaMonthlyContribution: 0,
  hsaEligible: false,
  monthlyExpenseBaseline: null,
  jobStability: null,
  expectsHigherFutureIncome: null,
  onParentHealthInsurance: null,
  isRelativelyHealthy: null,
});

const saveAccount = async (w: Pick<World, 'db' | 'alice' | 'riley'>, name: string) => {
  const repo = new AccountsRepo(w.db);
  const id = await repo.create(account(w, name));
  await repo.update(id, account(w, name));
  return id;
};

const account = (w: Pick<World, 'alice' | 'riley'>, name: string) => ({
  householdId: 1,
  ownerPersonId: w.alice,
  beneficiaryDependentId: w.riley,
  name,
  institution: 'Fidelity',
  type: AccountType.ACCOUNT_401K,
  cryptoWalletAddress: 'bc1q-sample',
  autoFetchEnabled: true,
  excludedFromNetWorth: true,
  allowMargin: true,
  stateOfPlan: 'NY',
  accentColor: '#2563eb',
  hasEmployerMatch: true,
  employerMatchPct: 0.5,
  employerMatchLimitPct: 0.06,
  allowsMegaBackdoorRollover: true,
  hasHighFees: true,
  apyRate: 0.0435,
});

const home = (w: { alice: number; loan: number | null }, name: string) => ({
  householdId: 1,
  ownerPersonId: w.alice,
  name,
  type: PropertyType.PRIMARY_RESIDENCE,
  address: '12 Sample Street',
  purchaseDate: '2019-05-03',
  purchasePrice: 700000,
  currentEstimatedValue: 850000,
  linkedLoanId: w.loan,
  excludedFromNetWorth: true,
});

const car = (w: { alice: number; loan: number | null }, name: string) => ({
  householdId: 1,
  ownerPersonId: w.alice,
  name,
  year: 2022,
  make: 'Honda',
  model: 'CR-V',
  purchaseDate: '2022-03-15',
  purchasePrice: 33000,
  currentEstimatedValue: 24000,
  linkedLoanId: w.loan,
  excludedFromNetWorth: true,
});

const loan = (w: Pick<World, 'alice' | 'home' | 'car'>, name: string) => ({
  householdId: 1,
  obligorPersonId: w.alice,
  name,
  type: LoanType.OTHER,
  originalAmount: 650000,
  currentBalance: 540000,
  interestRate: 0.0625,
  termMonths: 360,
  firstPaymentDate: '2022-06-01',
  monthlyPayment: 4001,
  extraPaymentDefault: 250,
  linkedPropertyId: w.home,
  linkedVehicleId: w.car,
});

const VESTING = [
  { date: '2025-12-11', cumulativePct: 0.25 },
  { date: '2028-12-11', cumulativePct: 1 },
];

const PERSONS = async (w: World) => ({
  persons: (await new PersonsRepo(w.db).list()).map((p) => ({ id: p.id!, name: p.name })),
});

const CASES: Case[] = [
  {
    entity: 'account',
    table: 'accounts',
    save: (w) => saveAccount(w, 'Work 401(k)'),
    ctx: async (w) => ({
      ...(await PERSONS(w)),
      existingAccountConflicts: buildAccountConflictMap(await new AccountsRepo(w.db).list()),
    }),
    commit: (w, rows) =>
      commitAccountImport(rows, { db: w.db, accounts: new AccountsRepo(w.db), householdId: 1 }),
    cells: {
      name: 'Work 401(k)',
      type: AccountType.ACCOUNT_401K,
      current_balance: '1000',
      owner_person_name: 'Alice',
      institution: 'Fidelity',
      accent_color: '#2563eb',
      apy_rate: '0.0435',
    },
    required: ['name', 'type'],
    choice: { owner_person_name: 'Bob' },
    chosen: (w) => ({ owner_person_id: w.bob }),
    blank: 'institution',
    cleared: { institution: null },
    savedElsewhere: "UPDATE accounts SET institution = 'Vanguard', has_high_fees = 0",
  },
  {
    entity: 'property',
    table: 'properties',
    save: (w) => new PropertiesRepo(w.db).create(home(w, 'Sample Home')),
    ctx: async (w) => ({
      ...(await PERSONS(w)),
      existingPropertyConflicts: buildPropertyConflictMap(await new PropertiesRepo(w.db).list()),
    }),
    commit: (w, rows) =>
      commitPropertyImport(rows, {
        db: w.db,
        properties: new PropertiesRepo(w.db),
        assetValueSnapshots: new AssetValueSnapshotsRepo(w.db),
        householdId: 1,
        todayIso: TODAY_ISO,
      }),
    cells: {
      name: 'Sample Home',
      type: PropertyType.PRIMARY_RESIDENCE,
      current_estimated_value: '850000',
      address: '12 Sample Street',
      purchase_date: '2019-05-03',
      purchase_price: '700000',
      owner_person_name: 'Alice',
      excluded_from_net_worth: 'true',
    },
    required: ['name', 'type', 'current_estimated_value'],
    choice: { excluded_from_net_worth: 'false' },
    chosen: () => ({ excluded_from_net_worth: 0 }),
    blank: 'address',
    cleared: { address: null },
    savedElsewhere: 'UPDATE properties SET linked_loan_id = NULL, purchase_price = 710000',
  },
  {
    entity: 'vehicle',
    table: 'vehicles',
    save: (w) => new VehiclesRepo(w.db).create(car(w, 'Sample Car')),
    ctx: async (w) => ({
      ...(await PERSONS(w)),
      existingVehicleConflicts: buildVehicleConflictMap(await new VehiclesRepo(w.db).list()),
    }),
    commit: (w, rows) =>
      commitVehicleImport(rows, {
        db: w.db,
        vehicles: new VehiclesRepo(w.db),
        assetValueSnapshots: new AssetValueSnapshotsRepo(w.db),
        householdId: 1,
        todayIso: TODAY_ISO,
      }),
    cells: {
      name: 'Sample Car',
      year: '2022',
      make: 'Honda',
      model: 'CR-V',
      current_estimated_value: '24000',
      purchase_date: '2022-03-15',
      purchase_price: '33000',
      owner_person_name: 'Alice',
      excluded_from_net_worth: 'true',
    },
    required: ['name', 'current_estimated_value'],
    choice: { owner_person_name: '' },
    chosen: () => ({ owner_person_id: null }),
    blank: 'purchase_date',
    cleared: { purchase_date: null },
    savedElsewhere: 'UPDATE vehicles SET linked_loan_id = NULL, purchase_price = 34000',
  },
  {
    entity: 'holding',
    table: 'holdings',
    save: (w) =>
      new HoldingsRepo(w.db).create({
        accountId: w.brokerage,
        ticker: 'VTI',
        shareCount: 120,
        targetAllocationPct: 0.4,
        costBasis: 24000,
      }),
    ctx: async (w) => ({
      accounts: (await new AccountsRepo(w.db).list()).map((a) => ({ id: a.id!, name: a.name })),
      existingHoldingConflicts: buildHoldingConflictMap(await new HoldingsRepo(w.db).listAll()),
    }),
    commit: (w, rows) => commitHoldingImport(rows, { db: w.db, holdings: new HoldingsRepo(w.db) }),
    cells: {
      account_name: 'Brokerage',
      ticker: 'VTI',
      share_count: '120',
      cost_basis_per_share: '200',
      target_allocation_pct: '0.4',
    },
    required: ['account_name', 'ticker', 'share_count'],
    choice: { account_name: 'Brokerage' },
    chosen: () => ({}),
    blank: 'target_allocation_pct',
    cleared: { target_allocation_pct: null },
    savedElsewhere: 'UPDATE holdings SET cost_basis = 25200, target_allocation_pct = 0.5',
  },
  {
    entity: 'loan',
    table: 'loans',
    save: (w) => new LoansRepo(w.db).create(loan(w, 'Family Loan')),
    ctx: async (w) => ({
      ...(await PERSONS(w)),
      properties: [{ id: w.home, name: 'First Home' }],
      vehicles: [{ id: w.car, name: 'First Car' }],
      existingLoanConflicts: buildLoanConflictMap(await new LoansRepo(w.db).list()),
    }),
    commit: (w, rows) =>
      commitLoanImport(rows, { db: w.db, loans: new LoansRepo(w.db), householdId: 1 }),
    cells: {
      name: 'Family Loan',
      type: LoanType.OTHER,
      original_amount: '650000',
      current_balance: '540000',
      interest_rate: '0.0625',
      term_months: '360',
      first_payment_date: '2022-06-01',
      monthly_payment: '4001',
      obligor_person_name: 'Alice',
      extra_payment_default: '250',
      linked_property_name: 'First Home',
      linked_vehicle_name: 'First Car',
    },
    required: [
      'name', 'type', 'original_amount', 'current_balance', 'interest_rate', 'term_months',
      'first_payment_date', 'monthly_payment',
    ],
    choice: { obligor_person_name: '' },
    chosen: () => ({ obligor_person_id: null }),
    blank: 'extra_payment_default',
    cleared: { extra_payment_default: 0 },
    savedElsewhere: 'UPDATE loans SET extra_payment_default = 300, linked_vehicle_id = NULL',
  },
  {
    entity: 'equity_grant',
    table: 'equity_grants',
    save: (w) =>
      new EquityGrantsRepo(w.db).create({
        householdId: 1,
        ownerPersonId: w.alice,
        name: 'Series B',
        companyName: 'Startup Inc',
        grantDate: '2024-12-11',
        strikePrice: 2,
        totalShares: 1200,
        vestingSchedule: VESTING,
        currentFmv: 25,
        grantType: GrantType.ISO,
        companyValuation: 100000000,
        companyOutstandingShares: 10000000,
        companyTotalDebt: 5000000,
      }),
    ctx: async (w) => ({
      ...(await PERSONS(w)),
      existingEquityGrantConflicts: buildEquityGrantConflictMap(
        await new EquityGrantsRepo(w.db).list(),
      ),
    }),
    commit: (w, rows) =>
      commitEquityGrantImport(rows, {
        db: w.db,
        equityGrants: new EquityGrantsRepo(w.db),
        householdId: 1,
      }),
    cells: {
      name: 'Series B',
      company_name: 'Startup Inc',
      owner_person_name: 'Alice',
      grant_date: '2024-12-11',
      strike_price: '2',
      total_shares: '1200',
      current_fmv: '25',
      grant_type: GrantType.ISO,
      vesting_schedule_json: JSON.stringify(VESTING),
      company_valuation: '100000000',
      company_outstanding_shares: '10000000',
      company_total_debt: '5000000',
    },
    required: [
      'name', 'company_name', 'owner_person_name', 'grant_date', 'strike_price', 'total_shares',
      'current_fmv', 'vesting_schedule_json',
    ],
    choice: { owner_person_name: 'Bob' },
    chosen: (w) => ({ owner_person_id: w.bob }),
    blank: 'company_total_debt',
    cleared: { company_total_debt: null },
    savedElsewhere: "UPDATE equity_grants SET grant_type = 'NSO', company_valuation = 90000000",
  },
];

async function buildWorld(): Promise<World> {
  const db = new SqliteAdapter(':memory:');
  await runMigrations(db, await loadAllMigrations());
  const alice = await new PersonsRepo(db).create(person('Alice'));
  const bob = await new PersonsRepo(db).create(person('Bob'));
  const riley = await new DependentsRepo(db).create({
    householdId: 1,
    name: 'Riley',
    dateOfBirth: '2015-01-01',
    type: DependentType.CHILD,
  });
  const firstHome = await new PropertiesRepo(db).create(home({ alice, loan: null }, 'First Home'));
  const firstCar = await new VehiclesRepo(db).create(car({ alice, loan: null }, 'First Car'));
  const firstLoan = await new LoansRepo(db).create(
    loan({ alice, home: firstHome, car: firstCar }, 'First Loan'),
  );
  const brokerage = await saveAccount({ db, alice, riley }, 'Brokerage');
  return { db, alice, bob, riley, home: firstHome, car: firstCar, loan: firstLoan, brokerage };
}

describe.each(CASES)('a CSV row over a saved $entity', (c) => {
  let w: World;
  let id: number;
  let before: SavedRow;

  const readRow = async (): Promise<SavedRow> => {
    const [row] = await w.db.select<SavedRow>(`SELECT * FROM ${c.table} WHERE id = ?`, [id]);
    const { updated_at: _stamp, ...rest } = row;
    return rest;
  };

  const only = (columns: string[]): RawRow =>
    Object.fromEntries(columns.map((column) => [column, c.cells[column]]));

  const openPreview = async (raw: RawRow) =>
    createImportPreviewStore(
      c.entity,
      { headers: Object.keys(raw), rows: [raw], errors: [] },
      { accounts: [], ...(await c.ctx(w)) },
    );

  const commitPreview = async (preview: Awaited<ReturnType<typeof openPreview>>) => {
    const rows = preview.getState().committableRows();
    expect(rows.map((r) => [r.status, r.existingId, r.errors])).toEqual([['update', id, []]]);
    await c.commit(w, rows as unknown as AnyRows);
  };

  beforeEach(async () => {
    w = await buildWorld();
    id = await c.save(w);
    before = await readRow();
    expect(Object.entries(before).filter(([, value]) => value === null)).toEqual([]);
  });

  afterEach(async () => {
    await w.db.close();
  });

  it('with every template column and the saved values: nothing changes', async () => {
    await commitPreview(await openPreview(c.cells));
    expect(await readRow()).toEqual(before);
  });

  it('with the required columns only: nothing else is erased', async () => {
    await commitPreview(await openPreview(only(c.required)));
    expect(await readRow()).toEqual(before);
  });

  it('with a choice made in the preview: that field changes and nothing else', async () => {
    const preview = await openPreview(only(c.required));
    preview.getState().edit(0, c.choice);
    await commitPreview(preview);
    expect(await readRow()).toEqual({ ...before, ...c.chosen(w) });
  });

  it('with a blank cell in an optional column: that field is cleared and nothing else', async () => {
    await commitPreview(await openPreview({ ...only(c.required), [c.blank]: ' ' }));
    expect(await readRow()).toEqual({ ...before, ...c.cleared });
  });

  it('keeps a value saved elsewhere after the preview opened', async () => {
    const preview = await openPreview(only(c.required));
    await w.db.execute(`${c.savedElsewhere} WHERE id = ?`, [id]);
    const since = await readRow();
    expect(since).not.toEqual(before);
    await commitPreview(preview);
    expect(await readRow()).toEqual(since);
  });
});

describe('a CSV row over a saved equity grant with a blank grant_type', () => {
  it('keeps the saved type', async () => {
    const grant = CASES.find((c) => c.entity === 'equity_grant')!;
    const w = await buildWorld();
    const id = await grant.save(w);
    const preview = createImportPreviewStore(
      'equity_grant',
      { headers: Object.keys(grant.cells), rows: [{ ...grant.cells, grant_type: ' ' }], errors: [] },
      { accounts: [], ...(await grant.ctx(w)) },
    );
    expect(preview.getState().derivedRows[0].resolved.grantType).toBe(GrantType.ISO);
    await grant.commit(w, preview.getState().committableRows() as unknown as AnyRows);
    expect((await new EquityGrantsRepo(w.db).findById(id))?.grantType).toBe(GrantType.ISO);
    await w.db.close();
  });
});

describe('a CSV row that changes an account from a 401(k) to a brokerage', () => {
  it('keeps the employer match answers', async () => {
    const accounts = CASES.find((c) => c.entity === 'account')!;
    const w = await buildWorld();
    const id = await accounts.save(w);
    const preview = createImportPreviewStore(
      'account',
      {
        headers: ['name', 'type'],
        rows: [{ name: 'Work 401(k)', type: AccountType.ACCOUNT_BROKERAGE }],
        errors: [],
      },
      { accounts: [], ...(await accounts.ctx(w)) },
    );
    await accounts.commit(w, preview.getState().committableRows() as unknown as AnyRows);
    expect(await new AccountsRepo(w.db).findById(id)).toEqual({
      id,
      ...account(w, 'Work 401(k)'),
      type: AccountType.ACCOUNT_BROKERAGE,
    });
    await w.db.close();
  });
});

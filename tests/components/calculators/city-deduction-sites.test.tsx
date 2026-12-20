import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { seedSampleProfile } from '@/domain/sample-profile/sample-profile';
import { HouseholdRepo } from '@/domain/household';
import { PersonsRepo } from '@/domain/persons';
import { TaxRulesRepo } from '@/domain/tax-rules';
import { PaycheckCard } from '@/pages/calculators/PaycheckCard';
import PaycheckCalculator from '@/pages/calculators/PaycheckCalculator';
import { SupplementalPayCard } from '@/pages/calculators/SupplementalPayCard';
import { OvertimeCard } from '@/pages/calculators/OvertimeCard';
import { Retirement401kWithdrawalCard } from '@/pages/calculators/Retirement401kWithdrawalCard';
import IncomePopover from '@/components/whatif/levers/IncomePopover';
import { computePaycheck, type PaycheckResult } from '@/lib/calculators/paycheck';
import { computeSupplementalWageTax } from '@/lib/calculators/supplemental-wage';
import { calculate401kWithdrawalTax, computeTotalTax } from '@/lib/tax';
import { __resetScenarioAssumptionsForTests } from '@/lib/calculators/use-scenario-assumptions';
import { __resetCalcScopeForTests } from '@/lib/calculators/calc-view-scope';
import { emptyLeverPayload } from '@/lib/scenarios';
import { useHouseholdStore } from '@/stores/household-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useDependentsStore } from '@/stores/dependents-store';
import { useTaxRulesStore } from '@/stores/tax-rules-store';
import { useScenariosStore } from '@/stores/scenarios-store';
import { useLoansStore } from '@/stores/loans-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useHousingPaymentsStore } from '@/stores/housing-payments-store';
import { useVehicleLeasesStore } from '@/stores/vehicle-leases-store';
import { FilingStatus } from '@/types/enums';
import type { Household, Person, TaxRule } from '@/types/schema';
import type { Scenario } from '@/types/scenario';

vi.mock('@/lib/calculators/paycheck', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/calculators/paycheck')>();
  return { ...original, computePaycheck: vi.fn(original.computePaycheck) };
});
vi.mock('@/lib/calculators/supplemental-wage', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/calculators/supplemental-wage')>();
  return { ...original, computeSupplementalWageTax: vi.fn(original.computeSupplementalWageTax) };
});
vi.mock('@/lib/tax', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/tax')>();
  return {
    ...original,
    computeTotalTax: vi.fn(original.computeTotalTax),
    calculate401kWithdrawalTax: vi.fn(original.calculate401kWithdrawalTax),
  };
});

let rules: TaxRule[];
let sampleHousehold: Household;
let samplePersons: Person[];

beforeAll(async () => {
  const db = new SqliteAdapter(':memory:');
  setDatabase(db);
  await runMigrations(db, await loadAllMigrations());
  await seedSampleProfile(db, { todayISO: '2026-12-11' });
  rules = await new TaxRulesRepo(db).listForYear(2026);
  sampleHousehold = (await new HouseholdRepo(db).get())!;
  samplePersons = await new PersonsRepo(db).list();
});

const NONE = { pretax401kPct: 0, healthInsuranceMonthlyPremium: 0, dependentCareFsaMonthly: 0, hsaMonthlyContribution: 0 };
const earner = (id: number, name: string, annualSalaryPretax: number, more: Partial<Person> = {}): Person =>
  ({ ...samplePersons[0], ...NONE, id, name, annualSalaryPretax, ...more }) as Person;

function live(household: Partial<Household>, persons: Person[] = samplePersons) {
  const quiet = async () => {};
  useHouseholdStore.setState({ household: { ...sampleHousehold, ...household }, isLoading: false, error: null });
  usePersonsStore.setState({ persons, isLoading: false, error: null, load: quiet } as never);
  useDependentsStore.setState({ dependents: [], isLoading: false, error: null, load: quiet } as never);
  useTaxRulesStore.setState({
    year: 2026, items: rules, isLoading: false, error: null, loadYear: quiet, loadAvailableYears: quiet,
  } as never);
  sessionStorage.clear();
  __resetScenarioAssumptionsForTests();
  __resetCalcScopeForTests();
  vi.clearAllMocks();
}

const shown = (label: string) =>
  screen.getByText(label).closest('.text-muted-foreground')!.nextElementSibling!.textContent;
const onPage = (label: string) =>
  screen.getByText(label).closest('.grid')!.querySelector('.tabular-nums')!.textContent;
const lastCall = <T,>(fn: unknown) => vi.mocked(fn as (arg: T) => unknown).mock.calls.at(-1)![0];
const lastPaycheck = () => vi.mocked(computePaycheck).mock.results.at(-1)!.value as PaycheckResult;

async function annual() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Period' }));
  await user.click(await screen.findByRole('option', { name: 'Annual' }));
}

const NYC = { state: 'NY', city: 'NY_NYC' };

describe('a New York City or Yonkers household\'s city tax takes the New York state standard deduction at every place that works it out (v1.8.0 app-r18 N6, C020)', () => {
  beforeEach(() => {
    live(NYC);
  });

  it('the Paycheck card: the sample household in New York City pays $883.58 a month of city tax, not $935.42 ($622.10 a year less)', async () => {
    render(<MemoryRouter><PaycheckCard /></MemoryRouter>);
    await screen.findByTestId('paycheck-takehome');
    expect(shown('Estimated city tax')).toBe('$884');
    expect(lastPaycheck().cityTax / 12).toBeCloseTo(883.58, 2);
    expect(lastCall<{ standardDeduction: { city: number } }>(computePaycheck).standardDeduction.city).toBe(16050);
    await annual();
    expect(shown('Estimated city tax')).toBe('$10,603');
  });

  it('the Paycheck card, one earner\'s view: the city tax without that earner takes the deduction too', async () => {
    live(NYC, [earner(1, 'Avery', 100_000), earner(2, 'Jordan', 20_000)]);
    render(<MemoryRouter><PaycheckCard /></MemoryRouter>);
    await screen.findByTestId('paycheck-takehome');
    fireEvent.click(within(screen.getByRole('group', { name: 'Paycheck view' })).getByRole('button', { name: 'Jordan' }));
    await annual();
    expect(shown('Estimated city tax')).toBe('$772');
    expect(lastCall<{ standardDeduction: { city: number } }>(computeTotalTax).standardDeduction.city).toBe(16050);
  });

  it('the Paycheck calculator page shows the same $884 a month for the sample household', async () => {
    render(<MemoryRouter><PaycheckCalculator /></MemoryRouter>);
    await screen.findByTestId('paycheck-calc-takehome');
    expect(onPage('Local / city tax')).toBe('–$884');
    expect(lastCall<{ standardDeduction: { city: number } }>(computePaycheck).standardDeduction.city).toBe(16050);
  });

  it('the Supplemental pay card: a $10,000 bonus on a $10,000 salary, filing single, pays $307.80 of city tax, not $362.52', async () => {
    live({ ...NYC, filingStatus: FilingStatus.SINGLE }, [earner(1, 'Avery', 10_000)]);
    render(<MemoryRouter><SupplementalPayCard /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText(/Bonus amount/i), { target: { value: '10000' } });
    await screen.findByTestId('supplemental-headline');
    expect(shown('Estimated city on bonus')).toBe('$308');
    expect(lastCall<{ standardDeduction: { city: number } }>(computeSupplementalWageTax).standardDeduction.city).toBe(8000);
  });

  it('the Overtime card works the city tax on overtime with the deduction', async () => {
    live({ ...NYC, filingStatus: FilingStatus.SINGLE }, [
      earner(1, 'Avery', 0, { employmentType: 'HOURLY', hourlyRate: 10, regularHoursPerWeek: 40, otThresholdHoursPerWeek: 40 } as Partial<Person>),
    ]);
    render(<MemoryRouter><OvertimeCard /></MemoryRouter>);
    await screen.findByTestId('ot-takehome');
    expect(lastCall<{ standardDeduction: { city: number } }>(computeSupplementalWageTax).standardDeduction.city).toBe(8000);
  });

  it('the 401k withdrawal card: $20,000 withdrawn with no other income, filing single, pays $369.36 of city tax, not $670.32', async () => {
    live({ ...NYC, filingStatus: FilingStatus.SINGLE }, [earner(1, 'Avery', 0, { dateOfBirth: '1960-06-01' })]);
    render(<MemoryRouter><Retirement401kWithdrawalCard /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText('Withdrawal amount'), { target: { value: '20000' } });
    await screen.findByText('City tax on withdrawal');
    expect(shown('City tax on withdrawal')).toBe('$369');
    expect(lastCall<{ federalStandardDeduction: { city: number } }>(calculate401kWithdrawalTax).federalStandardDeduction.city).toBe(8000);
  });

  it('the What-If income lever: a $20,000 earner in a married New York City household keeps $1,516 a month, not $1,475', () => {
    live(NYC, [earner(1, 'Avery', 100_000), earner(2, 'Jordan', 20_000)]);
    const quiet = async () => {};
    useScenariosStore.setState({
      scenarios: [{
        id: 1, name: 'Baseline', isBaseline: true, color: '#4f86f7', lineStyle: 'solid', visible: true, isActive: true,
        sortOrder: 0, leverPayload: emptyLeverPayload(), createdAt: 't', updatedAt: 't',
      } as Scenario],
      isLoading: false, error: null, horizonMonths: 360, inflation: 0.025, defaultReturnRate: 0.07,
      updateLever: vi.fn().mockResolvedValue(undefined),
    } as never);
    useLoansStore.setState({ loans: [], isLoading: false, error: null, load: quiet } as never);
    useAccountsStore.setState({ accounts: [], isLoading: false, error: null, load: quiet } as never);
    useHousingPaymentsStore.setState({ housingPayments: [], isLoading: false, error: null, load: quiet } as never);
    useVehicleLeasesStore.setState({ vehicleLeases: [], isLoading: false, error: null, load: quiet } as never);
    render(<MemoryRouter><IncomePopover open onOpenChange={() => {}} /></MemoryRouter>);
    expect(screen.getByTestId('income-after-tax-monthly-1').textContent).toBe('$1,516');
    expect(lastCall<{ standardDeduction: { city: number } }>(computeTotalTax).standardDeduction.city).toBe(16050);
  });

  it('Yonkers: the city tax is 16.75% of the New York tax the same card shows', async () => {
    live({ state: 'NY', city: 'NY_YONKERS' });
    render(<MemoryRouter><PaycheckCard /></MemoryRouter>);
    await screen.findByTestId('paycheck-takehome');
    const { cityTax, stateTax } = lastPaycheck();
    expect(cityTax).toBeCloseTo(stateTax * 0.1675, 6);
    expect(shown('Estimated city tax')).toBe(new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format((stateTax * 0.1675) / 12));
  });

  it('Columbus, Ohio keeps its own deduction (none) and its 2.5% on every dollar after pretax, $7,385.00 a year for the sample household', async () => {
    live({ state: 'OH', city: 'OH_COLUMBUS' });
    render(<MemoryRouter><PaycheckCard /></MemoryRouter>);
    await screen.findByTestId('paycheck-takehome');
    expect(lastCall<{ standardDeduction: { city: number } }>(computePaycheck).standardDeduction.city).toBe(0);
    expect(lastPaycheck().cityTax).toBeCloseTo(7385, 6);
    expect(shown('Estimated city tax')).toBe('$615');
  });

  it('a New York household with no city pays no city tax', async () => {
    live({ state: 'NY', city: null });
    render(<MemoryRouter><PaycheckCard /></MemoryRouter>);
    await screen.findByTestId('paycheck-takehome');
    expect(lastCall<{ standardDeduction: { city: number } }>(computePaycheck).standardDeduction.city).toBe(0);
    expect(lastPaycheck().cityTax).toBe(0);
  });
});

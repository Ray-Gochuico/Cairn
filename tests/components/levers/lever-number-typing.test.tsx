import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/components/whatif/useRealState', () => ({ useRealState: () => null }));
vi.mock('@/components/whatif/useSurplusFlowPreview', () => ({
  useSurplusFlowPreview: () => ({ amount: 0, taxAdvantaged: 0, brokerage: 0, cash: 0 }),
}));

import ContributionsPopover from '@/components/whatif/levers/ContributionsPopover';
import ExpensePeriodsPopover from '@/components/whatif/levers/ExpensePeriodsPopover';
import ExtraLoanPaymentsPopover from '@/components/whatif/levers/ExtraLoanPaymentsPopover';
import IncomePopover from '@/components/whatif/levers/IncomePopover';
import InflationPopover from '@/components/whatif/levers/InflationPopover';
import LumpSumsPopover from '@/components/whatif/levers/LumpSumsPopover';
import ReturnSchedulePopover from '@/components/whatif/levers/ReturnSchedulePopover';
import { LeverPayloadSchema, emptyLeverPayload, type LeverPayload } from '@/lib/scenarios';
import { useAccountsStore } from '@/stores/accounts-store';
import { useHouseholdStore } from '@/stores/household-store';
import { useHousingPaymentsStore } from '@/stores/housing-payments-store';
import { useLoansStore } from '@/stores/loans-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useScenariosStore } from '@/stores/scenarios-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useTaxRulesStore } from '@/stores/tax-rules-store';
import { useVehicleLeasesStore } from '@/stores/vehicle-leases-store';
import { AccountType, FilingStatus } from '@/types/enums';
import type { Scenario } from '@/types/scenario';
import { typingIn } from '../../helpers/number-box-typing';

const YEAR = 2026;
const accounts = [
  { id: 1, name: 'Roth IRA', type: AccountType.ACCOUNT_ROTH_IRA },
  { id: 2, name: '401(k)', type: AccountType.ACCOUNT_401K },
  { id: 3, name: 'Old 401(k)', type: AccountType.ACCOUNT_401K },
];

const payload = () => useScenariosStore.getState().scenarios[0].leverPayload;
const scenario = (leverPayload: LeverPayload) => ({
  id: 1, name: 'Baseline', isBaseline: true, color: '#4f86f7', lineStyle: 'solid', visible: true, isActive: true,
  sortOrder: 0, leverPayload, createdAt: 't', updatedAt: 't',
}) as Scenario;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(YEAR, 11, 11, 9));
  useScenariosStore.setState({
    scenarios: [scenario(emptyLeverPayload())],
    isLoading: false, error: null, horizonMonths: 360, inflation: 0.025, defaultReturnRate: 0.07,
    updateLever: async (_id: number, partial: Partial<LeverPayload>) => {
      const next = LeverPayloadSchema.parse({ ...payload(), ...partial });
      await Promise.resolve();
      useScenariosStore.setState({ scenarios: [scenario(next)] });
    },
  });
  useHouseholdStore.setState({
    household: { filingStatus: FilingStatus.MFJ, state: 'CA', city: null, inflationAssumption: 0.025, monthlyExpenseBaseline: 0 } as never,
    isLoading: false, error: null,
  });
  useSettingsStore.setState({ settings: { defaultInflation: 0.02 } } as never);
  usePersonsStore.setState({
    persons: [{ id: 1, annualSalaryPretax: 180000 }, { id: 2, annualSalaryPretax: 145000 }] as never, isLoading: false, error: null,
  });
  useAccountsStore.setState({ accounts: accounts as never, isLoading: false, error: null } as never);
  useLoansStore.setState({
    loans: [{
      id: 5, name: 'Mortgage', type: 'MORTGAGE', originalAmount: 500000, currentBalance: 400000, interestRate: 0.06,
      termMonths: 360, firstPaymentDate: '2020-01-01', monthlyPayment: 3000,
    }] as never,
    isLoading: false, error: null,
  } as never);
  useTaxRulesStore.setState({ items: [], isLoading: false, error: null } as never);
  useHousingPaymentsStore.setState({ housingPayments: [], isLoading: false, error: null } as never);
  useVehicleLeasesStore.setState({ vehicleLeases: [], isLoading: false, error: null } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

type Lever = ComponentType<{ open: boolean; onOpenChange: (open: boolean) => void }>;
let show: (open: boolean) => void;
function open(Popover: Lever) {
  const at = (isOpen: boolean) => <MemoryRouter><Popover open={isOpen} onOpenChange={() => {}} /></MemoryRouter>;
  const { rerender } = render(at(true));
  show = (isOpen) => rerender(at(isOpen));
}
const box = (name: string | RegExp) => typingIn(screen.getByRole('spinbutton', { name }) as HTMLInputElement);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const choose = (label: string, option: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: option } });
const settle = () => act(async () => { await Promise.resolve(); });
async function apply() {
  press('Apply');
  await settle();
  return payload();
}

describe('What-If levers, one key at a time (v1.8.0 app-r18 N2, C051)', () => {
  it('a lump sum typed as -20000 is a withdrawal of $20,000, saved with the box still in use', async () => {
    open(LumpSumsPopover);
    press('Add event');
    expect(box('Amount').typeOver('-20000')).toEqual(['-', '-2', '-20', '-200', '-2000', '-20000']);
    expect((await apply()).lumpSums[0].amount).toBe(-20000);
  });

  it('a lone minus or an emptied amount is 0, as it is today', async () => {
    open(LumpSumsPopover);
    press('Add event');
    const amount = box('Amount');
    amount.typeOver('500');
    amount.typeOver('-');
    expect(amount.drawn).toBe('-');
    expect(amount.leave()).toBe('0');
    expect((await apply()).lumpSums[0].amount).toBe(0);
  });

  it('a monthly expense typed as -500 for 24 months is a reduction of $500 for two years', async () => {
    open(ExpensePeriodsPopover);
    press('Add period');
    const expense = box('Monthly expense');
    expect(expense.click().type('-500')).toEqual(['-', '-5', '-50', '-500']);
    expense.leave();
    expect(box('Duration').typeOver('24')).toEqual(['2', '24']);
    expect(screen.getByText('−$12,000 total')).toBeInTheDocument();
    expect((await apply()).expensePeriods[0]).toMatchObject({ monthlyDelta: -500, durationMonths: 24 });
  });

  it.each([
    ['', 1], ['0', 1], ['-3', 1], ['6.5', 6], ['012', 12],
  ])('a duration typed as "%s" stands while it is typed, and is kept as %i whole months', async (text, months) => {
    open(ExpensePeriodsPopover);
    press('Add period');
    const duration = box('Duration');
    duration.typeOver('9');
    duration.focus('all').key('Backspace');
    duration.type(text);
    expect(duration.drawn).toBe(text);
    expect((await apply()).expensePeriods[0].durationMonths).toBe(months);
    expect(duration.leave()).toBe(String(months));
  });

  it('a raise typed as 3.5 is 3.5%, reads 3.50 when left, and belongs to the person it was typed for', async () => {
    open(IncomePopover);
    const mine = box('Annual raise rate');
    expect(mine.typeOver('3.5')).toEqual(['3', '3.', '3.5']);
    tab('partner');
    expect(box('Annual raise rate').drawn).toBe('0.00');
    box('Annual raise rate').typeOver('4.25');
    tab('you');
    expect(box('Annual raise rate').drawn).toBe('3.50');
    const { income } = await apply();
    expect(income.perPerson.map((p) => p.annualRaiseRate)).toEqual([0.035, 0.0425]);
    show(false);
    show(true);
    const again = box('Annual raise rate');
    expect(again.drawn).toBe('3.50');
    press('Mirror to Partner');
    tab('partner');
    expect(box('Annual raise rate').drawn).toBe('3.50');
    press('↺ Reset');
    expect(box('Annual raise rate').drawn).toBe('4.25');
  });

  it('a raise reads with two decimals once it is left', () => {
    open(IncomePopover);
    const raise = box('Annual raise rate');
    raise.typeOver('-1.5');
    expect(raise.leave()).toBe('-1.50');
    raise.focus('all').key('Backspace');
    expect(raise.drawn).toBe('');
    expect(raise.leave()).toBe('0.00');
  });

  it('income events keep the amount, the salary and the months typed', async () => {
    open(IncomePopover);
    press('Add income event');
    expect(box('Delta amount').typeOver('-5000')).toEqual(['-', '-5', '-50', '-500', '-5000']);
    press('Add income event');
    fireEvent.change(screen.getAllByLabelText('Type')[1], { target: { value: 'cut' } });
    const salary = box('New salary');
    salary.typeOver('150000.05');
    expect(salary.leave()).toBe('150000.05');
    press('Add income event');
    fireEvent.change(screen.getAllByLabelText('Type')[2], { target: { value: 'sabbatical' } });
    const months = box('Duration (months)');
    expect(months.typeOver('0')).toEqual(['0']);
    expect(months.leave()).toBe('1');
    expect(months.typeOver('12')).toEqual(['1', '12']);
    expect((await apply()).income.perPerson[0].events).toMatchObject([
      { type: 'raise', deltaAmount: -5000 }, { type: 'cut', newSalary: 150000.05 }, { type: 'sabbatical', durationMonths: 12 },
    ]);
  });

  it('a salary, a gain and a dividend cannot be negative', async () => {
    open(IncomePopover);
    press('Add income event');
    choose('Type', 'cut');
    for (const name of ['New salary', 'Annual long-term capital gains', 'Annual qualified dividends', 'Annual non-qualified dividends']) {
      const amount = box(name);
      amount.typeOver('-200');
      expect(amount.drawn).toBe('-200');
      expect(amount.leave()).toBe('0');
    }
    const saved = await apply();
    expect(saved.income.perPerson[0].events[0]).toMatchObject({ newSalary: 0 });
    expect(saved).toMatchObject({ annualLongTermGains: 0, annualQualifiedDividends: 0, annualNonQualifiedDividends: 0 });
  });

  it('gains and dividends keep their cents', async () => {
    open(IncomePopover);
    box('Annual long-term capital gains').typeOver('1000.05');
    box('Annual qualified dividends').typeOver('500.05');
    box('Annual non-qualified dividends').typeOver('200.05');
    expect(await apply()).toMatchObject({
      annualLongTermGains: 1000.05, annualQualifiedDividends: 500.05, annualNonQualifiedDividends: 200.05,
    });
  });

  const through = 'Through year (blank = open-ended)';

  it('with From year 3, a Through year typed as 10 is year 10, and typing it leaves From alone', async () => {
    open(ContributionsPopover);
    press('Add segment');
    box('From year').typeOver('3');
    expect(box(through).typeOver('10')).toEqual(['1', '10']);
    expect(screen.getByLabelText('From year')).toHaveValue(3);
    expect((await apply()).contributions[0]).toMatchObject({ startMonth: 24, endMonth: 119 });
  });

  it('a Through year before From is From, and an empty one is open-ended', async () => {
    open(ContributionsPopover);
    press('Add segment');
    box('From year').typeOver('3');
    const last = box(through);
    last.typeOver('2');
    expect(last.drawn).toBe('2');
    expect(last.leave()).toBe('3');
    expect((await apply()).contributions[0].endMonth).toBe(35);
    last.focus('all').key('Backspace');
    expect(last.leave()).toBe('');
    expect((await apply()).contributions[0].endMonth).toBeNull();
  });

  it('a From year typed as 10 passes 1 on its way and leaves no mark on Through', async () => {
    open(ContributionsPopover);
    press('Add segment');
    box(through).typeOver('12');
    const first = box('From year');
    expect(first.typeOver('10')).toEqual(['1', '10']);
    expect(screen.getByLabelText(through)).toHaveValue(12);
    first.typeOver('2.5');
    expect(first.leave()).toBe('2');
    expect((await apply()).contributions[0]).toMatchObject({ startMonth: 12, endMonth: 143 });
  });

  it('a monthly contribution keeps its cents and cannot be negative', async () => {
    open(ContributionsPopover);
    press('Add segment');
    const monthly = box('Monthly amount');
    monthly.typeOver('-5');
    expect(monthly.leave()).toBe('0');
    expect(monthly.typeOver('1000.05')).toEqual(['1', '10', '100', '1000', '1000.', '1000.0', '1000.05']);
    expect((await apply()).contributions[0].monthlyAmount).toBe(1000.05);
  });

  it('allocation percents are kept as typed, and none is negative', async () => {
    open(ContributionsPopover);
    press('Add segment');
    press('Advanced: allocation for segment 1');
    fireEvent.click(screen.getByLabelText('Override allocation'));
    box('Roth IRA').typeOver('62.05');
    box('401(k)').typeOver('37.95');
    const last = box('Old 401(k)');
    last.typeOver('-10');
    expect(last.leave()).toBe('0');
    const { allocation } = (await apply()).contributions[0];
    expect(Object.values(allocation!).map((share) => Number(share.toFixed(10)))).toEqual([0.6205, 0.3795, 0]);
  });

  it('an extra loan payment keeps its cents, and a negative one is none', async () => {
    open(ExtraLoanPaymentsPopover);
    const extra = box('Extra / mo');
    expect(extra.typeOver('100.05')).toEqual(['1', '10', '100', '100.', '100.0', '100.05']);
    expect((await apply()).extraLoanPayments).toEqual([{ loanId: 5, extraMonthly: 100.05 }]);
    extra.typeOver('-50');
    expect(extra.leave()).toBe('0');
    expect((await apply()).extraLoanPayments).toEqual([]);
  });

  const halfToTaxAdvantaged = () => useScenariosStore.setState({
    scenarios: [scenario({
      ...emptyLeverPayload(),
      gapAllocation: { taxAdvantaged: { mode: 'percent', value: 0.5, accountSplits: null }, brokerage: null },
    })],
  });
  const splits = () => payload().gapAllocation.taxAdvantaged!.accountSplits!.map((s) => [s.accountId, Number(s.pct.toFixed(10))]);

  it('the surplus share is kept as typed, in percent and in dollars', async () => {
    open(IncomePopover);
    const share = box('Tax-advantaged percent amount');
    expect(share.typeOver('62.5')).toEqual(['6', '62', '62.', '62.5']);
    await settle();
    expect(payload().gapAllocation.taxAdvantaged!.value).toBe(0.625);
    expect(share.leave()).toBe('62.5');
    share.typeOver('-5');
    await settle();
    expect(payload().gapAllocation.taxAdvantaged!.value).toBe(0);
    expect(share.leave()).toBe('0');
    share.typeOver('50');
    await settle();
    choose('Tax-advantaged mode', 'fixed');
    await settle();
    const dollars = box('Tax-advantaged dollar amount');
    dollars.typeOver('1000.05');
    await settle();
    expect(payload().gapAllocation.taxAdvantaged!.value).toBe(1000.05);
    expect(dollars.leave()).toBe('1000.05');
  });

  it("an account's split typed as 62.05 is 62.05%, the others share the rest", async () => {
    halfToTaxAdvantaged();
    open(IncomePopover);
    expect(screen.getByLabelText('401(k) percent')).toHaveValue(33.3);
    const roth = box('Roth IRA percent');
    roth.focus('all');
    const drawn: string[] = [];
    for (const ch of '62.05') {
      drawn.push(roth.key(ch));
      await settle();
    }
    expect(drawn).toEqual(['6', '62', '62.', '62.0', '62.05']);
    expect(splits()).toEqual([[1, 0.6205], [2, 0.18975], [3, 0.18975]]);
    expect(roth.leave()).toBe('62.05');
  });

  it('100 typed into a split on the way to 60 leaves the other accounts their shares', async () => {
    halfToTaxAdvantaged();
    open(IncomePopover);
    const roth = box('Roth IRA percent');
    roth.focus('all');
    for (const key of ['1', '0', '0', 'Backspace', 'Backspace', 'Backspace', '6', '0']) {
      roth.key(key);
      await settle();
    }
    expect(roth.drawn).toBe('60');
    expect(splits()).toEqual([[1, 0.6], [2, 0.2], [3, 0.2]]);
    roth.typeOver('150');
    await settle();
    expect(roth.leave()).toBe('100');
    expect(splits()).toEqual([[1, 1], [2, 0], [3, 0]]);
  });

  it("the selected year's return is kept as typed for that year, and reads with two decimals when left", async () => {
    open(ReturnSchedulePopover);
    const first = box('Selected year return');
    expect(first.typeOver('-12.5')).toEqual(['-', '-1', '-12', '-12.', '-12.5']);
    press(new RegExp(`Year ${YEAR + 1}`));
    const second = box('Selected year return');
    expect(second.drawn).toBe('7.00');
    second.typeOver('7');
    expect(second.leave()).toBe('7.00');
    press(new RegExp(`Year ${YEAR}`));
    expect(box('Selected year return').drawn).toBe('-12.50');
    expect((await apply()).returns.overrides).toEqual({ [YEAR]: -0.125, [YEAR + 1]: 0.07 });
  });

  it("the selected year's inflation is kept as typed, and the revert shows the default again", async () => {
    open(InflationPopover);
    const rate = box('Selected year inflation');
    expect(rate.drawn).toBe('2.50');
    expect(rate.typeOver('-0.5')).toEqual(['-', '-0', '-0.', '-0.5']);
    expect(rate.leave()).toBe('-0.50');
    press('Revert selected year to default');
    expect(rate.drawn).toBe('2.50');
    rate.typeOver('10.05');
    expect((await apply()).inflation.overrides).toEqual({ [YEAR]: 0.1005 });
  });

  it('a rate past what the lever can keep is kept at its limit, so the scenario still loads', async () => {
    open(ReturnSchedulePopover);
    const year = box('Selected year return');
    year.typeOver('150');
    expect(year.drawn).toBe('150');
    expect((await apply()).returns.overrides).toEqual({ [YEAR]: 1 });
    expect(year.leave()).toBe('100.00');
  });
});

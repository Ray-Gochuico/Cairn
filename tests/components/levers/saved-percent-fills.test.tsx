import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/components/whatif/useRealState', () => ({ useRealState: () => null }));

import ContributionsPopover from '@/components/whatif/levers/ContributionsPopover';
import IncomePopover from '@/components/whatif/levers/IncomePopover';
import InflationPopover from '@/components/whatif/levers/InflationPopover';
import ReturnSchedulePopover from '@/components/whatif/levers/ReturnSchedulePopover';
import SwrLeverPill from '@/components/whatif/SwrLeverPill';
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

const payload = () => useScenariosStore.getState().scenarios[0].leverPayload;
const scenario = (leverPayload: LeverPayload) => ({
  id: 1, name: 'Baseline', isBaseline: true, color: '#4f86f7', lineStyle: 'solid', visible: true, isActive: true,
  sortOrder: 0, leverPayload, createdAt: 't', updatedAt: 't',
}) as Scenario;

function savedLever(patch: Partial<LeverPayload>) {
  useScenariosStore.setState({
    scenarios: [scenario(LeverPayloadSchema.parse({ ...emptyLeverPayload(), ...patch }))],
    isLoading: false, error: null, horizonMonths: 360, inflation: 0.025, defaultReturnRate: 0.07,
    updateLever: async (_id: number, partial: Partial<LeverPayload>) => {
      const next = LeverPayloadSchema.parse({ ...payload(), ...partial });
      await Promise.resolve();
      useScenariosStore.setState({ scenarios: [scenario(next)] });
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 11, 9));
  useHouseholdStore.setState({
    household: { filingStatus: FilingStatus.MFJ, state: 'CA', city: null, inflationAssumption: 0.025, monthlyExpenseBaseline: 0 } as never,
    isLoading: false, error: null,
  });
  useSettingsStore.setState({ settings: { defaultInflation: 0.02 } } as never);
  useAccountsStore.setState({
    accounts: [
      { id: 1, name: 'Roth IRA', type: AccountType.ACCOUNT_ROTH_IRA },
      { id: 2, name: '401(k)', type: AccountType.ACCOUNT_401K },
    ] as never,
    isLoading: false, error: null,
  } as never);
  usePersonsStore.setState({ persons: [{ id: 1, annualSalaryPretax: 180000 }] as never, isLoading: false, error: null });
  useLoansStore.setState({ loans: [], isLoading: false, error: null } as never);
  useTaxRulesStore.setState({ items: [], isLoading: false, error: null } as never);
  useHousingPaymentsStore.setState({ housingPayments: [], isLoading: false, error: null } as never);
  useVehicleLeasesStore.setState({ vehicleLeases: [], isLoading: false, error: null } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

type Lever = ComponentType<{ open: boolean; onOpenChange: (open: boolean) => void }>;
const open = (Popover: Lever) => render(<MemoryRouter><Popover open onOpenChange={() => {}} /></MemoryRouter>);
const shown = (name: string | RegExp) => (screen.getByRole('spinbutton', { name }) as HTMLInputElement).value;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
async function apply() {
  press('Apply');
  await act(async () => { await Promise.resolve(); });
  return payload();
}

describe('a box filled from a saved fraction shows it as it is and keeps it (v1.8.0 app-r18 N3, C050)', () => {
  it('a scenario cash APY of 4.125% reads 4.125 and an untouched Apply keeps it; 4.5% still reads 4.50', async () => {
    savedLever({ returns: { ...emptyLeverPayload().returns, cashRate: 0.04125 } });
    const { unmount } = open(ReturnSchedulePopover);
    expect(shown('Cash APY (this scenario)')).toBe('4.125');
    expect((await apply()).returns.cashRate).toBe(0.04125);
    unmount();
    savedLever({ returns: { ...emptyLeverPayload().returns, cashRate: 0.045 } });
    open(ReturnSchedulePopover);
    expect(shown('Cash APY (this scenario)')).toBe('4.50');
  });

  it('Constant X% starts from a default return of 7.125% as it is, and Set keeps it', async () => {
    savedLever({ returns: { ...emptyLeverPayload().returns, defaultRate: 0.07125 } });
    open(ReturnSchedulePopover);
    press('Constant X%');
    expect(shown('Constant rate')).toBe('7.125');
    press('Apply constant rate');
    expect((await apply()).returns.defaultRate).toBe(0.07125);
  });

  it('a scenario default inflation of 2.125% reads 2.125 and an untouched Apply keeps it; 2.5% still reads 2.50', async () => {
    savedLever({ inflation: { defaultRate: 0.02125, overrides: {} } });
    const { unmount } = open(InflationPopover);
    expect(shown('Default inflation (this scenario)')).toBe('2.125');
    expect((await apply()).inflation.defaultRate).toBe(0.02125);
    unmount();
    savedLever({ inflation: { defaultRate: 0.025, overrides: {} } });
    open(InflationPopover);
    expect(shown('Default inflation (this scenario)')).toBe('2.50');
  });

  it('a saved allocation of 62.05% and 37.95% reads as it is, and an untouched Apply keeps it', async () => {
    savedLever({
      contributions: [{ startMonth: 0, endMonth: 59, monthlyAmount: 1000, allocation: { 1: 0.6205, 2: 0.3795 } }],
    });
    open(ContributionsPopover);
    press('Advanced: allocation for segment 1');
    expect([shown('Roth IRA'), shown('401(k)')]).toEqual(['62.05', '37.95']);
    expect((await apply()).contributions[0].allocation).toEqual({ 1: 0.6205, 2: 0.3795 });
  });

  it.each([
    ['a return of 7.125% for 2026', ReturnSchedulePopover, 'Selected year return', { returns: { ...emptyLeverPayload().returns, overrides: { 2026: 0.07125 } } }, '7.125', '7.00'],
    ['inflation of 3.125% for 2026', InflationPopover, 'Selected year inflation', { inflation: { defaultRate: null, overrides: { 2026: 0.03125 } } }, '3.125', '2.50'],
    ['a raise of 3.125%', IncomePopover, 'Annual raise rate', { income: { perPerson: [{ annualRaiseRate: 0.03125, events: [] }] } }, '3.125', '0.00'],
  ] as const)('%s reads as it is, and a rate with two decimals or fewer still reads with two', (_what, Lever, name, saved, as, plain) => {
    savedLever(saved as Partial<LeverPayload>);
    const { unmount } = open(Lever as Lever);
    expect(shown(name)).toBe(as);
    unmount();
    savedLever({});
    open(Lever as Lever);
    expect(shown(name)).toBe(plain);
  });

  it('an untouched Apply keeps a saved rate that carries float noise exactly as it is saved', async () => {
    savedLever({
      returns: { ...emptyLeverPayload().returns, defaultRate: 0.06849999999999999, cashRate: 0.041299999999999996 },
      inflation: { defaultRate: 0.027999999999999997, overrides: {} },
      contributions: [{ startMonth: 0, endMonth: 59, monthlyAmount: 1000, allocation: { 1: 0.6204999999999999, 2: 0.3795 } }],
    });
    const { unmount } = open(ReturnSchedulePopover);
    expect(shown('Cash APY (this scenario)')).toBe('4.13');
    press('Constant X%');
    expect(shown('Constant rate')).toBe('6.85');
    press('Apply constant rate');
    expect((await apply()).returns).toMatchObject({ defaultRate: 0.06849999999999999, cashRate: 0.041299999999999996 });
    unmount();
    const inflation = open(InflationPopover);
    expect(shown('Default inflation (this scenario)')).toBe('2.80');
    expect((await apply()).inflation.defaultRate).toBe(0.027999999999999997);
    inflation.unmount();
    open(ContributionsPopover);
    press('Advanced: allocation for segment 1');
    expect([shown('Roth IRA'), shown('401(k)')]).toEqual(['62.05', '37.95']);
    expect((await apply()).contributions[0].allocation).toEqual({ 1: 0.6204999999999999, 2: 0.3795 });
  });

  it('the SWR pill keeps a withdrawal rate of 4.4% that carries float noise exactly as it is saved when left untouched', () => {
    const onChange = vi.fn();
    render(<SwrLeverPill swrOverride={0.044000000000000004} householdWithdrawalRate={0.04} onChange={onChange} />);
    const pill = screen.getByLabelText('SWR percent') as HTMLInputElement;
    expect(pill.value).toBe('4.4');
    act(() => pill.focus());
    act(() => pill.blur());
    expect(onChange).toHaveBeenCalled();
    expect(onChange.mock.calls.every(([rate]) => rate === 0.044000000000000004)).toBe(true);
  });

  it('the SWR pill reads a withdrawal rate of 3.75% as it is, and leaving it untouched keeps 3.75%; 4% still reads 4.0', () => {
    const onChange = vi.fn();
    const { rerender } = render(<SwrLeverPill swrOverride={0.0375} householdWithdrawalRate={0.04} onChange={onChange} />);
    const pill = screen.getByLabelText('SWR percent') as HTMLInputElement;
    expect(pill.value).toBe('3.75');
    act(() => pill.focus());
    act(() => pill.blur());
    expect(onChange).toHaveBeenCalled();
    expect(onChange.mock.calls.every(([rate]) => rate === 0.0375)).toBe(true);
    rerender(<SwrLeverPill swrOverride={null} householdWithdrawalRate={0.04} onChange={onChange} />);
    expect(pill.value).toBe('4.0');
  });
});

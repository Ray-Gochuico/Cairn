import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useHouseholdStore } from '@/stores/household-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useTaxRulesStore } from '@/stores/tax-rules-store';
import { FilingStatus } from '@/types/enums';
import { Retirement401kWithdrawalCard } from '@/pages/calculators/Retirement401kWithdrawalCard';
import { __resetCalcScopeForTests } from '@/lib/calculators/calc-view-scope';

function prime(dateOfBirth: string) {
  useHouseholdStore.setState({
    household: {
      filingStatus: FilingStatus.SINGLE, state: 'CA', city: null, monthlyExpenseBaseline: 5000,
      withdrawalRate: 0.04, inflationAssumption: 0.03, growthScenarios: [],
    },
    isLoading: false,
    error: null,
  });
  usePersonsStore.setState({
    persons: [{
      id: 1, householdId: 1, name: 'Avery', dateOfBirth, targetRetirementAge: 65, annualSalaryPretax: 150_000,
      expectedCommission: 0, expectedCommissionFrequency: 'MONTHLY', pretax401kPct: 0,
      healthInsuranceMonthlyPremium: 0, dependentCareFsaMonthly: 0, hsaMonthlyContribution: 0, hsaEligible: false,
    }],
    isLoading: false,
    error: null,
  });
  useTaxRulesStore.setState({
    year: 2026,
    items: [
      {
        id: 1, year: 2026, jurisdictionType: 'FEDERAL', jurisdictionCode: 'US', filingStatus: FilingStatus.SINGLE,
        brackets: [{ min: 0, max: 47_150, rate: 0.12 }, { min: 47_150, max: null, rate: 0.22 }], standardDeduction: 14_600,
      },
      {
        id: 2, year: 2026, jurisdictionType: 'STATE', jurisdictionCode: 'CA', filingStatus: FilingStatus.SINGLE,
        brackets: [{ min: 0, max: null, rate: 0.05 }], standardDeduction: 0,
      },
    ],
    isLoading: false,
    error: null,
  });
}

function open(dateOfBirth: string, withdrawal = '30000') {
  prime(dateOfBirth);
  render(
    <MemoryRouter>
      <Retirement401kWithdrawalCard />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText(/withdrawal amount/i), { target: { value: withdrawal } });
}
const ageBox = () => screen.getByLabelText(/age at withdrawal/i) as HTMLInputElement;
const penalty = () => within(screen.getByTestId('401k-penalty-row')).getByText(/^\$/).textContent;

const ORIGINAL_TZ = process.env.TZ;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  sessionStorage.clear();
  __resetCalcScopeForTests();
});
afterEach(() => {
  vi.useRealTimers();
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

describe('401(k) withdrawal card starts from 59½ once the earner has reached it (G5-04)', () => {
  it('born 1967-03-01, opened 2026-12-11: the box shows 59.5 and no 10% penalty is charged', () => {
    vi.setSystemTime(new Date('2026-12-11T09:00:00'));
    open('1967-03-01');
    expect(ageBox().value).toBe('59.5');
    expect(penalty()).toBe('$0');
    expect(screen.getByTestId('401k-penalty-row').className).not.toContain('text-destructive-soft-foreground');
  });

  it('the Roth note follows: no "Withdrawing before 59½" warning, the qualified-distribution note instead', () => {
    vi.setSystemTime(new Date('2026-12-11T09:00:00'));
    open('1967-03-01');
    fireEvent.click(screen.getByRole('radio', { name: /^Roth 401k$/i }));
    expect(screen.queryByText(/Withdrawing before 59½/)).toBeNull();
    expect(screen.getByText(/Assumes a qualified distribution \(59½\+ and the 5-year rule met\)\./)).toBeInTheDocument();
  });

  it.each([
    ['1967-06-11', '2026-12-11T09:00:00', '59.5', '$0'],
    ['1967-06-12', '2026-12-11T09:00:00', '59', '$3,000'],
    ['1967-05-31', '2026-11-30T09:00:00', '59.5', '$0'],
    ['1967-05-31', '2026-11-29T09:00:00', '59', '$3,000'],
    ['1967-08-30', '2027-02-28T09:00:00', '59.5', '$0'],
    ['1967-08-30', '2027-02-27T09:00:00', '59', '$3,000'],
    ['1966-12-12', '2026-12-11T09:00:00', '59.5', '$0'],
    ['1966-12-11', '2026-12-11T09:00:00', '60', '$0'],
  ])('born %s, opened %s: the card starts from %s (penalty %s)', (dob, now, box, charged) => {
    vi.setSystemTime(new Date(now));
    open(dob);
    expect(ageBox().value).toBe(box);
    expect(penalty()).toBe(charged);
  });

  it('reads the local day: at 01:00 on 2026-12-11 in Kiritimati (still 2026-12-10 in UTC), born 1967-06-11 starts from 59.5', () => {
    process.env.TZ = 'Pacific/Kiritimati';
    vi.setSystemTime(new Date('2026-12-10T11:00:00Z'));
    open('1967-06-11');
    expect(ageBox().value).toBe('59.5');
  });

  it('an age the person types stays as typed', () => {
    vi.setSystemTime(new Date('2026-12-11T09:00:00'));
    open('1967-03-01');
    fireEvent.change(ageBox(), { target: { value: '58' } });
    expect(ageBox().value).toBe('58');
    expect(penalty()).toBe('$3,000');
  });
});

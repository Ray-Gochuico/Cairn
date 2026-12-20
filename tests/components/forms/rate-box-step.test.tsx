import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { typingIn } from '../../helpers/number-box-typing';
import { useTaxRulesStore } from '@/stores/tax-rules-store';
import LoanForm, { DEFAULT_LOAN } from '@/components/forms/LoanForm';
import PersonForm, { DEFAULT_PERSON } from '@/components/forms/PersonForm';
import HouseholdForm, { HOUSEHOLD_DEFAULT_VALUES } from '@/components/forms/HouseholdForm';
import AccountForm, { DEFAULT_ACCOUNT } from '@/components/forms/AccountForm';
import HoldingForm from '@/components/forms/HoldingForm';
import TickerForm, { DEFAULT_TICKER_FORM } from '@/components/forms/TickerForm';
import { AccountType } from '@/types/enums';
import { AssetClass } from '@/types/schema';

const box = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;

function enter(name: string | RegExp, text: string) {
  const typing = typingIn(box(name));
  typing.typeOver(text);
  typing.leave();
  expect(box(name).value).toBe(text);
  expect(box(name).validity.stepMismatch, `${String(name)} refuses ${text} as off its step`).toBe(false);
}

const save = (name: RegExp = /^save$/i) => fireEvent.click(screen.getByRole('button', { name }));

const saved = async <T,>(onSubmit: { mock: { calls: T[][] } }) => {
  await waitFor(() => expect(onSubmit.mock.calls.length).toBe(1));
  return onSubmit.mock.calls[0][0];
};

const people = [{ id: 1, name: 'Alex' }];

describe('a rate finer than its box used to step is saved, not refused by the form (v1.8.0 app-r18 N8)', () => {
  beforeEach(() => {
    useTaxRulesStore.setState({ year: null, items: [], isLoading: false, error: null, loadYear: async () => {} } as never);
  });

  it('a loan at 6.125% (the box stepped by 0.01)', async () => {
    const onSubmit = vi.fn(async (_values: typeof DEFAULT_LOAN) => {});
    render(
      <LoanForm
        initial={{ ...DEFAULT_LOAN, name: 'Home', firstPaymentDate: '2026-01-01', originalAmount: 360000, currentBalance: 350000, interestRate: 0.07, monthlyPayment: 2395.09 }}
        persons={people}
        properties={[]}
        vehicles={[]}
        initialMonthlyPaymentIsUserSet
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    );
    enter('Interest rate (%)', '6.125');
    save();
    expect((await saved(onSubmit)).interestRate).toBeCloseTo(0.06125, 12);
  });

  it('a 401(k) contribution of 6.25% (the box stepped by 0.1)', async () => {
    const onSubmit = vi.fn(async (_values: typeof DEFAULT_PERSON) => {});
    render(
      <PersonForm
        initial={{ ...DEFAULT_PERSON, name: 'Alice', dateOfBirth: '1990-01-01', annualSalaryPretax: 100000 }}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    );
    enter(/pre-tax 401\(k\) contribution percent/i, '6.25');
    save();
    expect((await saved(onSubmit)).pretax401kPct).toBeCloseTo(0.0625, 12);
  });

  it('a withdrawal rate of 3.75%, inflation of 2.55% and a growth rate of 6.25% (each box stepped by 0.1)', async () => {
    const onSubmit = vi.fn(async (_values: typeof HOUSEHOLD_DEFAULT_VALUES) => {});
    render(
      <HouseholdForm
        values={{ ...HOUSEHOLD_DEFAULT_VALUES, withdrawalRate: 0.04, inflationAssumption: 0.03, growthScenarios: [{ label: 'Moderate', rate: 0.06 }] }}
        onSubmit={onSubmit}
      />,
    );
    enter('Withdrawal rate (%)', '3.75');
    enter('Inflation assumption (%)', '2.55');
    enter('Rate (%)', '6.25');
    save();
    const values = await saved(onSubmit);
    expect(values.withdrawalRate).toBeCloseTo(0.0375, 12);
    expect(values.inflationAssumption).toBeCloseTo(0.0255, 12);
    expect(values.growthScenarios[0].rate).toBeCloseTo(0.0625, 12);
  });

  it('a savings APY of 4.125% (the box stepped by 0.01)', async () => {
    const onSubmit = vi.fn(async (_values: typeof DEFAULT_ACCOUNT) => {});
    render(
      <AccountForm
        initial={{ ...DEFAULT_ACCOUNT, type: AccountType.ACCOUNT_SAVINGS, apyRate: 0.04, name: 'HYSA' }}
        persons={people}
        dependents={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    );
    enter(/annual percent yield/i, '4.125');
    save();
    expect((await saved(onSubmit)).apyRate).toBeCloseTo(0.04125, 12);
  });

  it('an employer match of 50.5% up to 6.5% of salary (both boxes stepped by 1)', async () => {
    const onSubmit = vi.fn(async (_values: typeof DEFAULT_ACCOUNT) => {});
    render(
      <AccountForm
        initial={{ ...DEFAULT_ACCOUNT, name: 'Work 401k', type: AccountType.ACCOUNT_401K, hasEmployerMatch: true, employerMatchPct: 0.5, employerMatchLimitPct: 0.06 }}
        persons={people}
        dependents={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    );
    enter(/match rate/i, '50.5');
    enter(/match limit/i, '6.5');
    save(/save|add/i);
    const values = await saved(onSubmit);
    expect(values.employerMatchPct).toBeCloseTo(0.505, 12);
    expect(values.employerMatchLimitPct).toBeCloseTo(0.065, 12);
  });

  it('a holding target of 33.3% (the box stepped by 1)', async () => {
    const onSave = vi.fn(async (_next: unknown) => {});
    render(
      <HoldingForm
        initial={{ accountId: 1, ticker: 'VTI', shareCount: 10, targetAllocationPct: 0.3, costBasis: null }}
        onSave={onSave}
        saveLabel="Save"
      />,
    );
    enter('target allocation (%)', '33.3');
    save();
    expect(((await saved(onSave)) as { targetAllocationPct: number }).targetAllocationPct).toBeCloseTo(0.333, 12);
  });

  it('a leverage factor of 1.25 (the box stepped by 0.1)', async () => {
    const onSubmit = vi.fn(async (_values: typeof DEFAULT_TICKER_FORM) => {});
    render(
      <TickerForm
        values={{ ...DEFAULT_TICKER_FORM, ticker: 'SSO', name: 'ProShares Ultra S&P500', assetClass: AssetClass.US_LARGE_CAP, leverageFactor: 2 }}
        onSubmit={onSubmit}
        onCancel={() => {}}
        submitLabel="Save"
      />,
    );
    enter(/leverage factor/i, '1.25');
    save();
    expect((await saved(onSubmit)).leverageFactor).toBeCloseTo(1.25, 12);
  });

  it('the limits stay: an APY over 15% is still refused', async () => {
    const onSubmit = vi.fn(async (_values: typeof DEFAULT_ACCOUNT) => {});
    render(
      <AccountForm
        initial={{ ...DEFAULT_ACCOUNT, type: AccountType.ACCOUNT_SAVINGS, apyRate: 0.04, name: 'HYSA' }}
        persons={people}
        dependents={[]}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    );
    enter(/annual percent yield/i, '15.5');
    save();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box(/annual percent yield/i).validity.rangeOverflow).toBe(true);
  });
});

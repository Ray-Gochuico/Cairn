import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useTaxRulesStore } from '@/stores/tax-rules-store';
import LoanForm, { DEFAULT_LOAN } from '@/components/forms/LoanForm';
import GoalForm, { DEFAULT_GOAL } from '@/components/forms/GoalForm';
import HoldingForm, { type HoldingFormValues } from '@/components/forms/HoldingForm';
import HouseholdForm, { HOUSEHOLD_DEFAULT_VALUES } from '@/components/forms/HouseholdForm';

type User = ReturnType<typeof userEvent.setup>;

const box = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;

async function clickInFrontOf(user: User, el: HTMLInputElement) {
  await user.pointer([{ keys: '[MouseLeft]', target: el, offset: 0 }]);
}

async function clickInFrontAndType(user: User, el: HTMLInputElement, text: string) {
  await clickInFrontOf(user, el);
  await user.keyboard(text);
  await user.tab();
}

function renderLoan(initial: Partial<typeof DEFAULT_LOAN> = {}, paymentIsTheirs = false) {
  const onSubmit = vi.fn(async (_values: typeof DEFAULT_LOAN) => {});
  render(
    <LoanForm
      initial={{ ...DEFAULT_LOAN, name: 'Home', firstPaymentDate: '2026-01-01', ...initial }}
      persons={[{ id: 1, name: 'Alex' }]}
      properties={[]}
      vehicles={[]}
      initialMonthlyPaymentIsUserSet={paymentIsTheirs}
      onSubmit={onSubmit}
      onCancel={() => {}}
    />,
  );
  return onSubmit;
}

describe('an amount typed into a box that shows 0 is the amount saved (v1.8.0 app-r15 F1, C005)', () => {
  beforeEach(() => {
    useTaxRulesStore.setState({ year: null, items: [], isLoading: false, error: null, loadYear: async () => {} } as never);
  });

  it('a new loan: 360000, 350000 and 7 are saved as typed, and the payment is worked out from them', async () => {
    const user = userEvent.setup();
    const onSubmit = renderLoan();
    await clickInFrontAndType(user, box('Original amount ($)'), '360000');
    await clickInFrontAndType(user, box('Current balance ($)'), '350000');
    await clickInFrontAndType(user, box('Interest rate (%)'), '7');
    expect(box('Original amount ($)').value).toBe('360,000');
    expect(box('Monthly payment ($)').value).toBe('2,395.09');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const saved = onSubmit.mock.calls[0][0];
    expect(saved).toMatchObject({ originalAmount: 360000, currentBalance: 350000, monthlyPayment: 2395.09, extraPaymentDefault: 0 });
    expect(saved.interestRate).toBeCloseTo(0.07, 10);
  });

  it("a saved loan's extra payment: 200 is saved as 200", async () => {
    const user = userEvent.setup();
    const onSubmit = renderLoan({ originalAmount: 360000, currentBalance: 350000, interestRate: 0.07, monthlyPayment: 2395.09 }, true);
    await clickInFrontAndType(user, box('Extra payment default ($)'), '200');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].extraPaymentDefault).toBe(200);
  });

  it('a click in and out of the loan payment leaves it to fill itself in', async () => {
    const user = userEvent.setup();
    renderLoan();
    await clickInFrontOf(user, box('Monthly payment ($)'));
    await user.tab();
    for (const [name, text] of [['Original amount ($)', '360000'], ['Interest rate (%)', '7']]) {
      await user.clear(box(name));
      await user.type(box(name), text);
      await user.tab();
    }
    expect(box('Monthly payment ($)').value).toBe('2,395.09');
  });

  it('Enter right after a click in the loan rate saves 0', async () => {
    const user = userEvent.setup();
    const onSubmit = renderLoan({ originalAmount: 1000, currentBalance: 900 });
    await clickInFrontOf(user, box('Interest rate (%)'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].interestRate).toBe(0);
  });

  it('a loan balance cleared with the keys is 0, as before', async () => {
    const user = userEvent.setup();
    const onSubmit = renderLoan();
    await user.click(box('Current balance ($)'));
    await user.keyboard('{Backspace}');
    await user.tab();
    expect(box('Current balance ($)').value).toBe('0');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].currentBalance).toBe(0);
  });

  it('a goal: a target of 30000 is saved as 30000', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async (_values: typeof DEFAULT_GOAL) => {});
    render(
      <GoalForm
        initial={{ ...DEFAULT_GOAL, name: 'House', targetDate: '2030-06-01' }}
        persons={[{ id: 1, name: 'Alex' }]}
        accounts={[]}
        onSubmit={onSubmit}
      />,
    );
    await clickInFrontAndType(user, box('Target amount ($)'), '30000');
    expect(box('Target amount ($)').value).toBe('30,000');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].targetAmount).toBe(30000);
  });

  function renderHolding(initial: Partial<HoldingFormValues> = {}) {
    const onSave = vi.fn(async (_next: HoldingFormValues) => {});
    render(
      <HoldingForm
        initial={{ accountId: 1, ticker: 'VTI', shareCount: 0, targetAllocationPct: null, costBasis: null, ...initial }}
        onSave={onSave}
        saveLabel="Save"
      />,
    );
    return onSave;
  }

  it('a holding: 50 shares, a target of 5% and a cost basis of 1200 are saved as typed', async () => {
    const user = userEvent.setup();
    const onSave = renderHolding({ targetAllocationPct: 0, costBasis: 0 });
    await clickInFrontAndType(user, box('shares'), '50');
    await clickInFrontAndType(user, box('target allocation (%)'), '5');
    await clickInFrontAndType(user, box('cost basis'), '1200');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ shareCount: 50, targetAllocationPct: 0.05, costBasis: 1200 });
  });

  it('a holding row: a click in and out of its boxes leaves Save as it was', async () => {
    const user = userEvent.setup();
    renderHolding({ targetAllocationPct: 0, costBasis: 0 });
    for (const name of ['shares', 'target allocation (%)', 'cost basis']) {
      await clickInFrontOf(user, box(name));
      await user.tab();
      expect(box(name).value).toBe('0');
    }
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('a holding row: shares cleared with the keys are refused, as before', async () => {
    const user = userEvent.setup();
    const onSave = renderHolding();
    await user.click(box('shares'));
    await user.keyboard('{Backspace}');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a number');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('the household: a withdrawal rate of 4, inflation of 3 and a growth rate of 5 are saved as typed', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async (_values: typeof HOUSEHOLD_DEFAULT_VALUES) => {});
    render(
      <HouseholdForm
        values={{
          ...HOUSEHOLD_DEFAULT_VALUES,
          withdrawalRate: 0,
          inflationAssumption: 0,
          growthScenarios: [{ label: 'Moderate', rate: 0 }],
        }}
        onSubmit={onSubmit}
      />,
    );
    for (const name of ['Withdrawal rate (%)', 'Inflation assumption (%)', 'Rate (%)']) {
      await clickInFrontOf(user, box(name));
      await user.tab();
    }
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await clickInFrontAndType(user, box('Withdrawal rate (%)'), '4');
    await clickInFrontAndType(user, box('Inflation assumption (%)'), '3');
    await clickInFrontAndType(user, box('Rate (%)'), '5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const saved = onSubmit.mock.calls[0][0];
    expect(saved.withdrawalRate).toBeCloseTo(0.04, 10);
    expect(saved.inflationAssumption).toBeCloseTo(0.03, 10);
    expect(saved.growthScenarios[0].rate).toBeCloseTo(0.05, 10);
  });
});

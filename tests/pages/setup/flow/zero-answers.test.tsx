import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import ExpensesStep from '@/pages/setup/flow/steps/ExpensesStep';
import BenefitsStep from '@/pages/setup/flow/steps/BenefitsStep';
import type { FlowCtx, StepSaveResult } from '@/domain/setup-flow/types';
import { defaultProgressV2 } from '@/lib/setup-progress';
import { useHouseholdStore } from '@/stores/household-store';
import { usePersonsStore } from '@/stores/persons-store';
import { makeHousehold, makePerson } from '../../../factories';

const ALEX = makePerson({ id: 1, name: 'Alex Rivera', pretax401kPct: 0.06, hsaEligible: true, hsaMonthlyContribution: 0, healthInsuranceMonthlyPremium: 0 });

const saveHousehold = vi.fn(async () => {});
const savePerson = vi.fn(async () => {});

beforeEach(() => {
  saveHousehold.mockClear();
  savePerson.mockClear();
  useHouseholdStore.setState({ household: makeHousehold(), update: saveHousehold } as never);
  usePersonsStore.setState({ persons: [ALEX], update: savePerson } as never);
});

function ctxWithZeros(): FlowCtx {
  const progress = defaultProgressV2();
  return {
    household: makeHousehold({ monthlyExpenseBaseline: 0 }), persons: [ALEX], dependents: [], accounts: [], properties: [],
    housingPayments: [], vehicles: [], vehicleLeases: [], equityGrants: [], loans: [], transactions: [], goals: [],
    progress: {
      ...progress,
      drafts: {
        ...progress.drafts,
        expenses: { zero: true },
        benefits: { you: { personId: 1, hsa: 'yes', zeros: ['hsaMonthly', 'premiumMonthly'] } },
      },
    },
    todayIso: '2026-12-11',
  };
}

function renderStep(Step: typeof ExpensesStep) {
  const submitRef = createRef<(() => Promise<StepSaveResult>) | null>() as
    React.MutableRefObject<(() => Promise<StepSaveResult>) | null>;
  const onDirtyChange = vi.fn();
  render(<Step ctx={ctxWithZeros()} role="you" asked onDirtyChange={onDirtyChange} submitRef={submitRef} />);
  return { next: () => act(async () => { await submitRef.current?.(); }), onDirtyChange };
}

const EXPENSES = 'About how much does your household spend in a month?';
const PREMIUM = 'What does Alex Rivera pay each month for health insurance?';

describe('an explicit 0 in the Setup wizard (v1.8.0 app-r15 F1, C005)', () => {
  it('expenses: a click in and out keeps the 0 and changes nothing; the 0 is saved', async () => {
    const user = userEvent.setup();
    const { next, onDirtyChange } = renderStep(ExpensesStep);
    const box = screen.getByLabelText(EXPENSES) as HTMLInputElement;
    expect(box.value).toBe('0');
    await user.pointer([{ keys: '[MouseLeft]', target: box, offset: 0 }]);
    await user.tab();
    expect(box.value).toBe('0');
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
    await next();
    expect(saveHousehold).toHaveBeenCalledWith({ monthlyExpenseBaseline: 0 });
  });

  it('expenses: 4000 typed after a click in front of the 0 is 4000', async () => {
    const user = userEvent.setup();
    const { next } = renderStep(ExpensesStep);
    await user.pointer([{ keys: '[MouseLeft]', target: screen.getByLabelText(EXPENSES), offset: 0 }]);
    await user.keyboard('4000');
    await next();
    expect(saveHousehold).toHaveBeenCalledWith({ monthlyExpenseBaseline: 4000 });
  });

  it('expenses: the 0 cleared with the keys is nothing entered, and nothing is saved', async () => {
    const user = userEvent.setup();
    const { next } = renderStep(ExpensesStep);
    const box = screen.getByLabelText(EXPENSES) as HTMLInputElement;
    await user.click(box);
    await user.keyboard('{Backspace}');
    await user.tab();
    expect(box.value).toBe('');
    await next();
    expect(saveHousehold).not.toHaveBeenCalled();
  });

  it('benefits: a click in and out keeps the 0 premium; 310 typed in front of it is 310', async () => {
    const user = userEvent.setup();
    const { next, onDirtyChange } = renderStep(BenefitsStep as typeof ExpensesStep);
    const premium = screen.getByLabelText(PREMIUM) as HTMLInputElement;
    const hsa = screen.getByLabelText('HSA contribution / month') as HTMLInputElement;
    for (const box of [premium, hsa]) {
      await user.pointer([{ keys: '[MouseLeft]', target: box, offset: 0 }]);
      await user.tab();
      expect(box.value).toBe('0');
    }
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
    await user.pointer([{ keys: '[MouseLeft]', target: premium, offset: 0 }]);
    await user.keyboard('310');
    await next();
    expect(savePerson).toHaveBeenCalledWith(1, expect.objectContaining({ healthInsuranceMonthlyPremium: 310, hsaMonthlyContribution: 0 }));
  });

  it('benefits: a 0 premium cleared with the keys is nothing entered', async () => {
    const user = userEvent.setup();
    const { next } = renderStep(BenefitsStep as typeof ExpensesStep);
    await user.click(screen.getByLabelText(PREMIUM));
    await user.keyboard('{Backspace}');
    await next();
    expect(savePerson).toHaveBeenCalledTimes(1);
    expect(savePerson).toHaveBeenCalledWith(1, expect.not.objectContaining({ healthInsuranceMonthlyPremium: expect.anything() }));
  });
});

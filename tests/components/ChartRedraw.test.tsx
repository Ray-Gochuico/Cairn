import React, { useState } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('recharts', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return {
    ...real,
    ResponsiveContainer: ({ children, height }: { children: React.ReactElement; height?: number }) =>
      React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
        width: 1000,
        height: typeof height === 'number' ? height : 240,
      }),
  };
});

import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useLoansStore } from '@/stores/loans-store';
import { useLoanPaymentsStore } from '@/stores/loan-payments-store';
import { usePersonsStore } from '@/stores/persons-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { useAcceptancesStore } from '@/stores/disclosure-acceptances-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useHouseholdStore } from '@/stores/household-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { DISCLOSURES } from '@/legal/disclosures';
import { SCENARIO_STORAGE_KEY } from '@/lib/calculators/scenario-assumptions';
import { __resetScenarioAssumptionsForTests } from '@/lib/calculators/use-scenario-assumptions';
import { __resetDollarBasisForTests } from '@/lib/calculators/dollar-basis';
import { CompoundInterestCard } from '@/pages/calculators/CompoundInterestCard';
import { LoanType } from '@/types/enums';
import type { AppSettings, Loan } from '@/types/schema';

const { default: Loans } = await import('@/pages/Loans');

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function countChartElementsMade(root: Element) {
  let made = 0;
  const add = (n: Node) => {
    if (n instanceof Element && n.closest('.recharts-surface')) made += 1 + n.querySelectorAll('*').length;
  };
  const observer = new MutationObserver((records) => records.forEach((r) => r.addedNodes.forEach(add)));
  observer.observe(root, { childList: true, subtree: true });
  return () => {
    observer.takeRecords().forEach((r) => r.addedNodes.forEach(add));
    return made;
  };
}

const MORTGAGE: Loan = {
  id: 1, householdId: 1, obligorPersonId: null, name: 'Mortgage', type: LoanType.MORTGAGE,
  originalAmount: 400_000, currentBalance: 380_000, interestRate: 0.06, termMonths: 360,
  firstPaymentDate: '2024-03-01', monthlyPayment: 2_398, extraPaymentDefault: 0,
  linkedPropertyId: null, linkedVehicleId: null,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T09:00:00'));
  const realRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('recharts-legend-wrapper')
      ? ({ x: 0, y: 0, top: 0, left: 0, right: 900, bottom: 24, width: 900, height: 24, toJSON: () => ({}) } as DOMRect)
      : realRect.call(this);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a render that changes no figure draws no chart again (C087, the same class on Loans and Compound interest)', () => {
  it('Loans: opening and closing Edit terms draws nothing of Total debt over time again', async () => {
    useLoansStore.setState({ loans: [MORTGAGE], isLoading: false, error: null, load: async () => {} } as never);
    useLoanPaymentsStore.setState({ paymentsByLoan: {}, isLoading: false, error: null, loadForLoan: async () => {} } as never);
    usePersonsStore.setState({ persons: [], isLoading: false, error: null, load: async () => {} } as never);
    usePropertiesStore.setState({ properties: [], isLoading: false, error: null, load: async () => {} } as never);
    useVehiclesStore.setState({ vehicles: [], isLoading: false, error: null, load: async () => {} } as never);
    const { container } = render(
      <MemoryRouter>
        <Loans />
      </MemoryRouter>,
    );
    await screen.findByText('Total debt over time');
    await settle();
    expect(container.querySelectorAll('.recharts-area-area')).toHaveLength(1);

    const made = countChartElementsMade(container);
    fireEvent.click(screen.getByRole('button', { name: 'Edit terms for Mortgage' }));
    await settle();
    expect(made()).toBe(0);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    expect(made()).toBe(0);
  });

  for (const view of ['Assumed', 'Assumed with a variance', 'History'] as const) {
    it(`Compound interest (${view}): a parent render draws nothing of the chart again`, async () => {
      sessionStorage.clear();
      if (view === 'Assumed with a variance') sessionStorage.setItem('calc-state:compound-interest', JSON.stringify({ variancePercent: 2 }));
      __resetScenarioAssumptionsForTests();
      __resetDollarBasisForTests();
      useAcceptancesStore.setState({ acceptedVersions: { backtest: DISCLOSURES.backtest.version }, status: 'ready', isLoading: false, error: null });
      useSettingsStore.setState({ settings: { defaultInflation: 0.025 } as AppSettings, isLoading: false, error: null });
      useHouseholdStore.setState({ household: null, isLoading: false, error: null });
      useSnapshotsStore.setState({ snapshots: [], isLoading: false, error: null });
      useAccountsStore.setState({ accounts: [], isLoading: false, error: null });
      sessionStorage.setItem(SCENARIO_STORAGE_KEY, JSON.stringify({ portfolio: 1000, annualContribution: 1200, returnPct: 7 }));
      let bump = () => {};
      function Parent() {
        const [n, setN] = useState(0);
        bump = () => setN((x) => x + 1);
        return (
          <div data-n={n}>
            <CompoundInterestCard cardId="compound-interest" />
          </div>
        );
      }
      const { container } = render(<Parent />);
      if (view === 'History') fireEvent.click(screen.getByRole('button', { name: 'History' }));
      await settle();
      expect(container.querySelectorAll('.recharts-curve').length).toBeGreaterThan(0);
      expect(container.querySelectorAll('.recharts-legend-wrapper').length).toBe(view === 'Assumed with a variance' ? 1 : 0);

      const made = countChartElementsMade(container);
      for (let i = 0; i < 3; i += 1) {
        await act(async () => {
          bump();
        });
        await settle();
      }
      expect(made()).toBe(0);
    });
  }
});

import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const chart = vi.hoisted(() => ({ width: 702 }));

vi.mock('recharts', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return {
    ...real,
    ResponsiveContainer: ({ children, height }: { children: React.ReactElement; height?: number }) =>
      React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
        width: chart.width,
        height: typeof height === 'number' ? height : 240,
      }),
  };
});

import { render, screen, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useLoansStore } from '@/stores/loans-store';
import { useLoanPaymentsStore } from '@/stores/loan-payments-store';
import { usePersonsStore } from '@/stores/persons-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { LoanType } from '@/types/enums';
import type { Loan } from '@/types/schema';

const { default: Loans } = await import('@/pages/Loans');

const LABEL_PX_PER_CHARACTER = 6.85;
const SMALLEST_CLEARANCE_PX = 12;

const WINDOWS = [
  { window: 1024, chartWidth: 702 },
  { window: 1280, chartWidth: 958 },
  { window: 1920, chartWidth: 1054 },
];

const STARTS = [
  { start: 'December', clock: '2026-12-11T09:00:00', firstJanuary: 2027 },
  { start: 'January', clock: '2027-01-05T09:00:00', firstJanuary: 2027 },
  { start: 'July', clock: '2027-07-05T09:00:00', firstJanuary: 2028 },
];

function yearsFrom(first: number, count: number, step: number) {
  return Array.from({ length: count }, (_, i) => String(first + i * step));
}

function loanPaidOffIn(months: number): Loan {
  return {
    id: 1, householdId: 1, obligorPersonId: null, name: 'Mortgage', type: LoanType.MORTGAGE,
    originalAmount: 1_000 * months, currentBalance: 1_000 * months, interestRate: 0, termMonths: 480,
    firstPaymentDate: '2020-01-15', monthlyPayment: 1_000, extraPaymentDefault: 0,
    linkedPropertyId: null, linkedVehicleId: null,
  };
}

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function shownTimeLabels(loan: Loan, chartWidth: number) {
  chart.width = chartWidth;
  useLoansStore.setState({ loans: [loan], isLoading: false, error: null, load: async () => {} } as never);
  const { container, unmount } = render(
    <MemoryRouter>
      <Loans />
    </MemoryRouter>,
  );
  await screen.findByText('Total debt over time');
  await settle();
  const labels = [...container.querySelectorAll('.recharts-xAxis-tick-labels text')]
    .map((t) => ({ text: t.textContent ?? '', x: Number(t.getAttribute('x')) }))
    .filter((l) => l.text !== '');
  unmount();
  return labels;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  useLoanPaymentsStore.setState({ paymentsByLoan: {}, isLoading: false, error: null, loadForLoan: async () => {} } as never);
  usePersonsStore.setState({ persons: [], isLoading: false, error: null, load: async () => {} } as never);
  usePropertiesStore.setState({ properties: [], isLoading: false, error: null, load: async () => {} } as never);
  useVehiclesStore.setState({ vehicles: [], isLoading: false, error: null, load: async () => {} } as never);
  const realRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.id === 'recharts_measurement_span') {
      const width = (this.textContent ?? '').length * LABEL_PX_PER_CHARACTER;
      return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: 14, width, height: 14, toJSON: () => ({}) } as DOMRect;
    }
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

describe('Total debt over time shows years that fit, evenly spaced (C109)', () => {
  for (const { start, clock, firstJanuary } of STARTS) {
    for (const { years, every } of [
      { years: 5, every: 1 },
      { years: 15, every: 1 },
      { years: 30, every: 2 },
    ]) {
      it(`a ${years}-year horizon starting in ${start} labels every ${every === 1 ? 'year' : `${every} years`} at 1024, 1280 and 1920 wide`, async () => {
        vi.setSystemTime(new Date(clock));
        for (const { window, chartWidth } of WINDOWS) {
          const labels = await shownTimeLabels(loanPaidOffIn(12 * years), chartWidth);
          expect({ window, labels: labels.map((l) => l.text) }).toEqual({
            window,
            labels: yearsFrom(firstJanuary, Math.ceil(years / every), every),
          });
          const gaps = labels.slice(1).map((l, i) => l.x - labels[i].x);
          expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.01);
          const halfWidth = (text: string) => (text.length * LABEL_PX_PER_CHARACTER) / 2;
          for (let i = 1; i < labels.length; i += 1) {
            const clearance = labels[i].x - halfWidth(labels[i].text) - (labels[i - 1].x + halfWidth(labels[i - 1].text));
            expect(clearance).toBeGreaterThanOrEqual(SMALLEST_CLEARANCE_PX);
          }
        }
      });
    }

    it(`a 3-year horizon starting in ${start} keeps its month labels`, async () => {
      vi.setSystemTime(new Date(clock));
      for (const { chartWidth } of WINDOWS) {
        const labels = await shownTimeLabels(loanPaidOffIn(36), chartWidth);
        expect(labels.length).toBeGreaterThan(3);
        for (const { text } of labels) expect(text).toMatch(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}$/);
      }
    });
  }
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ProjectionChart from '@/components/whatif/ProjectionChart';
import type { Scenario } from '@/types/scenario';
import type { Account } from '@/types/schema';
import { emptyLeverPayload } from '@/lib/scenarios';
import type { MonthlyState, Milestones } from '@/lib/scenarios';
import type { ProjectionDetailLevel } from '@/types/enums';

const SIZE_WARNING = 'of chart should be greater than 0';
const CAPTION = 'All lines in future dollars — not adjusted for inflation.';

const baseline: Scenario = {
  id: 1, name: 'Baseline', isBaseline: true, color: '#4f86f7', lineStyle: 'solid',
  visible: true, isActive: true, sortOrder: 0, leverPayload: emptyLeverPayload(),
  createdAt: 't', updatedAt: 't',
};
const variant: Scenario = {
  ...baseline, id: 2, name: 'Variant', isBaseline: false, isActive: false, color: '#5fbb7c', sortOrder: 1,
};

const accounts = [
  { id: 1, householdId: 1, name: '401k', type: 'ACCOUNT_401K', excludedFromNetWorth: false },
  { id: 2, householdId: 1, name: 'Brokerage', type: 'ACCOUNT_BROKERAGE', excludedFromNetWorth: false },
  { id: 3, householdId: 1, name: 'Checking', type: 'ACCOUNT_CASH', excludedFromNetWorth: false },
] as unknown as Account[];

const states = (offset = 0): MonthlyState[] =>
  Array.from({ length: 12 }, (_, i) => ({
    monthISO: `2026-${String(i + 1).padStart(2, '0')}`,
    investmentsByAccount: { 1: 60_000 + i * 500 + offset, 2: 40_000 + i * 300 },
    homeEquity: 250_000,
    cash: 10_000,
    debtByLoan: { 1: 18_000 - i * 500 },
    netWorth: 342_000 + i * 1_300 + offset,
    incomeAfterTax: 9_000,
    expenses: 4_500,
    savings: 4_500,
    events: [],
  }));

function drawChart(detailLevel: ProjectionDetailLevel, scenarios: Scenario[]) {
  const projections = new Map(scenarios.map((s, i) => [s.id!, states(i * 5_000)]));
  const milestones = new Map<number, Milestones>(scenarios.map((s) => [s.id!, {}]));
  render(
    <MemoryRouter>
      <ProjectionChart
        scenarios={scenarios}
        displayProjections={projections}
        milestones={milestones}
        basisCaption={CAPTION}
        detailLevel={detailLevel}
        accounts={accounts}
      />
    </MemoryRouter>,
  );
}

function sizeWarnings(warn: { mock: { calls: unknown[][] } }): string[] {
  return warn.mock.calls.map((args) => String(args[0])).filter((text) => text.includes(SIZE_WARNING));
}

describe('ProjectionChart — no chart-size warning when What-If draws it (v1.8.0 app-r9 C3)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['Single', 'single', [baseline]],
    ['Tax bucket', 'tax_bucket', [baseline]],
    ['Per account', 'per_account', [baseline]],
    ['two scenarios side by side', 'tax_bucket', [baseline, variant]],
  ] as const)('%s: the net worth chart and the debt pane know their heights from the first render, so recharts never warns that a chart is -1 by -1', (_view, detailLevel, scenarios) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    drawChart(detailLevel, [...scenarios]);
    expect(screen.getByTestId('whatif-debt-chart')).toBeInTheDocument();
    expect(sizeWarnings(warn)).toEqual([]);
  });

  it('the net worth chart keeps its 320 px box and the debt pane its 110 px box', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    drawChart('tax_bucket', [baseline]);
    const debtBox = screen.getByTestId('whatif-debt-chart');
    const boxes = [...screen.getByTestId('whatif-projection-chart').querySelectorAll<HTMLElement>('.recharts-responsive-container')];
    expect(boxes).toHaveLength(2);
    const [netWorth, debt] = boxes;
    expect(netWorth.parentElement).toHaveStyle({ height: '320px' });
    expect(debt.parentElement).toBe(debtBox);
    expect(debtBox).toHaveStyle({ height: '110px' });
    expect(netWorth.style.width).toBe('100%');
    expect(debt.style.width).toBe('100%');
    expect(['100%', '320px']).toContain(netWorth.style.height);
    expect(['100%', '110px']).toContain(debt.style.height);
  });
});

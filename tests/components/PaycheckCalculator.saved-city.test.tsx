import { StrictMode } from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import PaycheckCalculator from '@/pages/calculators/PaycheckCalculator';
import { useHouseholdStore } from '@/stores/household-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useDependentsStore } from '@/stores/dependents-store';
import { useTaxRulesStore } from '@/stores/tax-rules-store';
import { FilingStatus } from '@/types/enums';
import type { Household, Person, TaxRule } from '@/types/schema';
import { makeHousehold, makePerson } from '../factories';

const NYC_BRACKETS = [
  { min: 0, max: 12000, rate: 0.03078 },
  { min: 12000, max: 25000, rate: 0.03762 },
  { min: 25000, max: 50000, rate: 0.03819 },
  { min: 50000, max: null, rate: 0.03876 },
];
const NYC_TAX_A_MONTH_ON_100K = `–$${Math.round(
  (12000 * 0.03078 + 13000 * 0.03762 + 25000 * 0.03819 + (50000 - 8000) * 0.03876) / 12,
)}`;
const NYC_TAX_A_MONTH_ON_100K_IN_NJ = `–$${Math.round(
  (12000 * 0.03078 + 13000 * 0.03762 + 25000 * 0.03819 + 50000 * 0.03876) / 12,
)}`;

const singleRule = (
  id: number,
  jurisdictionType: TaxRule['jurisdictionType'],
  jurisdictionCode: string,
  brackets: TaxRule['brackets'],
  standardDeduction: number,
): TaxRule => ({
  id, year: 2026, jurisdictionType, jurisdictionCode, filingStatus: FilingStatus.SINGLE, brackets, standardDeduction,
});

const RULES: TaxRule[] = [
  singleRule(1, 'FEDERAL', 'US', [
    { min: 0, max: 11925, rate: 0.1 },
    { min: 11925, max: 48475, rate: 0.12 },
    { min: 48475, max: 103350, rate: 0.22 },
    { min: 103350, max: 197300, rate: 0.24 },
    { min: 197300, max: 250525, rate: 0.32 },
    { min: 250525, max: 626350, rate: 0.35 },
    { min: 626350, max: null, rate: 0.37 },
  ], 15000),
  singleRule(2, 'STATE', 'NY', [{ min: 0, max: null, rate: 0.055 }], 8000),
  singleRule(3, 'STATE', 'NJ', [{ min: 0, max: null, rate: 0.05 }], 0),
  singleRule(4, 'STATE', 'OH', [{ min: 0, max: null, rate: 0.035 }], 0),
  singleRule(5, 'CITY', 'NY_NYC', NYC_BRACKETS, 0),
];

const SAVED_NY = makeHousehold({ state: 'NY', city: 'NY_NYC' });
const ALICE = makePerson({ id: 1, name: 'Alice', annualSalaryPretax: 100000 });

function prime({ household = SAVED_NY, persons = [ALICE] }: { household?: Household | null; persons?: Person[] } = {}) {
  useHouseholdStore.setState({ household, isLoading: false, error: null });
  usePersonsStore.setState({ persons, isLoading: false, error: null });
  useDependentsStore.setState({ dependents: [], isLoading: false, error: null });
  useTaxRulesStore.setState({ year: 2026, items: RULES, isLoading: false, error: null });
}

const renderPage = () => render(<MemoryRouter><PaycheckCalculator /></MemoryRouter>);
const stateInput = () => screen.getByLabelText('State');
const cityTrigger = () => screen.getByRole('combobox', { name: 'City / locality (if applicable)' });
const cityTaxRow = () => screen.getByText('Local / city tax').closest('.grid') as HTMLElement;
const resetButton = () => screen.getByRole('button', { name: 'Reset to my data' });

describe('PaycheckCalculator — a saved city holds at open', () => {
  beforeEach(() => prime());

  it('opens a saved New York household with New York City selected, its tax in the estimate, and nothing to reset', async () => {
    renderPage();
    await screen.findByTestId('paycheck-calc-takehome');
    expect(stateInput()).toHaveValue('NY');
    expect(cityTrigger()).toHaveTextContent(/^NYC$/);
    expect(within(cityTaxRow()).getByText(NYC_TAX_A_MONTH_ON_100K)).toBeInTheDocument();
    expect(resetButton()).toBeDisabled();
  });

  it('holds the saved city and the clean form under StrictMode too (src/main.tsx)', async () => {
    render(
      <StrictMode>
        <MemoryRouter>
          <PaycheckCalculator />
        </MemoryRouter>
      </StrictMode>,
    );
    await screen.findByTestId('paycheck-calc-takehome');
    expect(cityTrigger()).toHaveTextContent(/^NYC$/);
    expect(resetButton()).toBeDisabled();
  });

  it('a saved row whose city does not match its state opens as stored and stays clean (no clear at hydration)', async () => {
    prime({ household: makeHousehold({ state: 'NJ', city: 'NY_NYC' }) });
    renderPage();
    await screen.findByTestId('paycheck-calc-takehome');
    expect(stateInput()).toHaveValue('NJ');
    expect(resetButton()).toBeDisabled();
    expect(within(cityTaxRow()).getByText(NYC_TAX_A_MONTH_ON_100K_IN_NJ)).toBeInTheDocument();
  });

  it("the user's own state edit to a state the city does not match clears the city, and Reset to my data brings it back (designed)", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId('paycheck-calc-takehome');
    await user.clear(stateInput());
    await user.type(stateInput(), 'OH');
    expect(cityTrigger()).toHaveTextContent(/^— No localities listed —$/);
    expect(within(cityTaxRow()).getByText('(no local tax modeled here)')).toBeInTheDocument();
    await user.click(resetButton());
    expect(stateInput()).toHaveValue('NY');
    expect(cityTrigger()).toHaveTextContent(/^NYC$/);
    expect(within(cityTaxRow()).getByText(NYC_TAX_A_MONTH_ON_100K)).toBeInTheDocument();
  });
});

describe('PaycheckCalculator — a household that loads after the page opens', () => {
  it('a household that arrives after mount brings its city and leaves nothing to reset (control)', async () => {
    prime({ household: null });
    renderPage();
    expect(stateInput()).toHaveValue('CA');
    await act(async () => {
      useHouseholdStore.setState({ household: SAVED_NY });
    });
    expect(stateInput()).toHaveValue('NY');
    expect(cityTrigger()).toHaveTextContent(/^NYC$/);
    expect(within(cityTaxRow()).getByText(NYC_TAX_A_MONTH_ON_100K)).toBeInTheDocument();
    expect(resetButton()).toBeDisabled();
  });

  it('persons that arrive after mount (the cold-boot load) re-seed the pay and keep the saved city', async () => {
    prime({ persons: [] });
    renderPage();
    await act(async () => {
      usePersonsStore.setState({ persons: [ALICE] });
    });
    expect(screen.getByLabelText(/Gross pay/i)).toHaveValue(100000);
    expect(cityTrigger()).toHaveTextContent(/^NYC$/);
    expect(within(cityTaxRow()).getByText(NYC_TAX_A_MONTH_ON_100K)).toBeInTheDocument();
    expect(resetButton()).toBeDisabled();
  });
});

describe('PaycheckCalculator — the city waits for a complete state', () => {
  beforeEach(() => prime());

  it('backspacing the state to one letter and retyping it keeps New York City and leaves nothing to reset', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId('paycheck-calc-takehome');
    await user.click(stateInput());
    await user.keyboard('{End}{Backspace}');
    expect(stateInput()).toHaveValue('N');
    await user.keyboard('Y');
    expect(stateInput()).toHaveValue('NY');
    expect(cityTrigger()).toHaveTextContent(/^NYC$/);
    expect(within(cityTaxRow()).getByText(NYC_TAX_A_MONTH_ON_100K)).toBeInTheDocument();
    expect(resetButton()).toBeDisabled();
  });

  it('while the state reads one letter, the city select still shows the city the form holds', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId('paycheck-calc-takehome');
    await user.click(stateInput());
    await user.keyboard('{End}{Backspace}');
    expect(stateInput()).toHaveValue('N');
    expect(cityTrigger()).toHaveTextContent(/^NYC$/);
  });

  it('a picked complete state the city does not match clears it at once (designed)', async () => {
    renderPage();
    await screen.findByTestId('paycheck-calc-takehome');
    fireEvent.change(stateInput(), { target: { value: 'NJ' } });
    expect(stateInput()).toHaveValue('NJ');
    expect(cityTrigger()).toHaveTextContent(/^— No localities listed —$/);
    expect(within(cityTaxRow()).getByText('(no local tax modeled here)')).toBeInTheDocument();
  });
});

describe('PaycheckCalculator — the locality select keeps its words clear of its arrow (v1.8.0 app-r8 B4)', () => {
  beforeEach(() => prime());

  it('in a state with no localities, "— No localities listed —" may wrap inside the box instead of being clipped at the arrow, and the box keeps its size', async () => {
    renderPage();
    await screen.findByTestId('paycheck-calc-takehome');
    fireEvent.change(stateInput(), { target: { value: 'NJ' } });
    const trigger = cityTrigger();
    expect(trigger).toHaveTextContent(/^— No localities listed —$/);
    expect(trigger).not.toHaveClass('whitespace-nowrap');
    expect(trigger).not.toHaveClass('[&>span]:line-clamp-1');
    expect(trigger).toHaveClass('whitespace-normal', 'text-balance', 'text-left', '[&>span]:line-clamp-2');
    expect(trigger).toHaveClass('h-9', 'w-full');
  });
});

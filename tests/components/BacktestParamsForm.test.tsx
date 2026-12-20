import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BacktestParamsForm, BacktestParamsSchema } from '@/components/backtest/BacktestParamsForm';
import type { BacktestConfig } from '@/lib/backtest';
import { typingIn } from '../helpers/number-box-typing';

const initial: BacktestConfig = {
  initialPortfolio: 1_500_000, annualSpending: 60_000, horizonYears: 30,
  goalAmount: 500_000, strategy: 'bengen', stockPct: 0.75,
  variableRate: 0.04, minWithdrawal: 48_000, maxWithdrawal: 90_000,
};

describe('BacktestParamsForm', () => {
  it('renders the goal ending amount input', () => {
    render(<BacktestParamsForm initial={initial} onChange={vi.fn()} onRun={vi.fn()} />);
    expect(screen.getByLabelText(/goal ending amount/i)).toBeInTheDocument();
  });

  it('hides the guardrails advanced block unless strategy is Variable', async () => {
    const user = userEvent.setup();
    render(<BacktestParamsForm initial={initial} onChange={vi.fn()} onRun={vi.fn()} />);
    // Bengen by default → no guardrails fields.
    expect(screen.queryByLabelText(/minimum withdrawal/i)).not.toBeInTheDocument();
    // Switch to Variable (native select per conventions — avoids Radix in tests).
    await user.selectOptions(screen.getByLabelText(/withdrawal strategy/i), 'variable');
    expect(screen.getByLabelText(/minimum withdrawal/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/maximum withdrawal/i)).toBeInTheDocument();
  });

  it('fires onRun when the run button is clicked', async () => {
    const user = userEvent.setup();
    const onRun = vi.fn();
    render(<BacktestParamsForm initial={initial} onChange={vi.fn()} onRun={onRun} />);
    await user.click(screen.getByRole('button', { name: /run backtest/i }));
    expect(onRun).toHaveBeenCalled();
  });

  it('disables the run button and shows "Running…" while running (BT-8)', () => {
    render(<BacktestParamsForm initial={initial} onChange={vi.fn()} onRun={vi.fn()} isRunning />);
    const btn = screen.getByRole('button', { name: /run backtest/i }); // aria-label is stable
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent(/running/i);
  });

  it('dollar fields clamp at 0 — negative values cannot be entered (min-clamp gap closed)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<BacktestParamsForm initial={initial} onChange={onChange} onRun={vi.fn()} />);
    // Starting portfolio field uses NumberField with min=0 — entering -1 clamps to 0.
    const portfolioInput = screen.getByLabelText(/starting portfolio/i) as HTMLInputElement;
    await user.clear(portfolioInput);
    await user.type(portfolioInput, '-1');
    // onChange must have been called with a non-negative initialPortfolio.
    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0] as typeof initial;
    expect(lastCall.initialPortfolio).toBeGreaterThanOrEqual(0);
    await user.tab();
    expect(portfolioInput).toHaveValue(0);
  });

  // BT-4 — the exported schema is what the page validates against before
  // running; min>max (variable) and a NaN/≤0 portfolio must be rejected, valid
  // accepted. This is the contract that keeps run() off the route errorElement.
  it('BacktestParamsSchema rejects degenerate configs and accepts valid ones (BT-4)', () => {
    expect(BacktestParamsSchema.safeParse(initial).success).toBe(true);
    expect(BacktestParamsSchema.safeParse({ ...initial, strategy: 'variable', minWithdrawal: 90_000, maxWithdrawal: 48_000 }).success).toBe(false);
    expect(BacktestParamsSchema.safeParse({ ...initial, initialPortfolio: Number.NaN }).success).toBe(false);
    expect(BacktestParamsSchema.safeParse({ ...initial, initialPortfolio: 0 }).success).toBe(false);
  });
});

describe('BacktestParamsForm, one key at a time (v1.8.0 app-r18 N1, C053)', () => {
  const held = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.lastCall![0] as BacktestConfig;
  const draw = (start: Partial<BacktestConfig> = {}) => {
    const onChange = vi.fn();
    render(<BacktestParamsForm initial={{ ...initial, strategy: 'variable', ...start }} onChange={onChange} onRun={vi.fn()} />);
    return onChange;
  };
  const box = (label: string) => typingIn(screen.getByLabelText(label) as HTMLInputElement);

  it.each([
    ['Stocks (%)', '62.5', ['6', '62', '62.', '62.5'], 'stockPct', 0.625],
    ['Stocks (%)', '7.25', ['7', '7.', '7.2', '7.25'], 'stockPct', 0.0725],
    ['Withdrawal rate (%)', '4.25', ['4', '4.', '4.2', '4.25'], 'variableRate', 0.0425],
    ['Withdrawal rate (%)', '3.05', ['3', '3.', '3.0', '3.05'], 'variableRate', 0.0305],
    ['Retirement length (years)', '45', ['4', '45'], 'horizonYears', 45],
  ] as const)('%s: %s is drawn as it is typed, kept, and shown unrounded when left', (label, text, drawn, field, number) => {
    const onChange = draw();
    const rate = box(label);
    expect(rate.typeOver(text)).toEqual(drawn);
    expect(held(onChange)[field]).toBe(number);
    expect(rate.leave()).toBe(text);
  });

  it('a share of 57.5% and a rate of 3.85% read as they are held, without noise', () => {
    draw({ stockPct: 0.575, variableRate: 0.0385 });
    expect(box('Stocks (%)').drawn).toBe('57.5');
    expect(box('Withdrawal rate (%)').drawn).toBe('3.85');
  });

  it.each([0.07, 0.14, 0.28, 0.29, 0.55, 0.57, 0.58])('a share of %s reads as a whole percent', (stockPct) => {
    draw({ stockPct });
    expect(box('Stocks (%)').drawn).toBe(String(Math.round(stockPct * 100)));
  });

  it('a length over a 0 is the whole number typed, with no 05 left', () => {
    const onChange = draw({ horizonYears: 0 });
    const length = box('Retirement length (years)');
    length.click('end').type('25');
    expect(length.drawn).toBe('25');
    length.typeOver('05');
    expect(held(onChange).horizonYears).toBe(5);
    expect(length.leave()).toBe('5');
  });

  it('a cleared box gives the page 0, as it does today, and shows it when left', () => {
    const onChange = draw();
    const stocks = box('Stocks (%)');
    stocks.focus('all').key('Backspace');
    expect(held(onChange).stockPct).toBe(0);
    expect(stocks.drawn).toBe('');
    expect(stocks.leave()).toBe('0');
  });
});

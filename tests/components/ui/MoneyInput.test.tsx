import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MoneyInput } from '@/components/ui/money-input';

function Harness({ initial = null as number | null }) {
  const [v, setV] = useState<number | null>(initial);
  return (
    <>
      <MoneyInput id="amt" aria-label="Amount" value={v} onValueChange={setV} />
      <output data-testid="model">{v === null ? 'null' : String(v)}</output>
    </>
  );
}

describe('MoneyInput', () => {
  it('formats with thousands separators on blur and shows the $ prefix', () => {
    render(<Harness />);
    const input = screen.getByLabelText('Amount');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '300000' } });
    fireEvent.blur(input);
    expect((input as HTMLInputElement).value).toBe('300,000');
    expect(screen.getByText('$')).toBeInTheDocument();
    expect(screen.getByTestId('model')).toHaveTextContent('300000');
  });

  it('unformats while focused for raw editing', () => {
    render(<Harness initial={12500.5} />);
    const input = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(input.value).toBe('12,500.50');
    fireEvent.focus(input);
    expect(input.value).toBe('12500.5');
  });

  it('empty input commits null; junk keeps the last valid model value', () => {
    render(<Harness initial={100} />);
    const input = screen.getByLabelText('Amount');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(screen.getByTestId('model')).toHaveTextContent('null');
  });

  it('preserves cents and rejects non-numeric characters as typed', () => {
    render(<Harness />);
    const input = screen.getByLabelText('Amount');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '1234.56' } });
    fireEvent.blur(input);
    expect((input as HTMLInputElement).value).toBe('1,234.56');
    expect(screen.getByTestId('model')).toHaveTextContent('1234.56');
  });
});

function Counted({ initial, onKeyDown }: { initial: number | null; onKeyDown?: (key: string) => void }) {
  const [v, setV] = useState<number | null>(initial);
  const [changes, setChanges] = useState(0);
  return (
    <>
      <MoneyInput
        aria-label="Amount"
        value={v}
        onValueChange={(next) => {
          setV(next);
          setChanges((n) => n + 1);
        }}
        onKeyDown={(e) => onKeyDown?.(e.key)}
      />
      <output data-testid="model">{v === null ? 'null' : String(v)}</output>
      <output data-testid="changes">{changes}</output>
      <button type="button">elsewhere</button>
    </>
  );
}

describe('MoneyInput in a box that holds 0 (v1.8.0 app-r15 F1, C005)', () => {
  const amount = () => screen.getByLabelText('Amount') as HTMLInputElement;

  it.each([
    ['left of the 0', 0],
    ['right of the 0', 1],
  ])('360000 typed after a click %s is 360000', async (_where, offset) => {
    const user = userEvent.setup();
    render(<Counted initial={0} />);
    expect(amount()).toHaveValue('0');
    await user.pointer([{ keys: '[MouseLeft]', target: amount(), offset }]);
    await user.keyboard('360000');
    expect(amount()).toHaveValue('360000');
    await user.tab();
    expect(amount()).toHaveValue('360,000');
    expect(screen.getByTestId('model')).toHaveTextContent(/^360000$/);
  });

  it('is drawn empty while it has focus and nothing is typed, and shows 0 again on leaving, with nothing changed', async () => {
    const user = userEvent.setup();
    render(<Counted initial={0} />);
    await user.pointer([{ keys: '[MouseLeft]', target: amount(), offset: 0 }]);
    expect(amount()).toHaveFocus();
    expect(amount()).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(amount()).toHaveValue('0');
    expect(screen.getByTestId('model')).toHaveTextContent(/^0$/);
    expect(screen.getByTestId('changes')).toHaveTextContent(/^0$/);
  });

  it('a second click in the box leaves nothing to type in front of', async () => {
    const user = userEvent.setup();
    render(<Counted initial={0} />);
    await user.pointer([{ keys: '[MouseLeft]', target: amount(), offset: 0 }]);
    await user.pointer([{ keys: '[MouseLeft]', target: amount(), offset: 0 }]);
    await user.keyboard('50');
    expect(screen.getByTestId('model')).toHaveTextContent(/^50$/);
  });

  it('a 0 typed by hand is what it shows and holds', async () => {
    const user = userEvent.setup();
    render(<Counted initial={0} />);
    await user.click(amount());
    await user.keyboard('0');
    expect(amount()).toHaveValue('0');
    await user.tab();
    expect(amount()).toHaveValue('0');
    expect(screen.getByTestId('model')).toHaveTextContent(/^0$/);
  });

  it.each(['{Backspace}', '{Delete}'])('select-all and %s still clear it: the model hears null', async (key) => {
    const user = userEvent.setup();
    render(<Counted initial={0} />);
    await user.click(amount());
    await user.keyboard('{Control>}a{/Control}');
    await user.keyboard(key);
    expect(screen.getByTestId('model')).toHaveTextContent('null');
    expect(screen.getByTestId('changes')).toHaveTextContent(/^1$/);
    await user.tab();
    expect(amount()).toHaveValue('');
    await user.click(amount());
    await user.keyboard('25');
    expect(screen.getByTestId('model')).toHaveTextContent(/^25$/);
  });

  it('a box that holds nothing hears nothing from a click in and out, nor from Backspace', async () => {
    const user = userEvent.setup();
    render(<Counted initial={null} />);
    await user.click(amount());
    await user.keyboard('{Backspace}');
    await user.tab();
    expect(amount()).toHaveValue('');
    expect(screen.getByTestId('model')).toHaveTextContent('null');
    expect(screen.getByTestId('changes')).toHaveTextContent(/^0$/);
  });

  it('a box that holds another amount keeps its digits under a click', async () => {
    const user = userEvent.setup();
    render(<Counted initial={350000} />);
    await user.pointer([{ keys: '[MouseLeft]', target: amount(), offset: 0 }]);
    expect(amount()).toHaveValue('350000');
    await user.keyboard('1');
    expect(screen.getByTestId('model').textContent).toContain('350000');
    expect(screen.getByTestId('model').textContent).toHaveLength(7);
  });

  it('the caller still hears every key', async () => {
    const user = userEvent.setup();
    const keys: string[] = [];
    render(<Counted initial={0} onKeyDown={(key) => keys.push(key)} />);
    await user.click(amount());
    await user.keyboard('{Backspace}7{Enter}');
    expect(keys).toEqual(['Backspace', '7', 'Enter']);
  });
});

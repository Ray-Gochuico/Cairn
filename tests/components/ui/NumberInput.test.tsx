import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { NumberInput } from '@/components/ui/number-input';

type Shape = { rate: number };

function Registered({
  initial,
  onSave,
  onReset,
}: {
  initial: number;
  onSave?: (rate: number) => void;
  onReset?: (reset: (rate: number) => void) => void;
}) {
  const form = useForm<Shape>({ defaultValues: { rate: initial } });
  onReset?.((rate) => form.reset({ rate }));
  return (
    <form onSubmit={form.handleSubmit((v) => onSave?.(v.rate))}>
      <NumberInput aria-label="Rate" step="any" {...form.register('rate', { valueAsNumber: true })} />
      <output data-testid="dirty">{String(form.formState.isDirty)}</output>
      <button type="submit">Save</button>
    </form>
  );
}

function Controlled({ initial, onText }: { initial: string; onText?: (text: string) => void }) {
  const [text, setText] = useState(initial);
  const [, redraw] = useState(0);
  return (
    <>
      <NumberInput
        aria-label="Amount"
        step="0.01"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onText?.(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'F2') redraw((n) => n + 1);
        }}
      />
      <output data-testid="text">{JSON.stringify(text)}</output>
    </>
  );
}

const rate = () => screen.getByLabelText('Rate') as HTMLInputElement;
const amount = () => screen.getByLabelText('Amount') as HTMLInputElement;

describe('NumberInput (v1.8.0 app-r15 F1, C005)', () => {
  it('is a right-aligned number box that keeps the classes it is given', () => {
    render(<NumberInput aria-label="Rate" className="pr-7 tabular-nums" defaultValue={4} />);
    expect(rate().type).toBe('number');
    expect(rate()).toHaveClass('text-right', 'pr-7', 'tabular-nums');
  });

  it.each([
    ['left of the 0', 0],
    ['right of the 0', 1],
  ])('in a registered box that holds 0, 7 typed after a click %s is 7', async (_where, offset) => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Registered initial={0} onSave={onSave} />);
    expect(rate()).toHaveValue(0);
    await user.pointer([{ keys: '[MouseLeft]', target: rate(), offset }]);
    expect(rate().value).toBe('');
    await user.keyboard('7');
    expect(rate()).toHaveValue(7);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(7));
  });

  it('shows 0 again on leaving, and the form hears no change', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Registered initial={0} onSave={onSave} />);
    await user.pointer([{ keys: '[MouseLeft]', target: rate(), offset: 0 }]);
    await user.tab();
    expect(rate().value).toBe('0');
    expect(screen.getByTestId('dirty')).toHaveTextContent('false');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(0));
  });

  it('a second click in the box leaves nothing to type in front of', async () => {
    const user = userEvent.setup();
    render(<Registered initial={0} />);
    await user.pointer([{ keys: '[MouseLeft]', target: rate(), offset: 0 }]);
    await user.pointer([{ keys: '[MouseLeft]', target: rate(), offset: 0 }]);
    await user.keyboard('50');
    expect(rate()).toHaveValue(50);
  });

  it('Enter right after a click saves 0', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Registered initial={0} onSave={onSave} />);
    await user.pointer([{ keys: '[MouseLeft]', target: rate(), offset: 0 }]);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(0));
  });

  it.each(['{Backspace}', '{Delete}'])('select-all and %s still clear it: the form hears no number', async (key) => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Registered initial={0} onSave={onSave} />);
    await user.click(rate());
    await user.keyboard('{Control>}a{/Control}');
    await user.keyboard(key);
    expect(rate().value).toBe('');
    expect(screen.getByTestId('dirty')).toHaveTextContent('true');
    await user.tab();
    expect(rate().value).toBe('');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(NaN));
  });

  it('a reset to 0 while it has focus leaves it drawn empty, and a reset to another number shows that number', async () => {
    const user = userEvent.setup();
    let reset: (rate: number) => void = () => {};
    render(<Registered initial={0} onReset={(r) => { reset = r; }} />);
    await user.pointer([{ keys: '[MouseLeft]', target: rate(), offset: 0 }]);
    act(() => reset(0));
    expect(rate().value).toBe('');
    act(() => reset(5));
    expect(rate().value).toBe('5');
    await user.tab();
    expect(rate().value).toBe('5');
  });

  it('any other number keeps its digits under a click', async () => {
    const user = userEvent.setup();
    render(<Registered initial={120} />);
    await user.pointer([{ keys: '[MouseLeft]', target: rate(), offset: 0 }]);
    expect(rate().value).toBe('120');
    await user.keyboard('5');
    expect(rate().value).toBe('5120');
  });

  it('a controlled box that holds the text 0 works the same, and hears only what is typed', async () => {
    const user = userEvent.setup();
    const onText = vi.fn();
    render(<Controlled initial="0" onText={onText} />);
    await user.pointer([{ keys: '[MouseLeft]', target: amount(), offset: 0 }]);
    expect(amount().value).toBe('');
    await user.keyboard('{F2}');
    expect(amount().value).toBe('');
    await user.tab();
    expect(amount().value).toBe('0');
    expect(onText).not.toHaveBeenCalled();
    await user.pointer([{ keys: '[MouseLeft]', target: amount(), offset: 0 }]);
    await user.keyboard('25');
    expect(screen.getByTestId('text')).toHaveTextContent('"25"');
    expect(onText.mock.calls).toEqual([['2'], ['25']]);
  });

  it('a controlled box cleared with the keys hears the empty text', async () => {
    const user = userEvent.setup();
    const onText = vi.fn();
    render(<Controlled initial="0" onText={onText} />);
    await user.click(amount());
    await user.keyboard('{Backspace}');
    expect(screen.getByTestId('text')).toHaveTextContent('""');
    await user.tab();
    expect(amount().value).toBe('');
  });
});

import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { NumberValueInput } from '@/components/ui/number-value-input';
import { typingIn } from '../../helpers/number-box-typing';

let put: (value: number | null) => void;

function Kept({
  start,
  onHeard,
  limit = (v) => v,
  ...box
}: {
  start: number | null;
  onHeard?: (value: number | null) => void;
  limit?: (value: number | null) => number | null;
} & Partial<React.ComponentProps<typeof NumberValueInput>>) {
  const [value, setValue] = useState(start);
  put = setValue;
  return (
    <>
      <NumberValueInput
        aria-label="Amount"
        step={100}
        {...box}
        value={value}
        onValueChange={(v) => {
          onHeard?.(v);
          setValue(limit(v));
        }}
      />
      <output data-testid="kept">{JSON.stringify(value)}</output>
    </>
  );
}

const box = () => screen.getByLabelText('Amount') as HTMLInputElement;
const kept = () => JSON.parse(screen.getByTestId('kept').textContent!);

describe('NumberValueInput: a box that keeps a number (v1.8.0 app-r18 N1 and N2, C053, C051)', () => {
  it('is a number box that looks as any other text box, with the classes it is given', () => {
    render(<><Kept start={4} className="w-20 tabular-nums" /><Input aria-label="Plain" className="w-20 tabular-nums" /></>);
    expect(box().type).toBe('number');
    expect(box().className).toBe(screen.getByLabelText('Plain').className);
  });

  it('draws what is typed while it is typed, and reads in the page\'s form when it is left', () => {
    render(<Kept start={3} format={(n) => n.toFixed(2)} step={0.25} />);
    const rate = typingIn(box());
    expect(rate.drawn).toBe('3.00');
    expect(rate.typeOver('3.5')).toEqual(['3', '3.', '3.5']);
    expect(kept()).toBe(3.5);
    expect(rate.leave()).toBe('3.50');
    rate.focus('end');
    expect(rate.arrow('ArrowUp')).toBe('3.75');
    expect(rate.arrow('ArrowUp')).toBe('4.00');
    expect(kept()).toBe(4);
  });

  it('gives the page what the box reports whenever that changes', () => {
    const onHeard = vi.fn();
    render(<Kept start={6} onHeard={onHeard} />);
    const amount = typingIn(box());
    amount.typeOver('2.00');
    expect(onHeard.mock.calls).toEqual([[2], [null], [2], [2]]);
    amount.leave();
    amount.typeOver('2');
    expect(onHeard).toHaveBeenCalledTimes(4);
  });

  it('gives the page a 7 typed over a 7.00', () => {
    const onHeard = vi.fn();
    render(<Kept start={7} format={(n) => n.toFixed(2)} onHeard={onHeard} />);
    typingIn(box()).typeOver('7');
    expect(onHeard.mock.calls).toEqual([[7]]);
  });

  it.each([
    ['an engine that reports nothing for "0."', {}],
    ['an engine that reports 0 for "0."', { dropsTrailingPoint: true }],
  ])('0.05 typed over a 0 is drawn key by key in %s', (_engine, model) => {
    render(<Kept start={0} />);
    const amount = typingIn(box(), model);
    expect(amount.click('end').type('0.05')).toEqual(['0', '0.', '0.0', '0.05']);
    expect(kept()).toBe(0.05);
    expect(amount.leave()).toBe('0.05');
  });

  it.each([{}, { dropsTrailingPoint: true }])('0. typed over a 0 and left reads 0 (%o)', (model) => {
    render(<Kept start={0} />);
    const amount = typingIn(box(), model);
    expect(amount.typeOver('0.')).toEqual(['0', '0.']);
    expect(amount.leave()).toBe(model.dropsTrailingPoint ? '0' : '');
  });

  it('a limit of the page holds for the number it keeps and never for the text', () => {
    render(<Kept start={1} limit={(v) => Math.max(1, Math.floor(v ?? 1))} />);
    const months = typingIn(box());
    expect(months.typeOver('024')).toEqual(['0', '02', '024']);
    expect(kept()).toBe(24);
    expect(months.leave()).toBe('24');
    months.focus('all').key('Backspace');
    expect(months.drawn).toBe('');
    expect(kept()).toBe(1);
    expect(months.leave()).toBe('1');
    months.typeOver('0');
    expect(kept()).toBe(1);
    expect(months.leave()).toBe('1');
  });

  it('a minus typed over a 0 starts a negative number', () => {
    render(<Kept start={0} />);
    const amount = typingIn(box());
    expect(amount.click().type('-200')).toEqual(['-', '-2', '-20', '-200']);
    expect(kept()).toBe(-200);
    expect(amount.leave()).toBe('-200');
  });

  it('a minus typed over a 0 and left is what an empty box is to the page', () => {
    render(<Kept start={0} />);
    const amount = typingIn(box());
    amount.click().type('-');
    expect(kept()).toBeNull();
    expect(amount.leave()).toBe('');
  });

  it('a 0 stepped to with the arrows is replaced by what is typed next, sign and all', () => {
    render(<Kept start={100} />);
    const amount = typingIn(box());
    amount.focus('end');
    expect(amount.arrow('ArrowDown')).toBe('0');
    expect(amount.type('-250')).toEqual(['-', '-2', '-25', '-250']);
    expect(kept()).toBe(-250);
  });

  it('a 0 that comes from the page is replaced by what is typed next, wherever the box is clicked', () => {
    render(<Kept start={7} />);
    const amount = typingIn(box());
    amount.focus('end');
    act(() => put(0));
    expect(amount.drawn).toBe('0');
    amount.click('start').type('25');
    expect(amount.drawn).toBe('25');
    expect(kept()).toBe(25);
  });

  it('a shortcut or an arrow in a box that shows 0 leaves it alone', () => {
    render(<Kept start={7} />);
    const amount = typingIn(box());
    amount.focus('end');
    act(() => put(0));
    const select = vi.spyOn(box(), 'select');
    fireEvent.keyDown(box(), { key: 'c', metaKey: true });
    fireEvent.keyDown(box(), { key: '0', metaKey: true });
    fireEvent.keyDown(box(), { key: '-', ctrlKey: true });
    fireEvent.keyDown(box(), { key: 'ArrowLeft' });
    expect(select).not.toHaveBeenCalled();
  });

  it('a number the page puts in while the box is typed in waits until it is left', () => {
    render(<Kept start={6} />);
    const amount = typingIn(box());
    amount.typeOver('2.');
    act(() => put(9));
    expect(amount.drawn).toBe('2.');
    expect(amount.leave()).toBe('9');
  });

  it('a change that reaches the box without focus shows what the page keeps', () => {
    render(<Kept start={5} limit={(v) => Math.max(1, v ?? 1)} />);
    fireEvent.change(box(), { target: { value: '-3' } });
    expect(kept()).toBe(1);
    expect(box().value).toBe('1');
  });

  it('keeps the handlers it is given', () => {
    const on = { onFocus: vi.fn(), onBlur: vi.fn(), onInput: vi.fn(), onKeyDown: vi.fn() };
    render(<Kept start={5} {...on} />);
    const amount = typingIn(box());
    amount.typeOver('7');
    amount.leave();
    for (const handler of Object.values(on)) expect(handler).toHaveBeenCalledTimes(1);
  });
});

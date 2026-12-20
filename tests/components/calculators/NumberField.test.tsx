import { useState } from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { NumberField } from '@/components/calculators/NumberField';
import { typingIn } from '../../helpers/number-box-typing';

describe('NumberField', () => {
  it('renders a labeled input with the value', () => {
    render(<NumberField id="years" label="Years to retirement" value={20} onChange={() => {}} />);
    expect((screen.getByLabelText('Years to retirement') as HTMLInputElement).value).toBe('20');
  });

  it('emits null when cleared (blankable — no coercion to 0)', () => {
    const onChange = vi.fn();
    render(<NumberField id="years" label="Years to retirement" value={20} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Years to retirement'), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('emits a parsed number on input', () => {
    const onChange = vi.fn();
    render(<NumberField id="years" label="Years to retirement" value={20} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Years to retirement'), { target: { value: '12' } });
    expect(onChange).toHaveBeenCalledWith(12);
  });

  describe('min clamp-on-change', () => {
    it('clamps a sub-min value up to min (min=0, input=-5 → emits 0)', () => {
      const onChange = vi.fn();
      render(<NumberField id="amount" label="Amount" value={0} onChange={onChange} min={0} />);
      fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '-5' } });
      expect(onChange).toHaveBeenCalledWith(0);
    });

    it('passes through a value at the min unchanged (min=0, input=0 → emits 0)', () => {
      const onChange = vi.fn();
      render(<NumberField id="amount" label="Amount" value={5} onChange={onChange} min={0} />);
      fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '0' } });
      expect(onChange).toHaveBeenCalledWith(0);
    });

    it('passes through a value above the min unchanged (min=0, input=10 → emits 10)', () => {
      const onChange = vi.fn();
      render(<NumberField id="amount" label="Amount" value={5} onChange={onChange} min={0} />);
      fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '10' } });
      expect(onChange).toHaveBeenCalledWith(10);
    });

    it('clamps to min=1 when input=0', () => {
      const onChange = vi.fn();
      render(<NumberField id="qty" label="Quantity" value={1} onChange={onChange} min={1} />);
      fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '0' } });
      expect(onChange).toHaveBeenCalledWith(1);
    });

    it('empty string → null even when min is set', () => {
      const onChange = vi.fn();
      render(<NumberField id="amount" label="Amount" value={5} onChange={onChange} min={0} />);
      fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '' } });
      expect(onChange).toHaveBeenCalledWith(null);
    });

    it('no clamp when min is not provided (negative values pass through)', () => {
      const onChange = vi.fn();
      render(<NumberField id="delta" label="Delta" value={0} onChange={onChange} />);
      fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '-5' } });
      expect(onChange).toHaveBeenCalledWith(-5);
    });
  });

  it('edited renders the blaze dot + sr-only text (never color-only)', () => {
    render(<NumberField id="f" label="Field" value={1} onChange={() => {}} edited />);
    const dot = screen.getByTestId('field-edited-dot-f');
    expect(dot).toHaveAttribute('aria-hidden', 'true');
    expect(dot.className).toContain('bg-blaze');
    expect(screen.getByText('— edited')).toHaveClass('sr-only');
  });
  it('no dot when edited is omitted', () => {
    render(<NumberField id="g" label="Field" value={1} onChange={() => {}} />);
    expect(screen.queryByTestId('field-edited-dot-g')).not.toBeInTheDocument();
  });
});

describe('NumberField, one key at a time (v1.8.0 app-r18 N1, C053)', () => {
  let keep: (value: number | null) => void;
  function Page({ start, blankIs = null, onKept, ...box }: {
    start: number | null;
    blankIs?: number | null;
    onKept?: (value: number | null) => void;
    min?: number;
    step?: string;
  }) {
    const [kept, setKept] = useState(start);
    keep = setKept;
    return (
      <>
        <NumberField
          id="rate"
          label="Rate"
          value={kept}
          onChange={(v) => {
            setKept(v ?? blankIs);
            onKept?.(v ?? blankIs);
          }}
          {...box}
        />
        <output data-testid="kept">{JSON.stringify(kept)}</output>
      </>
    );
  }
  const box = () => screen.getByLabelText('Rate') as HTMLInputElement;
  const kept = () => JSON.parse(screen.getByTestId('kept').textContent!);

  it.each([
    ['2.05', ['2', '2.', '2.0', '2.05'], 2.05],
    ['0.05', ['0', '0.', '0.0', '0.05'], 0.05],
    ['32.50', ['3', '32', '32.', '32.5', '32.50'], 32.5],
    ['6000.50', ['6', '60', '600', '6000', '6000.', '6000.5', '6000.50'], 6000.5],
    ['-200', ['-', '-2', '-20', '-200'], -200],
    ['.5', ['.', '.5'], 0.5],
  ])('%s typed over a 6 is drawn as it is typed, and the page gets it', (text, drawn, number) => {
    render(<Page start={6} blankIs={0} />);
    const rate = typingIn(box());
    expect(rate.typeOver(text)).toEqual(drawn);
    expect(kept()).toBe(number);
    expect(rate.leave()).toBe(String(number));
    expect(box()).toHaveValue(number);
  });

  it('an engine that reports 3 for "3." ends the same: 3.25 typed is 3.25, and "3." left reads 3', () => {
    render(<Page start={6} blankIs={0} />);
    const rate = typingIn(box(), { dropsTrailingPoint: true });
    expect(rate.typeOver('3.25')).toEqual(['3', '3.', '3.2', '3.25']);
    expect(kept()).toBe(3.25);
    expect(rate.typeOver('3.')).toEqual(['3', '3.']);
    expect(kept()).toBe(3);
    expect(rate.leave()).toBe('3');
  });

  it('text that is not a number yet gives the page what an empty box gives it, and leaving shows what the page holds', () => {
    render(<Page start={6} />);
    const rate = typingIn(box());
    rate.typeOver('-');
    expect(kept()).toBeNull();
    expect(rate.leave()).toBe('');
    rate.typeOver('');
    rate.type('7');
    expect(rate.leave()).toBe('7');
  });

  it('a lowest number holds for what the page gets, not for the text: 65 typed over an age of 38 that may not be under 18', () => {
    const onKept = vi.fn();
    render(<Page start={38} min={18} step="1" onKept={onKept} />);
    const age = typingIn(box());
    expect(age.typeOver('65')).toEqual(['6', '65']);
    expect(onKept.mock.calls).toEqual([[18], [65]]);
    expect(age.leave()).toBe('65');
    age.typeOver('6');
    expect(age.drawn).toBe('6');
    expect(age.leave()).toBe('18');
  });

  it.each(['start', 'end'] as const)('a box that shows 0 takes 500 typed after a click at its %s as 500', (caret) => {
    render(<Page start={0} blankIs={0} />);
    const rate = typingIn(box());
    expect(rate.drawn).toBe('0');
    rate.click(caret).type('500');
    expect(rate.drawn).toBe('500');
    expect(kept()).toBe(500);
    expect(rate.leave()).toBe('500');
  });

  it('a 0 clicked and left alone reads 0 again, and the page hears nothing', () => {
    const onKept = vi.fn();
    render(<Page start={0} onKept={onKept} />);
    const rate = typingIn(box());
    expect(rate.click().leave()).toBe('0');
    expect(onKept).not.toHaveBeenCalled();
  });

  it('05 typed is 5 to the page and reads 5 when the box is left', () => {
    render(<Page start={6} blankIs={0} />);
    const rate = typingIn(box());
    rate.typeOver('05');
    expect(kept()).toBe(5);
    expect(rate.leave()).toBe('5');
  });

  it('a number that changes from elsewhere shows at once, in the box the focus went back to as well', () => {
    render(<Page start={7} />);
    const rate = typingIn(box());
    act(() => keep(6));
    expect(rate.drawn).toBe('6');
    rate.focus('end');
    act(() => keep(4));
    expect(rate.drawn).toBe('4');
    act(() => keep(0));
    expect(rate.drawn).toBe('0');
    rate.type('5');
    expect(rate.drawn).toBe('5');
    expect(kept()).toBe(5);
  });

  it('the arrows step as they did: the page gets each step and the box shows it', () => {
    const onKept = vi.fn();
    render(<Page start={6} step="0.1" min={0} onKept={onKept} />);
    const rate = typingIn(box());
    rate.focus('end');
    expect(rate.arrow('ArrowUp')).toBe('6.1');
    expect(rate.arrow('ArrowDown')).toBe('6');
    expect(onKept.mock.calls).toEqual([[6.1], [6]]);
    rate.typeOver('2.5');
    expect(rate.arrow('ArrowUp')).toBe('2.6');
    expect(kept()).toBe(2.6);
  });

  it('a pasted number is kept whole', () => {
    render(<Page start={6} />);
    const rate = typingIn(box());
    rate.focus('all').paste('1200.50');
    expect(rate.drawn).toBe('1200.50');
    expect(kept()).toBe(1200.5);
    expect(rate.leave()).toBe('1200.5');
  });

  it('Backspace takes back one character at a time', () => {
    render(<Page start={6} blankIs={0} />);
    const rate = typingIn(box());
    rate.typeOver('2.05');
    expect([rate.key('Backspace'), rate.key('Backspace'), rate.key('Backspace'), rate.key('Backspace')]).toEqual(['2.0', '2.', '2', '']);
    expect(kept()).toBe(0);
    expect(rate.leave()).toBe('0');
  });
});

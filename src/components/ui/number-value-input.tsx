import { useRef, useState } from 'react';
import { NumberInput } from '@/components/ui/number-input';
import { cn } from '@/lib/utils';

type Props = Omit<React.ComponentPropsWithoutRef<typeof NumberInput>, 'value' | 'defaultValue' | 'onChange'> & {
  value: number | null;
  onValueChange: (value: number | null) => void;
  format?: (value: number) => string;
};

function numberIn(text: string): number | null {
  const n = Number(text);
  return text === '' || !Number.isFinite(n) ? null : n;
}

export function NumberValueInput({
  value,
  onValueChange,
  format = String,
  className,
  onFocus,
  onKeyDown,
  onInput,
  onBlur,
  ...rest
}: Props) {
  const focused = useRef(false);
  const [typed, setTyped] = useState<string | null>(null);
  const held = value === null ? '' : format(value);

  const take = (box: HTMLInputElement, event: Event) => {
    const number = numberIn(box.value);
    if (number !== (typed === null ? value : numberIn(typed))) onValueChange(number);
    const stepped = event.type === 'input' && !(event instanceof InputEvent);
    setTyped(focused.current && !stepped ? box.value : null);
  };

  return (
    <NumberInput
      {...rest}
      className={cn('text-left', className)}
      value={typed ?? held}
      onFocus={(e) => {
        focused.current = true;
        onFocus?.(e);
      }}
      onKeyDown={(e) => {
        if (value === 0 && typed === null && /^[-.\d]$/.test(e.key)) e.currentTarget.select();
        onKeyDown?.(e);
      }}
      onInput={(e) => {
        take(e.currentTarget, e.nativeEvent);
        onInput?.(e);
      }}
      onChange={(e) => {
        if (e.nativeEvent.type !== 'input') take(e.currentTarget, e.nativeEvent);
      }}
      onBlur={(e) => {
        if (typed !== null) {
          e.currentTarget.value = '';
          e.currentTarget.value = held;
        }
        focused.current = false;
        setTyped(null);
        onBlur?.(e);
      }}
    />
  );
}

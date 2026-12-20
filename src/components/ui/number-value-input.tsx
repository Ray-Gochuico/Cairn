import { useState } from 'react';
import { Input } from '@/components/ui/input';

type Props = Omit<React.ComponentPropsWithoutRef<typeof Input>, 'type' | 'value' | 'defaultValue' | 'onChange'> & {
  value: number | null;
  onValueChange: (value: number | null) => void;
  format?: (value: number) => string;
};

function numberIn(text: string): number | null {
  const n = Number(text);
  return text === '' || !Number.isFinite(n) ? null : n;
}

export function NumberValueInput({ value, onValueChange, format = String, onKeyDown, onInput, onBlur, ...rest }: Props) {
  const [typed, setTyped] = useState<string | null>(null);
  const held = value === null ? '' : format(value);

  return (
    <Input
      {...rest}
      type="number"
      value={typed ?? held}
      onKeyDown={(e) => {
        if (typed === null && Number(held) === 0 && /^[-.\d]$/.test(e.key) && !e.metaKey && !e.ctrlKey) e.currentTarget.select();
        onKeyDown?.(e);
      }}
      onInput={(e) => {
        const box = e.currentTarget;
        setTyped(e.nativeEvent instanceof InputEvent && box === document.activeElement ? box.value : null);
        onInput?.(e);
      }}
      onChange={(e) => onValueChange(numberIn(e.currentTarget.value))}
      onBlur={(e) => {
        if (typed !== null) {
          e.currentTarget.value = '';
          e.currentTarget.value = held;
        }
        setTyped(null);
        onBlur?.(e);
      }}
    />
  );
}

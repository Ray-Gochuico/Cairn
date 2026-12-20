import { forwardRef, useLayoutEffect, useRef } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type Props = Omit<React.ComponentPropsWithoutRef<typeof Input>, 'type'>;

const NumberInput = forwardRef<HTMLInputElement, Props>(
  ({ className, onFocus, onKeyDown, onInput, onBlur, ...rest }, ref) => {
    const hiddenZero = useRef<{ box: HTMLInputElement; text: string } | null>(null);

    useLayoutEffect(() => {
      const hidden = hiddenZero.current;
      if (hidden === null || hidden.box.value === '') return;
      if (Number(hidden.box.value) === 0) hidden.box.value = '';
      else hiddenZero.current = null;
    });

    return (
      <Input
        {...rest}
        ref={ref}
        type="number"
        className={cn('text-right', className)}
        onFocus={(e) => {
          const box = e.currentTarget;
          if (box.value !== '' && Number(box.value) === 0) {
            hiddenZero.current = { box, text: box.value };
            box.value = '';
          }
          onFocus?.(e);
        }}
        onKeyDown={(e) => {
          if (hiddenZero.current !== null && (e.key === 'Backspace' || e.key === 'Delete')) {
            e.currentTarget.value = hiddenZero.current.text;
            e.currentTarget.select();
          }
          onKeyDown?.(e);
        }}
        onInput={(e) => {
          hiddenZero.current = null;
          onInput?.(e);
        }}
        onBlur={(e) => {
          if (hiddenZero.current !== null) {
            e.currentTarget.value = hiddenZero.current.text;
            hiddenZero.current = null;
          }
          onBlur?.(e);
        }}
      />
    );
  },
);
NumberInput.displayName = 'NumberInput';

export { NumberInput };

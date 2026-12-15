import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { Text, type TextProps } from 'recharts';

type TextElement = ReactElement<{ children?: ReactNode }>;
type DrawText = (props: TextProps, ref: null) => TextElement | null;

type CategoryAxisTickProps = TextProps & {
  payload?: { value?: unknown };
  index?: number;
  tickFormatter?: (value: unknown, index: number) => string;
};

export function CategoryAxisTick(props: CategoryAxisTickProps) {
  const value = props.payload?.value;
  const label = props.tickFormatter ? props.tickFormatter(value, props.index ?? 0) : String(value ?? '');
  const drawRechartsText = (Text as unknown as { render: DrawText }).render;
  const drawn = drawRechartsText({ ...props, children: label }, null);
  if (drawn === null) return null;
  const lines = Children.toArray(drawn.props.children).map((line, i) =>
    i > 0 && isValidElement<{ children?: ReactNode }>(line)
      ? cloneElement(line, undefined, '\u00A0', line.props.children)
      : line,
  );
  return cloneElement(drawn, undefined, lines);
}

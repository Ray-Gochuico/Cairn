import { useMemo } from 'react';
import { Text, useYAxisTicks, type TextProps } from 'recharts';
import { formatCompactCurrency } from '@/lib/format';
import { valueAxisLabels } from '@/lib/value-axis-labels';

type ValueAxisTickProps = TextProps & { payload?: { value?: unknown } };

function ValueAxisTick(props: ValueAxisTickProps) {
  const ticks = useYAxisTicks();
  const labels = useMemo(() => {
    const values = (ticks ?? []).map((tick) => Number(tick.value));
    const shown = valueAxisLabels(values);
    return new Map(values.map((value, i) => [value, shown[i]]));
  }, [ticks]);
  const value = Number(props.payload?.value);
  return <Text {...props}>{labels.get(value) ?? formatCompactCurrency(value)}</Text>;
}

export const VALUE_AXIS_TICK = <ValueAxisTick />;

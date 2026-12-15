import { describe, it, expect } from 'vitest';
import { valueAxisLabels } from '@/lib/value-axis-labels';
import { formatCompactCurrency } from '@/lib/format';

describe('valueAxisLabels (v1.8.0 app-r7 A3)', () => {
  it('marks from $1.80M to $1.88M get labels that tell them apart, one more digit', () => {
    expect(valueAxisLabels([1_800_000, 1_820_000, 1_840_000, 1_860_000, 1_880_000])).toEqual([
      '$1.80M', '$1.82M', '$1.84M', '$1.86M', '$1.88M',
    ]);
  });

  it('the five Total assets marks that all read $1.8M get the fewest digits that tell them apart', () => {
    const marks = [1_797_996, 1_803_996, 1_809_996, 1_815_996, 1_822_704];
    expect(marks.map(formatCompactCurrency)).toEqual(['$1.8M', '$1.8M', '$1.8M', '$1.8M', '$1.8M']);
    expect(valueAxisLabels(marks)).toEqual(['$1.798M', '$1.804M', '$1.810M', '$1.816M', '$1.823M']);
  });

  it('labels that already differ keep the look they have now', () => {
    expect(valueAxisLabels([0, 500_000, 1_000_000])).toEqual(['$0', '$500k', '$1M']);
    const marks = [-80_000, 220_000, 520_000, 820_000, 1_080_000];
    expect(valueAxisLabels(marks)).toEqual(marks.map(formatCompactCurrency));
    expect(valueAxisLabels([100, 200, 300])).toEqual(['$100', '$200', '$300']);
    expect(valueAxisLabels([1_000, 1_500, 2_000])).toEqual(['$1k', '$1.5k', '$2k']);
  });

  it('two labels that read the same amount ($1M and $1.0M) count as one label', () => {
    expect(valueAxisLabels([940_000, 960_000, 980_000, 1_000_000, 1_020_000])).toEqual([
      '$940k', '$960k', '$980k', '$1.00M', '$1.02M',
    ]);
  });

  it('small values', () => {
    expect(valueAxisLabels([1_000, 1_010, 1_020, 1_030])).toEqual(['$1.00k', '$1.01k', '$1.02k', '$1.03k']);
    expect(valueAxisLabels([0, 0.25, 0.5, 0.75, 1])).toEqual(['$0.0', '$0.3', '$0.5', '$0.8', '$1.0']);
    expect(valueAxisLabels([10, 10.2, 10.4])).toEqual(['$10.0', '$10.2', '$10.4']);
  });

  it('negative values keep the true minus before the dollar sign', () => {
    expect(valueAxisLabels([-1_820_000, -1_810_000, -1_800_000])).toEqual(['−$1.82M', '−$1.81M', '−$1.80M']);
    expect(valueAxisLabels([-20_000, -10_000, 0, 10_000])).toEqual(['−$20k', '−$10k', '$0', '$10k']);
    expect(valueAxisLabels([-0.4, 0.3])).toEqual(['−$0.4', '$0.3']);
  });

  it('one mark, the same mark twice, and no marks', () => {
    expect(valueAxisLabels([1_800_000])).toEqual(['$1.8M']);
    expect(valueAxisLabels([1_800_000, 1_800_000])).toEqual(['$1.8M', '$1.8M']);
    expect(valueAxisLabels([])).toEqual([]);
  });
});

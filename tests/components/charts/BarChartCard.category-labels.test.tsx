import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) =>
      React.cloneElement(children, { width: 700, height: 240 }),
  };
});

import BarChartCard from '@/components/charts/BarChartCard';

const realRect = HTMLElement.prototype.getBoundingClientRect;

function labelsOf(container: HTMLElement) {
  return [...container.querySelectorAll('.recharts-yAxis-tick-labels text')].map((text) => ({
    text: text.textContent ?? '',
    lines: [...text.querySelectorAll('tspan')].map((tspan) => ({
      text: tspan.textContent ?? '',
      dy: tspan.getAttribute('dy'),
      x: tspan.getAttribute('x'),
    })),
  }));
}

describe('BarChartCard — a category label drawn on two lines holds a space where it breaks (v1.8.0 app-r7 A8)', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.id !== 'recharts_measurement_span') return realRect.call(this);
      const width = (this.textContent ?? '').length * 10;
      return { x: 0, y: 0, top: 0, left: 0, width, height: 16, right: width, bottom: 16, toJSON: () => ({}) } as DOMRect;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('the vertical chart draws "WESTLINE AUTO" over "FINANCE" as before, and its text reads "WESTLINE AUTO FINANCE"', () => {
    const { container } = render(
      <BarChartCard
        title="Top merchants"
        data={[
          { merchant: 'HARBOR MORTGAGE', total: 14_000 },
          { merchant: 'WESTLINE AUTO FINANCE', total: 4_200 },
        ]}
        xKey="merchant"
        series={[{ dataKey: 'total', label: 'Spent' }]}
        layout="vertical"
      />,
    );
    const [harbor, westline] = labelsOf(container);
    expect(harbor.lines.map((l) => l.text)).toEqual(['HARBOR MORTGAGE']);
    expect(harbor.text).toBe('HARBOR MORTGAGE');
    expect(westline.lines.map((l) => l.text.trim())).toEqual(['WESTLINE AUTO', 'FINANCE']);
    expect(parseFloat(westline.lines[0].dy ?? '')).toBeCloseTo(-0.145, 6);
    expect(westline.lines[1].dy).toBe('1em');
    expect(westline.lines[0].x).toBe(westline.lines[1].x);
    expect(westline.text).toMatch(/^WESTLINE AUTO\sFINANCE$/);
  });
});

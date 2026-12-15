import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CategoryDonut } from '@/components/spending/CategoryDonut';

const SIZE_WARNING = 'of chart should be greater than 0';

describe('CategoryDonut — no chart-size warning when it loads (v1.8.0 app-r8 B6)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('knows its own height from the first render, so recharts never warns that the chart is -1 by -1', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <CategoryDonut
        slices={[
          { name: 'Groceries', value: 300, color: '#111111' },
          { name: 'Transit', value: 100, color: '#222222' },
        ]}
        total={400}
      />,
    );
    const sizeWarnings = warn.mock.calls.map((args) => String(args[0])).filter((text) => text.includes(SIZE_WARNING));
    expect(sizeWarnings).toEqual([]);
  });

  it('the chart box keeps the donut height it is given', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<CategoryDonut slices={[{ name: 'Groceries', value: 300, color: '#111111' }]} total={300} height={220} />);
    const img = screen.getByRole('img');
    const box = img.querySelector('.recharts-responsive-container') as HTMLElement;
    expect(img.parentElement).toHaveStyle({ height: '220px' });
    expect(box.style.width).toBe('100%');
    expect(['100%', '220px']).toContain(box.style.height);
  });
});

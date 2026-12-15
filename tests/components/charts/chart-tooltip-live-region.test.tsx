import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) =>
      React.cloneElement(children, { width: 400, height: 260 }),
  };
});

import DonutChartCard from '@/components/charts/DonutChartCard';
import { CategoryDonut } from '@/components/spending/CategoryDonut';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

const liveRegionsIn = (el: HTMLElement) => [...el.querySelectorAll('[aria-live], [role="status"], [role="alert"]')];

describe('a chart drawn inside a role="img" holds no live region (v1.8.0 app-r8 B7)', () => {
  it('the donut card (Asset allocation, Per-company exposure, Sector exposure) draws its tooltip box with no live region inside its role="img"', async () => {
    render(
      <DonutChartCard
        title="Asset allocation"
        data={[
          { name: 'US Large Cap', value: 60 },
          { name: 'US Bonds', value: 40 },
        ]}
      />,
    );
    const img = screen.getByRole('img', { name: /^Asset allocation: US Large Cap 60\.0%, US Bonds 40\.0%$/ });
    await waitFor(() => expect(img.querySelector('.recharts-default-tooltip')).not.toBeNull());
    expect(liveRegionsIn(img)).toEqual([]);
  });

  it('the Spending category donut draws its tooltip box with no live region inside its role="img"', async () => {
    render(
      <CategoryDonut
        slices={[
          { name: 'Groceries', value: 300, color: '#111111' },
          { name: 'Transit', value: 100, color: '#222222' },
        ]}
        total={400}
      />,
    );
    const img = screen.getByRole('img', { name: 'Spending by category: Groceries 75.0%, Transit 25.0%' });
    await waitFor(() => expect(img.querySelector('.recharts-default-tooltip')).not.toBeNull());
    expect(liveRegionsIn(img)).toEqual([]);
  });

  it('with a modal dialog open over the page, the donut card is hidden behind it, and it comes back with the same name when the dialog closes', async () => {
    const page = (open: boolean) => (
      <>
        <main>
          <DonutChartCard
            title="Per-company exposure"
            data={[
              { name: 'AAPL', value: 70 },
              { name: 'MSFT', value: 30 },
            ]}
          />
        </main>
        <Dialog open={open}>
          <DialogContent>
            <DialogTitle>Update Joint Checking balance</DialogTitle>
            <DialogDescription>Enter today's balance to record a new manual snapshot for this account.</DialogDescription>
          </DialogContent>
        </Dialog>
      </>
    );
    const { rerender } = render(page(false));
    const name = 'Per-company exposure: AAPL 70.0%, MSFT 30.0%';
    const img = screen.getByRole('img', { name });
    await waitFor(() => expect(img.querySelector('.recharts-default-tooltip')).not.toBeNull());
    rerender(page(true));
    await screen.findByRole('dialog', { name: 'Update Joint Checking balance' });
    expect(img.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole('img', { name })).toBeNull();
    rerender(page(false));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('img', { name })).toBe(img);
  });
});

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import HoldingForm, { type HoldingFormValues } from '@/components/forms/HoldingForm';
import { AssetClassTargetsForm } from '@/components/investments/AssetClassTargetsForm';
import { AssetClass } from '@/types/enums';
import type { AssetClassTarget } from '@/types/schema';

const box = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;

function holding(targetAllocationPct: number | null) {
  const onSave = vi.fn(async (_next: HoldingFormValues) => {});
  render(
    <HoldingForm
      initial={{ accountId: 1, ticker: 'VTI', shareCount: 10, targetAllocationPct, costBasis: null }}
      onSave={onSave}
      saveLabel="Save"
    />,
  );
  return onSave;
}

function classTargets(initial: AssetClassTarget[]) {
  const onSave = vi.fn(async (_targets: AssetClassTarget[]) => {});
  render(
    <MemoryRouter>
      <AssetClassTargetsForm
        heldClasses={[AssetClass.US_TOTAL_MARKET, AssetClass.INTL_DEVELOPED, AssetClass.US_BONDS]}
        initial={initial}
        onSave={onSave}
      />
    </MemoryRouter>,
  );
  return onSave;
}

const MIX: AssetClassTarget[] = [
  { assetClass: AssetClass.US_TOTAL_MARKET, targetPct: 0.57 },
  { assetClass: AssetClass.INTL_DEVELOPED, targetPct: 0.29 },
  { assetClass: AssetClass.US_BONDS, targetPct: 0.14 },
];

describe('a saved target reads as the percent it is (v1.8.0 app-r18 N4, C129)', () => {
  it.each([[0.29, '29'], [0.57, '57'], [0.14, '14'], [0.07, '7'], [0.125, '12.5']])(
    'a holding saved with a target of %s reads %s',
    (fraction, shown) => {
      holding(fraction);
      expect(box('target allocation (%)').value).toBe(shown);
    },
  );

  it('a holding saved at 29% and saved again with only its shares changed keeps 0.29', async () => {
    const user = userEvent.setup();
    const onSave = holding(0.29);
    await user.clear(box('shares'));
    await user.type(box('shares'), '12');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ shareCount: 12, targetAllocationPct: 0.29 });
  });

  it('a saved 57/29/14 class mix reads 57, 29 and 14, totals 100% and the total is green', () => {
    classTargets(MIX);
    expect(['US Total Market target', 'Intl Developed target', 'US Bonds target'].map((name) => box(name).value))
      .toEqual(['57', '29', '14']);
    const total = screen.getByTestId('class-targets-sum');
    expect(total).toHaveTextContent('100%');
    expect(total).toHaveClass('text-success-foreground');
  });

  it('Save with nothing typed sends the mix exactly as it is saved', async () => {
    const onSave = classTargets(MIX);
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual(MIX);
  });

  it('Save with nothing typed keeps a saved target that carries float noise exactly as it is saved', async () => {
    const noisy = [
      { assetClass: AssetClass.US_TOTAL_MARKET, targetPct: 0.28600000000000003 },
      { assetClass: AssetClass.US_BONDS, targetPct: 0.714 },
    ];
    const onSave = classTargets(noisy);
    expect(box('US Total Market target').value).toBe('28.6');
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual(noisy);
  });

  it('a mix typed as 57, 29 and 14 is saved as 0.57, 0.29 and 0.14', async () => {
    const onSave = classTargets([]);
    fireEvent.change(box('US Total Market target'), { target: { value: '57' } });
    fireEvent.change(box('Intl Developed target'), { target: { value: '29' } });
    fireEvent.change(box('US Bonds target'), { target: { value: '14' } });
    expect(screen.getByTestId('class-targets-sum')).toHaveClass('text-success-foreground');
    fireEvent.click(screen.getByRole('button', { name: 'Save targets' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toEqual(MIX);
  });
});

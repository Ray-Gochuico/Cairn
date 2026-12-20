import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AdvancedSection } from '@/components/settings/AdvancedSection';
import { useHouseholdStore } from '@/stores/household-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useCategoriesStore } from '@/stores/categories-store';
import { CompoundingFrequency, FiPillsPosition, ProjectionDetailLevel, RefreshCadence } from '@/types/enums';
import type { AppSettings } from '@/types/schema';
import { makeHousehold } from '../../factories';

const RATES = {
  inflation: /default inflation rate/i,
  returnRate: /default investment return rate/i,
  cashApy: /default cash apy/i,
  drawdown: /default effective tax rate on retirement withdrawals/i,
};

function settingsWith(patch: Partial<AppSettings>): AppSettings {
  return {
    id: 1, sidebarLayout: null, notificationsEnabled: true, notificationDay: 1, refreshCadence: RefreshCadence.EVERY_LAUNCH,
    lastRefreshAt: null, statementsFolderPath: null, defaultInflation: null, defaultReturnRate: null,
    defaultFiPillsPosition: FiPillsPosition.ABOVE, defaultProjectionDetailLevel: ProjectionDetailLevel.TAX_BUCKET,
    defaultCashApy: null, defaultCompoundingFrequency: CompoundingFrequency.MONTHLY, defaultDrawdownTaxRate: null,
    propertyUtilitiesCategoryIds: null, vehicleGasCategoryIds: null,
    ...patch,
  };
}

let saved: Partial<AppSettings>[];

function savedAs(patch: Partial<AppSettings>) {
  saved = [];
  useSettingsStore.setState({
    settings: settingsWith(patch), isLoading: false, error: null, load: async () => {},
    update: vi.fn(async (next: Partial<AppSettings>) => {
      saved.push(next);
      useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings!, ...next } });
    }),
  } as never);
  render(<MemoryRouter><AdvancedSection /></MemoryRouter>);
  fireEvent.click(screen.getByText('Advanced'));
}

const shown = (label: RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;

async function save() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
  });
}

const rates = (s: Partial<AppSettings>) => [s.defaultInflation, s.defaultReturnRate, s.defaultCashApy, s.defaultDrawdownTaxRate];

beforeEach(() => {
  useHouseholdStore.setState({
    household: makeHousehold(), isLoading: false, error: null, load: async () => {}, update: vi.fn().mockResolvedValue(undefined),
  } as never);
  useCategoriesStore.setState({ categories: [], isLoading: false, error: null, load: async () => {} } as never);
});

describe('Settings, Advanced: a saved rate is shown and kept as it is (v1.8.0 app-r18 N3, C050)', () => {
  it('shows each saved rate as it is: 2.75, 6.85, 4.35 and 22.25', () => {
    savedAs({ defaultInflation: 0.0275, defaultReturnRate: 0.0685, defaultCashApy: 0.0435, defaultDrawdownTaxRate: 0.2225 });
    expect([shown(RATES.inflation), shown(RATES.returnRate), shown(RATES.cashApy), shown(RATES.drawdown)])
      .toEqual(['2.75', '6.85', '4.35', '22.25']);
  });

  it('a Save that touches no rate sends every rate exactly as it is saved, an already rounded one included', async () => {
    savedAs({ defaultInflation: 0.0275, defaultReturnRate: 0.044000000000000004, defaultCashApy: 0.0435, defaultDrawdownTaxRate: 0.223 });
    fireEvent.change(screen.getByLabelText(/default compounding frequency/i), { target: { value: CompoundingFrequency.DAILY } });
    await save();
    expect(saved).toHaveLength(1);
    expect(rates(saved[0])).toEqual([0.0275, 0.044000000000000004, 0.0435, 0.223]);
    expect(saved[0].defaultCompoundingFrequency).toBe(CompoundingFrequency.DAILY);
    expect([shown(RATES.inflation), shown(RATES.returnRate), shown(RATES.cashApy), shown(RATES.drawdown)])
      .toEqual(['2.75', '4.4', '4.35', '22.3']);
  });

  it('a second Save, after the first wrote the rates back, still sends them as they are', async () => {
    savedAs({ defaultInflation: 0.0275, defaultReturnRate: 0.0685, defaultCashApy: 0.0435, defaultDrawdownTaxRate: 0.2225 });
    await save();
    await save();
    expect(saved.map(rates)).toEqual([[0.0275, 0.0685, 0.0435, 0.2225], [0.0275, 0.0685, 0.0435, 0.2225]]);
  });

  it('a rate typed is saved as that percent over 100, and shown again as typed', async () => {
    savedAs({ defaultInflation: 0.03, defaultReturnRate: 0.07, defaultCashApy: 0.045, defaultDrawdownTaxRate: 0.22 });
    fireEvent.change(screen.getByLabelText(RATES.returnRate), { target: { value: '6.85' } });
    fireEvent.change(screen.getByLabelText(RATES.cashApy), { target: { value: '4.125' } });
    await save();
    expect(rates(saved[0])).toEqual([0.03, 0.0685, 0.04125, 0.22]);
    expect([shown(RATES.returnRate), shown(RATES.cashApy)]).toEqual(['6.85', '4.125']);
  });

  it('a rate typed again as the same number it shows keeps the number saved', async () => {
    savedAs({ defaultInflation: 0.027999999999999997, defaultReturnRate: null, defaultCashApy: null, defaultDrawdownTaxRate: null });
    expect(shown(RATES.inflation)).toBe('2.8');
    fireEvent.change(screen.getByLabelText(RATES.inflation), { target: { value: '2.80' } });
    fireEvent.change(screen.getByLabelText(RATES.inflation), { target: { value: '2.8' } });
    await save();
    expect(rates(saved[0])).toEqual([0.027999999999999997, null, null, null]);
  });
});

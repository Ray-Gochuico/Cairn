import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { useLoansStore } from '@/stores/loans-store';
import { useAssetValueSnapshotsStore } from '@/stores/asset-value-snapshots-store';
import { AccountType, SnapshotSource } from '@/types/enums';
import type { Account, AccountSnapshot } from '@/types/schema';

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) =>
      React.cloneElement(children, { width: 900, height: 220 }),
  };
});

import AssetValueChart from '@/components/charts/AssetValueChart';

function mkAccount(id: number, name: string): Account {
  return {
    id, householdId: 1, ownerPersonId: null, beneficiaryDependentId: null, name,
    institution: null, type: AccountType.ACCOUNT_BROKERAGE, cryptoWalletAddress: null,
    autoFetchEnabled: false, excludedFromNetWorth: false, allowMargin: false,
    stateOfPlan: null, accentColor: null, hasEmployerMatch: null, employerMatchPct: null,
    employerMatchLimitPct: null, allowsMegaBackdoorRollover: null, hasHighFees: null,
    apyRate: null,
  };
}

function seed(values: Array<[string, number]>) {
  useAccountsStore.setState({ accounts: [mkAccount(1, 'Brokerage')], isLoading: false, error: null, load: async () => {} } as never);
  useSnapshotsStore.setState({
    snapshots: values.map(([date, value], i): AccountSnapshot => ({ id: i + 1, accountId: 1, snapshotDate: date, totalValue: value, source: SnapshotSource.MANUAL })),
    isLoading: false, error: null, load: async () => {},
  } as never);
  usePropertiesStore.setState({ properties: [], isLoading: false, error: null, load: async () => {} } as never);
  useVehiclesStore.setState({ vehicles: [], isLoading: false, error: null, load: async () => {} } as never);
  useLoansStore.setState({ loans: [], isLoading: false, error: null, load: async () => {} } as never);
  useAssetValueSnapshotsStore.setState({ assetValueSnapshots: [], isLoading: false, error: null, load: async () => {} } as never);
}

function valueAxisLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('.recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value')).map((t) => t.textContent ?? '');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T12:00:00Z') });
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('AssetValueChart value axis against real recharts (v1.8.0 app-r7 A3)', () => {
  it('a year that moves from $1.7997M to $1.821M draws no two marks with one label', () => {
    seed([['2025-12-15', 1_799_700], ['2026-06-15', 1_810_000], ['2026-12-10', 1_821_000]]);
    const { container } = render(<MemoryRouter><AssetValueChart surface="dashboard" /></MemoryRouter>);
    const labels = valueAxisLabels(container);
    expect(labels.length).toBeGreaterThanOrEqual(3);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('marks whose labels already differ keep the labels they have now', () => {
    seed([['2025-12-15', 0], ['2026-06-15', 500_000], ['2026-12-10', 1_000_000]]);
    const { container } = render(<MemoryRouter><AssetValueChart surface="dashboard" /></MemoryRouter>);
    expect(valueAxisLabels(container)).toEqual(['−$80k', '$220k', '$520k', '$820k', '$1.1M']);
  });
});

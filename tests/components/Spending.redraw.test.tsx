import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('@/pdf/extract', () => ({
  extractTextItems: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/pdf/parse-statement', () => ({
  parseStatement: vi.fn().mockReturnValue({ issuer: 'GENERIC', transactions: [] }),
}));
vi.mock('@/lib/statements-archive', () => ({
  archiveStatementPdf: vi.fn().mockResolvedValue(null),
  resolveArchivePath: vi.fn(),
}));
vi.mock('recharts', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const React = await import('react');
  return {
    ...real,
    ResponsiveContainer: ({ children, height }: { children: React.ReactElement; height?: number }) =>
      React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
        width: 1000,
        height: typeof height === 'number' ? height : 240,
      }),
  };
});

const made = vi.hoisted(
  () => [] as Array<{ result: { outflowByCategory: Array<{ categoryId: number | null }> }; orderWhenMade: Array<number | null> }>,
);
vi.mock('@/lib/cashflow', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/cashflow')>();
  return {
    ...real,
    cashflowWindow: (...args: Parameters<typeof real.cashflowWindow>) => {
      const result = real.cashflowWindow(...args);
      made.push({ result, orderWhenMade: result.outflowByCategory.map((r) => r.categoryId) });
      return result;
    },
  };
});

import { render, screen, waitFor, fireEvent, act, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { TransactionsRepo } from '@/domain/transactions';
import { useTransactionsStore } from '@/stores/transactions-store';
import { useCategoriesStore } from '@/stores/categories-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useHouseholdStore } from '@/stores/household-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useHousingPaymentsStore } from '@/stores/housing-payments-store';
import { useVehicleLeasesStore } from '@/stores/vehicle-leases-store';
import Spending from '@/pages/Spending';
import type { Transaction } from '@/types/schema';

const FOOD = 32;
const GROCERIES = 33;
const SHOPPING = 37;

function txn(date: string, merchant: string, amount: number, categoryId: number): Omit<Transaction, 'id'> {
  return {
    householdId: 1, date, merchant, merchantRaw: null, amount, categoryId, sourceAccountId: null,
    propertyId: null, vehicleId: null, personId: null, sourcePdfFilename: null, reimbursable: false,
    reimbursedAt: null, reimbursedAmount: null, isRecurring: false, notes: null,
  };
}

const HISTORY: Omit<Transaction, 'id'>[] = [
  txn('2026-11-13', 'Corner Market', 5, GROCERIES),
  txn('2026-11-10', 'Outlet Store', 200, SHOPPING),
  txn('2026-11-05', 'Noodle Bar', 50, FOOD),
  ...['2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].flatMap((month, i) => [
    txn(`${month}-12`, 'Corner Market', 20 + i, GROCERIES),
    txn(`${month}-15`, 'Outlet Store', 30 + i, SHOPPING),
    txn(`${month}-18`, 'Noodle Bar', 40 + i, FOOD),
  ]),
];

const realTransactionsLoad = useTransactionsStore.getState().load;

function barsIn(node: Node): number {
  if (!(node instanceof Element)) return 0;
  return (node.matches('.recharts-bar-rectangle') ? 1 : 0) + node.querySelectorAll('.recharts-bar-rectangle').length;
}

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe('Spending: a render that changes no figure draws no bar again (C087)', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    made.length = 0;
    const realRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('recharts-legend-wrapper')
        ? ({ x: 0, y: 0, top: 0, left: 0, right: 900, bottom: 24, width: 900, height: 24, toJSON: () => ({}) } as DOMRect)
        : realRect.call(this);
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-14T12:00:00'));
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, await loadAllMigrations());
    setDatabase(db);
    await new TransactionsRepo(db).createMany(HISTORY);
    useTransactionsStore.setState({ transactions: [], isLoading: false, error: null, load: realTransactionsLoad });
    useCategoriesStore.setState({ categories: [], isLoading: false, error: null });
    usePersonsStore.setState({ persons: [], isLoading: false, error: null });
    useAccountsStore.setState({ accounts: [], isLoading: false, error: null });
    useHouseholdStore.setState({ household: null, isLoading: false, error: null });
    useSettingsStore.setState({ settings: null, isLoading: false, error: null });
    useHousingPaymentsStore.setState({ housingPayments: [], isLoading: false, error: null });
    useVehicleLeasesStore.setState({ vehicleLeases: [], isLoading: false, error: null });
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
    await db.close();
  });

  it('opening the Edit dialog and closing it again makes no new bar on either chart', { timeout: 60_000 }, async () => {
    const { container } = render(
      <MemoryRouter>
        <Spending />
      </MemoryRouter>,
    );
    const edits = await screen.findAllByRole('button', { name: /^Edit / }, { timeout: 30_000 });
    await settle();
    const before = container.querySelectorAll('.recharts-bar-rectangle').length;
    expect(before).toBe(6 * 3 + 3);

    let barsMade = 0;
    const observer = new MutationObserver((records) => {
      for (const r of records) r.addedNodes.forEach((n) => { barsMade += barsIn(n); });
    });
    observer.observe(container, { childList: true, subtree: true });
    const count = () => {
      for (const r of observer.takeRecords()) r.addedNodes.forEach((n) => { barsMade += barsIn(n); });
      return barsMade;
    };

    fireEvent.click(edits[0]);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    await settle();
    expect(count()).toBe(0);

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(count()).toBe(0);
    observer.disconnect();
    expect(container.querySelectorAll('.recharts-bar-rectangle').length).toBe(before);
  });

  it('the money-out list shows biggest first and leaves the cashflow result in its own order', { timeout: 60_000 }, async () => {
    render(
      <MemoryRouter>
        <Spending />
      </MemoryRouter>,
    );
    const heading = await screen.findByRole('heading', { name: 'Money in vs out (last 30 days)' }, { timeout: 30_000 });
    await settle();
    const rows = within(heading.closest('section') as HTMLElement).getAllByRole('listitem');
    expect(rows.map((li) => li.firstElementChild?.textContent)).toEqual(['Shopping', 'Food & Drink', 'Groceries']);
    expect(made.length).toBeGreaterThan(0);
    for (const { result, orderWhenMade } of made) {
      expect(result.outflowByCategory.map((r) => r.categoryId)).toEqual(orderWhenMade);
    }
    expect(made.at(-1)!.orderWhenMade).toEqual([GROCERIES, SHOPPING, FOOD]);
  });
});

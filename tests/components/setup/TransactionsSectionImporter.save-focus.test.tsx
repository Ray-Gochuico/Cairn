import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ archives: [] as Array<() => void> }));

vi.mock('@/pdf/extract', () => ({
  extractTextItems: vi.fn(async (bytes: Uint8Array) => [{ str: String(bytes[0]) }]),
}));
vi.mock('@/pdf/parse-statement', () => ({
  parseStatement: vi.fn((items: Array<{ str: string }>) => ({
    issuer: 'CHASE',
    transactions:
      items[0]?.str === '1'
        ? [{ date: '2026-03-01', merchantRaw: 'ALPHA MART', merchant: 'ALPHA MART', amount: 12.5 }]
        : [{ date: '2026-03-02', merchantRaw: 'BRAVO CAFE', merchant: 'BRAVO CAFE', amount: 7.25 }],
  })),
}));
vi.mock('@/lib/statements-archive', () => ({
  archiveStatementPdf: vi.fn(
    () => new Promise<string | null>((resolve) => { h.archives.push(() => resolve(null)); }),
  ),
  resolveArchivePath: vi.fn(),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { useCategoriesStore } from '@/stores/categories-store';
import { useMerchantOverridesStore } from '@/stores/merchant-overrides-store';
import { useTransactionsStore } from '@/stores/transactions-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSettingsStore } from '@/stores/settings-store';
import TransactionsSectionImporter from '@/components/setup/TransactionsSectionImporter';

const DROP_ZONE = 'Import transactions: drop PDFs or CSVs here, or browse';
const REVIEW_OPENS = { timeout: 5000 };
let db: SqliteAdapter;

beforeEach(async () => {
  h.archives.length = 0;
  db = new SqliteAdapter(':memory:');
  await runMigrations(db, await loadAllMigrations());
  setDatabase(db);
  useCategoriesStore.setState({ categories: [], isLoading: false, error: null });
  useMerchantOverridesStore.setState({ overrides: [], isLoading: false, error: null });
  useTransactionsStore.setState({ transactions: [], isLoading: false, error: null });
  usePropertiesStore.setState({ properties: [], isLoading: false, error: null });
  useVehiclesStore.setState({ vehicles: [], isLoading: false, error: null });
  usePersonsStore.setState({ persons: [], isLoading: false, error: null });
  useAccountsStore.setState({ accounts: [], isLoading: false, error: null });
  useSettingsStore.setState({
    settings: { statementsFolderPath: '/Users/x/Statements' } as never,
    isLoading: false,
    error: null,
  });
});

afterEach(async () => {
  await db.close();
});

async function queuePdfs(firstBytes: number[]) {
  await useCategoriesStore.getState().load();
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <TransactionsSectionImporter />
    </MemoryRouter>,
  );
  const files = firstBytes.map(
    (b) => new File([new Uint8Array([b])], `${b}.pdf`, { type: 'application/pdf' }),
  );
  const input = screen.getByLabelText(/transactions pdf or csv/i) as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  fireEvent.change(input);
  expect(await screen.findByDisplayValue('ALPHA MART', {}, REVIEW_OPENS)).toBeInTheDocument();
  return { user };
}

async function stored(): Promise<string[]> {
  await useTransactionsStore.getState().load();
  return useTransactionsStore.getState().transactions.map((t) => t.merchant).sort();
}

async function settle() {
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
}

type User = ReturnType<typeof userEvent.setup>;
const closeWith = {
  cancel: (user: User) => user.click(screen.getByRole('button', { name: 'Cancel' })),
  x: (user: User) => user.click(screen.getByRole('button', { name: 'Close' })),
  escape: (user: User) => user.keyboard('{Escape}'),
};

describe('PDF review: where focus is while a statement saves and after (v1.8.0 app-r11 E3)', () => {
  it('while a.pdf saves, Save keeps focus as a tab stop a keyboard user can come back to, and neither Enter on it nor Escape saves twice or closes the review', async () => {
    const { user } = await queuePdfs([1, 2]);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.archives).toHaveLength(1));
    const saving = screen.getByRole('button', { name: 'Saving…' });
    expect(saving).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(saving).toHaveFocus();
    expect(saving).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Enter}');
    await user.keyboard('{Escape}');
    await settle();
    expect(screen.getByDisplayValue('ALPHA MART')).toBeInTheDocument();
    expect(saving).toHaveFocus();
    expect(h.archives).toHaveLength(1);
    await act(async () => { h.archives[0](); });
    expect(await screen.findByDisplayValue('BRAVO CAFE', {}, REVIEW_OPENS)).toBeInTheDocument();
    await settle();
    expect(screen.getByRole('dialog', { name: 'Review transactions' })).toContainElement(
      document.activeElement as HTMLElement,
    );
    expect(h.archives).toHaveLength(1);
    expect(await stored()).toEqual(['ALPHA MART']);
  });

  it('once the last statement is saved and its review closes, focus goes back to the drop zone that opened it', async () => {
    const { user } = await queuePdfs([1]);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.archives).toHaveLength(1));
    await act(async () => { h.archives[0](); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: DROP_ZONE })).toHaveFocus());
    expect(await stored()).toEqual(['ALPHA MART']);
  });

  it('a review closed with Cancel, with nothing saved, sends focus back to the drop zone, as a save does', async () => {
    const { user } = await queuePdfs([1]);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(screen.getByRole('button', { name: DROP_ZONE })).toHaveFocus();
    expect(await stored()).toEqual([]);
  });

  it.each([
    ['the X', closeWith.x],
    ['Escape', closeWith.escape],
  ])('a review closed with %s, with nothing saved, sends focus back to the drop zone', async (_how, close) => {
    const { user } = await queuePdfs([1]);
    await close(user);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(screen.getByRole('button', { name: DROP_ZONE })).toHaveFocus();
    expect(await stored()).toEqual([]);
  });

  it.each([
    ['Cancel', closeWith.cancel],
    ['the X', closeWith.x],
    ['Escape', closeWith.escape],
  ])('closed with %s, the first of two reviews hands focus to the next review, and the last sends it back to the drop zone', async (_how, close) => {
    const { user } = await queuePdfs([1, 2]);
    await close(user);
    expect(await screen.findByDisplayValue('BRAVO CAFE', {}, REVIEW_OPENS)).toBeInTheDocument();
    await settle();
    expect(screen.getByRole('dialog', { name: 'Review transactions' })).toContainElement(
      document.activeElement as HTMLElement,
    );
    await close(user);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(screen.getByRole('button', { name: DROP_ZONE })).toHaveFocus();
    expect(await stored()).toEqual([]);
  });

  it('a review closed with "Discard entries" after a row was unticked sends focus back to the drop zone', async () => {
    const { user } = await queuePdfs([1]);
    await user.click(screen.getByRole('checkbox', { name: 'Include ALPHA MART' }));
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Discard entries' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(screen.getByRole('button', { name: DROP_ZONE })).toHaveFocus();
    expect(await stored()).toEqual([]);
  });
});

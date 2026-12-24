import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { Suspense, useEffect, type ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom';
import PageShell from '@/components/layout/PageShell';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { runMigrations, loadAllMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { useSettingsStore } from '@/stores/settings-store';
import { useAccountsStore } from '@/stores/accounts-store';
import { useSnapshotsStore } from '@/stores/snapshots-store';
import { usePersonsStore } from '@/stores/persons-store';

vi.mock('@/components/layout/TourOverlay', () => ({ default: () => null, TourOverlay: () => null }));

const mounts: Record<string, number> = {};

function Crash({ name }: { name: string }): never {
  throw new Error(`${name} failed to draw`);
}

function Page({ name }: { name: string }) {
  useEffect(() => {
    mounts[name] = (mounts[name] ?? 0) + 1;
  }, [name]);
  return <div>{name} page</div>;
}

function TabsLayout() {
  useEffect(() => {
    mounts.tabs = (mounts.tabs ?? 0) + 1;
  }, []);
  return (
    <div>
      <Link to="/inputs/household">household tab</Link>
      <Link to="/inputs/persons">persons tab</Link>
      <Outlet />
    </div>
  );
}

const lazyLike = (node: ReactNode) => <Suspense fallback={<div>loading</div>}>{node}</Suspense>;

function renderAt(initialPath: string) {
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: <PageShell />,
        children: [
          { index: true, element: lazyLike(<Page name="dashboard" />) },
          { path: 'net-worth', element: lazyLike(<Page name="net worth" />) },
          { path: 'loans', element: lazyLike(<Crash name="loans" />) },
          { path: 'calculators', element: lazyLike(<Crash name="calculators" />) },
          {
            path: 'inputs',
            element: lazyLike(<TabsLayout />),
            children: [
              { path: 'household', element: <Page name="household" /> },
              { path: 'persons', element: <Page name="persons" /> },
            ],
          },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe('PageShell: a page that fails does not hold the other pages (C085)', () => {
  let db: SqliteAdapter;

  beforeEach(async () => {
    db = new SqliteAdapter(':memory:');
    await runMigrations(db, await loadAllMigrations());
    setDatabase(db);
    useSettingsStore.setState({ settings: null, isLoading: false, error: null });
    useAccountsStore.setState({ accounts: [], isLoading: false, error: null, load: async () => {} } as never);
    useSnapshotsStore.setState({ snapshots: [], isLoading: false, error: null, load: async () => {} } as never);
    usePersonsStore.setState({ persons: [], isLoading: false, error: null });
    for (const key of Object.keys(mounts)) delete mounts[key];
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    await db.close();
  });

  it('after Loans fails, picking Dashboard in the sidebar opens the Dashboard', async () => {
    const user = userEvent.setup();
    const router = renderAt('/loans');
    expect(screen.getByRole('alert')).toHaveTextContent('loans failed to draw');

    await user.click(screen.getByRole('link', { name: 'Dashboard' }));

    expect(router.state.location.pathname).toBe('/');
    expect(screen.getByText('dashboard page')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a page that fails too shows its own card, and each later move opens its page', async () => {
    const user = userEvent.setup();
    renderAt('/loans');
    expect(screen.getByRole('alert')).toHaveTextContent('loans failed to draw');

    await user.click(screen.getByRole('link', { name: 'Calculators' }));
    expect(screen.getByRole('alert')).toHaveTextContent('calculators failed to draw');
    expect(screen.getByRole('alert')).not.toHaveTextContent('loans failed to draw');

    await user.click(screen.getByRole('link', { name: 'Net Worth' }));
    expect(screen.getByText('net worth page')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();

    await user.click(screen.getByRole('link', { name: 'Loans' }));
    expect(screen.getByRole('alert')).toHaveTextContent('loans failed to draw');
  });

  it('nothing is mounted again on a move when nothing has failed', async () => {
    const user = userEvent.setup();
    renderAt('/inputs/household');
    expect(screen.getByText('household page')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'persons tab' }));
    expect(screen.getByText('persons page')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'household tab' }));
    expect(screen.getByText('household page')).toBeInTheDocument();

    expect(mounts.tabs).toBe(1);
  });
});

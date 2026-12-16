import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { ComponentType } from 'react';

type PageModule = { default: ComponentType };

const MOCKED = [
  '@/pages/setup/SetupWizard',
  '@/pages/setup/OnboardingController',
  '@/pages/NotFound',
  '@/pages/NetWorth',
  '@/components/layout/PageShell',
];

function heldPage(name: string, tag: 'main' | 'div') {
  let release!: () => void;
  let requested = false;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const load = async (): Promise<PageModule> => {
    requested = true;
    await ready;
    const Tag = tag;
    return { default: () => <Tag>{name}</Tag> };
  };
  return { release, load, requested: () => requested };
}

function brokenPage(): PageModule {
  return {
    default: () => {
      throw new Error('the page broke while it drew');
    },
  };
}

async function renderAppAt(path: string) {
  window.history.replaceState(null, '', path);
  const { default: App } = await import('@/App');
  render(<App />);
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function theOneMainHoldsTheLoadingScreen(): HTMLElement {
  const mains = screen.getAllByRole('main');
  expect(mains).toHaveLength(1);
  expect(within(mains[0]).getByRole('status', { name: 'Loading page' })).toBeInTheDocument();
  return mains[0];
}

describe('a route\'s loading screen holds its content in one main area (v1.8.0 app-r9 C2)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    cleanup();
    for (const path of MOCKED) vi.doUnmock(path);
    window.history.replaceState(null, '', '/');
    sessionStorage.clear();
  });

  it.each([
    ['/setup', '@/pages/setup/SetupWizard', 'the Setup wizard'],
    ['/welcome', '@/pages/setup/OnboardingController', 'the Welcome screen'],
    ['/no-such-page', '@/pages/NotFound', 'the not-found page'],
  ])('outside the page shell, %s: while its page loads, the loading screen sits in the one main area, and the page that comes in keeps one main area', async (path, module, name) => {
    const page = heldPage(name, 'main');
    vi.doMock(module, page.load);
    await renderAppAt(path);
    await settle();
    expect(page.requested()).toBe(true);
    theOneMainHoldsTheLoadingScreen();

    await act(async () => {
      page.release();
    });
    const loaded = await screen.findByText(name);
    expect(screen.getAllByRole('main')).toEqual([loaded]);
    expect(screen.queryByRole('status', { name: 'Loading page' })).toBeNull();
  });

  it.each([
    ['/setup', '@/pages/setup/SetupWizard'],
    ['/welcome', '@/pages/setup/OnboardingController'],
    ['/', '@/components/layout/PageShell'],
  ])('when %s breaks as it draws, the error screen\'s loading screen sits in one main area', async (path, broken) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const notFound = heldPage('the error screen', 'main');
    vi.doMock('@/pages/NotFound', notFound.load);
    vi.doMock(broken, () => brokenPage());
    await renderAppAt(path);
    await vi.waitFor(() => expect(notFound.requested()).toBe(true));
    await settle();
    theOneMainHoldsTheLoadingScreen();

    await act(async () => {
      notFound.release();
    });
    const loaded = await screen.findByText('the error screen');
    expect(screen.getAllByRole('main')).toEqual([loaded]);
  });

  it('inside the page shell, the loading screen sits in the shell\'s own main area and adds no other', async () => {
    const { SqliteAdapter } = await import('@/db/sqlite-adapter');
    const { runMigrations, loadAllMigrations } = await import('@/db/migrations');
    const { setDatabase } = await import('@/db/db');
    const db = new SqliteAdapter(':memory:');
    await runMigrations(db, await loadAllMigrations());
    setDatabase(db);
    try {
      const page = heldPage('the Net Worth page', 'div');
      vi.doMock('@/pages/NetWorth', page.load);
      await renderAppAt('/net-worth');
      await settle();
      expect(page.requested()).toBe(true);
      const main = theOneMainHoldsTheLoadingScreen();
      expect(main).toHaveAttribute('id', 'main');

      await act(async () => {
        page.release();
      });
      await screen.findByText('the Net Worth page');
      expect(screen.getAllByRole('main')).toEqual([main]);
    } finally {
      cleanup();
      await db.close();
    }
  });
});

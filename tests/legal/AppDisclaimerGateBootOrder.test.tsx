import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup } from '@testing-library/react';
import { useEffect } from 'react';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase, type Database } from '@/db/db';
import { DisclosureAcceptancesRepo } from '@/domain/disclosure-acceptances';
import { DISCLOSURES } from '@/legal/disclosures';
import { useHouseholdStore } from '@/stores/household-store';
import { useAcceptancesStore } from '@/stores/disclosure-acceptances-store';
import { AppDisclaimerGate } from '@/legal/AppDisclaimerGate';

type Slowed = 'household' | 'acceptances';
type Profile = 'returning' | 'first run' | 'older consent';

const HOUSEHOLD_READ = /FROM household WHERE id = 1/;
const ACCEPTANCES_READ = /FROM disclosure_acceptances da/;

let events: string[] = [];
let real: SqliteAdapter;

function App() {
  useEffect(() => {
    events.push('app built');
    return () => {
      events.push('app thrown away');
    };
  }, []);
  return <div data-testid="app">app</div>;
}

const realHouseholdLoad = useHouseholdStore.getState().load;
const realAcceptancesLoad = useAcceptancesStore.getState().load;

async function profileDb(profile: Profile) {
  real = new SqliteAdapter(':memory:');
  await runMigrations(real, await loadAllMigrations());
  if (profile === 'first run') return;
  await new DisclosureAcceptancesRepo(real).record({
    householdId: 1,
    documentId: 'app_wide',
    version: profile === 'returning' ? DISCLOSURES.app_wide.version : '1.4',
    acceptedAt: '2026-11-01T09:00:00.000Z',
  });
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

function answerInTasks(slowed: Slowed, fail: { household?: boolean; acceptances?: boolean; hangHousehold?: boolean } = {}): Database {
  return {
    execute: (sql, params) => real.execute(sql, params),
    executeBatch: (statements, options) => real.executeBatch(statements, options),
    close: () => real.close(),
    select: async (sql: string, params?: unknown[]) => {
      const isHousehold = HOUSEHOLD_READ.test(sql);
      const isAcceptances = ACCEPTANCES_READ.test(sql);
      if (isHousehold && fail.hangHousehold) return new Promise(() => {});
      if ((slowed === 'household' && isHousehold) || (slowed === 'acceptances' && isAcceptances)) {
        for (let i = 0; i < 4; i += 1) await nextTask();
      }
      await nextTask();
      if (isHousehold) events.push('household answered');
      if (isAcceptances) events.push('acceptances answered');
      if (isHousehold && fail.household) throw new Error('household read failed');
      if (isAcceptances && fail.acceptances) throw new Error('acceptances read failed');
      return real.select(sql, params);
    },
  } as Database;
}

async function boot() {
  render(
    <AppDisclaimerGate>
      <App />
    </AppDisclaimerGate>,
  );
  for (let i = 0; i < 16; i += 1) {
    await act(async () => {
      await nextTask();
    });
  }
}

const builtBeforeConsent = () => {
  const built = events.indexOf('app built');
  const answered = events.indexOf('acceptances answered');
  return built >= 0 && (answered < 0 || built < answered);
};

beforeEach(() => {
  events = [];
  useHouseholdStore.setState({ household: null, isLoading: false, error: null, load: realHouseholdLoad } as never);
  useAcceptancesStore.setState({ acceptedVersions: {}, status: 'loading', isLoading: false, error: null, load: realAcceptancesLoad } as never);
});

afterEach(async () => {
  cleanup();
  await real.close();
});

describe('AppDisclaimerGate builds the app once, and never before the consent question is answered (C084)', () => {
  for (const slowed of ['acceptances', 'household'] as const) {
    const order = slowed === 'acceptances' ? 'the household answers first' : 'the acceptances answer first';

    it(`returning profile, ${order}: the app is built once, after the acceptances answer`, async () => {
      await profileDb('returning');
      setDatabase(answerInTasks(slowed));
      await boot();
      expect(screen.getByTestId('app')).toBeInTheDocument();
      expect(events.filter((e) => e === 'app built')).toHaveLength(1);
      expect(events).not.toContain('app thrown away');
      expect(builtBeforeConsent()).toBe(false);
    });

    it(`first run, ${order}: the app is built once, after the acceptances answer, and the gate shows no disclaimer of its own`, async () => {
      await profileDb('first run');
      setDatabase(answerInTasks(slowed));
      await boot();
      expect(screen.getByTestId('app')).toBeInTheDocument();
      expect(events.filter((e) => e === 'app built')).toHaveLength(1);
      expect(builtBeforeConsent()).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it(`consent for an older version, ${order}: the app is never built; the disclaimer asks again`, async () => {
      await profileDb('older consent');
      setDatabase(answerInTasks(slowed));
      await boot();
      expect(events).not.toContain('app built');
      expect(screen.queryByTestId('app')).toBeNull();
      expect(screen.getByRole('dialog', { name: DISCLOSURES.app_wide.title })).toBeInTheDocument();
    });

    it(`a failed acceptances read, ${order}: the app is never built; the disclaimer asks again`, async () => {
      await profileDb('returning');
      setDatabase(answerInTasks(slowed, { acceptances: true }));
      await boot();
      expect(events).not.toContain('app built');
      expect(screen.getByRole('dialog', { name: DISCLOSURES.app_wide.title })).toBeInTheDocument();
    });

    it(`a failed household read, ${order}: the app ends on the settings-could-not-be-checked screen`, async () => {
      await profileDb('returning');
      setDatabase(answerInTasks(slowed, { household: true }));
      await boot();
      expect(screen.queryByTestId('app')).toBeNull();
      expect(screen.getByRole('heading', { name: 'We couldn’t verify your settings' })).toBeInTheDocument();
      expect(builtBeforeConsent()).toBe(false);
    });
  }

  it('a household read that never answers does not hold the app: it opens on the acceptances alone', async () => {
    await profileDb('returning');
    setDatabase(answerInTasks('household', { hangHousehold: true }));
    await boot();
    expect(screen.getByTestId('app')).toBeInTheDocument();
    expect(events.filter((e) => e === 'app built')).toHaveLength(1);
    expect(builtBeforeConsent()).toBe(false);
  });
});

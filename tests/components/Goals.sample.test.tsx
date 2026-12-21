import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { loadAllMigrations, runMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { seedSampleProfile } from '@/domain/sample-profile/sample-profile';
import Goals from '@/pages/Goals';

describe('Q06 on the real sample household, seeded into an in-memory database on 2026-12-20', () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00'));
    const db = new SqliteAdapter(':memory:');
    setDatabase(db);
    await runMigrations(db, await loadAllMigrations());
    await seedSampleProfile(db, { todayISO: '2026-12-20' });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it('GOALS-RATE (f): the Emergency fund (Partner Savings $22,000 + Joint Checking $8,000, no APY, no Settings default) needs (36,000 - 30,000) / 12 = $500 at your cash rate (0%) (on main: $336 at the household growth scenario)', async () => {
    render(<MemoryRouter><Goals /></MemoryRouter>);
    const bar = await screen.findByRole('progressbar', { name: 'Emergency fund progress' });
    const card = bar.closest('.rounded-lg') as HTMLElement;
    expect(within(card).getByTestId('goal-current-saved').textContent).toBe('$30,000');
    expect(within(card).getByTestId('goal-monthly-needed').textContent).toBe('$500');
    expect(within(card).getByTestId('goal-recent-contribution').parentElement!.textContent)
      .toMatch(/^at your cash rate \(0%\), in future dollars · vs \$/);
    expect(within(card).getByText('Off track')).toBeInTheDocument();
  });
});

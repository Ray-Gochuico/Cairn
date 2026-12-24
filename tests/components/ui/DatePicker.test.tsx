import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import DatePicker from '@/components/ui/DatePicker';

describe('DatePicker group semantics', () => {
  it('exposes a labeled group wrapping contextualized Year/Month/Day selects', () => {
    render(<DatePicker value="2026-07-02" onChange={() => {}} label="Purchase date" />);
    const group = screen.getByRole('group', { name: 'Purchase date' });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Purchase date year' })).toHaveValue('2026');
    expect(screen.getByRole('combobox', { name: 'Purchase date month' })).toHaveValue('07');
    expect(screen.getByRole('combobox', { name: 'Purchase date day' })).toHaveValue('02');
  });
  it('falls back to bare Year/Month/Day names without a label', () => {
    render(<DatePicker value="" onChange={() => {}} />);
    expect(screen.getByRole('combobox', { name: 'Year' })).toBeInTheDocument();
  });
});

describe('v1.8.0 A-2′: the default year cap is the LOCAL year + 1', () => {
  const ORIGINAL_TZ = process.env.TZ;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });
  const newestYear = () => {
    render(<DatePicker value="" onChange={() => {}} label="Purchase date" />);
    return (screen.getByRole('combobox', { name: 'Purchase date year' }) as HTMLSelectElement).options[1].value;
  };

  it('Los Angeles, Dec 31, 2025 19:00 PST (UTC Jan 1, 2026): 2026', () => {
    process.env.TZ = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-01-01T03:00:00Z'));
    expect(newestYear()).toBe('2026');
  });

  it('Pacific/Auckland, Jan 1, 2026 09:00 NZDT (UTC Dec 31, 2025): 2027', () => {
    process.env.TZ = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2025-12-31T20:00:00Z'));
    expect(newestYear()).toBe('2027');
  });
});

describe('C059: a saved year outside the list is shown, in its place in the list', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T09:00:00'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const yearSelect = () => screen.getByRole('combobox', { name: 'Vest date year' }) as HTMLSelectElement;
  const yearOptions = () => Array.from(yearSelect().options).map((o) => o.value);

  it('a year after the last one offered (2030 on a list ending 2027) shows, at the top', () => {
    render(<DatePicker value="2030-03-01" onChange={() => {}} label="Vest date" />);
    expect(yearSelect()).toHaveValue('2030');
    expect(yearOptions().slice(0, 4)).toEqual(['', '2030', '2027', '2026']);
    expect(yearOptions()).toHaveLength(1 + 1 + (2027 - 1900 + 1));
  });

  it('a year before the first one offered (1899 on a list from 1900) shows, at the end', () => {
    render(<DatePicker value="1899-07-04" onChange={() => {}} label="Vest date" />);
    expect(yearSelect()).toHaveValue('1899');
    expect(yearOptions().slice(-2)).toEqual(['1900', '1899']);
  });

  it('a year above a caller cap (2012 on a list ending 2010) shows, above 2010', () => {
    render(<DatePicker value="2012-05-01" onChange={() => {}} label="Vest date" maxYear={2010} />);
    expect(yearSelect()).toHaveValue('2012');
    expect(yearOptions().slice(0, 3)).toEqual(['', '2012', '2010']);
  });

  it('a year inside the list adds nothing', () => {
    render(<DatePicker value="2026-07-02" onChange={() => {}} label="Vest date" />);
    expect(yearSelect()).toHaveValue('2026');
    expect(yearOptions()).toHaveLength(1 + (2027 - 1900 + 1));
    expect(new Set(yearOptions()).size).toBe(yearOptions().length);
  });

  it('what it sends on a change is the date as picked (2030 kept)', () => {
    const onChange = vi.fn();
    render(<DatePicker value="2030-03-01" onChange={onChange} label="Vest date" />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Vest date month' }), { target: { value: '04' } });
    expect(onChange).toHaveBeenLastCalledWith('2030-04-01');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import EquityGrantForm, {
  DEFAULT_EQUITY_GRANT,
  type EquityGrantFormValues,
} from '@/components/forms/EquityGrantForm';

const FILLED: EquityGrantFormValues = {
  ...DEFAULT_EQUITY_GRANT,
  ownerPersonId: 1,
  name: 'Test RSU 2026',
  companyName: 'Acme',
  grantDate: '2026-03-01',
  totalShares: 4800,
  currentFmv: 25,
};

const TEMPLATE_YEARS = [
  ...Array(10).fill('2027'),
  ...Array(12).fill('2028'),
  ...Array(12).fill('2029'),
  ...Array(3).fill('2030'),
];

function renderForm(initial: EquityGrantFormValues, onSubmit = vi.fn(async () => {})) {
  render(
    <MemoryRouter>
      <EquityGrantForm initial={initial} persons={[{ id: 1, name: 'Avery Sample' }]} onSubmit={onSubmit} />
    </MemoryRouter>,
  );
  return onSubmit;
}

const rowYears = () =>
  (screen.getAllByRole('combobox', { name: /^Vesting row \d+ date year$/ }) as HTMLSelectElement[]).map((s) => s.value);

describe('C059: vesting dates after next year keep their year', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T09:00:00'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Add: the 4-year monthly template on a 2026-03-01 grant shows every row its year (2027 to 2030)', () => {
    renderForm(FILLED);
    fireEvent.change(screen.getByLabelText('Vesting template'), { target: { value: 'FOUR_YR_MONTHLY_ONE_YR_CLIFF' } });
    expect(rowYears()).toEqual(TEMPLATE_YEARS);
  });

  it('a saved grant opened again shows its 2028 row', () => {
    renderForm({
      ...FILLED,
      grantDate: '2024-12-11',
      vestingSchedule: [
        { date: '2025-12-11', cumulativePct: 0.25 },
        { date: '2026-12-11', cumulativePct: 0.5 },
        { date: '2027-12-11', cumulativePct: 0.75 },
        { date: '2028-12-11', cumulativePct: 1 },
      ],
    });
    expect(rowYears()).toEqual(['2025', '2026', '2027', '2028']);
  });

  it('a schedule of one’s own offers 15 years ahead: 2041 is the newest year, 2042 is not offered', () => {
    renderForm(FILLED);
    fireEvent.change(screen.getByLabelText('Vesting template'), { target: { value: 'CUSTOM' } });
    const year = screen.getByRole('combobox', { name: 'Vesting row 1 date year' }) as HTMLSelectElement;
    const options = Array.from(year.options).map((o) => o.value);
    expect(options[1]).toBe('2041');
    expect(options).not.toContain('2042');
    expect(options).toHaveLength(1 + (2041 - 1900 + 1));
    fireEvent.change(year, { target: { value: '2041' } });
    expect(year).toHaveValue('2041');
  });

  it('what is saved stays as it is: Save right after the template sends the template dates', async () => {
    const onSubmit = renderForm(FILLED);
    fireEvent.change(screen.getByLabelText('Vesting template'), { target: { value: 'FOUR_YR_MONTHLY_ONE_YR_CLIFF' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const sent = (onSubmit.mock.calls[0] as unknown as [EquityGrantFormValues])[0].vestingSchedule.map((r) => r.date);
    expect(sent).toHaveLength(37);
    expect([sent[0], sent[9], sent[10], sent[36]]).toEqual(['2027-03-01', '2027-12-01', '2028-01-01', '2030-03-01']);
  });
});

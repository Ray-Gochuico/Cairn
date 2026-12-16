import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VehicleForm, { DEFAULT_VEHICLE } from '@/components/forms/VehicleForm';

const persons = [{ id: 1, name: 'Alice' }];

describe('VehicleForm — inline per-field errors (round-3 S6)', () => {
  it('empty name shows an inline humanized error with aria-invalid', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <VehicleForm
        initial={{ ...DEFAULT_VEHICLE, name: '' }}
        persons={persons}
        autoLoans={[]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: /save|add/i }));
    const name = screen.getByLabelText('Name');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Required');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('an out-of-range year gets its own inline error', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <VehicleForm
        initial={{ ...DEFAULT_VEHICLE, name: 'Car' }}
        persons={persons}
        autoLoans={[]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );
    const year = screen.getByLabelText(/^year \(optional\)/i);
    await user.type(year, '1800');
    await user.click(screen.getByRole('button', { name: /save|add/i }));
    expect(year).toHaveAttribute('aria-invalid', 'true');
    expect(year).toHaveAccessibleDescription('Must be at least 1900');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('VehicleForm — an empty optional year saves the vehicle with no year (v1.8.0 app-r10 D1)', () => {
  function renderForm(initial: Partial<typeof DEFAULT_VEHICLE>) {
    const onSubmit = vi.fn(async () => {});
    render(
      <VehicleForm
        initial={{ ...DEFAULT_VEHICLE, ...initial }}
        persons={persons}
        autoLoans={[]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );
    return { onSubmit, year: screen.getByLabelText(/^year \(optional\)/i) };
  }

  it('Add: a Name alone saves, with the empty Year sent as null', async () => {
    const user = userEvent.setup();
    const { onSubmit, year } = renderForm({ name: '' });
    await user.type(screen.getByLabelText('Name'), 'Bike');
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(screen.queryByText('Must be at least 1900')).not.toBeInTheDocument();
    expect(year).not.toHaveAttribute('aria-invalid');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ name: 'Bike', year: null });
  });

  it('Edit: a vehicle stored with no year saves another change without a year typed', async () => {
    const user = userEvent.setup();
    const { onSubmit, year } = renderForm({ name: 'Partner Car', year: null, make: 'Honda' });
    const make = screen.getByLabelText(/^make \(optional\)/i);
    await user.clear(make);
    await user.type(make, 'Toyota');
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(screen.queryByText('Must be at least 1900')).not.toBeInTheDocument();
    expect(year).not.toHaveAttribute('aria-invalid');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ name: 'Partner Car', make: 'Toyota', year: null });
  });

  it('Edit: a stored year cleared from the box saves null', async () => {
    const user = userEvent.setup();
    const { onSubmit, year } = renderForm({ name: 'Partner Car', year: 2022 });
    expect(year).toHaveValue(2022);
    await user.clear(year);
    await user.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ year: null });
  });

  it('a typed year saves as that number', async () => {
    const user = userEvent.setup();
    const { onSubmit, year } = renderForm({ name: 'Bike' });
    await user.type(year, '2020');
    await user.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ year: 2020 });
  });

  it('a typed year of 1899 is still refused with its message', async () => {
    const user = userEvent.setup();
    const { onSubmit, year } = renderForm({ name: 'Bike' });
    await user.type(year, '1899');
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(year).toHaveAttribute('aria-invalid', 'true');
    expect(year).toHaveAccessibleDescription('Must be at least 1900');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('VehicleForm — MoneyInput adoption (round-3 E6)', () => {
  it('money fields format with the house MoneyInput', async () => {
    const user = userEvent.setup();
    render(
      <VehicleForm
        initial={{ ...DEFAULT_VEHICLE, name: 'Car' }}
        persons={persons}
        autoLoans={[]}
        onSubmit={vi.fn(async () => {})}
        onCancel={vi.fn()}
      />,
    );
    const input = screen.getByLabelText(/purchase price/i);
    await user.type(input, '42000');
    await user.tab();
    expect(input).toHaveValue('42,000');
    expect(input).toHaveAttribute('inputmode', 'decimal');
    expect(screen.getByLabelText(/current estimated value/i)).toHaveAttribute('inputmode', 'decimal');
  });
});

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLoansStore } from '@/stores/loans-store';
import { usePersonsStore } from '@/stores/persons-store';
import { useVehiclesStore } from '@/stores/vehicles-store';
import VehicleForm from '@/pages/setup/forms/VehicleForm';

function resetStores() {
  useVehiclesStore.setState({
    vehicles: [],
    isLoading: false,
    error: null,
    load: async () => {},
    create: async () => 1,
    update: async () => {},
    remove: async () => {},
  } as any);
  usePersonsStore.setState({
    persons: [{ id: 1, name: 'Alice' }],
    isLoading: false,
    error: null,
    load: async () => {},
    create: async () => 1,
    update: async () => {},
    remove: async () => {},
  } as any);
  useLoansStore.setState({
    loans: [],
    isLoading: false,
    error: null,
    load: async () => {},
    create: async () => 1,
    update: async () => {},
    remove: async () => {},
  } as any);
}

describe('Wizard VehicleForm (adapter)', () => {
  beforeEach(() => {
    resetStores();
  });

  it('renders the underlying vehicle form fields', () => {
    render(<VehicleForm />);
    expect(screen.getByLabelText(/^name$/i)).toBeInTheDocument();
  });

  it('renders an Add Vehicle submit button', () => {
    render(<VehicleForm />);
    expect(
      screen.getByRole('button', { name: /add vehicle/i }),
    ).toBeInTheDocument();
  });

  it('a first-run vehicle with only a Name is created with no year (v1.8.0 app-r10 D1)', async () => {
    const user = userEvent.setup();
    const create = vi.fn(async () => 1);
    useVehiclesStore.setState({ create } as any);
    const onSaved = vi.fn();
    render(<VehicleForm onSaved={onSaved} />);
    await user.type(screen.getByLabelText(/^name$/i), 'First Car');
    await user.click(screen.getByRole('button', { name: /add vehicle/i }));
    expect(screen.queryByText('Must be at least 1900')).not.toBeInTheDocument();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0]).toMatchObject({ name: 'First Car', year: null, ownerPersonId: 1 });
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it('calls onSaved when the underlying Cancel is clicked', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<VehicleForm onSaved={onSaved} />);
    const cancel = screen.queryByRole('button', { name: /cancel/i });
    if (cancel) {
      await user.click(cancel);
      expect(onSaved).toHaveBeenCalledOnce();
    }
  });
});

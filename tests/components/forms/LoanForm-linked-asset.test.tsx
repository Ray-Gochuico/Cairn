import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LoanForm, { DEFAULT_LOAN, type LoanFormValues } from '@/components/forms/LoanForm';
import { LoanType } from '@/types/enums';
import WizardLoanForm from '@/pages/setup/forms/LoanForm';
import { useLoansStore } from '@/stores/loans-store';
import { usePersonsStore } from '@/stores/persons-store';
import { usePropertiesStore } from '@/stores/properties-store';
import { useVehiclesStore } from '@/stores/vehicles-store';

const HOME = { id: 7, name: 'Sample Home' };
const CAR = { id: 3, name: 'Sample Car' };

function renderLoan(initial: Partial<LoanFormValues>) {
  const onSubmit = vi.fn(async (_values: LoanFormValues) => {});
  render(
    <LoanForm
      initial={{
        ...DEFAULT_LOAN,
        name: 'A loan',
        originalAmount: 300000,
        currentBalance: 250000,
        interestRate: 0.0625,
        termMonths: 360,
        firstPaymentDate: '2024-01-01',
        monthlyPayment: 1800,
        ...initial,
      }}
      persons={[{ id: 1, name: 'Alice' }]}
      properties={[HOME]}
      vehicles={[CAR]}
      initialMonthlyPaymentIsUserSet
      onSubmit={onSubmit}
      onCancel={vi.fn()}
    />,
  );
  return onSubmit;
}

async function save(user: ReturnType<typeof userEvent.setup>, onSubmit: ReturnType<typeof renderLoan>) {
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  return onSubmit.mock.calls[0][0];
}

const type = () => screen.getByLabelText('Type');

describe('a loan keeps its linked home or car while its type is changed and changed back (v1.8.0 app-r18 N5, C130)', () => {
  it('a mortgage on Sample Home, turned to Auto and back to Mortgage, shows and saves Sample Home', async () => {
    const user = userEvent.setup();
    const onSubmit = renderLoan({ type: LoanType.MORTGAGE, linkedPropertyId: HOME.id });
    expect(screen.getByLabelText('Linked property')).toHaveValue(String(HOME.id));
    await user.selectOptions(type(), 'Auto');
    await user.selectOptions(type(), 'Mortgage');
    expect(screen.getByLabelText('Linked property')).toHaveValue(String(HOME.id));
    expect(await save(user, onSubmit)).toMatchObject({ type: LoanType.MORTGAGE, linkedPropertyId: HOME.id, linkedVehicleId: null });
  });

  it('an auto loan on Sample Car, turned to Student and back to Auto, shows and saves Sample Car', async () => {
    const user = userEvent.setup();
    const onSubmit = renderLoan({ type: LoanType.AUTO, linkedVehicleId: CAR.id });
    await user.selectOptions(type(), 'Student');
    await user.selectOptions(type(), 'Auto');
    expect(screen.getByLabelText('Linked vehicle')).toHaveValue(String(CAR.id));
    expect(await save(user, onSubmit)).toMatchObject({ type: LoanType.AUTO, linkedPropertyId: null, linkedVehicleId: CAR.id });
  });

  it('a home picked on a new mortgage comes back when the type returns to Mortgage', async () => {
    const user = userEvent.setup();
    renderLoan({ type: LoanType.MORTGAGE });
    await user.selectOptions(screen.getByLabelText('Linked property'), 'Sample Home');
    await user.selectOptions(type(), 'Personal');
    expect(screen.queryByLabelText('Linked property')).toBeNull();
    await user.selectOptions(type(), 'Mortgage');
    expect(screen.getByLabelText('Linked property')).toHaveValue(String(HOME.id));
  });

  it('a mortgage on Sample Home saved as an Auto loan with Sample Car holds the car and no home', async () => {
    const user = userEvent.setup();
    const onSubmit = renderLoan({ type: LoanType.MORTGAGE, linkedPropertyId: HOME.id });
    await user.selectOptions(type(), 'Auto');
    await user.selectOptions(screen.getByLabelText('Linked vehicle'), 'Sample Car');
    expect(await save(user, onSubmit)).toMatchObject({ type: LoanType.AUTO, linkedPropertyId: null, linkedVehicleId: CAR.id });
  });

  it('the setup wizard\'s loan form brings a home picked on a mortgage back with the type', async () => {
    const user = userEvent.setup();
    const store = (rows: Record<string, unknown>) => ({ ...rows, isLoading: false, error: null, load: async () => {} }) as never;
    useLoansStore.setState(store({ loans: [], create: async () => 1 }));
    usePersonsStore.setState(store({ persons: [{ id: 1, name: 'Alice' }] }));
    usePropertiesStore.setState(store({ properties: [HOME] }));
    useVehiclesStore.setState(store({ vehicles: [CAR] }));
    render(<WizardLoanForm />);
    await user.selectOptions(screen.getByLabelText('Linked property'), 'Sample Home');
    await user.selectOptions(type(), 'Auto');
    await user.selectOptions(type(), 'Mortgage');
    expect(screen.getByLabelText('Linked property')).toHaveValue(String(HOME.id));
  });

  it.each([['Student'], ['Personal'], ['Credit Card'], ['Other']])(
    'a mortgage on Sample Home and an auto pick of Sample Car saved as %s hold neither',
    async (label) => {
      const user = userEvent.setup();
      const onSubmit = renderLoan({ type: LoanType.MORTGAGE, linkedPropertyId: HOME.id });
      await user.selectOptions(type(), 'Auto');
      await user.selectOptions(screen.getByLabelText('Linked vehicle'), 'Sample Car');
      await user.selectOptions(type(), label);
      expect(await save(user, onSubmit)).toMatchObject({ linkedPropertyId: null, linkedVehicleId: null });
    },
  );
});

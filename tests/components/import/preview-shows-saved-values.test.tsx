import type { ComponentType } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useStore } from 'zustand';
import { AccountPreviewTable } from '@/components/import/AccountPreviewTable';
import { HoldingPreviewTable } from '@/components/import/HoldingPreviewTable';
import { LoanPreviewTable } from '@/components/import/LoanPreviewTable';
import { PropertyPreviewTable } from '@/components/import/PropertyPreviewTable';
import { VehiclePreviewTable } from '@/components/import/VehiclePreviewTable';
import type { ImportEntity, RawRow, ValidationContext } from '@/lib/import/types';
import { createImportPreviewStore } from '@/stores/import-preview-store';
import { AccountType, LoanType, PropertyType } from '@/types/enums';
import type { Account, Holding, Loan, Property, Vehicle } from '@/types/schema';

const account: Account = {
  id: 7,
  householdId: 1,
  ownerPersonId: 2,
  beneficiaryDependentId: 1,
  name: 'Work 401(k)',
  institution: 'Fidelity',
  type: AccountType.ACCOUNT_401K,
  cryptoWalletAddress: null,
  autoFetchEnabled: true,
  excludedFromNetWorth: true,
  allowMargin: true,
  stateOfPlan: 'NY',
  accentColor: '#2563eb',
  hasEmployerMatch: true,
  employerMatchPct: 0.5,
  employerMatchLimitPct: 0.06,
  allowsMegaBackdoorRollover: true,
  hasHighFees: true,
  apyRate: 0.0435,
};

const property: Property = {
  id: 3,
  householdId: 1,
  ownerPersonId: 2,
  name: 'Sample Home',
  type: PropertyType.PRIMARY_RESIDENCE,
  address: '12 Sample Street',
  purchaseDate: '2019-05-03',
  purchasePrice: 700000,
  currentEstimatedValue: 850000,
  linkedLoanId: 1,
  excludedFromNetWorth: true,
};

const vehicle: Vehicle = {
  id: 4,
  householdId: 1,
  ownerPersonId: 2,
  name: 'Sample Car',
  year: 2022,
  make: 'Honda',
  model: 'CR-V',
  purchaseDate: '2022-03-15',
  purchasePrice: 33000,
  currentEstimatedValue: 24000,
  linkedLoanId: 1,
  excludedFromNetWorth: true,
};

const holding: Holding = {
  id: 5,
  accountId: 10,
  ticker: 'VTI',
  shareCount: 120,
  targetAllocationPct: 0.4,
  costBasis: 24000,
};

const loan: Loan = {
  id: 6,
  householdId: 1,
  obligorPersonId: 2,
  name: 'Mortgage',
  type: LoanType.MORTGAGE,
  originalAmount: 650000,
  currentBalance: 540000,
  interestRate: 0.0625,
  termMonths: 360,
  firstPaymentDate: '2022-06-01',
  monthlyPayment: 4001,
  extraPaymentDefault: 250,
  linkedPropertyId: 1,
  linkedVehicleId: null,
};

const CTX: ValidationContext = {
  accounts: [{ id: 10, name: 'Brokerage' }],
  persons: [
    { id: 1, name: 'Alice' },
    { id: 2, name: 'Bob' },
  ],
  existingAccountConflicts: new Map([['work 401(k)', account]]),
  existingPropertyConflicts: new Map([['sample home', property]]),
  existingVehicleConflicts: new Map([['sample car', vehicle]]),
  existingHoldingConflicts: new Map([['10::VTI', holding]]),
  existingLoanConflicts: new Map([['mortgage', loan]]),
};

function renderPreview(entity: ImportEntity, raw: RawRow, Table: ComponentType<{ state: never }>) {
  const store = createImportPreviewStore(
    entity,
    { headers: Object.keys(raw), rows: [raw], errors: [] },
    CTX,
  );
  function Preview() {
    return <Table state={useStore(store) as never} />;
  }
  render(<Preview />);
  return store;
}

const cells = () =>
  within(screen.getAllByRole('row')[1])
    .getAllByRole('cell')
    .map((cell) => {
      const select = cell.querySelector('select');
      if (select) return select.selectedOptions[0]?.textContent;
      const box = cell.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (box) return box.checked ? 'ticked' : 'unticked';
      return cell.textContent;
    })
    .slice(0, -1);

describe('the preview of a file that leaves columns out, over a saved row', () => {
  it('shows an account its saved owner, colour and APY', () => {
    renderPreview(
      'account',
      { name: 'Work 401(k)', type: AccountType.ACCOUNT_401K },
      AccountPreviewTable,
    );
    expect(cells()).toEqual([
      'UPDATE', 'Work 401(k)', 'ACCOUNT_401K', '—', 'Bob', '#2563eb', '4.35%',
    ]);
  });

  it('shows a home its saved purchase date, owner and exclusion', () => {
    renderPreview(
      'property',
      { name: 'Sample Home', type: PropertyType.PRIMARY_RESIDENCE, current_estimated_value: '860000' },
      PropertyPreviewTable,
    );
    expect(cells()).toEqual([
      'UPDATE', 'Sample Home', 'PRIMARY_RESIDENCE', '$860,000', '2019-05-03', 'Bob', 'ticked',
    ]);
  });

  it('shows a car its saved make, purchase date, owner and exclusion', () => {
    renderPreview(
      'vehicle',
      { name: 'Sample Car', current_estimated_value: '23000' },
      VehiclePreviewTable,
    );
    expect(cells()).toEqual([
      'UPDATE', 'Sample Car', '2022 Honda CR-V', '$23,000', '2022-03-15', 'Bob', 'ticked',
    ]);
  });

  it.each([
    ['120', '$200'],
    ['125', '$192'],
    ['37', '$648.65'],
    ['0', '—'],
  ])('shows a holding its saved target, and its saved cost over %s shares', (shares, perShare) => {
    renderPreview(
      'holding',
      { account_name: 'Brokerage', ticker: 'VTI', share_count: shares },
      HoldingPreviewTable,
    );
    expect(cells()).toEqual(['UPDATE', 'Brokerage', 'VTI', shares, perShare, '40.0%']);
  });

  it('shows a loan its saved obligor', () => {
    renderPreview(
      'loan',
      {
        name: 'Mortgage',
        type: LoanType.MORTGAGE,
        original_amount: '650000',
        current_balance: '530000',
        interest_rate: '0.0625',
        term_months: '360',
        first_payment_date: '2022-06-01',
        monthly_payment: '4001',
      },
      LoanPreviewTable,
    );
    expect(cells()).toEqual([
      'UPDATE', 'Mortgage', 'MORTGAGE', '$530,000', '6.25%', '360', '2022-06-01', 'Bob',
    ]);
  });

  it('shows them too while another cell of the row has an error', () => {
    renderPreview(
      'property',
      { name: 'Sample Home', type: PropertyType.PRIMARY_RESIDENCE, current_estimated_value: 'n/a' },
      PropertyPreviewTable,
    );
    expect(cells()).toEqual([
      'ERROR', 'Sample Home', 'PRIMARY_RESIDENCE', '—Must be a non-negative number.', '2019-05-03',
      'Bob', 'ticked',
    ]);
  });
});

describe('the preview over a saved row, when the file or the person speaks', () => {
  const home = {
    name: 'Sample Home',
    type: PropertyType.PRIMARY_RESIDENCE,
    current_estimated_value: '850000',
  };

  it('shows blank cells as the clears they are', () => {
    renderPreview(
      'property',
      { ...home, purchase_date: '', owner_person_name: '', excluded_from_net_worth: '' },
      PropertyPreviewTable,
    );
    expect(cells().slice(4)).toEqual(['—', '(none — joint)', 'unticked']);
  });

  it('counts joint and unticked as choices', () => {
    const store = renderPreview('property', home, PropertyPreviewTable);
    const row = screen.getAllByRole('row')[1];
    fireEvent.change(within(row).getAllByRole('combobox')[1], { target: { value: '' } });
    fireEvent.click(within(row).getByRole('checkbox'));
    expect(cells().slice(4)).toEqual(['2019-05-03', '(none — joint)', 'unticked']);
    expect(store.getState().committableRows()[0].raw).toEqual({
      ...home,
      owner_person_name: '',
      excluded_from_net_worth: 'false',
    });
  });

  it.each([
    ['200.00', '$200'],
    ['200.1234', '$200.123'],
    ['', '—'],
  ])('shows the cost per share the file gives: %s', (perShare, shown) => {
    renderPreview(
      'holding',
      { account_name: 'Brokerage', ticker: 'VTI', share_count: '120.5', cost_basis_per_share: perShare },
      HoldingPreviewTable,
    );
    expect(cells().slice(3)).toEqual(['120.5', shown, '40.0%']);
  });

  it('shows a new row as before', () => {
    renderPreview('property', { ...home, name: 'Cabin' }, PropertyPreviewTable);
    expect(cells()).toEqual([
      'NEW', 'Cabin', 'PRIMARY_RESIDENCE', '$850,000', '—', '(none — joint)', 'unticked',
    ]);
  });
});

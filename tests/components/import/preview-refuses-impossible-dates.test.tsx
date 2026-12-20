import type { ComponentType } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { useStore } from 'zustand';
import { AssetValueSnapshotPreviewTable } from '@/components/import/AssetValueSnapshotPreviewTable';
import { ContributionPreviewTable } from '@/components/import/ContributionPreviewTable';
import { EquityGrantPreviewTable } from '@/components/import/EquityGrantPreviewTable';
import { ImportPreviewTable } from '@/components/import/ImportPreviewTable';
import { LoanPreviewTable } from '@/components/import/LoanPreviewTable';
import { PropertyPreviewTable } from '@/components/import/PropertyPreviewTable';
import { TransactionPreviewTable } from '@/components/import/TransactionPreviewTable';
import { VehiclePreviewTable } from '@/components/import/VehiclePreviewTable';
import type { ImportEntity, RawRow, ValidationContext } from '@/lib/import/types';
import { createImportPreviewStore } from '@/stores/import-preview-store';
import { AssetSnapshotOwnerType, LoanType, PropertyType } from '@/types/enums';

interface DateColumn {
  entity: ImportEntity;
  column: string;
  heading: string;
  Table: ComponentType<{ state: never }>;
  otherCells: RawRow;
  wrongShape: string;
  cell?: (date: string) => string;
}

const vesting = (date: string) =>
  JSON.stringify([
    { date, cumulativePct: 0.25 },
    { date: '2029-01-15', cumulativePct: 1 },
  ]);

const TRANSACTION = { account: 'Brokerage', amount: '11', merchant: 'Shop' };
const GRANT = {
  name: 'Series B',
  company_name: 'Acme',
  owner_person_name: 'Alice',
  strike_price: '0',
  total_shares: '100',
  current_fmv: '25',
};

const DATE_COLUMNS: DateColumn[] = [
  {
    entity: 'transaction',
    column: 'date',
    heading: 'Date',
    Table: TransactionPreviewTable,
    otherCells: TRANSACTION,
    wrongShape: 'Use YYYY-MM-DD format',
  },
  {
    entity: 'transaction',
    column: 'reimbursed_at',
    heading: 'Reimb.',
    Table: TransactionPreviewTable,
    otherCells: { ...TRANSACTION, date: '2026-01-15', reimbursable: 'true' },
    wrongShape: 'Use YYYY-MM-DD format',
  },
  {
    entity: 'snapshot',
    column: 'snapshot_date',
    heading: 'Date',
    Table: ImportPreviewTable,
    otherCells: { account: 'Brokerage', total_value: '20000' },
    wrongShape: 'Use YYYY-MM-DD format',
  },
  {
    entity: 'contribution',
    column: 'contribution_date',
    heading: 'Date',
    Table: ContributionPreviewTable,
    otherCells: { account_name: 'Brokerage', amount: '100' },
    wrongShape: 'Use YYYY-MM-DD format.',
  },
  {
    entity: 'asset_value_snapshot',
    column: 'snapshot_date',
    heading: 'Date',
    Table: AssetValueSnapshotPreviewTable,
    otherCells: {
      owner_type: AssetSnapshotOwnerType.PROPERTY,
      owner_name: 'Sample Home',
      value: '800000',
    },
    wrongShape: 'Use YYYY-MM-DD format.',
  },
  {
    entity: 'loan',
    column: 'first_payment_date',
    heading: 'First pmt',
    Table: LoanPreviewTable,
    otherCells: {
      name: 'Family Loan',
      type: LoanType.PERSONAL,
      original_amount: '10000',
      current_balance: '8000',
      interest_rate: '0.05',
      term_months: '60',
      monthly_payment: '189',
    },
    wrongShape: 'Use YYYY-MM-DD format.',
  },
  {
    entity: 'property',
    column: 'purchase_date',
    heading: 'Purchase date',
    Table: PropertyPreviewTable,
    otherCells: { name: 'Cabin', type: PropertyType.VACATION_HOME, current_estimated_value: '250000' },
    wrongShape: 'Use YYYY-MM-DD format.',
  },
  {
    entity: 'vehicle',
    column: 'purchase_date',
    heading: 'Purchase date',
    Table: VehiclePreviewTable,
    otherCells: { name: 'Sample Car', current_estimated_value: '18000' },
    wrongShape: 'Use YYYY-MM-DD format.',
  },
  {
    entity: 'equity_grant',
    column: 'grant_date',
    heading: 'Grant date',
    Table: EquityGrantPreviewTable,
    otherCells: { ...GRANT, vesting_schedule_json: vesting('2026-01-15') },
    wrongShape: 'Use YYYY-MM-DD format.',
  },
  {
    entity: 'equity_grant',
    column: 'vesting_schedule_json',
    heading: 'Vesting',
    Table: EquityGrantPreviewTable,
    otherCells: { ...GRANT, grant_date: '2025-01-15' },
    wrongShape: 'Each row must be {date: YYYY-MM-DD, cumulativePct: 0..1}.',
    cell: vesting,
  },
];

const CTX: ValidationContext = {
  accounts: [{ id: 1, name: 'Brokerage' }],
  persons: [{ id: 1, name: 'Alice' }],
  properties: [{ id: 1, name: 'Sample Home' }],
};

const NOT_A_DAY = 'Not a valid calendar date';

describe.each(DATE_COLUMNS)('the $entity preview, $column', (c) => {
  const preview = (date: string) => {
    const raw = { ...c.otherCells, [c.column]: c.cell ? c.cell(date) : date };
    const store = createImportPreviewStore(
      c.entity,
      { headers: Object.keys(raw), rows: [raw], errors: [] },
      CTX,
    );
    function Preview() {
      return <c.Table state={useStore(store) as never} />;
    }
    render(<Preview />);
    return store.getState();
  };

  const cellsSaying = (words: string) => {
    const headings = screen.getAllByRole('columnheader').map((th) => th.textContent);
    return within(screen.getAllByRole('row')[1])
      .getAllByRole('cell')
      .flatMap((td, i) => (td.textContent?.includes(words) ? [headings[i]] : []));
  };

  it.each(['2026-02-30', '2026-04-31', '2027-02-29', '2026-13-01'])(
    'refuses %s, a date that does not exist, in its own cell',
    (date) => {
      const state = preview(date);
      expect(cellsSaying('ERROR')).toEqual(['Status']);
      expect(cellsSaying(NOT_A_DAY)).toEqual([c.heading]);
      expect(state.derivedRows[0].errors).toEqual([{ field: c.column, message: NOT_A_DAY }]);
      expect(state.committableRows()).toEqual([]);
    },
  );

  it('takes a real leap day', () => {
    const state = preview('2028-02-29');
    expect(cellsSaying('NEW')).toEqual(['Status']);
    expect(state.committableRows()).toHaveLength(1);
  });

  it('says what it said of any other shape', () => {
    const state = preview('02/28/2026');
    expect(cellsSaying(c.wrongShape)).toEqual([c.heading]);
    expect(state.derivedRows[0].errors).toEqual([{ field: c.column, message: c.wrongShape }]);
  });
});

import type { RawRow } from '@/lib/import/types';
import type { Account, EquityGrant, Holding, Loan, Property, Vehicle } from '@/types/schema';

type SavedFieldByColumn<T> = Readonly<Record<string, Exclude<keyof T, 'id'> | null>>;

export const ACCOUNT_CSV_FIELDS = {
  name: 'name',
  type: 'type',
  current_balance: null,
  owner_person_name: 'ownerPersonId',
  institution: 'institution',
  accent_color: 'accentColor',
  apy_rate: 'apyRate',
} as const satisfies SavedFieldByColumn<Account>;

export const PROPERTY_CSV_FIELDS = {
  name: 'name',
  type: 'type',
  current_estimated_value: 'currentEstimatedValue',
  address: 'address',
  purchase_date: 'purchaseDate',
  purchase_price: 'purchasePrice',
  owner_person_name: 'ownerPersonId',
  excluded_from_net_worth: 'excludedFromNetWorth',
} as const satisfies SavedFieldByColumn<Property>;

export const VEHICLE_CSV_FIELDS = {
  name: 'name',
  year: 'year',
  make: 'make',
  model: 'model',
  current_estimated_value: 'currentEstimatedValue',
  purchase_date: 'purchaseDate',
  purchase_price: 'purchasePrice',
  owner_person_name: 'ownerPersonId',
  excluded_from_net_worth: 'excludedFromNetWorth',
} as const satisfies SavedFieldByColumn<Vehicle>;

export const HOLDING_CSV_FIELDS = {
  account_name: 'accountId',
  ticker: 'ticker',
  share_count: 'shareCount',
  cost_basis_per_share: 'costBasis',
  target_allocation_pct: 'targetAllocationPct',
} as const satisfies SavedFieldByColumn<Holding>;

export const LOAN_CSV_FIELDS = {
  name: 'name',
  type: 'type',
  original_amount: 'originalAmount',
  current_balance: 'currentBalance',
  interest_rate: 'interestRate',
  term_months: 'termMonths',
  first_payment_date: 'firstPaymentDate',
  monthly_payment: 'monthlyPayment',
  obligor_person_name: 'obligorPersonId',
  extra_payment_default: 'extraPaymentDefault',
  linked_property_name: 'linkedPropertyId',
  linked_vehicle_name: 'linkedVehicleId',
} as const satisfies SavedFieldByColumn<Loan>;

export const EQUITY_GRANT_CSV_FIELDS = {
  name: 'name',
  company_name: 'companyName',
  owner_person_name: 'ownerPersonId',
  grant_date: 'grantDate',
  strike_price: 'strikePrice',
  total_shares: 'totalShares',
  current_fmv: 'currentFmv',
  grant_type: 'grantType',
  vesting_schedule_json: 'vestingSchedule',
  company_valuation: 'companyValuation',
  company_outstanding_shares: 'companyOutstandingShares',
  company_total_debt: 'companyTotalDebt',
} as const satisfies SavedFieldByColumn<EquityGrant>;

const BLANK_KEEPS_THE_SAVED_VALUE: ReadonlySet<string> = new Set(['grant_type']);

export function templateHeader(fields: Readonly<Record<string, string | null>>): string {
  return Object.keys(fields).join(',');
}

export function carriedFields<T extends object>(
  fields: SavedFieldByColumn<T>,
  row: { raw: RawRow; resolved: T },
): Partial<T> {
  const carried: Partial<T> = {};
  for (const [column, field] of Object.entries(fields)) {
    const cell = row.raw[column];
    if (field === null || cell === undefined) continue;
    if (cell.trim() === '' && BLANK_KEEPS_THE_SAVED_VALUE.has(column)) continue;
    carried[field] = row.resolved[field];
  }
  return carried;
}

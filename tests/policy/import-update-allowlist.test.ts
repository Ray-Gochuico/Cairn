import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_CSV_FIELDS,
  EQUITY_GRANT_CSV_FIELDS,
  HOLDING_CSV_FIELDS,
  LOAN_CSV_FIELDS,
  PROPERTY_CSV_FIELDS,
  VEHICLE_CSV_FIELDS,
} from '@/lib/import/csv-fields';
import { accountTemplateCsv } from '@/lib/import/validators/account';
import { equityGrantTemplateCsv } from '@/lib/import/validators/equity-grant';
import { holdingTemplateCsv } from '@/lib/import/validators/holding';
import { loanTemplateCsv } from '@/lib/import/validators/loan';
import { propertyTemplateCsv } from '@/lib/import/validators/property';
import { vehicleTemplateCsv } from '@/lib/import/validators/vehicle';
import {
  AccountSchema,
  EquityGrantSchema,
  HoldingSchema,
  LoanSchema,
  PropertySchema,
  VehicleSchema,
} from '@/types/schema';

interface Updatable {
  entity: string;
  schemaFields: string[];
  csvFields: Readonly<Record<string, string | null>>;
  neverWritten: string[];
  template: string;
  templateHeader: string;
}

const UPDATABLE: Updatable[] = [
  {
    entity: 'Account',
    schemaFields: Object.keys(AccountSchema.shape),
    csvFields: ACCOUNT_CSV_FIELDS,
    neverWritten: [
      'id', 'householdId', 'beneficiaryDependentId', 'cryptoWalletAddress', 'autoFetchEnabled',
      'excludedFromNetWorth', 'allowMargin', 'stateOfPlan', 'hasEmployerMatch', 'employerMatchPct',
      'employerMatchLimitPct', 'allowsMegaBackdoorRollover', 'hasHighFees',
    ],
    template: accountTemplateCsv(),
    templateHeader: 'name,type,current_balance,owner_person_name,institution,accent_color,apy_rate',
  },
  {
    entity: 'Property',
    schemaFields: Object.keys(PropertySchema.shape),
    csvFields: PROPERTY_CSV_FIELDS,
    neverWritten: ['id', 'householdId', 'linkedLoanId'],
    template: propertyTemplateCsv(),
    templateHeader:
      'name,type,current_estimated_value,address,purchase_date,purchase_price,owner_person_name,excluded_from_net_worth',
  },
  {
    entity: 'Vehicle',
    schemaFields: Object.keys(VehicleSchema.shape),
    csvFields: VEHICLE_CSV_FIELDS,
    neverWritten: ['id', 'householdId', 'linkedLoanId'],
    template: vehicleTemplateCsv(),
    templateHeader:
      'name,year,make,model,current_estimated_value,purchase_date,purchase_price,owner_person_name,excluded_from_net_worth',
  },
  {
    entity: 'Holding',
    schemaFields: Object.keys(HoldingSchema.shape),
    csvFields: HOLDING_CSV_FIELDS,
    neverWritten: ['id'],
    template: holdingTemplateCsv(),
    templateHeader: 'account_name,ticker,share_count,cost_basis_per_share,target_allocation_pct',
  },
  {
    entity: 'Loan',
    schemaFields: Object.keys(LoanSchema.shape),
    csvFields: LOAN_CSV_FIELDS,
    neverWritten: ['id', 'householdId'],
    template: loanTemplateCsv(),
    templateHeader:
      'name,type,original_amount,current_balance,interest_rate,term_months,first_payment_date,monthly_payment,obligor_person_name,extra_payment_default,linked_property_name,linked_vehicle_name',
  },
  {
    entity: 'EquityGrant',
    schemaFields: Object.keys(EquityGrantSchema.shape),
    csvFields: EQUITY_GRANT_CSV_FIELDS,
    neverWritten: ['id', 'householdId', 'updatedAt'],
    template: equityGrantTemplateCsv(),
    templateHeader:
      'name,company_name,owner_person_name,grant_date,strike_price,total_shares,current_fmv,grant_type,vesting_schedule_json,company_valuation,company_outstanding_shares,company_total_debt',
  },
];

describe.each(UPDATABLE)('what a CSV import may update on a saved $entity', (u) => {
  const fromCsv = Object.values(u.csvFields).filter((field) => field !== null);

  it('every field has a CSV column or is listed as never written', () => {
    const undecided = u.schemaFields.filter(
      (field) => !fromCsv.includes(field) && !u.neverWritten.includes(field),
    );
    expect(
      undecided,
      `${u.entity}: give each of these a column in src/lib/import/csv-fields.ts, or list it above as never written by an import`,
    ).toEqual([]);
  });

  it('no field is decided twice, and every decided field exists', () => {
    expect([...fromCsv, ...u.neverWritten].sort()).toEqual([...u.schemaFields].sort());
  });

  it('the template has those columns, in that order', () => {
    expect(u.template.split('\n')[0]).toBe(u.templateHeader);
    expect(Object.keys(u.csvFields).join(',')).toBe(u.templateHeader);
  });
});

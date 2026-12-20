import { describe, it, expect } from 'vitest';
import { linkedLoanBalanceByAssetId, loanHasExcludedCollateral } from '@/lib/loan-collateral';

const loan = (over: Partial<{ id: number; linkedPropertyId: number | null; linkedVehicleId: number | null }> = {}) => ({
  id: 1,
  linkedPropertyId: null,
  linkedVehicleId: null,
  ...over,
});
const prop = (over: Partial<{ id: number; linkedLoanId: number | null; excludedFromNetWorth: boolean }> = {}) => ({
  id: 10,
  linkedLoanId: null,
  excludedFromNetWorth: false,
  ...over,
});
const veh = (over: Partial<{ id: number; linkedLoanId: number | null; excludedFromNetWorth: boolean }> = {}) => ({
  id: 20,
  linkedLoanId: null,
  excludedFromNetWorth: false,
  ...over,
});

describe('loanHasExcludedCollateral', () => {
  it('true via the property→loan direction (property.linkedLoanId)', () => {
    expect(
      loanHasExcludedCollateral(loan(), [prop({ linkedLoanId: 1, excludedFromNetWorth: true })], []),
    ).toBe(true);
  });

  it('true via the loan→property direction (loan.linkedPropertyId)', () => {
    expect(
      loanHasExcludedCollateral(loan({ linkedPropertyId: 10 }), [prop({ excludedFromNetWorth: true })], []),
    ).toBe(true);
  });

  it('true via an excluded linked vehicle', () => {
    expect(
      loanHasExcludedCollateral(loan({ linkedVehicleId: 20 }), [], [veh({ excludedFromNetWorth: true })]),
    ).toBe(true);
  });

  it('true via the vehicle→loan direction (vehicle.linkedLoanId) (v1.8.0 app-r15 F2, C028)', () => {
    expect(
      loanHasExcludedCollateral(loan(), [], [veh({ linkedLoanId: 1, excludedFromNetWorth: true })]),
    ).toBe(true);
  });

  it('false when the vehicle linked to the loan is included, or is linked to another loan (v1.8.0 app-r15 F2, C028)', () => {
    expect(loanHasExcludedCollateral(loan(), [], [veh({ linkedLoanId: 1 })])).toBe(false);
    expect(
      loanHasExcludedCollateral(loan(), [], [veh({ linkedLoanId: 2, excludedFromNetWorth: true })]),
    ).toBe(false);
  });

  it('false when the linked collateral is included', () => {
    expect(
      loanHasExcludedCollateral(loan({ linkedPropertyId: 10 }), [prop()], [veh()]),
    ).toBe(false);
  });

  it('false when nothing links to the loan', () => {
    expect(
      loanHasExcludedCollateral(loan(), [prop({ excludedFromNetWorth: true })], [veh({ excludedFromNetWorth: true })]),
    ).toBe(false);
  });
});

describe('linkedLoanBalanceByAssetId (v1.8.0 app-r15 F2, C028)', () => {
  const row = (over: Partial<{
    id: number;
    type: string;
    currentBalance: number;
    linkedPropertyId: number | null;
    linkedVehicleId: number | null;
  }> = {}) => ({
    id: 1,
    type: 'AUTO',
    currentBalance: 18000,
    linkedPropertyId: null,
    linkedVehicleId: null,
    ...over,
  });

  const sides = [
    { kind: 'vehicle', loanSide: 'linkedVehicleId', otherSide: 'linkedPropertyId' },
    { kind: 'property', loanSide: 'linkedPropertyId', otherSide: 'linkedVehicleId' },
  ] as const;

  it.each(sides)('$kind: a link from the loan only', ({ loanSide }) => {
    const balances = linkedLoanBalanceByAssetId(
      [{ id: 8, linkedLoanId: null }],
      [row({ [loanSide]: 8 })],
      loanSide,
    );
    expect([...balances]).toEqual([[8, 18000]]);
  });

  it.each(sides)('$kind: a link from the $kind only', ({ loanSide }) => {
    const balances = linkedLoanBalanceByAssetId([{ id: 8, linkedLoanId: 1 }], [row()], loanSide);
    expect([...balances]).toEqual([[8, 18000]]);
  });

  it.each(sides)('$kind: a loan linked from both sides counts once', ({ loanSide }) => {
    const balances = linkedLoanBalanceByAssetId(
      [{ id: 8, linkedLoanId: 1 }],
      [row({ [loanSide]: 8 })],
      loanSide,
    );
    expect([...balances]).toEqual([[8, 18000]]);
  });

  it.each(sides)('$kind: two loans, one linked from each side, add up', ({ loanSide }) => {
    const balances = linkedLoanBalanceByAssetId(
      [{ id: 8, linkedLoanId: 1 }],
      [row(), row({ id: 2, currentBalance: 2500, [loanSide]: 8 })],
      loanSide,
    );
    expect([...balances]).toEqual([[8, 20500]]);
  });

  it.each(sides)('$kind: a linked loan counts whatever its type', ({ loanSide }) => {
    const balances = linkedLoanBalanceByAssetId(
      [{ id: 8, linkedLoanId: 1 }],
      [row({ type: 'PERSONAL' }), row({ id: 2, type: 'OTHER', currentBalance: 2500, [loanSide]: 8 })],
      loanSide,
    );
    expect([...balances]).toEqual([[8, 20500]]);
  });

  it.each(sides)('$kind: none when no loan is linked to it, and a loan linked to the other kind with the same id is not', ({ loanSide, otherSide }) => {
    const balances = linkedLoanBalanceByAssetId(
      [{ id: 8, linkedLoanId: null }, { id: 9, linkedLoanId: 99 }],
      [row(), row({ id: 2, [otherSide]: 8 }), row({ id: 3, [loanSide]: 7 })],
      loanSide,
    );
    expect([...balances]).toEqual([]);
  });

  it.each(sides)('$kind: a linked loan that is paid off is a balance of 0, not none', ({ loanSide }) => {
    const balances = linkedLoanBalanceByAssetId(
      [{ id: 8, linkedLoanId: null }],
      [row({ currentBalance: 0, [loanSide]: 8 })],
      loanSide,
    );
    expect([...balances]).toEqual([[8, 0]]);
  });

  it.each(sides)('$kind: each one gets its own loans only', ({ loanSide }) => {
    const balances = linkedLoanBalanceByAssetId(
      [{ id: 8, linkedLoanId: 1 }, { id: 9, linkedLoanId: null }],
      [row(), row({ id: 2, currentBalance: 2500, [loanSide]: 9 })],
      loanSide,
    );
    expect([...balances]).toEqual([[8, 18000], [9, 2500]]);
  });
});

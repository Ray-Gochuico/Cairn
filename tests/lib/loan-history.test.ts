import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Loan } from '@/types/schema';
import { LoanType } from '@/types/enums';
import { loanBalanceHistory } from '@/lib/loan-history';

const mortgage: Loan = {
  id: 1,
  householdId: 1,
  obligorPersonId: null,
  name: 'Test mortgage',
  type: LoanType.MORTGAGE,
  originalAmount: 400000,
  currentBalance: 350000,
  interestRate: 0.04,
  termMonths: 360,
  firstPaymentDate: '2020-06-01',
  monthlyPayment: 1909.66, // 30-year fixed at 4%, $400k principal
  extraPaymentDefault: 0,
  linkedPropertyId: null,
  linkedVehicleId: null,
};

// C174 (v1.8.0 W4, A2 chip (b)): the default-anchor tests below run on one
// literal local day, so every window end is a literal date, not the clock.
const TODAY_ISO = '2026-11-14';

describe('loanBalanceHistory', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${TODAY_ISO}T12:00:00`));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the current balance for a single-bucket query at "today"', () => {
    // v1.8.0 A-2′: the default anchor is the LOCAL day, so "today" is too (the UTC day
    // is the next local day on a US evening — a future bucket, not the anchor).
    const today = TODAY_ISO;
    const out = loanBalanceHistory(mortgage, today, today, 'DAY');
    expect(out).toHaveLength(1);
    expect(out[0].balance).toBeCloseTo(350000, 0);
  });

  it('walks backward — balance was higher 12+ months ago', () => {
    // Use a window that includes today as the anchor so the back-walk has somewhere to start.
    const oneYearAgo = '2025-11-14';
    const out = loanBalanceHistory(mortgage, oneYearAgo, TODAY_ISO, 'MONTH');
    expect(out.length).toBeGreaterThan(1);
    // Sorted ascending by bucketEnd; the most recent bucket holds currentBalance,
    // earlier buckets walk backward to a HIGHER balance.
    const earliest = out[0];
    const latest = out[out.length - 1];
    expect(earliest.balance).toBeGreaterThan(latest.balance);
  });

  it('returns 0 once the analytical walk goes beyond origination (balance reaches original)', () => {
    const today = TODAY_ISO;
    const out = loanBalanceHistory(mortgage, '1990-01-01', today, 'YEAR');
    // Some buckets should have balance == 0 (before the loan existed)
    expect(out.some((b) => b.balance === 0)).toBe(true);
  });

  it('handles a fully-paid loan (currentBalance=0)', () => {
    const today = TODAY_ISO;
    const out = loanBalanceHistory(
      { ...mortgage, currentBalance: 0 },
      '2025-01-01',
      today,
      'MONTH',
    );
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((b) => b.balance === 0)).toBe(true);
  });

  it('produces bucket ends sorted ascending', () => {
    const today = TODAY_ISO;
    const out = loanBalanceHistory(mortgage, '2024-01-01', today, 'MONTH');
    for (let i = 1; i < out.length; i++) {
      expect(out[i].bucketEnd > out[i - 1].bucketEnd).toBe(true);
    }
  });

  it('holds the balance flat at currentBalance for future buckets (no projection)', () => {
    // Force a window entirely in the future so every bucket is past the anchor.
    const future1 = '2027-01-01';
    const future2 = '2028-12-31';
    const out = loanBalanceHistory(mortgage, future1, future2, 'YEAR');
    expect(out.length).toBeGreaterThan(0);
    for (const row of out) {
      expect(row.balance).toBeCloseTo(mortgage.currentBalance, 6);
    }
  });

  it('honors an injected todayISO for the anchor', () => {
    // Injected today (2026-02-15) is MID-window: currentBalance is the balance
    // on 2026-02-15, so bucket ends on or after it hold flat (no forward
    // projection), and 2026-01-31, before the Feb 1 payment, is one month back.
    // A real-clock implementation would walk 2026-02-28/2026-03-31 back above
    // 350000 too, failing the flat assertions below.
    const out = loanBalanceHistory(mortgage, '2025-11-01', '2026-03-31', 'MONTH', '2026-02-15');
    expect(out.map((b) => b.bucketEnd)).toEqual([
      '2025-11-30',
      '2025-12-31',
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
    ]);
    expect(out[2].balance).toBeCloseTo(350742.99, 2); // one month before injected today
    expect(out[3].balance).toBeCloseTo(350000, 5); // future of injected today: flat
    expect(out[4].balance).toBeCloseTo(350000, 5); // future of injected today: flat
    expect(out[1].balance).toBeGreaterThan(out[2].balance);
    expect(out[0].balance).toBeGreaterThan(out[1].balance); // back-walked from injected today
  });

  it('weekly buckets inside one calendar month hold the balance flat', () => {
    // WEEK bucket ends: 2026-05-23, 2026-05-30, 2026-06-06 (anchor).
    const out = loanBalanceHistory(mortgage, '2026-05-20', '2026-06-12', 'WEEK', '2026-06-12');
    expect(out.map((b) => b.bucketEnd)).toEqual(['2026-05-23', '2026-05-30', '2026-06-06']);
    expect(out[2].balance).toBeCloseTo(350000, 0);
    // 05-30 → 06-06 crosses the May→June boundary: exactly one amortization step.
    expect(out[1].balance).toBeGreaterThan(350000);
    // 05-23 → 05-30 stays inside May: no step.
    expect(out[0].balance).toBeCloseTo(out[1].balance, 5);
  });

  it('1Y of WEEK buckets back-walks ~12 months, not ~52', () => {
    const week = loanBalanceHistory(mortgage, '2025-06-12', '2026-06-12', 'WEEK', '2026-06-12');
    const month = loanBalanceHistory(mortgage, '2025-06-12', '2026-06-12', 'MONTH', '2026-06-12');
    // Phase shift between Saturday ends and month ends allows ~1 step of drift;
    // the old bug produced ~$27,000 of drift.
    expect(Math.abs(week[0].balance - month[0].balance)).toBeLessThan(2500);
  });

  it('a nearly-new loan does not spuriously walk past origination on WEEK buckets', () => {
    const nearNew: Loan = { ...mortgage, currentBalance: 396000 };
    const out = loanBalanceHistory(nearNew, '2025-12-12', '2026-06-12', 'WEEK', '2026-06-12');
    // 6 month-boundary crossings ≈ +$3.5k back-walked — well under originalAmount.
    // The old per-week stepping took 26 steps and zeroed the whole window.
    expect(out[0].balance).toBeGreaterThan(0);
  });
});

describe('v1.8.0 A-2′: loanBalanceHistory\'s todayISO default is the LOCAL day (the anchor bucket)', () => {
  const ORIGINAL_TZ = process.env.TZ;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ;
    else process.env.TZ = ORIGINAL_TZ;
  });
  // LA_EVENING: Dec 31, 2025 19:00 PST — UTC day Jan 1. AKL_MORNING: Jan 1, 2026 09:00 NZDT — UTC day Dec 31.
  const laEvening = () => {
    process.env.TZ = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-01-01T03:00:00Z'));
  };
  const aklMorning = () => {
    process.env.TZ = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2025-12-31T20:00:00Z'));
  };
  // DAY buckets across the New-Year boundary. The anchor (the last bucket on or before
  // today) carries currentBalance; a bucket before it across a month boundary is one
  // amortization step back: 350,000 + (1,909.66 − 350,000 × 0.04 / 12) = 350,742.993….
  it('LA evening (Dec 31 locally): Dec 31 is the anchor and Jan 1 is held flat', () => {
    laEvening();
    const out = loanBalanceHistory(mortgage, '2025-12-31', '2026-01-01', 'DAY');
    expect(out.map((b) => b.bucketEnd)).toEqual(['2025-12-31', '2026-01-01']);
    expect(out[0].balance).toBeCloseTo(350000, 6);
    expect(out[1].balance).toBeCloseTo(350000, 6);
  });

  it('Auckland morning (Jan 1 locally): Jan 1 is the anchor and Dec 31 walks back one month', () => {
    aklMorning();
    const out = loanBalanceHistory(mortgage, '2025-12-31', '2026-01-01', 'DAY');
    expect(out[0].balance).toBeCloseTo(350742.99, 2);
    expect(out[1].balance).toBeCloseTo(350000, 6);
  });
});

describe('loanBalanceHistory: each point carries the balance on its own day (v1.8.0 app-r11 E1)', () => {
  const seedMortgage: Loan = {
    ...mortgage,
    name: 'Mortgage',
    originalAmount: 650000,
    currentBalance: 540000,
    interestRate: 0.0625,
    termMonths: 360,
    monthlyPayment: 4001,
  };
  const seedCarLoan: Loan = {
    ...mortgage,
    id: 2,
    name: 'Car Loan',
    type: LoanType.AUTO,
    originalAmount: 42000,
    currentBalance: 22000,
    interestRate: 0.049,
    termMonths: 60,
    monthlyPayment: 791,
  };
  const dayWalk = (loan: Loan, day: string, today: string) =>
    loanBalanceHistory(loan, day, today, 'DAY', today)[0].balance;
  const at = (rows: Array<{ bucketEnd: string; balance: number }>, day: string) =>
    rows.find((r) => r.bucketEnd === day)?.balance;

  it('the day walk from 2026-12-11 puts the December 1 payments between 2026-11-30 and 2026-12-01', () => {
    expect(dayWalk(seedMortgage, '2026-11-30', '2026-12-11')).toBeCloseTo(541188.5, 2);
    expect(dayWalk(seedCarLoan, '2026-11-30', '2026-12-11')).toBeCloseTo(22701.17, 2);
    expect(dayWalk(seedMortgage, '2026-12-01', '2026-12-11')).toBe(540000);
    expect(dayWalk(seedCarLoan, '2026-12-01', '2026-12-11')).toBe(22000);
  });

  it('at monthly points with today on 2026-12-11, 2026-11-30 is the balance before the December 1 payment, as the day walk gives', () => {
    const mortgageMonths = loanBalanceHistory(seedMortgage, '2026-11-30', '2026-12-31', 'MONTH', '2026-12-11');
    const carMonths = loanBalanceHistory(seedCarLoan, '2026-11-30', '2026-12-31', 'MONTH', '2026-12-11');
    expect(mortgageMonths.map((b) => b.bucketEnd)).toEqual(['2026-11-30', '2026-12-31']);
    expect(at(mortgageMonths, '2026-11-30')).toBeCloseTo(541188.5, 2);
    expect(at(carMonths, '2026-11-30')).toBeCloseTo(22701.17, 2);
    expect(at(mortgageMonths, '2026-11-30')).toBe(dayWalk(seedMortgage, '2026-11-30', '2026-12-11'));
    expect(at(carMonths, '2026-11-30')).toBe(dayWalk(seedCarLoan, '2026-11-30', '2026-12-11'));
    expect(at(mortgageMonths, '2026-12-31')).toBe(540000);
    expect(at(carMonths, '2026-12-31')).toBe(22000);
  });

  it('at weekly points with today on 2026-12-02, the 2026-11-28 point is the balance before the December 1 payment', () => {
    const mortgageWeeks = loanBalanceHistory(seedMortgage, '2026-11-16', '2026-12-05', 'WEEK', '2026-12-02');
    const carWeeks = loanBalanceHistory(seedCarLoan, '2026-11-16', '2026-12-05', 'WEEK', '2026-12-02');
    expect(mortgageWeeks.map((b) => b.bucketEnd)).toEqual(['2026-11-21', '2026-11-28', '2026-12-05']);
    expect(at(mortgageWeeks, '2026-11-28')).toBeCloseTo(541188.5, 2);
    expect(at(carWeeks, '2026-11-28')).toBeCloseTo(22701.17, 2);
    expect(at(mortgageWeeks, '2026-11-28')).toBe(dayWalk(seedMortgage, '2026-11-28', '2026-12-02'));
    expect(at(mortgageWeeks, '2026-11-21')).toBe(at(mortgageWeeks, '2026-11-28'));
    expect(at(mortgageWeeks, '2026-12-05')).toBe(540000);
    expect(at(carWeeks, '2026-12-05')).toBe(22000);
  });

  it('at quarterly and yearly points, a bucket end before today is one payment back per month edge between it and today', () => {
    const quarters = loanBalanceHistory(seedMortgage, '2026-07-01', '2026-12-31', 'QUARTER', '2026-12-11');
    const years = loanBalanceHistory(seedMortgage, '2025-01-01', '2026-12-31', 'YEAR', '2026-12-11');
    expect(quarters.map((b) => b.bucketEnd)).toEqual(['2026-09-30', '2026-12-31']);
    expect(years.map((b) => b.bucketEnd)).toEqual(['2025-12-31', '2026-12-31']);
    expect(at(quarters, '2026-09-30')).toBe(dayWalk(seedMortgage, '2026-09-30', '2026-12-11'));
    expect(at(years, '2025-12-31')).toBe(dayWalk(seedMortgage, '2025-12-31', '2026-12-11'));
    expect(at(quarters, '2026-12-31')).toBe(540000);
    expect(at(years, '2026-12-31')).toBe(540000);
  });

  it('a window that ends before today is walked back from today, not from its own last point', () => {
    const out = loanBalanceHistory(seedMortgage, '2026-10-01', '2026-11-30', 'MONTH', '2026-12-11');
    expect(out.map((b) => b.bucketEnd)).toEqual(['2026-10-31', '2026-11-30']);
    expect(at(out, '2026-11-30')).toBe(dayWalk(seedMortgage, '2026-11-30', '2026-12-11'));
    expect(at(out, '2026-10-31')).toBe(dayWalk(seedMortgage, '2026-10-31', '2026-12-11'));
  });
});

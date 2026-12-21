import { describe, it, expect } from 'vitest';
import {
  summarizeSpending,
  isRealSpending,
  effectiveSpendingAmount,
  type SpendingSummary,
} from '@/lib/spending-analysis';
import {
  summarizeSpendingForRange,
  rangeBounds,
  RANGE_OPTIONS,
  type SpendingRangeBounds,
  type SpendingWidgetSummary,
  type SpendingByCategory,
} from '@/lib/spending-widget';
import { summarizeBudget, budgetableCategories, type BudgetRow, type BudgetSummary } from '@/lib/budget-analysis';
import { cashflowWindow, type CashflowWindow } from '@/lib/cashflow';
import {
  rolling12mBaselineDetail,
  latestCompleteMonthBaseline,
  type RollingBaselineDetail,
} from '@/lib/expense-baseline';
import { MONTHLY_INPUT_GRACE_DAY } from '@/lib/input-pending';
import { filterByPersonId } from '@/lib/filter-by-view';
import { detectRecurring } from '@/lib/recurring';
import { rollingExpense } from '@/lib/cost-basis';
import { evaluateCarSignals } from '@/lib/interview/vehicle-signals';
import { SqliteAdapter } from '@/db/sqlite-adapter';
import { runMigrations, loadAllMigrations } from '@/db/migrations';
import { setDatabase } from '@/db/db';
import { seedSampleProfile } from '@/domain/sample-profile/sample-profile';
import { TransactionsRepo } from '@/domain/transactions';
import { CategoriesRepo } from '@/domain/categories';
import type { Category, Transaction } from '@/types/schema';
import { makeVehicle } from '../factories';
import { fixtureCtx } from './interview/fixture';
import {
  REFUNDS_AS_OF,
  REFUNDS_CATEGORIES,
  REFUNDS_HOUSEHOLD,
  REFUNDS_TODAY,
  refundsCategory as category,
  refundsRow as row,
} from '../helpers/refunds-household';

const CATS: Category[] = [
  ...REFUNDS_CATEGORIES,
  category(60, 'Home improvement', 'NEED'),
  category(3, 'Travel', 'WANT'),
  category(22, 'Airfare', 'WANT', { parentCategoryId: 3 }),
  category(40, 'Income', 'INCOME', { systemManaged: true }),
  category(90, 'Vacation fund', 'SAVINGS'),
];

const MARCH = { startInclusive: '2026-03-01', endInclusive: '2026-03-31' };
const MARCH_END = new Date('2026-03-31T12:00:00Z');

describe('R1: the worked household (refunds-1.json) through each of the six sums', () => {
  it('summarizeSpending: November 2,250 and December 100; NORTHGATE 90, AMAZON 0, GREEN BASKET 4,650', () => {
    const s = summarizeSpending(REFUNDS_HOUSEHOLD, REFUNDS_CATEGORIES, REFUNDS_AS_OF);
    expect(s.currentMonth).toBe('2026-12');
    expect(s.currentMonthTotal).toBe(100);
    expect(s.previousMonthTotal).toBe(2250);
    expect(s.monthlyTotals).toEqual([
      { month: '2026-10', total: 2390 },
      { month: '2026-11', total: 2250 },
      { month: '2026-12', total: 100 },
    ]);
    const cells = [...s.monthlyByCategory].sort((a, b) =>
      `${a.month}|${a.categoryId}`.localeCompare(`${b.month}|${b.categoryId}`));
    expect(cells).toEqual([
      { month: '2026-10', categoryId: 33, total: 2300 },
      { month: '2026-10', categoryId: 37, total: 90 },
      { month: '2026-11', categoryId: 33, total: 2250 },
      { month: '2026-11', categoryId: 37, total: 0 },
      { month: '2026-12', categoryId: 33, total: 100 },
      { month: '2026-12', categoryId: 37, total: 0 },
    ]);
    expect(s.topMerchants).toEqual([
      { merchant: 'GREEN BASKET', total: 4650, count: 3 },
      { merchant: 'NORTHGATE', total: 90, count: 2 },
      { merchant: 'AMAZON', total: 0, count: 1 },
    ]);
  });

  it('summarizeSpendingForRange: this month 100, last month 2,250, last 30 days 100, last 90 days and year to date 4,740; counts are purchases', () => {
    const total = (range: Parameters<typeof rangeBounds>[0]) =>
      summarizeSpendingForRange(REFUNDS_HOUSEHOLD, REFUNDS_CATEGORIES, rangeBounds(range, REFUNDS_AS_OF)).total;
    expect(total('this-month')).toBe(100);
    expect(total('last-month')).toBe(2250);
    expect(total('last-30')).toBe(100);
    expect(total('last-90')).toBe(4740);
    expect(total('ytd')).toBe(4740);
    expect(total('last-12')).toBe(4740);
    const dec = summarizeSpendingForRange(REFUNDS_HOUSEHOLD, REFUNDS_CATEGORIES, rangeBounds('this-month', REFUNDS_AS_OF));
    expect(dec.byCategory).toEqual([
      { categoryId: 33, name: 'Groceries', color: null, total: 100, count: 1 },
      { categoryId: 37, name: 'Shopping', color: null, total: 0, count: 1 },
    ]);
    expect(dec.totalCount).toBe(2);
    expect(dec.topByCount).toEqual({ name: 'Groceries', count: 1 });
  });

  it('summarizeBudget: November Shopping with a $300 budget is $0 spent, $300 left; the month is 2,250', () => {
    const cats = REFUNDS_CATEGORIES.map((c) => (c.id === 37 ? { ...c, monthlyBudget: 300 } : c));
    const nov = summarizeBudget(cats, REFUNDS_HOUSEHOLD, '2026-11');
    const shopping = nov.rows.find((r) => r.categoryId === 37)!;
    expect(shopping).toMatchObject({ actual: 0, budget: 300, remaining: 300, pct: 0, overBudget: false });
    expect(nov.rows.find((r) => r.categoryId === 33)!.actual).toBe(2250);
    expect(nov.totalActual).toBe(2250);
    expect(summarizeBudget(cats, REFUNDS_HOUSEHOLD, '2026-12').totalActual).toBe(100);
  });

  it('cashflowWindow: Money out over rows dated 2026-11-20 or later is 100, Groceries 100 and Shopping 0', () => {
    const cf = cashflowWindow(REFUNDS_HOUSEHOLD, 0, 30, REFUNDS_CATEGORIES, REFUNDS_AS_OF);
    expect(cf.outflow).toBe(100);
    expect(cf.net).toBe(-100);
    expect(cf.outflowByCategory).toEqual([
      { categoryId: 33, total: 100 },
      { categoryId: 37, total: 0 },
    ]);
  });

  it('rolling12mBaselineDetail: (2,390 + 2,250) / 2 = 2,320 from 2 months; latestCompleteMonthBaseline: 2,250', () => {
    expect(rolling12mBaselineDetail(REFUNDS_HOUSEHOLD, REFUNDS_CATEGORIES, REFUNDS_TODAY)).toEqual({
      average: 2320,
      monthsObserved: 2,
      window: { fromMonth: '2025-12', toMonth: '2026-11' },
      droppedFirstMonth: null,
    });
    expect(latestCompleteMonthBaseline(REFUNDS_HOUSEHOLD, REFUNDS_CATEGORIES, REFUNDS_TODAY)).toBe(2250);
  });
});

describe('R1 rule 2: every kind of negative row, and the March total each must give (purchases 100 Shopping, 50 Groceries, 40 Vacation fund)', () => {
  const base = [
    row(1, '2026-03-02', 'NORTHGATE', 100, 37),
    row(2, '2026-03-03', 'GREEN BASKET', 50, 33),
    row(3, '2026-03-04', 'TRAVEL CO', 40, 90),
  ];
  const cases: Array<[string, Transaction, number, number]> = [
    ['a Shopping (WANT) refund is taken off', row(9, '2026-03-15', 'R', -30, 37), 160, 120],
    ['a Groceries (NEED) refund is taken off', row(9, '2026-03-15', 'R', -30, 33), 160, 120],
    ['a refund in a user-made Savings-type category follows its purchase side', row(9, '2026-03-15', 'R', -30, 90), 160, 150],
    ['an uncategorized negative row changes nothing', row(9, '2026-03-15', 'R', -30, null), 190, 150],
    ['a negative row in Transfer changes nothing', row(9, '2026-03-15', 'R', -30, 41), 190, 150],
    ['a negative row in Income changes nothing', row(9, '2026-03-15', 'R', -30, 40), 190, 150],
    ['a negative row whose category id is not in the list changes nothing', row(9, '2026-03-15', 'R', -30, 999), 190, 150],
    ['a negative row awaiting reimbursement changes nothing', row(9, '2026-03-15', 'R', -30, 37, { reimbursable: true }), 190, 150],
    ['a negative row marked reimbursed is a refund at its full size', row(9, '2026-03-15', 'R', -30, 37, { reimbursable: true, reimbursedAt: '2026-03-20', reimbursedAmount: 10 }), 160, 120],
    ['a $0 row changes nothing', row(9, '2026-03-15', 'R', 0, 37), 190, 150],
  ];
  for (const [name, negative, total, budgetTotal] of cases) {
    it(`${name}: ${total} in each of the six sums, ${budgetTotal} on Budget`, () => {
      const rows = [...base, negative];
      expect(summarizeSpending(rows, CATS, MARCH_END).currentMonthTotal).toBe(total);
      expect(summarizeSpendingForRange(rows, CATS, MARCH).total).toBe(total);
      expect(cashflowWindow(rows, 0, 30, CATS, MARCH_END).outflow).toBe(total);
      expect(rolling12mBaselineDetail(rows, CATS, '2026-04-15').average).toBe(total);
      expect(latestCompleteMonthBaseline(rows, CATS, '2026-04-15')).toBe(total);
      expect(summarizeBudget(CATS, rows, '2026-03').totalActual).toBe(budgetTotal);
    });
  }
});

describe('R1 rules 3-5: a refund belongs to its own month, floors its category there at $0, and its remainder is dropped', () => {
  it('a refund larger than the month\'s purchases in its category lowers no other category, month or total (attack 1)', () => {
    const rows = [
      row(1, '2026-03-02', 'NORTHGATE', 60, 37),
      row(2, '2026-03-03', 'GREEN BASKET', 100, 33),
      row(3, '2026-03-10', 'NORTHGATE', -90, 37),
      row(4, '2026-04-05', 'GREEN BASKET', 80, 33),
    ];
    const s = summarizeSpending(rows, CATS, new Date('2026-04-20T12:00:00Z'));
    expect(s.monthlyTotals).toEqual([{ month: '2026-03', total: 100 }, { month: '2026-04', total: 80 }]);
    expect(s.monthlyByCategory.find((c) => c.month === '2026-03' && c.categoryId === 37)?.total).toBe(0);
    expect(s.monthlyByCategory.find((c) => c.month === '2026-03' && c.categoryId === 33)?.total).toBe(100);
    expect(summarizeSpendingForRange(rows, CATS, MARCH).total).toBe(100);
    expect(cashflowWindow(rows.slice(0, 3), 0, 30, CATS, MARCH_END).outflow).toBe(100);
    const budget = summarizeBudget(CATS, rows, '2026-03');
    expect(budget.rows.find((r) => r.categoryId === 37)!.actual).toBe(0);
    expect(budget.totalActual).toBe(100);
    expect(rolling12mBaselineDetail(rows, CATS, '2026-05-10').average).toBe(90);
    expect(latestCompleteMonthBaseline(rows, CATS, '2026-05-10')).toBe(80);
  });

  it('a refund on the 1st of the month after its purchase leaves last month gross and this month\'s category at $0, unlisted (attack 2)', () => {
    const rows = [
      row(1, '2026-02-27', 'NORTHGATE', 200, 37),
      row(2, '2026-03-01', 'NORTHGATE', -200, 37),
      row(3, '2026-03-04', 'GREEN BASKET', 50, 33),
    ];
    const s = summarizeSpending(rows, CATS, new Date('2026-03-20T12:00:00Z'));
    expect(s.previousMonthTotal).toBe(200);
    expect(s.currentMonthTotal).toBe(50);
    expect(s.monthlyByCategory.some((c) => c.month === '2026-03' && c.categoryId === 37)).toBe(false);
    const march = summarizeSpendingForRange(rows, CATS, MARCH);
    expect(march.byCategory.map((c) => c.categoryId)).toEqual([33]);
    expect(march.total).toBe(50);
    const window = cashflowWindow(rows, 0, 30, CATS, new Date('2026-03-20T12:00:00Z'));
    expect(window.outflow).toBe(250);
    expect(window.outflowByCategory).toEqual([{ categoryId: 37, total: 200 }, { categoryId: 33, total: 50 }]);
    expect(summarizeBudget(CATS, rows, '2026-03').rows.find((r) => r.categoryId === 37)!.actual).toBe(0);
  });

  it('a refund-only category-month is neither listed nor counted; a fully refunded one stays listed at $0', () => {
    const rows = [
      row(1, '2026-03-02', 'GREEN BASKET', 70, 33),
      row(2, '2026-03-05', 'NORTHGATE', -25, 37),
      row(3, '2026-03-06', 'TRAVEL CO', 40, 90),
      row(4, '2026-03-07', 'TRAVEL CO', -40, 90),
    ];
    const march = summarizeSpendingForRange(rows, CATS, MARCH);
    expect(march.byCategory.map((c) => [c.categoryId, c.total, c.count])).toEqual([[33, 70, 1], [90, 0, 1]]);
    expect(march.totalCount).toBe(2);
    const s = summarizeSpending(rows, CATS, MARCH_END);
    expect(s.topMerchants).toEqual([
      { merchant: 'GREEN BASKET', total: 70, count: 1 },
      { merchant: 'TRAVEL CO', total: 0, count: 1 },
    ]);
    expect(cashflowWindow(rows, 0, 30, CATS, MARCH_END).outflowByCategory.map((c) => c.categoryId)).toEqual([33, 90]);
  });
});

describe('R1 rule 8: a category-month whose purchases and refunds are equal to the cent is exactly $0', () => {
  const rows = [
    row(1, '2026-02-10', 'GREEN BASKET', 50, 33),
    row(2, '2026-03-02', 'NORTHGATE', 0.1, 37),
    row(3, '2026-03-05', 'NORTHGATE', 0.2, 37),
    row(4, '2026-03-09', 'NORTHGATE', -0.3, 37),
  ];

  it('0.10 + 0.20 − 0.30 is exactly 0 in every sum, and the category stays listed', () => {
    const s = summarizeSpending(rows, CATS, new Date('2026-03-20T12:00:00Z'));
    expect(Object.is(s.currentMonthTotal, 0)).toBe(true);
    expect(s.previousMonthTotal).toBe(50);
    expect(Object.is(s.monthlyByCategory.find((c) => c.month === '2026-03')!.total, 0)).toBe(true);
    const march = summarizeSpendingForRange(rows, CATS, MARCH);
    expect(march.byCategory).toEqual([{ categoryId: 37, name: 'Shopping', color: null, total: 0, count: 2 }]);
    expect(Object.is(march.total, 0)).toBe(true);
    expect(Object.is(cashflowWindow(rows.slice(1), 0, 30, CATS, MARCH_END).outflow, 0)).toBe(true);
    expect(Object.is(summarizeBudget(CATS, rows, '2026-03').rows.find((r) => r.categoryId === 37)!.actual, 0)).toBe(true);
    expect(Object.is(latestCompleteMonthBaseline(rows, CATS, '2026-04-15'), 0)).toBe(true);
  });

  it('a fully refunded last month is exactly 0, so the hero\'s no-prior-month rule is not fooled by a fraction of a cent', () => {
    const lastMonth = summarizeSpendingForRange(rows, CATS, rangeBounds('last-month', new Date('2026-04-10T12:00:00Z')));
    expect(Object.is(lastMonth.total, 0)).toBe(true);
    expect(lastMonth.total <= 0).toBe(true);
  });
});

describe('R1 attacks', () => {
  it('a refund filed to the parent (Travel) while the purchase is in its child (Airfare) nets nothing and adds no $0 Travel row on Budget', () => {
    const rows = [row(1, '2026-03-02', 'SKYWAYS', 500, 22), row(2, '2026-03-10', 'SKYWAYS', -500, 3)];
    const budget = summarizeBudget(CATS, rows, '2026-03');
    expect(budget.rows.find((r) => r.categoryId === 22)!.actual).toBe(500);
    expect(budget.rows.some((r) => r.categoryId === 3)).toBe(false);
    expect(budget.totalActual).toBe(500);
    expect(summarizeSpending(rows, CATS, MARCH_END).currentMonthTotal).toBe(500);
  });

  it('a purchase marked reimbursed in full plus its imported refund takes the money off twice: the second purchase reads $0 (the named double subtraction)', () => {
    const rows = [
      row(1, '2026-03-02', 'NORTHGATE', 400, 37, { reimbursable: true, reimbursedAt: '2026-03-12', reimbursedAmount: 400 }),
      row(2, '2026-03-12', 'NORTHGATE', -400, 37),
      row(3, '2026-03-15', 'NORTHGATE', 100, 37),
    ];
    expect(summarizeSpending(rows, CATS, MARCH_END).currentMonthTotal).toBe(0);
    expect(summarizeBudget(CATS, rows, '2026-03').rows.find((r) => r.categoryId === 37)!.actual).toBe(0);
  });

  it('the widget\'s account filter and merchant search cover the rows they cover today: a purchase seen without its refund is gross, a refund seen alone lists nothing', () => {
    const rows = [
      row(1, '2026-03-03', 'AMAZON.COM', 400, 37, { sourceAccountId: 1 }),
      row(2, '2026-03-10', 'AMZN REFUND', -400, 37, { sourceAccountId: 2 }),
    ];
    const shopping = (s: SpendingWidgetSummary) => s.byCategory.map((c) => [c.categoryId, c.total]);
    expect(shopping(summarizeSpendingForRange(rows, CATS, MARCH))).toEqual([[37, 0]]);
    expect(shopping(summarizeSpendingForRange(rows, CATS, MARCH, { merchantQuery: 'amazon' }))).toEqual([[37, 400]]);
    expect(shopping(summarizeSpendingForRange(rows, CATS, MARCH, { merchantQuery: 'refund' }))).toEqual([]);
    expect(shopping(summarizeSpendingForRange(rows, CATS, MARCH, { accountId: 1 }))).toEqual([[37, 400]]);
    expect(summarizeSpendingForRange(rows, CATS, MARCH, { accountId: 2 })).toEqual({ total: 0, totalCount: 0, byCategory: [], topByCount: null });
  });

  it('top merchants net only within one merchant name: a refund saved under another wording lowers the month, not the bar', () => {
    const rows = [
      row(1, '2026-03-03', 'AMAZON.COM', 400, 37),
      row(2, '2026-03-10', 'AMZN REFUND', -400, 37),
    ];
    const s = summarizeSpending(rows, CATS, MARCH_END);
    expect(s.currentMonthTotal).toBe(0);
    expect(s.topMerchants).toEqual([{ merchant: 'AMAZON.COM', total: 400, count: 1 }]);
  });

  it('person views: a purchase filed to p1 with its refund left Joint nets in Household only', () => {
    const persons = [{ id: 1 }, { id: 2 }];
    const rows = [
      row(1, '2026-05-03', 'NORTHGATE', 400, 37, { personId: 1 }),
      row(2, '2026-05-10', 'NORTHGATE', -400, 37, { personId: null }),
      row(3, '2026-05-04', 'GREEN BASKET', 100, 33, { personId: 2 }),
    ];
    const asOf = new Date('2026-05-20T12:00:00Z');
    const view = (filter: 'household' | 'p1' | 'p2' | 'joint') => {
      const visible = filterByPersonId(rows, filter, persons);
      return {
        hero: summarizeSpendingForRange(visible, CATS, rangeBounds('this-month', asOf)).total,
        shoppingRow: summarizeBudget(CATS, visible, '2026-05').rows.find((r) => r.categoryId === 37)!.actual,
        moneyOut: cashflowWindow(visible, 0, 30, CATS, asOf).outflow,
      };
    };
    expect(view('household')).toEqual({ hero: 100, shoppingRow: 0, moneyOut: 100 });
    expect(view('p1')).toEqual({ hero: 400, shoppingRow: 400, moneyOut: 400 });
    expect(view('p2')).toEqual({ hero: 100, shoppingRow: 0, moneyOut: 100 });
    expect(view('joint')).toEqual({ hero: 0, shoppingRow: 0, moneyOut: 0 });
  });

  it('a 12-month history with a refund-only month and a fully refunded month: 2 months observed, average 500, latest month 0', () => {
    const rows = [
      row(1, '2026-08-03', 'GREEN BASKET', 1000, 33),
      row(2, '2026-09-12', 'NORTHGATE', -50, 37),
      row(3, '2026-10-04', 'NORTHGATE', 300, 37),
      row(4, '2026-10-09', 'NORTHGATE', -300, 37),
    ];
    const detail = rolling12mBaselineDetail(rows, CATS, '2026-11-15');
    expect(detail.monthsObserved).toBe(2);
    expect(detail.average).toBe(500);
    expect(latestCompleteMonthBaseline(rows, CATS, '2026-11-15')).toBe(0);
  });
});

describe('R1 rule 10: room for a left-out category (excludeCategoryIds)', () => {
  const rows = [
    row(1, '2026-09-02', 'GREEN BASKET', 500, 33),
    row(2, '2026-10-03', 'BUILDERS', 1000, 60),
    row(3, '2026-10-20', 'BUILDERS', -200, 60),
    row(4, '2026-11-04', 'GREEN BASKET', 300, 33),
    row(5, '2026-11-06', 'BUILDERS', 700, 60),
    row(6, '2026-11-08', 'BUILDERS', -100, 60),
  ];
  const leftOut = new Set([60]);

  it('a left-out category\'s purchase still marks its month; neither its purchase nor its refund is in the sum', () => {
    const detail = rolling12mBaselineDetail(rows, CATS, REFUNDS_TODAY, leftOut);
    expect(detail.monthsObserved).toBe(3);
    expect(detail.average).toBe(800 / 3);
    expect(latestCompleteMonthBaseline(rows, CATS, REFUNDS_TODAY, leftOut)).toBe(300);
  });

  it('without the argument the category counts, its refunds netted in their own months', () => {
    expect(rolling12mBaselineDetail(rows, CATS, REFUNDS_TODAY).average).toBe((500 + 800 + 900) / 3);
    expect(latestCompleteMonthBaseline(rows, CATS, REFUNDS_TODAY)).toBe(900);
  });
});

describe('R1 rule 9: readers that stay as they are (guards; they pass before and after)', () => {
  it('Subscriptions ignore credits: a negative NETFLIX row changes no recurring group', () => {
    const cats = [...CATS, category(39, 'Subscriptions', 'WANT')];
    const charges = ['2026-01-09', '2026-02-09', '2026-03-09'].map((d, i) => row(i + 1, d, 'NETFLIX', 15.49, 39));
    expect(detectRecurring([...charges, row(9, '2026-03-12', 'NETFLIX', -15.49, 39)], cats)).toEqual(detectRecurring(charges, cats));
  });

  it('a vehicle\'s rolling expense counts a linked credit nowhere', () => {
    const rows = [
      row(1, '2026-03-02', 'SHOP', 300, 33, { vehicleId: 1 }),
      row(2, '2026-03-09', 'SHOP', -100, 33, { vehicleId: 1 }),
    ];
    expect(rollingExpense(rows, { vehicleId: 1 }, 12, CATS, MARCH_END)).toBe(300);
  });

  it('the interview\'s car-repair figure counts a negative repair row nowhere', () => {
    const cats = [
      { id: 2, name: 'Vehicles', parentCategoryId: null, type: 'NEED' },
      { id: 18, name: 'Vehicle Maintenance', parentCategoryId: 2, type: 'NEED' },
    ] as never[];
    const tx = (date: string, amount: number) =>
      ({ date, amount, categoryId: 18, vehicleId: 1, reimbursable: false, reimbursedAt: null } as never);
    const r = evaluateCarSignals(
      fixtureCtx({ vehicles: [makeVehicle({ id: 1, year: 2024 })], categories: cats, transactions: [tx('2026-05-01', 900), tx('2026-05-20', -400)] }),
      1,
    );
    expect(r.facts.repair12mDollars).toBe(900);
  });
});

function oldSummarizeSpending(transactions: Transaction[], categories: Category[], asOf: Date): SpendingSummary {
  const byId = new Map<number, Category>();
  for (const c of categories) if (c.id != null) byId.set(c.id, c);
  const spend = transactions.filter((t) => isRealSpending(t, byId));
  const monthCat = new Map<string, number>();
  const monthTot = new Map<string, number>();
  const merchant = new Map<string, { total: number; count: number }>();
  for (const t of spend) {
    const amt = effectiveSpendingAmount(t);
    const m = t.date.slice(0, 7);
    const ck = `${m}|${t.categoryId ?? 0}`;
    monthCat.set(ck, (monthCat.get(ck) ?? 0) + amt);
    monthTot.set(m, (monthTot.get(m) ?? 0) + amt);
    const mk = t.merchant.toUpperCase();
    const cur = merchant.get(mk) ?? { total: 0, count: 0 };
    merchant.set(mk, { total: cur.total + amt, count: cur.count + 1 });
  }
  const monthlyByCategory = [...monthCat.entries()].map(([k, total]) => {
    const [month, cid] = k.split('|');
    return { month, categoryId: cid === '0' ? null : Number(cid), total };
  });
  const monthlyTotals = [...monthTot.entries()].map(([month, total]) => ({ month, total })).sort((a, b) => a.month.localeCompare(b.month));
  const topMerchants = [...merchant.entries()]
    .map(([m, v]) => ({ merchant: m, total: v.total, count: v.count }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);
  const currentMonth = asOf.toISOString().slice(0, 7);
  const prevMonth = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  return {
    monthlyByCategory, monthlyTotals, topMerchants, currentMonth,
    currentMonthTotal: monthTot.get(currentMonth) ?? 0,
    previousMonthTotal: monthTot.get(prevMonth) ?? 0,
  };
}

function oldSummarizeSpendingForRange(
  transactions: Transaction[],
  categories: Category[],
  range: SpendingRangeBounds,
  options: { accountId?: number | null; merchantQuery?: string } = {},
): SpendingWidgetSummary {
  const byId = new Map<number, Category>();
  for (const c of categories) if (c.id != null) byId.set(c.id, c);
  const merchantNeedle = options.merchantQuery?.trim().toUpperCase() ?? '';
  const accountFilter = options.accountId ?? null;
  const inRange = transactions.filter((t) => {
    if (t.date < range.startInclusive) return false;
    if (t.date > range.endInclusive) return false;
    if (!isRealSpending(t, byId)) return false;
    if (accountFilter != null && t.sourceAccountId !== accountFilter) return false;
    if (merchantNeedle && !t.merchant.toUpperCase().includes(merchantNeedle)) return false;
    return true;
  });
  const buckets = new Map<number | 'NONE', { total: number; count: number }>();
  for (const t of inRange) {
    const key: number | 'NONE' = t.categoryId ?? 'NONE';
    const cur = buckets.get(key) ?? { total: 0, count: 0 };
    cur.total += effectiveSpendingAmount(t);
    cur.count += 1;
    buckets.set(key, cur);
  }
  const byCategory: SpendingByCategory[] = [];
  for (const [key, agg] of buckets) {
    if (key === 'NONE') {
      byCategory.push({ categoryId: null, name: 'Uncategorized', color: null, total: agg.total, count: agg.count });
      continue;
    }
    const cat = byId.get(key);
    byCategory.push({ categoryId: key, name: cat?.name ?? `Category ${key}`, color: cat?.color ?? null, total: agg.total, count: agg.count });
  }
  byCategory.sort((a, b) => b.total - a.total || b.count - a.count);
  const total = byCategory.reduce((sum, c) => sum + c.total, 0);
  const totalCount = byCategory.reduce((sum, c) => sum + c.count, 0);
  const topByCount = [...byCategory].sort((a, b) => b.count - a.count || b.total - a.total)[0] ?? null;
  return { total, totalCount, byCategory, topByCount: topByCount ? { name: topByCount.name, count: topByCount.count } : null };
}

function oldSummarizeBudget(categories: Category[], transactions: Transaction[], month: string): BudgetSummary {
  const byId = new Map<number, Category>();
  for (const c of categories) if (c.id != null) byId.set(c.id, c);
  const actualByCat = new Map<number, number>();
  for (const t of transactions) {
    if (t.date.slice(0, 7) !== month) continue;
    if (t.categoryId == null) continue;
    if (!isRealSpending(t, byId)) continue;
    actualByCat.set(t.categoryId, (actualByCat.get(t.categoryId) ?? 0) + effectiveSpendingAmount(t));
  }
  const toRow = (c: Category, categoryId: number, actual: number): BudgetRow => {
    const budget = c.monthlyBudget;
    return {
      categoryId, categoryName: c.name, parentCategoryId: c.parentCategoryId, budget, actual,
      remaining: budget != null ? budget - actual : null,
      pct: budget != null && budget > 0 ? actual / budget : null,
      overBudget: budget != null && actual > budget,
    };
  };
  const rows: BudgetRow[] = budgetableCategories(categories).map((c) => toRow(c, c.id as number, actualByCat.get(c.id as number) ?? 0));
  const leafIds = new Set(rows.map((r) => r.categoryId));
  const parentIds = new Set(categories.map((c) => c.parentCategoryId).filter((p): p is number => p != null));
  for (const [catId, actual] of actualByCat) {
    if (leafIds.has(catId) || !parentIds.has(catId)) continue;
    const cat = byId.get(catId);
    if (!cat) continue;
    rows.push(toRow(cat, catId, actual));
  }
  return { month, rows, totalBudget: rows.reduce((s, r) => s + (r.budget ?? 0), 0), totalActual: rows.reduce((s, r) => s + r.actual, 0) };
}

function oldCashflowWindow(transactions: Transaction[], inflow: number, windowDays: number, categories: Category[], asOf: Date): CashflowWindow {
  const categoriesById = new Map<number, Category>();
  for (const c of categories) if (c.id != null) categoriesById.set(c.id, c);
  const cutoff = new Date(asOf.getTime() - windowDays * 86_400_000).toISOString().slice(0, 10);
  const inWindow = transactions.filter((t) => t.date >= cutoff && isRealSpending(t, categoriesById));
  const outflow = inWindow.reduce((s, t) => s + effectiveSpendingAmount(t), 0);
  const byCat = new Map<number | null, number>();
  for (const t of inWindow) byCat.set(t.categoryId, (byCat.get(t.categoryId) ?? 0) + effectiveSpendingAmount(t));
  return { inflow, outflow, net: inflow - outflow, outflowByCategory: [...byCat.entries()].map(([categoryId, total]) => ({ categoryId, total })) };
}

function monthFromIndex(idx: number): string {
  return `${String(Math.floor(idx / 12)).padStart(4, '0')}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

function oldRolling12mBaselineDetail(transactions: Transaction[], categories: Category[], asOfISO: string): RollingBaselineDetail {
  const byId = new Map<number, Category>();
  for (const c of categories) if (c.id != null) byId.set(c.id, c);
  const asOfMonth = asOfISO.slice(0, 7);
  const asOfIdx = Number(asOfMonth.slice(0, 4)) * 12 + (Number(asOfMonth.slice(5, 7)) - 1);
  const window = { fromMonth: monthFromIndex(asOfIdx - 12), toMonth: monthFromIndex(asOfIdx - 1) };
  const byMonth = new Map<string, number>();
  let earliestRealDate: string | null = null;
  for (const t of transactions) {
    if (!isRealSpending(t, byId)) continue;
    if (earliestRealDate === null || t.date < earliestRealDate) earliestRealDate = t.date;
    const month = t.date.slice(0, 7);
    if (month < window.fromMonth || month > window.toMonth) continue;
    byMonth.set(month, (byMonth.get(month) ?? 0) + effectiveSpendingAmount(t));
  }
  let droppedFirstMonth: string | null = null;
  if (earliestRealDate !== null) {
    const firstMonth = earliestRealDate.slice(0, 7);
    if (byMonth.has(firstMonth) && Number(earliestRealDate.slice(8, 10)) > MONTHLY_INPUT_GRACE_DAY) {
      byMonth.delete(firstMonth);
      droppedFirstMonth = firstMonth;
    }
  }
  if (byMonth.size === 0) return { average: 0, monthsObserved: 0, window, droppedFirstMonth };
  let total = 0;
  for (const v of byMonth.values()) total += v;
  return { average: total / byMonth.size, monthsObserved: byMonth.size, window, droppedFirstMonth };
}

function oldLatestCompleteMonthBaseline(transactions: Transaction[], categories: Category[], asOfISO: string): number {
  const byId = new Map<number, Category>();
  for (const c of categories) if (c.id != null) byId.set(c.id, c);
  const asOfMonth = asOfISO.slice(0, 7);
  const byMonth = new Map<string, number>();
  for (const t of transactions) {
    if (!isRealSpending(t, byId)) continue;
    const month = t.date.slice(0, 7);
    if (month >= asOfMonth) continue;
    byMonth.set(month, (byMonth.get(month) ?? 0) + effectiveSpendingAmount(t));
  }
  if (byMonth.size === 0) return 0;
  let latest = '';
  for (const k of byMonth.keys()) if (k > latest) latest = k;
  return byMonth.get(latest) ?? 0;
}

function expectSixSumsUnchanged(rows: Transaction[], categories: Category[], todayISO: string): void {
  const asOf = new Date(`${todayISO}T12:00:00Z`);
  expect(summarizeSpending(rows, categories, asOf)).toStrictEqual(oldSummarizeSpending(rows, categories, asOf));
  const filters: Array<{ accountId?: number | null; merchantQuery?: string }> = [{}, { accountId: 1 }, { merchantQuery: 'ba' }];
  for (const { value } of RANGE_OPTIONS) {
    for (const f of filters) {
      const bounds = rangeBounds(value, asOf);
      expect(summarizeSpendingForRange(rows, categories, bounds, f)).toStrictEqual(oldSummarizeSpendingForRange(rows, categories, bounds, f));
    }
  }
  for (const month of new Set(rows.map((t) => t.date.slice(0, 7)))) {
    expect(summarizeBudget(categories, rows, month)).toStrictEqual(oldSummarizeBudget(categories, rows, month));
  }
  for (const days of [30, 90]) {
    expect(cashflowWindow(rows, 1234.56, days, categories, asOf)).toStrictEqual(oldCashflowWindow(rows, 1234.56, days, categories, asOf));
  }
  expect(rolling12mBaselineDetail(rows, categories, todayISO)).toStrictEqual(oldRolling12mBaselineDetail(rows, categories, todayISO));
  expect(Object.is(
    latestCompleteMonthBaseline(rows, categories, todayISO),
    oldLatestCompleteMonthBaseline(rows, categories, todayISO),
  )).toBe(true);
}

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rowsWithoutRefunds(seed: number): Transaction[] {
  const rand = seeded(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const months = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  const purchaseCats = [33, 37, 90, 3, 22, 60, 40, 41, 999, null] as const;
  const nonRefundNegativeCats = [null, 40, 41, 999] as const;
  const merchants = ['GREEN BASKET', 'NORTHGATE', 'Bayline', 'amazon', 'Corner Cafe'];
  const n = 1 + Math.floor(rand() * 60);
  const out: Transaction[] = [];
  for (let i = 0; i < n; i++) {
    const date = `${pick(months)}-${String(1 + Math.floor(rand() * 28)).padStart(2, '0')}`;
    const cents = 1 + Math.floor(rand() * 250000);
    const kind = rand();
    const over: Partial<Transaction> = { sourceAccountId: pick([1, 2, null]), personId: pick([1, 2, null]) };
    if (kind < 0.7) {
      const reimb = rand();
      if (reimb < 0.1) Object.assign(over, { reimbursable: true });
      else if (reimb < 0.2) Object.assign(over, { reimbursable: true, reimbursedAt: date, reimbursedAmount: Math.floor(rand() * cents * 1.2) / 100 });
      out.push(row(i + 1, date, pick(merchants), cents / 100, pick(purchaseCats), over));
    } else if (kind < 0.9) {
      out.push(row(i + 1, date, pick(merchants), -cents / 100, pick(nonRefundNegativeCats), over));
    } else if (kind < 0.95) {
      out.push(row(i + 1, date, pick(merchants), -cents / 100, pick([33, 37, 90]), { ...over, reimbursable: true }));
    } else {
      out.push(row(i + 1, date, pick(merchants), 0, pick(purchaseCats), over));
    }
  }
  return out;
}

describe('R1 rule 8: with no categorized refund among the rows, every one of the six sums gives today\'s number to the last digit', () => {
  it('200 seeded row sets (purchases in every category kind, reimbursements, uncategorized, Transfer, Income, unknown-category and awaiting negatives, $0 rows)', () => {
    for (let seed = 1; seed <= 200; seed++) {
      expectSixSumsUnchanged(rowsWithoutRefunds(seed), CATS, REFUNDS_TODAY);
    }
  });

  it('the sample household (seeded for 2026-12-20): every one of the six sums gives today\'s number', async () => {
    const db = new SqliteAdapter(':memory:');
    setDatabase(db);
    await runMigrations(db, await loadAllMigrations());
    await seedSampleProfile(db, { todayISO: REFUNDS_TODAY });
    const rows = await new TransactionsRepo(db).list();
    const categories = await new CategoriesRepo(db).list();
    expect(rows.some((t) => t.amount < 0)).toBe(false);
    expectSixSumsUnchanged(rows, categories, REFUNDS_TODAY);
    await db.close();
  });
});

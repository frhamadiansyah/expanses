import { describe, expect, it } from 'vitest';
import {
  APART_END_KEY,
  APART_KEY,
  categoryKey,
  compactMinor,
  INVESTMENTS_KEY,
  isEmptyFlow,
  NOT_SPENT_KEY,
  OTHER_INCOME_KEY,
  OTHERS_KEY,
  OVER_KEY,
  type OverviewFlow,
  overviewFlow,
  partKey,
  ROLLOVER_KEY,
  SAVINGS_KEY,
  sourceKey,
} from './money-flow';

/** Invented month: Rp 26.500.000 in from pay and a side job. */
const pay = [
  { key: 'salary', name: 'Salary', amountMinor: 25_000_000 },
  { key: 'freelance', name: 'Freelance', amountMinor: 1_500_000 },
];

/** Spending categories, each by part: Household is mostly essential with a lifestyle child. */
const month = [
  { key: 'home', name: 'Home loan', parts: { essential: 5_500_000 }, categoryId: 'home' },
  { key: 'household', name: 'Household', parts: { essential: 4_000_000, lifestyle: 900_000 }, categoryId: 'household' },
  { key: 'food', name: 'Food & beverage', parts: { lifestyle: 3_400_000 }, categoryId: 'food' },
  { key: 'insurance', name: 'Insurance', parts: { debtsSavings: 1_200_000 }, categoryId: 'insurance' },
  { key: 'utilities', name: 'Utilities', parts: { essential: 1_100_000 }, categoryId: 'utilities' },
  { key: 'fun', name: 'Entertainment', parts: { lifestyle: 600_000 }, categoryId: 'fun' },
  { key: 'gifts', name: 'Gifts', parts: { lifestyle: 300_000 }, categoryId: 'gifts' },
];

const node = (flow: OverviewFlow, key: string) => flow.columns.flat().find((each) => each.key === key);
const linksInto = (flow: OverviewFlow, key: string) => flow.links.filter((link) => link.target === key).reduce((sum, link) => sum + link.amountMinor, 0);
const linksOutOf = (flow: OverviewFlow, key: string) => flow.links.filter((link) => link.source === key).reduce((sum, link) => sum + link.amountMinor, 0);
const columnTotal = (flow: OverviewFlow, column: number) => flow.columns[column]!.reduce((sum, each) => sum + each.amountMinor, 0);

/** Money in is money out: the sources and the right-hand column run the whole height, the middle all but Not spent. */
function expectFullColumns(flow: OverviewFlow) {
  expect(columnTotal(flow, 0)).toBe(flow.totalMinor);
  expect(columnTotal(flow, 1) + flow.notSpentMinor).toBe(flow.totalMinor);
  expect(columnTotal(flow, 2)).toBe(flow.totalMinor);
  expect(flow.totalMinor).toBe(Math.max(flow.incomeMinor, flow.spentMinor + flow.apartMinor) + flow.rolloverMinor);
  // Every bar sends out what it is and takes in what it is.
  for (const each of flow.columns[0]) expect(linksOutOf(flow, each.key)).toBe(each.amountMinor);
  for (const each of flow.columns[1]) {
    expect(linksInto(flow, each.key)).toBe(each.amountMinor);
    expect(linksOutOf(flow, each.key)).toBe(each.amountMinor);
  }
  for (const each of flow.columns[2]) expect(linksInto(flow, each.key)).toBe(each.amountMinor);
}

describe('overviewFlow', () => {
  it('runs the income categories straight into the parts, and the parts into categories, in three columns', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 5 });
    expect(flow.columns).toHaveLength(3);
    expect(flow.columns[0].map((each) => each.name)).toEqual(['Salary', 'Freelance']);
    expect(flow.columns[1].map((each) => each.name)).toEqual(['Essential', 'Lifestyle', 'Debts & savings']);
    expect(node(flow, partKey('essential'))!.amountMinor).toBe(10_600_000);
    expect(node(flow, partKey('lifestyle'))!.amountMinor).toBe(5_200_000);
    expect(node(flow, partKey('debtsSavings'))!.amountMinor).toBe(1_200_000);
    expect(flow.incomeMinor).toBe(26_500_000);
    expect(flow.spentMinor).toBe(17_000_000);
    expect(flow.totalMinor).toBe(26_500_000);
    // No Income bar: nothing in any column but sources, parts and ends.
    expect(flow.columns.flat().map((each) => each.key)).not.toContain('income');
    expectFullColumns(flow);
  });

  it('fills the parts from the top down, the salary first, then the next source', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 5 });
    // Salary's Rp 25.000.000 covers all three parts (Rp 17.000.000) and the first Rp 8.000.000 not spent; Freelance the rest.
    expect(flow.links.filter((link) => link.source === sourceKey('salary'))).toEqual([
      { source: sourceKey('salary'), target: partKey('essential'), amountMinor: 10_600_000 },
      { source: sourceKey('salary'), target: partKey('lifestyle'), amountMinor: 5_200_000 },
      { source: sourceKey('salary'), target: partKey('debtsSavings'), amountMinor: 1_200_000 },
      { source: sourceKey('salary'), target: NOT_SPENT_KEY, amountMinor: 8_000_000 },
    ]);
    expect(flow.links.filter((link) => link.source === sourceKey('freelance'))).toEqual([{ source: sourceKey('freelance'), target: NOT_SPENT_KEY, amountMinor: 1_500_000 }]);
  });

  it('draws the salary first whatever its size, the other sources biggest first', () => {
    const sources = [
      { key: 'bonus', name: 'Bonus', amountMinor: 30_000_000 },
      { key: 'salary', name: 'Salary', amountMinor: 10_000_000, rank: 0 },
      { key: 'rent', name: 'Rent received', amountMinor: 2_000_000 },
      { key: 'freelance', name: 'Freelance', amountMinor: 5_000_000 },
    ];
    const flow = overviewFlow(sources, month, null, { topCategories: 5 });
    expect(flow.columns[0].map((each) => each.name)).toEqual(['Salary', 'Bonus', 'Freelance', 'Rent received']);
    // The salary is the first to pay: Essential is all salary.
    expect(flow.links[0]).toEqual({ source: sourceKey('salary'), target: partKey('essential'), amountMinor: 10_000_000 });
    expectFullColumns(flow);
  });

  it('sends what was not spent straight from the sources to its own bar on the right, with no bar in the middle', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 5 });
    expect(flow.columns[1].some((each) => each.kind === 'notSpent')).toBe(false);
    expect(flow.columns[2].at(-1)!.key).toBe(NOT_SPENT_KEY);
    expect(node(flow, NOT_SPENT_KEY)!.amountMinor).toBe(9_500_000);
    expect(flow.notSpentMinor).toBe(9_500_000);
    // Only sources feed it.
    const feeding = flow.links.filter((link) => link.target === NOT_SPENT_KEY).map((link) => link.source);
    expect(feeding).toEqual([sourceKey('salary'), sourceKey('freelance')]);
  });

  it('keeps each part\'s share of the income for the bars\' names, Debts & savings told apart from Not spent', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 5 });
    // Income page 2 reads 40 / 20 / 40 for this month; its 40 is 5 spent under the mark and 35 not spent.
    expect(node(flow, partKey('essential'))!.percent).toBe('40%');
    expect(node(flow, partKey('lifestyle'))!.percent).toBe('20%');
    expect(node(flow, partKey('debtsSavings'))!.percent).toBe('5%');
    expect(node(flow, NOT_SPENT_KEY)!.percent).toBe('35%');
  });

  it('keeps the biggest categories, each beside its main part, and folds the rest into Others', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 5 });
    // Kept: Home loan, Household, Food & beverage, Insurance, Utilities. Entertainment and Gifts fold into Others.
    expect(flow.columns[2].map((each) => each.name)).toEqual(['Home loan', 'Household', 'Utilities', 'Food & beverage', 'Insurance', 'Others', 'Not spent']);
    expect(node(flow, OTHERS_KEY)!.amountMinor).toBe(900_000);
    expect(node(flow, categoryKey('household'))!.part).toBe('essential');
    expect(node(flow, categoryKey('household'))!.categoryId).toBe('household');
    // A parent with children under two marks is fed by both parts.
    expect(flow.links).toContainEqual({ source: partKey('essential'), target: categoryKey('household'), amountMinor: 4_000_000 });
    expect(flow.links).toContainEqual({ source: partKey('lifestyle'), target: categoryKey('household'), amountMinor: 900_000 });
    expect(flow.links).toContainEqual({ source: partKey('lifestyle'), target: OTHERS_KEY, amountMinor: 900_000 });
    expectFullColumns(flow);
  });

  it('leaves a single leftover category as itself rather than an Others of one', () => {
    const flow = overviewFlow(pay, month.slice(0, 6), null, { topCategories: 5 });
    expect(node(flow, OTHERS_KEY)).toBeUndefined();
    expect(node(flow, categoryKey('fun'))).toBeDefined();
  });

  it('folds small income categories into Other income', () => {
    const sources = [...pay, { key: 'rent', name: 'Rent received', amountMinor: 400_000 }, { key: 'gift', name: 'Gift', amountMinor: 300_000 }, { key: 'interest', name: 'Interest', amountMinor: 20_000 }];
    const flow = overviewFlow(sources, month, null, { topCategories: 5, topSources: 3 });
    expect(flow.columns[0].map((each) => each.name)).toEqual(['Salary', 'Freelance', 'Rent received', 'Other income']);
    expect(node(flow, OTHER_INCOME_KEY)!.amountMinor).toBe(320_000);
    expect(node(flow, OTHER_INCOME_KEY)!.categoryId).toBeNull();
    expectFullColumns(flow);
  });

  it('keeps events apart as Income page 2 does: a bar beside the parts, one on the right with its name, no share', () => {
    const flow = overviewFlow(pay, month, { label: 'Bali trip', amountMinor: 4_000_000 }, { topCategories: 5 });
    expect(flow.columns[1].map((each) => each.name)).toEqual(['Essential', 'Lifestyle', 'Debts & savings', 'Bali trip']);
    expect(node(flow, APART_KEY)!.percent).toBeUndefined();
    expect(node(flow, APART_KEY)!.amountMinor).toBe(4_000_000);
    expect(node(flow, APART_END_KEY)!.name).toBe('Bali trip');
    // The trip's end sits above Not spent, so the sources' last band runs to the bottom.
    expect(flow.columns[2].slice(-2).map((each) => each.key)).toEqual([APART_END_KEY, NOT_SPENT_KEY]);
    // The trip is not money kept, and the shares are of the Rp 22.500.000 left: 47 / 23 / 30 on Income page 2.
    expect(node(flow, NOT_SPENT_KEY)!.amountMinor).toBe(5_500_000);
    expect(node(flow, partKey('essential'))!.percent).toBe('47%');
    expect(node(flow, partKey('lifestyle'))!.percent).toBe('23%');
    expect(node(flow, partKey('debtsSavings'))!.percent).toBe('5%');
    expect(node(flow, NOT_SPENT_KEY)!.percent).toBe('25%');
    expect(flow.links).toContainEqual({ source: sourceKey('salary'), target: APART_KEY, amountMinor: 4_000_000 });
    expect(flow.links).toContainEqual({ source: APART_KEY, target: APART_END_KEY, amountMinor: 4_000_000 });
    expectFullColumns(flow);
  });

  it('reads a month that spent more than it earned: an Overspent source under the income covers what it could not', () => {
    const flow = overviewFlow([{ key: 'salary', name: 'Salary', amountMinor: 10_000_000 }], month, { label: 'Bali trip', amountMinor: 1_000_000 }, { topCategories: 5 });
    expect(flow.overMinor).toBe(8_000_000);
    expect(flow.notSpentMinor).toBe(0);
    expect(flow.totalMinor).toBe(18_000_000);
    expect(flow.columns[0].map((each) => [each.key, each.name, each.kind])).toEqual([
      [sourceKey('salary'), 'Salary', 'source'],
      [OVER_KEY, 'Overspent', 'over'],
    ]);
    expect(node(flow, NOT_SPENT_KEY)).toBeUndefined();
    // The salary fills Essential first (Rp 10.600.000), so it runs out there; Overspent covers the rest.
    expect(flow.links).toContainEqual({ source: sourceKey('salary'), target: partKey('essential'), amountMinor: 10_000_000 });
    expect(flow.links).toContainEqual({ source: OVER_KEY, target: partKey('essential'), amountMinor: 600_000 });
    expect(flow.links).toContainEqual({ source: OVER_KEY, target: APART_KEY, amountMinor: 1_000_000 });
    expectFullColumns(flow);
    // Spent more than earned: the shares are of what was spent (the trip apart left out), and add up to 100 (owner, 26 Nov 2026).
    const shares = flow.columns[1].filter((each) => each.kind === 'part').map((each) => Number(each.percent!.replace('%', '')));
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    expect(node(flow, partKey('essential'))!.percent).toBe('62%');
  });

  it('reads a month with no income: Overspent the one source, shares of what was spent', () => {
    const flow = overviewFlow([], month, null, { topCategories: 5 });
    expect(flow.columns[0].map((each) => each.key)).toEqual([OVER_KEY]);
    expect(flow.overMinor).toBe(17_000_000);
    expect(flow.totalMinor).toBe(17_000_000);
    const shares = flow.columns[1].filter((each) => each.kind === 'part').map((each) => Number(each.percent!.replace('%', '')));
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    expectFullColumns(flow);
    expect(isEmptyFlow(flow)).toBe(false);
  });

  it('reads a month with income and no spending as all of it not spent, the middle column empty', () => {
    const flow = overviewFlow(pay, [], null, { topCategories: 5 });
    expect(flow.columns[1]).toEqual([]);
    expect(flow.columns[2].map((each) => [each.key, each.percent])).toEqual([[NOT_SPENT_KEY, '100%']]);
    expectFullColumns(flow);
  });

  it('leaves out a category refunded more than it cost, and draws nothing for an empty month', () => {
    const flow = overviewFlow(pay, [{ key: 'back', name: 'Refunded', parts: { essential: -50_000 }, categoryId: 'back' }, ...month.slice(0, 1)], null, { topCategories: 5 });
    expect(node(flow, categoryKey('back'))).toBeUndefined();
    expect(flow.spentMinor).toBe(5_500_000);
    expect(isEmptyFlow(overviewFlow([], [], null, { topCategories: 5 }))).toBe(true);
  });
});

describe('overviewFlow: Savings and Investments out of Not spent', () => {
  // The month above leaves Rp 9.500.000 not spent.
  const opts = (savingsMinor: number, investmentsMinor: number) => ({ topCategories: 5, putAway: { savingsMinor, investmentsMinor } });

  it('splits Savings and Investments out of Not spent, fed from Debts & savings after its categories', () => {
    const flow = overviewFlow(pay, month, null, opts(2_000_000, 5_000_000));
    expect(flow.columns[2].map((each) => each.name)).toEqual(['Home loan', 'Household', 'Utilities', 'Food & beverage', 'Insurance', 'Others', 'Savings', 'Investments', 'Not spent']);
    expect(node(flow, SAVINGS_KEY)).toMatchObject({ amountMinor: 2_000_000, kind: 'savings' });
    expect(node(flow, INVESTMENTS_KEY)).toMatchObject({ amountMinor: 5_000_000, kind: 'investments' });
    expect(flow.notSpentMinor).toBe(2_500_000);
    // Debts & savings is what was spent under the mark and what was put away.
    expect(node(flow, partKey('debtsSavings'))!.amountMinor).toBe(1_200_000 + 7_000_000);
    const fromDebts = flow.links.filter((link) => link.source === partKey('debtsSavings')).map((link) => [link.target, link.amountMinor]);
    expect(fromDebts).toEqual([
      [categoryKey('insurance'), 1_200_000],
      [SAVINGS_KEY, 2_000_000],
      [INVESTMENTS_KEY, 5_000_000],
    ]);
    expect(node(flow, ROLLOVER_KEY)).toBeUndefined();
    expect(flow.rolloverMinor).toBe(0);
    expectFullColumns(flow);
  });

  it('gives each a share of the income, Debts & savings and Not spent still adding up to Income page 2\'s 40%', () => {
    const flow = overviewFlow(pay, month, null, opts(2_650_000, 5_300_000));
    expect(node(flow, SAVINGS_KEY)!.percent).toBe('10%');
    expect(node(flow, INVESTMENTS_KEY)!.percent).toBe('20%');
    expect(node(flow, partKey('debtsSavings'))!.percent).toBe('35%');
    expect(node(flow, NOT_SPENT_KEY)!.percent).toBe('5%');
  });

  it('owner case: Rp 3.000.000 into savings and a Rp 2.000.000 bill paid from it is Savings 1.000.000, the bill in its category', () => {
    // The query nets the savings account (into 3.000.000, out 2.000.000); the bill is a category like any other.
    const withBill = [...month, { key: 'bills', name: 'Electricity', parts: { essential: 2_000_000 }, categoryId: 'bills' }];
    const flow = overviewFlow(pay, withBill, null, opts(1_000_000, 0));
    expect(node(flow, SAVINGS_KEY)!.amountMinor).toBe(1_000_000);
    expect(node(flow, categoryKey('bills'))?.amountMinor ?? node(flow, OTHERS_KEY)!.amountMinor).toBeGreaterThanOrEqual(2_000_000);
    expect(flow.spentMinor).toBe(19_000_000);
    expect(flow.notSpentMinor).toBe(26_500_000 - 19_000_000 - 1_000_000);
    expect(node(flow, INVESTMENTS_KEY)).toBeUndefined();
    expectFullColumns(flow);
  });

  it('draws nothing for nought: no Savings, no Investments, Not spent as before', () => {
    const flow = overviewFlow(pay, month, null, opts(0, 0));
    expect(node(flow, SAVINGS_KEY)).toBeUndefined();
    expect(node(flow, INVESTMENTS_KEY)).toBeUndefined();
    expect(flow.notSpentMinor).toBe(9_500_000);
    expect(flow).toEqual(overviewFlow(pay, month, null, { topCategories: 5 }));
  });

  it('puts away exactly what was left: no Not spent and no Rollover', () => {
    const flow = overviewFlow(pay, month, null, opts(4_500_000, 5_000_000));
    expect(node(flow, NOT_SPENT_KEY)).toBeUndefined();
    expect(node(flow, ROLLOVER_KEY)).toBeUndefined();
    expectFullColumns(flow);
  });

  it('draws Savings and Investments whole beyond what was left: a grey Rollover source feeds Debts & savings the rest', () => {
    // Rp 9.500.000 left; Rp 6.000.000 saved and Rp 8.000.000 bought: Rp 4.500.000 came from earlier periods.
    const flow = overviewFlow(pay, month, null, opts(6_000_000, 8_000_000));
    expect(flow.rolloverMinor).toBe(4_500_000);
    expect(flow.notSpentMinor).toBe(0);
    expect(node(flow, NOT_SPENT_KEY)).toBeUndefined();
    expect(flow.columns[0].map((each) => [each.key, each.name, each.kind])).toEqual([
      [sourceKey('salary'), 'Salary', 'source'],
      [sourceKey('freelance'), 'Freelance', 'source'],
      [ROLLOVER_KEY, 'Rollover', 'rollover'],
    ]);
    expect(node(flow, SAVINGS_KEY)!.amountMinor).toBe(6_000_000);
    expect(node(flow, INVESTMENTS_KEY)!.amountMinor).toBe(8_000_000);
    // Rollover runs into Debts & savings and nowhere else.
    expect(flow.links.filter((link) => link.source === ROLLOVER_KEY)).toEqual([{ source: ROLLOVER_KEY, target: partKey('debtsSavings'), amountMinor: 4_500_000 }]);
    expect(flow.totalMinor).toBe(26_500_000 + 4_500_000);
    expectFullColumns(flow);
    // The shares are of this period's income: Debts & savings is what the income left, at most.
    expect(node(flow, partKey('debtsSavings'))!.percent).toBe('40%');
  });

  it('feeds Rollover into Debts & savings only, even with events apart below it', () => {
    const flow = overviewFlow(pay, month, { label: 'Bali trip', amountMinor: 4_000_000 }, opts(3_000_000, 4_000_000));
    // Rp 5.500.000 left after the trip; Rp 7.000.000 put away.
    expect(flow.rolloverMinor).toBe(1_500_000);
    expect(flow.columns[2].slice(-3).map((each) => each.key)).toEqual([SAVINGS_KEY, INVESTMENTS_KEY, APART_END_KEY]);
    expect(flow.links.filter((link) => link.source === ROLLOVER_KEY).map((link) => link.target)).toEqual([partKey('debtsSavings')]);
    expect(linksInto(flow, APART_KEY)).toBe(4_000_000);
    expect(flow.links.filter((link) => link.target === APART_KEY).every((link) => link.source !== ROLLOVER_KEY)).toBe(true);
    expectFullColumns(flow);
  });

  it('overspent and put away: Overspent covers the spending, Rollover all of what was put away', () => {
    const flow = overviewFlow([{ key: 'salary', name: 'Salary', amountMinor: 10_000_000 }], month, null, opts(1_000_000, 2_000_000));
    expect(flow.overMinor).toBe(7_000_000);
    expect(flow.rolloverMinor).toBe(3_000_000);
    expect(flow.columns[0].map((each) => each.key)).toEqual([sourceKey('salary'), OVER_KEY, ROLLOVER_KEY]);
    expectFullColumns(flow);
    const shares = flow.columns[1].filter((each) => each.kind === 'part').map((each) => Number(each.percent!.replace('%', '')));
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('draws a month with nothing but a buy: all of it Rollover', () => {
    const flow = overviewFlow([], [], null, opts(0, 5_000_000));
    expect(isEmptyFlow(flow)).toBe(false);
    expect(flow.columns[0].map((each) => each.key)).toEqual([ROLLOVER_KEY]);
    expect(flow.columns[1].map((each) => each.key)).toEqual([partKey('debtsSavings')]);
    expect(flow.columns[2].map((each) => each.key)).toEqual([INVESTMENTS_KEY]);
    expectFullColumns(flow);
  });
});

describe('compactMinor', () => {
  it('writes a short figure without the currency', () => {
    expect(compactMinor(12_000_000, 'IDR')).toBe('12M');
    expect(compactMinor(950_000, 'IDR')).toBe('950K');
  });
});

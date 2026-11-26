import { describe, expect, it } from 'vitest';
import {
  APART_END_KEY,
  APART_KEY,
  categoryKey,
  compactMinor,
  isEmptyFlow,
  NOT_SPENT_KEY,
  OTHER_INCOME_KEY,
  OTHERS_KEY,
  OVER_KEY,
  type OverviewFlow,
  overviewFlow,
  partKey,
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
  expect(flow.totalMinor).toBe(Math.max(flow.incomeMinor, flow.spentMinor + flow.apartMinor));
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
      { key: 'salary', name: 'Salary', amountMinor: 10_000_000, first: true },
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

describe('compactMinor', () => {
  it('writes a short figure without the currency', () => {
    expect(compactMinor(12_000_000, 'IDR')).toBe('12M');
    expect(compactMinor(950_000, 'IDR')).toBe('950K');
  });
});

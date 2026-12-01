import { DEFAULT_SPENDING_GUIDE, essentialSplit, needsPlan, notSpentYet, takeHomeMinor } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { apartRow, splitCard, splitView } from '../essential-split/split-view';
import {
  APART_KEY,
  categoryKey,
  compactMinor,
  incomeTypeOf,
  INVESTMENTS_KEY,
  isEmptyFlow,
  layoutOverview,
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
  typeKey,
} from './money-flow';

/** Invented month: Rp 26.500.000 in from pay and a side job. */
const pay = [
  { key: 'salary', name: 'Salary', amountMinor: 25_000_000, systemKey: 'income.salary' },
  { key: 'freelance', name: 'Freelance', amountMinor: 1_500_000, systemKey: 'income.freelance' },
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

/**
 * Money in is money out, as B3 draws it: the sources run the whole height; the parts (with the events, which end there)
 * and Not spent make it up; the types all but Overspent and Rollover (which pass beside them); the right-hand column,
 * ending in Not spent, is shorter by the events alone.
 */
function expectFullColumns(flow: OverviewFlow) {
  expect(columnTotal(flow, 0)).toBe(flow.totalMinor);
  expect(columnTotal(flow, 1) + flow.overMinor + flow.rolloverMinor).toBe(flow.totalMinor);
  expect(columnTotal(flow, 2) + flow.notSpentMinor).toBe(flow.totalMinor);
  expect(columnTotal(flow, 3) + flow.apartMinor).toBe(flow.totalMinor);
  expect(columnTotal(flow, 1)).toBe(flow.incomeMinor);
  expect(flow.totalMinor).toBe(Math.max(flow.incomeMinor, flow.spentMinor + flow.apartMinor) + flow.rolloverMinor);
  // Every bar sends out what it is and takes in what it is; the events end in the parts' column, Not spent in the right-hand one.
  for (const each of flow.columns[0]) expect(linksOutOf(flow, each.key)).toBe(each.amountMinor);
  for (const each of flow.columns[1]) {
    expect(linksInto(flow, each.key)).toBe(each.amountMinor);
    expect(linksOutOf(flow, each.key)).toBe(each.amountMinor);
  }
  for (const each of flow.columns[2]) {
    expect(linksInto(flow, each.key)).toBe(each.amountMinor);
    expect(linksOutOf(flow, each.key)).toBe(each.kind === 'part' ? each.amountMinor : 0);
  }
  for (const each of flow.columns[3]) expect(linksOutOf(flow, each.key)).toBe(0);
  for (const each of flow.columns[3]) expect(linksInto(flow, each.key)).toBe(each.amountMinor);
}

describe('overviewFlow', () => {
  it('runs the income categories into their type, the types into the parts, and the parts into categories, in four columns', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 5 });
    expect(flow.columns).toHaveLength(4);
    expect(flow.columns[0].map((each) => each.name)).toEqual(['Salary', 'Freelance']);
    expect(flow.columns[1].map((each) => [each.key, each.name, each.kind, each.amountMinor])).toEqual([[typeKey('earned'), 'Earned', 'type', 26_500_000]]);
    expect(flow.columns[2].map((each) => each.name)).toEqual(['Essential', 'Lifestyle', 'Debts & savings']);
    expect(node(flow, partKey('essential'))!.amountMinor).toBe(10_600_000);
    expect(node(flow, partKey('lifestyle'))!.amountMinor).toBe(5_200_000);
    expect(node(flow, partKey('debtsSavings'))!.amountMinor).toBe(1_200_000);
    expect(flow.incomeMinor).toBe(26_500_000);
    expect(flow.spentMinor).toBe(17_000_000);
    expect(flow.totalMinor).toBe(26_500_000);
    // No Income bar: nothing in any column but sources, types, parts and ends.
    expect(flow.columns.flat().map((each) => each.key)).not.toContain('income');
    expectFullColumns(flow);
  });

  it('fills the parts from the top down, Earned first, then the next type', () => {
    const flow = overviewFlow([...pay, { key: 'dividends', name: 'Investment income', amountMinor: 500_000, systemKey: 'income.investment' }], month, null, { topCategories: 5 });
    // Each source runs whole into its type.
    expect(flow.links.filter((link) => link.source === sourceKey('salary'))).toEqual([{ source: sourceKey('salary'), target: typeKey('earned'), amountMinor: 25_000_000 }]);
    expect(flow.links.filter((link) => link.source === sourceKey('freelance'))).toEqual([{ source: sourceKey('freelance'), target: typeKey('earned'), amountMinor: 1_500_000 }]);
    // Earned's Rp 26.500.000 covers all three parts (Rp 17.000.000) and the first Rp 9.500.000 not spent; Passive the rest.
    expect(flow.links.filter((link) => link.source === typeKey('earned'))).toEqual([
      { source: typeKey('earned'), target: partKey('essential'), amountMinor: 10_600_000 },
      { source: typeKey('earned'), target: partKey('lifestyle'), amountMinor: 5_200_000 },
      { source: typeKey('earned'), target: partKey('debtsSavings'), amountMinor: 1_200_000 },
      { source: typeKey('earned'), target: NOT_SPENT_KEY, amountMinor: 9_500_000 },
    ]);
    expect(flow.links.filter((link) => link.source === typeKey('passive'))).toEqual([{ source: typeKey('passive'), target: NOT_SPENT_KEY, amountMinor: 500_000 }]);
    expectFullColumns(flow);
  });

  it('draws the salary first whatever its size, the other sources biggest first', () => {
    const sources = [
      { key: 'bonus', name: 'Bonus', amountMinor: 30_000_000, systemKey: 'income.bonus' },
      { key: 'salary', name: 'Salary', amountMinor: 10_000_000, rank: 0, systemKey: 'income.salary' },
      { key: 'rent', name: 'Rent received', amountMinor: 2_000_000 },
      { key: 'freelance', name: 'Freelance', amountMinor: 5_000_000, systemKey: 'income.freelance' },
    ];
    const flow = overviewFlow(sources, month, null, { topCategories: 5 });
    expect(flow.columns[0].map((each) => each.name)).toEqual(['Salary', 'Bonus', 'Freelance', 'Rent received']);
    // The salary is the first band into Earned, so the top of every part below it.
    expect(flow.links[0]).toEqual({ source: sourceKey('salary'), target: typeKey('earned'), amountMinor: 10_000_000 });
    expectFullColumns(flow);
  });

  it('stands the sources in the category list order (rank), each type together, whatever their size (B4)', () => {
    // Business earnings moved to the top of Settings › Categories: it leads Earned, ahead of a bigger salary.
    const sources = [
      { key: 'salary', name: 'Salary & wages', amountMinor: 20_000_000, rank: 1, systemKey: 'income.salary' },
      { key: 'business', name: 'Business earnings', amountMinor: 4_000_000, rank: 0, systemKey: 'income.side_business' },
      { key: 'dividends', name: 'Investment income', amountMinor: 900_000, rank: 2, systemKey: 'income.investment' },
      { key: 'freelance', name: 'Freelance & consulting', amountMinor: 6_000_000, rank: 5, systemKey: 'income.freelance' },
    ];
    const flow = overviewFlow(sources, month, null, { topCategories: 5 });
    // Earned in list order (Business earnings, Salary, Freelance), then Passive: the types stay grouped first.
    expect(flow.columns[0].map((each) => each.name)).toEqual(['Business earnings', 'Salary & wages', 'Freelance & consulting', 'Investment income']);
    expect(flow.links[0]).toEqual({ source: sourceKey('business'), target: typeKey('earned'), amountMinor: 4_000_000 });
    expectFullColumns(flow);
  });

  it('ends what was not spent at the foot of the right-hand column, past the parts, fed from the types (B3)', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 5 });
    expect(flow.columns[3].at(-1)).toMatchObject({ key: NOT_SPENT_KEY, kind: 'notSpent' });
    expect(flow.columns[2].some((each) => each.kind === 'notSpent')).toBe(false);
    // It ends there: no band out of it.
    expect(flow.links.filter((link) => link.source === NOT_SPENT_KEY)).toEqual([]);
    expect(node(flow, NOT_SPENT_KEY)!.amountMinor).toBe(9_500_000);
    expect(flow.notSpentMinor).toBe(9_500_000);
    // Only types feed it.
    const feeding = flow.links.filter((link) => link.target === NOT_SPENT_KEY).map((link) => link.source);
    expect(feeding).toEqual([typeKey('earned')]);
  });

  it('keeps each part\'s share of the income for the bars\' names, Debts & savings told apart from Not spent', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 5 });
    // Income page 2's own four shares (owner, 1 Dec 2026, D1), rounded together to add up to 100: 4.5% spent under the
    // mark reads 4 so the four make 100.
    const shares = [partKey('essential'), partKey('lifestyle'), partKey('debtsSavings'), NOT_SPENT_KEY].map((key) => node(flow, key)!.percent);
    expect(shares).toEqual(['40%', '20%', '4%', '36%']);
  });

  it('keeps the biggest categories, each beside its main part, and folds the rest into Others', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 5 });
    // Kept: Home loan, Household, Food & beverage, Insurance, Utilities. Entertainment and Gifts fold into Others.
    expect(flow.columns[3].map((each) => each.name)).toEqual(['Home loan', 'Household', 'Utilities', 'Food & beverage', 'Insurance', 'Others', 'Not spent']);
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
    const sources = [
      ...pay,
      { key: 'rent', name: 'Rent received', amountMinor: 400_000 },
      { key: 'gift', name: 'Gift', amountMinor: 300_000, systemKey: 'income.gifts' },
      { key: 'interest', name: 'Interest', amountMinor: 20_000, systemKey: 'income.investment' },
    ];
    const flow = overviewFlow(sources, month, null, { topCategories: 5, topSources: 3 });
    // Earned first, then Passive, then the rest: Interest is passive, so it stands before Rent received and Gift.
    expect(flow.columns[0].map((each) => each.name)).toEqual(['Salary', 'Freelance', 'Interest', 'Other income']);
    expect(node(flow, OTHER_INCOME_KEY)!.amountMinor).toBe(700_000);
    expect(node(flow, OTHER_INCOME_KEY)!.categoryId).toBeNull();
    // What folded still reaches the type it is.
    expect(flow.links.filter((link) => link.source === OTHER_INCOME_KEY)).toEqual([{ source: OTHER_INCOME_KEY, target: typeKey('other'), amountMinor: 700_000 }]);
    expectFullColumns(flow);
  });

  it('keeps events apart as Income page 2 does: a bar of its own under the parts, ending there, no share', () => {
    const flow = overviewFlow(pay, month, { label: 'Bali trip', amountMinor: 4_000_000 }, { topCategories: 5 });
    expect(flow.columns[2].map((each) => each.name)).toEqual(['Essential', 'Lifestyle', 'Debts & savings', 'Bali trip']);
    expect(node(flow, APART_KEY)!.percent).toBeUndefined();
    expect(node(flow, APART_KEY)!.amountMinor).toBe(4_000_000);
    // Nothing on the right carries it on: the trip ends beside the parts.
    expect(flow.columns[3].some((each) => each.kind === 'apart')).toBe(false);
    expect(flow.links.filter((link) => link.source === APART_KEY)).toEqual([]);
    // The trip is not money kept, and the shares are of the Rp 22.500.000 left: 47 / 23 / 30 on Income page 2.
    expect(node(flow, NOT_SPENT_KEY)!.amountMinor).toBe(5_500_000);
    expect(node(flow, partKey('essential'))!.percent).toBe('47%');
    expect(node(flow, partKey('lifestyle'))!.percent).toBe('23%');
    expect(node(flow, partKey('debtsSavings'))!.percent).toBe('5%');
    expect(node(flow, NOT_SPENT_KEY)!.percent).toBe('25%');
    expect(flow.links).toContainEqual({ source: typeKey('earned'), target: APART_KEY, amountMinor: 4_000_000 });
    expectFullColumns(flow);
  });

  it('reads a month that spent more than it earned: an Overspent source under the income covers what it could not', () => {
    const flow = overviewFlow([{ key: 'salary', name: 'Salary', amountMinor: 10_000_000, systemKey: 'income.salary' }], month, { label: 'Bali trip', amountMinor: 1_000_000 }, { topCategories: 5 });
    expect(flow.overMinor).toBe(8_000_000);
    expect(flow.notSpentMinor).toBe(0);
    expect(flow.totalMinor).toBe(18_000_000);
    expect(flow.columns[0].map((each) => [each.key, each.name, each.kind])).toEqual([
      [sourceKey('salary'), 'Salary', 'source'],
      [OVER_KEY, 'Overspent', 'over'],
    ]);
    expect(node(flow, NOT_SPENT_KEY)).toBeUndefined();
    // Earned fills Essential first (Rp 10.600.000), so it runs out there; Overspent, not income, skips the types and
    // covers the rest straight into the parts.
    expect(flow.columns[1].map((each) => each.key)).toEqual([typeKey('earned')]);
    expect(flow.links).toContainEqual({ source: typeKey('earned'), target: partKey('essential'), amountMinor: 10_000_000 });
    expect(flow.links).toContainEqual({ source: OVER_KEY, target: partKey('essential'), amountMinor: 600_000 });
    expect(flow.links).toContainEqual({ source: OVER_KEY, target: APART_KEY, amountMinor: 1_000_000 });
    expectFullColumns(flow);
    // Spent more than earned: the shares are of what was spent (the trip apart left out), and add up to 100 (owner, 26 Nov 2026).
    const shares = flow.columns[2].filter((each) => each.kind === 'part').map((each) => Number(each.percent!.replace('%', '')));
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    expect(node(flow, partKey('essential'))!.percent).toBe('62%');
  });

  it('reads a month with no income: Overspent the one source, shares of what was spent', () => {
    const flow = overviewFlow([], month, null, { topCategories: 5 });
    expect(flow.columns[0].map((each) => each.key)).toEqual([OVER_KEY]);
    expect(flow.columns[1]).toEqual([]);
    expect(flow.overMinor).toBe(17_000_000);
    expect(flow.totalMinor).toBe(17_000_000);
    const shares = flow.columns[2].filter((each) => each.kind === 'part').map((each) => Number(each.percent!.replace('%', '')));
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    expectFullColumns(flow);
    expect(isEmptyFlow(flow)).toBe(false);
  });

  it('reads a month with income and no spending as all of it not spent, it alone in the right-hand column', () => {
    const flow = overviewFlow(pay, [], null, { topCategories: 5 });
    expect(flow.columns[3].map((each) => [each.key, each.percent])).toEqual([[NOT_SPENT_KEY, '100%']]);
    expect(flow.columns[2].some((each) => each.kind === 'notSpent')).toBe(false);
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
    expect(flow.columns[3].map((each) => each.name)).toEqual(['Home loan', 'Household', 'Utilities', 'Food & beverage', 'Insurance', 'Others', 'Savings', 'Investments', 'Not spent']);
    expect(flow.columns[2].map((each) => each.name)).toEqual(['Essential', 'Lifestyle', 'Debts & savings']);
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
    // Debts & savings and Not spent are Income page 2's own (D1), rounded with Essential and Lifestyle to 100.
    const debts = Number.parseInt(node(flow, partKey('debtsSavings'))!.percent!, 10);
    const left = Number.parseInt(node(flow, NOT_SPENT_KEY)!.percent!, 10);
    expect([debts, left]).toEqual([34, 6]);
    expect(debts + left).toBe(40);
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
    expect(flow.columns[3].slice(-2).map((each) => each.key)).toEqual([SAVINGS_KEY, INVESTMENTS_KEY]);
    expect(flow.links.filter((link) => link.source === ROLLOVER_KEY).map((link) => link.target)).toEqual([partKey('debtsSavings')]);
    expect(linksInto(flow, APART_KEY)).toBe(4_000_000);
    expect(flow.links.filter((link) => link.target === APART_KEY).every((link) => link.source !== ROLLOVER_KEY)).toBe(true);
    expectFullColumns(flow);
  });

  it('overspent and put away: Overspent covers the spending, Rollover all of what was put away', () => {
    const flow = overviewFlow([{ key: 'salary', name: 'Salary', amountMinor: 10_000_000, systemKey: 'income.salary' }], month, null, opts(1_000_000, 2_000_000));
    expect(flow.overMinor).toBe(7_000_000);
    expect(flow.rolloverMinor).toBe(3_000_000);
    expect(flow.columns[0].map((each) => each.key)).toEqual([sourceKey('salary'), OVER_KEY, ROLLOVER_KEY]);
    expectFullColumns(flow);
    const shares = flow.columns[2].filter((each) => each.kind === 'part').map((each) => Number(each.percent!.replace('%', '')));
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('draws a month with nothing but a buy: all of it Rollover', () => {
    const flow = overviewFlow([], [], null, opts(0, 5_000_000));
    expect(isEmptyFlow(flow)).toBe(false);
    expect(flow.columns[0].map((each) => each.key)).toEqual([ROLLOVER_KEY]);
    expect(flow.columns[1]).toEqual([]);
    expect(flow.columns[2].map((each) => each.key)).toEqual([partKey('debtsSavings')]);
    expect(flow.columns[3].map((each) => each.key)).toEqual([INVESTMENTS_KEY]);
    expectFullColumns(flow);
  });
});

describe('overviewFlow: Earned · Passive column', () => {
  /** Invented month: pay, a side job, dividends and a gift. */
  const mixed = [
    { key: 'salary', name: 'Salary', amountMinor: 20_000_000, rank: 0, systemKey: 'income.salary' },
    { key: 'freelance', name: 'Freelance', amountMinor: 3_000_000, rank: 1, systemKey: 'income.freelance' },
    { key: 'dividends', name: 'Investment income', amountMinor: 600_000, systemKey: 'income.investment' },
    { key: 'gifts', name: 'Gifts', amountMinor: 200_000, systemKey: 'income.gifts' },
  ];

  it('adds the income types between the sources and the parts: Earned, Passive, Other, in that order', () => {
    const flow = overviewFlow(mixed, month, null, { topCategories: 5 });
    expect(flow.columns[1].map((each) => [each.key, each.name, each.kind, each.amountMinor])).toEqual([
      [typeKey('earned'), 'Earned', 'type', 23_000_000],
      [typeKey('passive'), 'Passive', 'type', 600_000],
      [typeKey('other'), 'Other', 'type', 200_000],
    ]);
    expect(flow.links).toContainEqual({ source: sourceKey('dividends'), target: typeKey('passive'), amountMinor: 600_000 });
    expect(flow.links).toContainEqual({ source: sourceKey('gifts'), target: typeKey('other'), amountMinor: 200_000 });
    expectFullColumns(flow);
  });

  it('reads Realized gains as passive, Bonus, Affiliate and Side business as earned, and an own category as other', () => {
    const flow = overviewFlow(
      [
        { key: 'gains', name: 'Realized gains', amountMinor: 700_000, systemKey: 'income.realized_gains' },
        { key: 'bonus', name: 'Bonus', amountMinor: 1_000_000, systemKey: 'income.bonus' },
        { key: 'aff', name: 'Affiliate', amountMinor: 300_000, systemKey: 'income.affiliate' },
        { key: 'side', name: 'Side business', amountMinor: 400_000, systemKey: 'income.side_business' },
        { key: 'mine', name: 'Arisan', amountMinor: 250_000, systemKey: null },
        { key: 'back', name: 'Cashback', amountMinor: 50_000, systemKey: 'income.cashback' },
      ],
      [],
      null,
      { topCategories: 5, topSources: 9 },
    );
    expect(flow.columns[1].map((each) => [each.key, each.amountMinor])).toEqual([
      [typeKey('earned'), 1_700_000],
      [typeKey('passive'), 700_000],
      [typeKey('other'), 300_000],
    ]);
    // The sources stand grouped by their type, so no band into the types crosses another.
    expect(flow.columns[0].map((each) => each.name)).toEqual(['Bonus', 'Side business', 'Affiliate', 'Realized gains', 'Arisan', 'Cashback']);
  });

  it('reads Profit payout as earned and Personal sales as other (owner, 30 Nov 2026)', () => {
    expect(incomeTypeOf('income.profit_payout')).toBe('earned');
    expect(incomeTypeOf('income.side_business')).toBe('earned');
    // Own things sold now and then are not earned by work, nor what money earns.
    expect(incomeTypeOf('income.personal_sales')).toBe('other');
  });

  it('draws no type with no income of its kind', () => {
    const flow = overviewFlow(mixed.slice(0, 2), month, null, { topCategories: 5 });
    expect(flow.columns[1].map((each) => each.key)).toEqual([typeKey('earned')]);
    expect(node(flow, typeKey('passive'))).toBeUndefined();
    expect(node(flow, typeKey('other'))).toBeUndefined();
  });

  it('runs Rollover past the types straight into Debts & savings', () => {
    const flow = overviewFlow(mixed, month, null, { topCategories: 5, putAway: { savingsMinor: 6_000_000, investmentsMinor: 8_000_000 } });
    expect(flow.rolloverMinor).toBeGreaterThan(0);
    expect(flow.links.filter((link) => link.source === ROLLOVER_KEY)).toEqual([{ source: ROLLOVER_KEY, target: partKey('debtsSavings'), amountMinor: flow.rolloverMinor }]);
    expectFullColumns(flow);
  });
});

describe('layoutOverview', () => {
  const columnOf = (flow: OverviewFlow, key: string) => flow.columns.findIndex((column) => column.some((each) => each.key === key));
  const cases: [string, OverviewFlow][] = [
    ['a plain month', overviewFlow([...pay, { key: 'dividends', name: 'Investment income', amountMinor: 600_000, systemKey: 'income.investment' }], month, null, { topCategories: 5 })],
    ['a month with a trip, savings and investments', overviewFlow(pay, month, { label: 'Bali trip', amountMinor: 4_000_000 }, { topCategories: 5, putAway: { savingsMinor: 3_000_000, investmentsMinor: 4_000_000 } })],
    ['an overspent month', overviewFlow([{ key: 'salary', name: 'Salary', amountMinor: 10_000_000, systemKey: 'income.salary' }], month, { label: 'Bali trip', amountMinor: 1_000_000 }, { topCategories: 5 })],
  ];

  it.each(cases)('%s: sources and the right-hand column from the top line to the foot line, the types and parts centred between (owner, 1 Dec 2026), one scale, the tightest column at the smallest gap', (_, flow) => {
    const layout = layoutOverview(flow, { height: 240 });
    const at = new Map(layout.nodes.map((place) => [place.key, place]));
    const tightest: number[] = [];
    for (const c of [0, 1, 2, 3]) {
      const column = layout.nodes.filter((place) => place.column === c);
      const top = column[0]!.y;
      const foot = column.at(-1)!.y + column.at(-1)!.h;
      if (c === 0 || c === 3) {
        // The outer two start on the top line and end on the foot line.
        expect(column.length).toBeGreaterThan(1);
        expect(top).toBeCloseTo(0, 6);
        expect(foot).toBeCloseTo(240, 6);
      } else {
        // The middle two stand in the middle: as much room above as below.
        expect(top).toBeGreaterThanOrEqual(-1e-9);
        expect(top).toBeCloseTo(240 - foot, 6);
      }
      // Top down, never overlapping (a pass neither), each gap at least the smallest and all a column's gaps alike; the middle two at the smallest.
      const gaps = column.slice(1).map((place, i) => place.y - (column[i]!.y + column[i]!.h));
      for (const each of gaps) {
        expect(each).toBeGreaterThanOrEqual(3 - 1e-9);
        expect(each).toBeCloseTo(gaps[0]!, 6);
        if (c === 1 || c === 2) expect(each).toBeCloseTo(3, 6);
      }
      // How much room the column needed beyond its bars; the one that needed the most fills the height exactly.
      if (gaps.length > 0) tightest.push(c === 1 || c === 2 ? top * 2 : (gaps[0]! - 3) * gaps.length);
    }
    expect(Math.min(...tightest)).toBeCloseTo(0, 6);
    // One scale: a bar is its money times it, in every column.
    for (const each of flow.columns.flat()) expect(at.get(each.key)!.h).toBeCloseTo(each.amountMinor * layout.scale, 6);
    // Money in is money out: the parts (with Not spent's pass) as tall as the sources; the right-hand column shorter by the events only, its gaps the wider for it.
    const drawn = (c: number) => layout.nodes.filter((place) => place.column === c).reduce((sum, place) => sum + place.h, 0);
    for (const c of [1, 2]) expect(drawn(c)).toBeCloseTo(drawn(0), 6);
    expect(drawn(3)).toBeCloseTo(drawn(0) - flow.apartMinor * layout.scale, 6);
    // Every band fits on the bars and passes it joins.
    for (const [key, route] of layout.routes) {
      const [source, target] = key.split('|') as [string, string];
      const minor = flow.links.find((link) => link.source === source && link.target === target)!.amountMinor;
      for (const stop of route) expect(at.get(stop)!.h + 1e-9).toBeGreaterThanOrEqual(minor * layout.scale);
    }
  });

  it('stands the types in the middle: Earned alone, as tall as its money, as much room above as below', () => {
    const flow = overviewFlow(pay, month, null, { topCategories: 3 });
    expect(flow.columns[1]!.map((each) => each.key)).toEqual([typeKey('earned')]);
    const layout = layoutOverview(flow, { height: 240 });
    const earned = layout.nodes.find((place) => place.key === typeKey('earned'))!;
    expect(layout.nodes.filter((place) => place.column === 1)).toHaveLength(1);
    expect(earned.h).toBeCloseTo(flow.incomeMinor * layout.scale, 6);
    expect(earned.h).toBeLessThan(240);
    expect(earned.y).toBeCloseTo((240 - earned.h) / 2, 6);
    // The outer two still reach both lines.
    for (const c of [0, 3]) {
      const column = layout.nodes.filter((place) => place.column === c);
      expect(column[0]!.y).toBeCloseTo(0, 6);
      expect(column.at(-1)!.y + column.at(-1)!.h).toBeCloseTo(240, 6);
    }
  });

  it('keeps Overspent\'s and Rollover\'s passes beside the types at the foot, apart, as tall as their bars', () => {
    const flow = overviewFlow([{ key: 'salary', name: 'Salary', amountMinor: 10_000_000, systemKey: 'income.salary' }], month, null, {
      topCategories: 5,
      putAway: { savingsMinor: 2_000_000, investmentsMinor: 0 },
    });
    expect(flow.overMinor).toBeGreaterThan(0);
    expect(flow.rolloverMinor).toBeGreaterThan(0);
    const layout = layoutOverview(flow, { height: 240 });
    const at = new Map(layout.nodes.map((place) => [place.key, place]));
    const types = layout.nodes.filter((place) => place.column === 1);
    expect(types.map((place) => place.key)).toEqual([typeKey('earned'), `pass:${OVER_KEY}@1`, `pass:${ROLLOVER_KEY}@1`]);
    // At the foot of the types, under Earned, the smallest gap apart, each as tall as its own bar.
    expect(types[1]!.y).toBeCloseTo(types[0]!.y + types[0]!.h + 3, 6);
    expect(types[2]!.y).toBeCloseTo(types[1]!.y + types[1]!.h + 3, 6);
    for (const key of [OVER_KEY, ROLLOVER_KEY]) expect(at.get(`pass:${key}@1`)!.h).toBeCloseTo(at.get(key)!.h, 6);
    expect(layout.routes.get(`${ROLLOVER_KEY}|${partKey('debtsSavings')}`)).toEqual([ROLLOVER_KEY, `pass:${ROLLOVER_KEY}@1`, partKey('debtsSavings')]);
  });

  it('keeps a slot beside the types for Overspent, its bands routed through it, and for Not spent a pass in the parts\' column, its bar ending the right-hand one (B3)', () => {
    const over = cases[2]![1];
    const layout = layoutOverview(over, { height: 240 });
    const pass = layout.nodes.filter((place) => place.pass);
    expect(pass.map((place) => [place.column, place.h])).toEqual([[1, over.overMinor * layout.scale]]);
    const route = layout.routes.get(`${OVER_KEY}|${partKey('essential')}`)!;
    expect(route).toEqual([OVER_KEY, pass[0]!.key, partKey('essential')]);

    const plain = cases[0]![1];
    const plainLayout = layoutOverview(plain, { height: 240 });
    const notSpentPass = plainLayout.nodes.filter((place) => place.pass);
    expect(notSpentPass.map((place) => place.column)).toEqual([2]);
    expect(plainLayout.routes.get(`${typeKey('earned')}|${NOT_SPENT_KEY}`)).toEqual([typeKey('earned'), notSpentPass[0]!.key, NOT_SPENT_KEY]);
    expect(plainLayout.nodes.find((place) => place.key === NOT_SPENT_KEY)!.column).toBe(3);
    // A band between neighbouring columns goes straight.
    expect(plainLayout.routes.get(`${sourceKey('salary')}|${typeKey('earned')}`)).toEqual([sourceKey('salary'), typeKey('earned')]);
  });
});

describe('compactMinor', () => {
  it('writes a short figure without the currency', () => {
    expect(compactMinor(12_000_000, 'IDR')).toBe('12M');
    expect(compactMinor(950_000, 'IDR')).toBe('950K');
  });
});

describe('overviewFlow: the foot bar\'s name', () => {
  it('is "Not spent yet" while the period runs, as the caller names it, and "Not spent" left unnamed', () => {
    expect(node(overviewFlow(pay, month, null, { topCategories: 5, notSpentName: 'Not spent yet' }), NOT_SPENT_KEY)!.name).toBe('Not spent yet');
    expect(node(overviewFlow(pay, month, null, { topCategories: 5 }), NOT_SPENT_KEY)!.name).toBe('Not spent');
  });
});

/*
 * Review (owner, 1 Dec 2026): the flow reads the one Essential · Lifestyle · Debts & savings result the other three places
 * read. Invented month: Rp 10.000.000 pay; groceries 1.000.000 and a sinking fund's month of 500.000 (both Essential);
 * a 500.000 loan instalment and 75.000 cashback (both Debts & savings, netting to 425.000); 1.000.000 moved into savings.
 */
describe('overviewFlow from the one split', () => {
  const needs = { groceries: 'essential', club: 'essential', loan: 'debts_savings', cashback: 'debts_savings' } as const;
  const rows = [
    { accountId: 'groceries', amountBaseMinor: 1_000_000 },
    { accountId: 'club', amountBaseMinor: 500_000 },
    { accountId: 'loan', amountBaseMinor: 500_000 },
    { accountId: 'cashback', amountBaseMinor: -75_000 },
  ];
  const split = essentialSplit({ incomeMinor: 10_000_000, spending: rows, needs, putAwayMinor: 1_000_000 });
  const spendingIn = [
    { key: 'household', name: 'Household', parts: { essential: 1_500_000 }, categoryId: 'household' },
    { key: 'loan', name: 'Loan instalment', parts: { debtsSavings: 500_000 }, categoryId: 'loan' },
    { key: 'cashback', name: 'Cashback & rewards', parts: { debtsSavings: -75_000 }, categoryId: 'cashback' },
  ];
  const flow = overviewFlow([{ key: 'salary', name: 'Salary', amountMinor: 10_000_000, systemKey: 'income.salary' }], spendingIn, null, {
    topCategories: 5,
    putAway: { savingsMinor: 1_000_000, investmentsMinor: 0 },
    split,
  });

  it('draws the split\'s own parts and Not spent: the instalment and cashback net to 425.000', () => {
    expect(split.debtsSavingsMinor).toBe(1_425_000);
    expect(node(flow, partKey('essential'))!.amountMinor).toBe(split.essentialMinor);
    expect(node(flow, partKey('debtsSavings'))!.amountMinor).toBe(split.debtsSavingsMinor);
    expect(flow.notSpentMinor).toBe(split.notSpentMinor);
    expect(node(flow, partKey('debtsSavings'))!.percent).toBe(`${split.percents!.debtsSavings}%`);
    expect(node(flow, NOT_SPENT_KEY)!.percent).toBe(`${split.percents!.notSpent}%`);
    expectFullColumns(flow);
  });

  it('reads the same four figures as Income page 2, the Budget box and the health card', () => {
    const page = splitView(split, DEFAULT_SPENDING_GUIDE);
    const box = needsPlan(split, { essentialMinor: 0, lifestyleMinor: 0, any: false }, 0);
    const card = splitCard(split, DEFAULT_SPENDING_GUIDE);
    const amounts = (key: string) => page.rows.find((row) => row.key === key)!.amountMinor;
    for (const [key, minor] of [
      ['essential', split.essentialMinor],
      ['lifestyle', split.lifestyleMinor],
      ['debtsSavings', split.debtsSavingsMinor],
    ] as const) {
      expect(amounts(key)).toBe(minor);
      expect(box.find((row) => row.key === key)!.usedMinor).toBe(minor);
      expect(node(flow, partKey(key))?.amountMinor ?? 0).toBe(minor);
    }
    expect(amounts('notSpent')).toBe(split.notSpentMinor);
    expect(notSpentYet(split, 0)).toBe(split.notSpentMinor);
    expect(flow.notSpentMinor).toBe(split.notSpentMinor);
    expect(card.value).toBe(`${split.percents!.essential} · ${split.percents!.lifestyle} · ${split.percents!.debtsSavings}`);
    expect(node(flow, partKey('essential'))!.percent).toBe(`${split.percents!.essential}%`);
  });
});

/*
 * Re-review (1 Dec 2026): a realized loss and an event refund. Income categories count at nought at least (a loss is not
 * negative pay); events net (a refund lowers the trip), the flow's Events bar the split's own apartMinor.
 */
describe('overviewFlow from the one split: a realized loss and an event refund', () => {
  const needs = { groceries: 'essential' } as const;
  const income = [
    { key: 'salary', name: 'Salary', amountMinor: 10_000_000, systemKey: 'income.salary' },
    { key: 'gains', name: 'Realized gains', amountMinor: -500_000, systemKey: 'income.realized_gains' },
  ];
  const events = [
    { eventId: 'trip', name: 'Bali trip', amountMinor: 4_000_000 },
    { eventId: 'gig', name: 'Concert', amountMinor: 1_000_000 },
    { eventId: 'refund', name: 'Cancelled tour', amountMinor: -2_000_000 },
  ];
  const apartMinor = events.reduce((sum, event) => sum + event.amountMinor, 0);
  const split = essentialSplit({
    incomeMinor: takeHomeMinor(income.map((source) => source.amountMinor)),
    spending: [{ accountId: 'groceries', amountBaseMinor: 2_000_000 }],
    needs,
    apartMinor,
  });
  const page = splitView(split, DEFAULT_SPENDING_GUIDE, events);
  const flow = overviewFlow(income, [{ key: 'household', name: 'Household', parts: { essential: 2_000_000 }, categoryId: 'household' }], page.apart, {
    topCategories: 5,
    putAway: { savingsMinor: 0, investmentsMinor: 0 },
    split,
  });

  it('reads take-home as each income category at nought at least, the same on the flow', () => {
    expect(split.incomeMinor).toBe(10_000_000);
    expect(flow.incomeMinor).toBe(split.incomeMinor);
    expect(page.incomeMinor).toBe(split.incomeMinor);
    expectFullColumns(flow);
  });

  it('nets the events: the refund lowers them, the two spent drawn in proportion, the total the split\'s', () => {
    expect(split.apartMinor).toBe(3_000_000);
    expect(page.apart).toEqual({ kind: 'events', label: '2 events', amountMinor: 3_000_000 });
    expect(node(flow, APART_KEY)!.amountMinor).toBe(split.apartMinor);
    expect(apartRow(events, split.apartMinor)).toEqual(page.apart);
    expect(apartRow([{ eventId: 'refund', name: 'Cancelled tour', amountMinor: -2_000_000 }], 0)).toBeNull();
    expect(flow.notSpentMinor).toBe(split.notSpentMinor);
  });
});

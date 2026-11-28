import type { BudgetLine } from '@expanses/core';
import type { BudgetRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { incomeHistoryOf } from './budget-view';
import { addBudgetGroups, fixedBillTitle, flexibleBudgetMinor, planBox, planBudgetRows, planBudgetsMinor, planGoalRows, planSumMinor, roundPlanMinor } from './plan-view';
import { shareBaseOf, shareRowLabel } from './share-form';
import { withAmounts } from './test-rows';

// Invented figures throughout.
function line(id: string, children: BudgetLine[] = [], capMinor: number | null = null): BudgetLine {
  return { id, name: id, ownMinor: 0, totalMinor: 0, capMinor, overMinor: 0, children };
}

function budget(categoryAccountId: string, patch: Partial<BudgetRow> = {}): BudgetRow {
  const amount = patch.amountAsSetMinor ?? 1_000_000;
  return withAmounts({
    id: `b-${categoryAccountId}`,
    categoryAccountId,
    planMinor: amount,
    amountMinor: amount,
    overridden: false,
    frequency: 'monthly',
    amountAsSetMinor: amount,
    everyWeeks: null,
    startsOn: null,
    share: null,
    ...patch,
  });
}

describe('the take-home box', () => {
  it('splits the take-home into debt, goals, the bills, the budgets and what is left unplanned (owner, 28 Nov 2026)', () => {
    const box = planBox({ takeHomeMinor: 20_000_000, debtMinor: 2_000_000, goalsMinor: 3_000_000, fixedMinor: 1_000_000, budgetsMinor: 9_000_000 });
    expect(box.rows.map((row) => [row.key, row.label, row.minor, row.warn])).toEqual([
      ['debt', 'Debt payments', 2_000_000, false],
      ['goals', 'Goal funding', 3_000_000, false],
      ['fixed', 'Fixed budget', 1_000_000, false],
      ['budgets', 'Flexible budget', 9_000_000, false],
      ['unplanned', 'Unplanned', 5_000_000, false],
    ]);
    expect(box.bar.map((part) => [part.key, part.share])).toEqual([
      ['debt', 0.1],
      ['goals', 0.15],
      ['fixed', 0.05],
      ['budgets', 0.45],
    ]);
  });

  it('keeps Unplanned, below nought and in the usual colour, when the plan is more than the take-home, the bar drawn against the plan', () => {
    const box = planBox({ takeHomeMinor: 10_000_000, debtMinor: 4_000_000, goalsMinor: 2_000_000, fixedMinor: 2_000_000, budgetsMinor: 4_000_000 });
    expect(box.rows[4]).toEqual({ key: 'unplanned', label: 'Unplanned', minor: -2_000_000, warn: false });
    expect(box.bar.map((part) => part.share)).toEqual([4 / 12, 2 / 12, 2 / 12, 4 / 12]);
  });

  it('with no take-home at all, everything planned is over', () => {
    const box = planBox({ takeHomeMinor: 0, debtMinor: 0, goalsMinor: 0, fixedMinor: 0, budgetsMinor: 500_000 });
    expect(box.rows[4]).toMatchObject({ label: 'Unplanned', minor: -500_000, warn: false });
  });
});

describe('Flexible budget: the budgets less the bills in Fixed budget (owner, 28 Nov 2026)', () => {
  const lines = [line('Utilities', [line('Electricity'), line('Internet')]), line('Household', [line('Groceries')]), line('Transport', [line('Fuel'), line('Car tax')]), line('Health')];
  const bill = (categoryId: string | undefined, minor: number) => ({ categoryId, minor });

  it('a bill as big as its budget leaves nothing of it', () => {
    expect(flexibleBudgetMinor(lines, [budget('Electricity', { amountAsSetMinor: 900_000 })], 'IDR', [bill('Electricity', 900_000)])).toBe(0);
  });

  it('a bill inside a parent budget takes its part of it', () => {
    expect(flexibleBudgetMinor(lines, [budget('Utilities', { amountAsSetMinor: 1_500_000 })], 'IDR', [bill('Internet', 400_000)])).toBe(1_100_000);
  });

  it('a bill bigger than its budget leaves nought, never below', () => {
    const budgets = [budget('Internet', { amountAsSetMinor: 300_000 }), budget('Groceries', { amountAsSetMinor: 2_000_000 })];
    expect(flexibleBudgetMinor(lines, budgets, 'IDR', [bill('Internet', 450_000)])).toBe(2_000_000);
  });

  it('a bill with no budget above it is in Fixed budget only', () => {
    const budgets = [budget('Groceries', { amountAsSetMinor: 2_000_000 })];
    expect(flexibleBudgetMinor(lines, budgets, 'IDR', [bill('Health', 700_000), bill('Electricity', 900_000), bill(undefined, 100_000)])).toBe(2_000_000);
  });

  it('nested budgets count once: the outermost, less every bill under it', () => {
    const budgets = [budget('Transport', { amountAsSetMinor: 3_000_000 }), budget('Car tax', { amountAsSetMinor: 1_000_000 }), budget('Fuel', { amountAsSetMinor: 1_200_000 })];
    expect(flexibleBudgetMinor(lines, budgets, 'IDR', [bill('Car tax', 200_000), bill('Transport', 300_000)])).toBe(2_500_000);
    expect(flexibleBudgetMinor(lines, budgets, 'IDR', [])).toBe(planBudgetsMinor(lines, budgets, 'IDR'));
  });

  it('names a bill by its due day, a fund\'s set-aside as it is', () => {
    expect(fixedBillTitle({ name: 'Electricity', dueOn: '2026-11-20' })).toBe('Electricity · 20 Nov');
    expect(fixedBillTitle({ name: 'Car tax · reserved', dueOn: '2026-11-01' })).toBe('Car tax · reserved');
  });
});

describe('the Budgets group', () => {
  const lines = [
    line('Household', [line('Groceries'), line('Laundry')]),
    line('Food', [line('Takeaways')], 2_000_000),
    line('Utilities', [line('Electricity')]),
    line('Health'),
  ];
  const history = new Map([
    ['Groceries', { lastMinor: 4_800_000, averageMinor: 4_700_000 }],
    ['Food', { lastMinor: 2_100_000, averageMinor: 2_000_000 }],
  ]);

  it('lists only the budgeted categories, in the tree order, one line each: the average month, rounded', () => {
    const rows = planBudgetRows(
      lines,
      [
        budget('Groceries', { amountAsSetMinor: 5_000_000 }),
        budget('Food', { amountAsSetMinor: 2_000_000 }),
        budget('Electricity', { frequency: 'weekly', everyWeeks: 3, amountAsSetMinor: 300_000, startsOn: '2026-11-03' }),
      ],
      history,
      '2026-11',
      'IDR',
    );
    expect(rows).toEqual([
      { id: 'Food', name: 'Food', minor: 2_000_000, figure: '2.000.000', approx: false, label: 'Food, 2.000.000 a month' },
      { id: 'Groceries', name: 'Groceries', minor: 5_000_000, figure: '5.000.000', approx: false, label: 'Groceries, 5.000.000 a month' },
      // 300.000 × 52 ÷ 12 ÷ 3 = 433.333, shown to the nearest 1.000.
      { id: 'Electricity', name: 'Electricity', minor: 433_000, figure: '433.000', approx: true, label: 'Electricity, 300.000 every 3 weeks, about 433.000 a month' },
    ]);
  });

  it('reads a month with its own figure as the plan it is, every month alike', () => {
    const [row] = planBudgetRows(lines, [budget('Groceries', { overridden: true, amountMinor: 6_000_000, amountAsSetMinor: 5_000_000 })], history, '2026-11', 'IDR');
    expect(row).toMatchObject({ figure: '5.000.000', approx: false });
  });

  it('shows a % as the month it comes to, marked only when it is not monthly', () => {
    const rows = planBudgetRows(
      lines,
      [budget('Food'), budget('Takeaways', { share: { basis: 'parent', bp: 2500 }, planMinor: 500_000 }), budget('Health', { share: { basis: 'take-home', bp: 550 }, planMinor: 660_000 })],
      null,
      '2026-11',
      'IDR',
    );
    expect(rows.find((row) => row.id === 'Takeaways')).toMatchObject({ figure: '500.000', approx: false, label: 'Takeaways, 25% of Food, 500.000 a month' });
    expect(rows.find((row) => row.id === 'Health')).toMatchObject({ figure: '660.000', approx: false, label: 'Health, 5,5% of take-home, 660.000 a month' });
  });

  it('marks a weekly, a daily or a yearly budget ≈, with its average month', () => {
    const rows = planBudgetRows(
      lines,
      [budget('Health', { frequency: 'yearly', amountAsSetMinor: 1_200_000 }), budget('Laundry', { frequency: 'weekly', everyWeeks: 1, amountAsSetMinor: 350_000 })],
      null,
      '2026-11',
      'IDR',
    );
    expect(rows.map((row) => [row.id, row.figure, row.approx, row.label])).toEqual([
      ['Health', '100.000', true, 'Health, 1.200.000 a year, about 100.000 a month'],
      ['Laundry', '1.517.000', true, 'Laundry, 350.000 a week, about 1.517.000 a month'],
    ]);
  });

  it('rounds to the nearest 1.000 with no cents, to the whole unit with them', () => {
    expect(roundPlanMinor(1_516_667, 'IDR')).toBe(1_517_000);
    expect(roundPlanMinor(1_444_444, 'IDR')).toBe(1_444_000);
    expect(roundPlanMinor(43_333, 'USD')).toBe(43_300);
  });
});

describe('the ＋ Add a budget tree', () => {
  const lines = [line('Household', [line('Groceries'), line('Supplies', [line('Soap')]), line('Home repair')]), line('Education'), line('Food', [line('Cafe')])];
  const history = new Map([
    ['Household', { lastMinor: 5_100_000, averageMinor: 0 }],
    ['Supplies', { lastMinor: 220_000, averageMinor: 0 }],
    ['Groceries', { lastMinor: 4_800_000, averageMinor: 0 }],
  ]);
  const budgets = [budget('Groceries', { amountAsSetMinor: 5_000_000 }), budget('Food', { share: { basis: 'take-home', bp: 1000 } })];

  it('opens every category, roots by name with the whole tree under each', () => {
    const groups = addBudgetGroups(lines, budgets, history, 'IDR');
    expect(groups.map((group) => [group.root.name, group.children.map((child) => child.name)])).toEqual([
      ['Education', []],
      ['Food', ['Cafe']],
      ['Household', ['Groceries', 'Home repair', 'Supplies', 'Soap']],
    ]);
  });

  it('a budgeted row shows its budget, an unbudgeted one last month, and neither a dash', () => {
    const groups = addBudgetGroups(lines, budgets, history, 'IDR');
    const value = (name: string) => groups.flatMap((group) => [group.root, ...group.children]).find((row) => row.name === name)!.value;
    expect(value('Groceries')).toEqual({ kind: 'budget', figure: '5.000.000' });
    expect(value('Food')).toEqual({ kind: 'budget', figure: '10%' });
    expect(value('Household')).toEqual({ kind: 'last', figure: '5.100.000' });
    expect(value('Supplies')).toEqual({ kind: 'last', figure: '220.000' });
    expect(value('Home repair')).toEqual({ kind: 'none' });
    expect(value('Education')).toEqual({ kind: 'none' });
  });

  it('with the history still being read, nothing unbudgeted shows a figure', () => {
    const groups = addBudgetGroups(lines, budgets, null, 'IDR');
    expect(groups.find((group) => group.root.name === 'Household')!.root.value).toEqual({ kind: 'none' });
  });

  it('a search keeps a matching root whole, else only the matching children under their root', () => {
    expect(addBudgetGroups(lines, budgets, history, 'IDR', 'house').map((group) => group.children.length)).toEqual([4]);
    const groups = addBudgetGroups(lines, budgets, history, 'IDR', 'SOAP');
    expect(groups.map((group) => [group.root.name, group.children.map((child) => child.name)])).toEqual([['Household', ['Soap']]]);
    expect(addBudgetGroups(lines, budgets, history, 'IDR', 'zzz')).toEqual([]);
  });
});

describe('the Goals group', () => {
  it('lists each goal with a monthly amount, with saved of target and the date it is due by', () => {
    const rows = planGoalRows(
      [
        { goalId: 'hajj', name: 'Hajj', planMinor: 1_500_000 },
        { goalId: 'done', name: 'Done', planMinor: 0 },
        { goalId: 'lost', name: 'No plan read', planMinor: 500_000 },
      ],
      [
        { goalId: 'hajj', currentMinor: 38_500_000, allTargetMinor: 150_000_000, currency: 'IDR', stages: [{ dueOn: '2031-12-01' }, { dueOn: '2029-06-01' }] },
        { goalId: 'done', currentMinor: 1, allTargetMinor: 1, currency: 'IDR', stages: [] },
      ],
    );
    expect(rows).toEqual([
      { goalId: 'hajj', name: 'Hajj', monthlyMinor: 1_500_000, line: '38.500.000 of 150.000.000 · by Dec 2031' },
      { goalId: 'lost', name: 'No plan read', monthlyMinor: 500_000, line: null },
    ]);
  });
});

describe('the take-home sheet figures', () => {
  it('last month is the newest month read; the average rounds up', () => {
    expect(incomeHistoryOf([26_500_000, 25_000_000, 26_200_001], 'IDR')).toEqual({ lastMinor: 26_500_000, averageMinor: 25_900_001 });
    expect(incomeHistoryOf([0, 0, 0], 'IDR')).toEqual({ lastMinor: 0, averageMinor: 0 });
  });

  it('averages only the months that had income: one paid month is not spread over three', () => {
    expect(incomeHistoryOf([26_500_000, 0, 0], 'IDR')).toEqual({ lastMinor: 26_500_000, averageMinor: 26_500_000 });
    expect(incomeHistoryOf([0, 24_000_000, 26_000_000], 'IDR')).toEqual({ lastMinor: 0, averageMinor: 25_000_000 });
  });
});

describe('a % of last month income (take-home option A)', () => {
  it('names what it is of when the take-home is last month income', () => {
    const base = shareBaseOf([line('Groceries')], 'Groceries', 26_500_000, null, true);
    expect(base).toEqual({ basis: 'take-home', label: 'take-home', minor: 26_500_000, fromLastMonth: true });
    expect(shareRowLabel('20', 5_300_000, base, 'IDR')).toBe("Share, 20% of last month's income, 5.300.000");
  });

  it('reads as before with a typed take-home, and under a budgeted parent', () => {
    expect(shareRowLabel('20', 5_300_000, shareBaseOf([line('Groceries')], 'Groceries', 26_500_000, null), 'IDR')).toBe('Share, 20% of take-home, 5.300.000');
    const parent = shareBaseOf([line('Food', [line('Cafe')], 2_000_000)], 'Cafe', 26_500_000, null, true);
    expect(parent).toEqual({ basis: 'parent', label: 'Food', minor: 2_000_000 });
    expect(shareRowLabel('25', 500_000, parent, 'IDR')).toBe('Share, 25% of Food, 500.000');
  });

  it('is just Share with no take-home, and has no figure until one is typed', () => {
    expect(shareRowLabel('10', 0, shareBaseOf([line('Groceries')], 'Groceries', 0, null), 'IDR')).toBe('Share');
    expect(shareRowLabel('', 0, shareBaseOf([line('Groceries')], 'Groceries', 30_000_000, null), 'IDR')).toBe('Share, % of take-home');
  });
});

describe('a budget of several amounts on the Plan tab (owner, 27 Nov 2026)', () => {
  // After school club: 250.000 every month and 1.500.000 every 6 months from January; November reads 250.000.
  const club = budget('club', {
    planMinor: 250_000,
    amountMinor: 250_000,
    amountAsSetMinor: 500_000,
    averageMinor: 500_000,
    amounts: [
      { id: 'a1', amountMinor: 250_000, share: null, frequency: 'monthly', every: null, startsOn: null, startsIn: null, copiedFromTemplateId: null, monthMinor: 250_000, fund: null, fundPins: {}, fundRead: null },
      { id: 'a2', amountMinor: 1_500_000, share: null, frequency: 'months', every: 6, startsOn: null, startsIn: '2026-01', copiedFromTemplateId: 'futsal', monthMinor: 0, fund: null, fundPins: {}, fundRead: null },
    ],
  });
  const catering = budget('catering', { amountAsSetMinor: 800_000 });
  const lines = [line('edu', [line('club', [], 250_000), line('catering', [], 800_000)])];

  it('reads its average month marked ≈; a budget of one monthly amount has no mark', () => {
    const rows = planBudgetRows(lines, [club, catering], null, '2026-11', 'IDR');
    expect(rows.find((r) => r.id === 'club')).toMatchObject({ figure: '500.000', approx: true, label: 'club, 250.000 a month and 1.500.000 every 6 months, about 500.000 a month' });
    expect(rows.find((r) => r.id === 'catering')).toMatchObject({ figure: '800.000', approx: false });
  });

  it('adds the rounded figures into the Budgets total, and into a heading', () => {
    expect(planBudgetsMinor(lines, [club, catering], 'IDR')).toBe(1_300_000);
    const odd = budget('catering', { frequency: 'weekly', everyWeeks: 1, amountAsSetMinor: 350_000 });
    expect(planBudgetsMinor(lines, [club, odd], 'IDR')).toBe(500_000 + 1_517_000);
    expect(planSumMinor([line('club'), line('catering')], [club, odd], 'IDR')).toBe(2_017_000);
  });
});

describe('a plain monthly budget on the Plan tab shows exactly what was typed (owner, 27 Nov 2026)', () => {
  const lines = [line('Household', [line('Groceries'), line('Supplies')])];
  const groceries = budget('Groceries', { amountAsSetMinor: 450_016 });
  const supplies = budget('Supplies', { frequency: 'weekly', everyWeeks: 1, amountAsSetMinor: 350_000 });

  it('450.016 a month stays 450.016; 350.000 a week is ≈1.517.000', () => {
    const rows = planBudgetRows(lines, [groceries, supplies], null, '2026-11', 'IDR');
    expect(rows.map((row) => [row.id, row.minor, row.figure, row.approx])).toEqual([
      ['Groceries', 450_016, '450.016', false],
      ['Supplies', 1_517_000, '1.517.000', true],
    ]);
    expect(rows[0]!.label).toBe('Groceries, 450.016 a month');
  });

  it('the heading, the Budgets total and Unplanned add the figures shown', () => {
    expect(planSumMinor([line('Groceries'), line('Supplies')], [groceries, supplies], 'IDR')).toBe(1_967_016);
    const total = planBudgetsMinor(lines, [groceries, supplies], 'IDR');
    expect(total).toBe(1_967_016);
    const box = planBox({ takeHomeMinor: 10_000_000, debtMinor: 0, goalsMinor: 0, fixedMinor: 0, budgetsMinor: total });
    expect(box.rows.find((row) => row.key === 'unplanned')!.minor).toBe(8_032_984);
  });
});

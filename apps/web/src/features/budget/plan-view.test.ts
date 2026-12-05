import type { BudgetLine } from '@expanses/core';
import type { BudgetRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { incomeHistoryOf } from './budget-view';
import { addBudgetGroups, billSettingWords, fixedBillGroups, fixedBillOver, fixedBillText, flexibleBudgetMinor, flexiblePlan, planBox, planBudgetRows, planBudgetsMinor, planGoalRows, planSumMinor, roundPlanMinor, shownPlanMinor } from './plan-view';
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

describe('the Plan order (owner, 5 Dec 2026, c)', () => {
  it('Debt payments · Goal funds · Sinking funds · Fixed budget · Flexible budget · Unplanned, in the legend and the bar', () => {
    const box = planBox({ takeHomeMinor: 15_000_000, debtMinor: 1_500_000, goalsMinor: 1_000_000, fixedMinor: 4_000_000, budgetsMinor: 7_000_000, setAsideMinor: 433_334 });
    expect(box.rows.map((row) => row.label)).toEqual(['Debt payments', 'Goal funds', 'Sinking funds', 'Fixed budget', 'Flexible budget', 'Unplanned']);
    expect(box.bar.map((part) => part.key)).toEqual(['debt', 'goals', 'setaside', 'fixed', 'budgets']);
  });
});

describe('the take-home box', () => {
  it('splits the take-home into debt, goals, the bills, the budgets and what is left unplanned (owner, 28 Nov 2026)', () => {
    const box = planBox({ takeHomeMinor: 20_000_000, debtMinor: 2_000_000, goalsMinor: 3_000_000, fixedMinor: 1_000_000, budgetsMinor: 9_000_000 });
    expect(box.rows.map((row) => [row.key, row.label, row.minor, row.warn])).toEqual([
      ['debt', 'Debt payments', 2_000_000, false],
      ['goals', 'Goal funds', 3_000_000, false],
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

describe('Set aside on the Plan (owner, 4 Dec 2026, 2A)', () => {
  it('the budget a saving bill is in is less what it sets aside, as with any bill', () => {
    const lines = [line('Health')];
    const budgets = [budget('Health', { amountAsSetMinor: 300_000 })];
    expect(flexibleBudgetMinor(lines, budgets, 'IDR', [{ categoryId: 'Health', minor: 233_334 }])).toBe(300_000 - 233_334);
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

});

describe('Plan without dates: Fixed budget bills at their usual month (owner, 3 Dec 2026, N1 + Qb)', () => {
  const lines = [line('Utilities', [line('Electricity'), line('Mobile')]), line('Education', [line('Tuition fees'), line('Books')]), line('Health')];
  type Repeat = 'monthly' | 'yearly' | 'months' | 'weeks';
  const bill = (id: string, categoryId: string, minor: number, setting: { amountMinor?: number; repeat?: Repeat; every?: number; currency?: string } = {}) => ({
    id,
    billId: id,
    name: id,
    minor,
    exactMinor: minor,
    categoryId,
    approx: false,
    setting: { amountMinor: setting.amountMinor ?? minor, currency: setting.currency ?? 'IDR', repeat: setting.repeat ?? 'monthly', every: setting.every ?? 1 },
  });

  it('says how a bill that is not monthly is set; a monthly one says nothing', () => {
    const words = (repeat: Repeat, every: number, amountMinor: number, currency = 'IDR') => billSettingWords({ amountMinor, currency, repeat, every }, 'IDR');
    expect(words('monthly', 1, 380_000)).toBeNull();
    expect(words('weeks', 3, 900_000)).toBe('900.000 every 3 weeks');
    expect(words('weeks', 1, 350_000)).toBe('350.000 a week');
    expect(words('yearly', 12, 2_400_000)).toBe('2.400.000 a year');
    // Set before P4: twice a year (the Yearly budget's).
    expect(words('months', 6, 1_500_000)).toBe('1.500.000 twice a year');
    // Another currency than the workspace's says which.
    expect(words('yearly', 12, 12_000, 'SGD')).toBe('SGD 120,00 a year');
  });

  it('a bill row is its name alone; its figure, ≈ when rounded, and what a screen reader hears', () => {
    const power = { ...bill('Power token', 'Electricity', 1_300_000, { amountMinor: 900_000, repeat: 'weeks', every: 3 }), approx: true };
    expect(fixedBillText(power, 'IDR', null)).toEqual({
      title: 'Power token',
      figure: '1.300.000',
      approx: true,
      notes: [{ text: '900.000 every 3 weeks', over: false }],
      label: 'Power token, 900.000 every 3 weeks, about 1.300.000 a month',
    });
    const car = bill('Car tax', 'Health', 200_000, { amountMinor: 2_400_000, repeat: 'yearly', every: 12 });
    expect(fixedBillText(car, 'IDR', null).label).toBe('Car tax, 2.400.000 a year, 200.000 a month');
    expect(fixedBillText(bill('Phone plan', 'Mobile', 120_000), 'IDR', null)).toEqual({ title: 'Phone plan', figure: '120.000', approx: false, notes: [], label: 'Phone plan, 120.000' });
  });

  it('a monthly bill in another money: ≈ in the workspace’s money, its own figure on the grey line; no rate, its own alone', () => {
    // Invented: a gym in Singapore, SGD 150 a month, about 1.762.500 at today's rate.
    const gym = bill('Gym', 'Sports', 1_762_500, { amountMinor: 15_000, currency: 'SGD' });
    expect(fixedBillText(gym, 'IDR', null)).toEqual({ title: 'Gym', figure: '1.762.500', approx: true, notes: [{ text: 'SGD\u00a0150,00', over: false }], label: 'Gym, SGD\u00a0150,00, about 1.762.500' });
    expect(fixedBillText({ ...gym, minor: 0 }, 'IDR', null, true)).toMatchObject({ figure: 'SGD\u00a0150,00', approx: false, notes: [] });
  });

  it('a bill above its budget gets a red line: how much, and the budget it is in', () => {
    const budgets = [budget('Tuition fees', { amountAsSetMinor: 3_000_000 })];
    const school = bill('School fee', 'Tuition fees', 3_050_000);
    const over = fixedBillOver([school], lines, budgets, 'IDR');
    expect(over.get('School fee')).toEqual({ minor: 50_000, budgetName: 'Tuition fees', text: '50.000 above Tuition fees budget' });
    expect(fixedBillText(school, 'IDR', over.get('School fee')!)).toMatchObject({
      notes: [{ text: '50.000 above Tuition fees budget', over: true }],
      label: 'School fee, 3.050.000, 50.000 above Tuition fees budget',
    });
  });

  it('several bills over one budget together: the line on the last of them only, with the whole amount over', () => {
    // Education 3.000.000 holds both (no budget on their own categories): 2.000.000 + 1.200.000 is 200.000 over.
    const budgets = [budget('Education', { amountAsSetMinor: 3_000_000 })];
    const over = fixedBillOver([bill('School fee', 'Tuition fees', 2_000_000), bill('Textbooks', 'Books', 1_200_000)], lines, budgets, 'IDR');
    expect([...over.entries()]).toEqual([['Textbooks', { minor: 200_000, budgetName: 'Education', text: '200.000 above Education budget' }]]);
  });

  it('the nearest budget at or above a bill is the one it is measured against; not over, no line', () => {
    const budgets = [budget('Education', { amountAsSetMinor: 5_000_000 }), budget('Tuition fees', { amountAsSetMinor: 3_000_000 })];
    expect(fixedBillOver([bill('School fee', 'Tuition fees', 3_000_000), bill('Textbooks', 'Books', 1_200_000)], lines, budgets, 'IDR').size).toBe(0);
    const over = fixedBillOver([bill('School fee', 'Tuition fees', 3_100_000), bill('Textbooks', 'Books', 1_200_000)], lines, budgets, 'IDR');
    expect([...over.keys()]).toEqual(['School fee']);
    // A bill with no budget above it is never over.
    expect(fixedBillOver([bill('Clinic', 'Health', 9_000_000)], lines, budgets, 'IDR').size).toBe(0);
  });

  it('a non-monthly bill over its budget says how it is set, then the red line', () => {
    const budgets = [budget('Electricity', { amountAsSetMinor: 1_000_000 })];
    const power = { ...bill('Power token', 'Electricity', 1_300_000, { amountMinor: 900_000, repeat: 'weeks', every: 3 }), approx: true };
    const over = fixedBillOver([power], lines, budgets, 'IDR');
    expect(fixedBillText(power, 'IDR', over.get('Power token')!)).toMatchObject({
      notes: [
        { text: '900.000 every 3 weeks', over: false },
        { text: '300.000 above Electricity budget', over: true },
      ],
      label: 'Power token, 900.000 every 3 weeks, about 1.300.000 a month, 300.000 above Electricity budget',
    });
  });

  it('a bill set like its budget leaves nothing in Flexible: 1.003.500 every 3 weeks is 1.450.000 on both', () => {
    const tokens = budget('Electricity', { frequency: 'weekly', everyWeeks: 3, amountAsSetMinor: 1_003_500, startsOn: '2026-11-03' });
    const shown = shownPlanMinor(tokens, 'IDR');
    expect(shown).toBe(1_450_000);
    const token = { ...bill('Power token', 'Electricity', 1_450_000, { amountMinor: 1_003_500, repeat: 'weeks', every: 3 }), exactMinor: 1_449_500, approx: true };
    const plan = flexiblePlan(lines, [tokens], 'IDR', [token]);
    expect(plan.rows).toEqual([]);
    expect(plan.minor).toBe(0);
    expect(fixedBillOver([token], lines, [tokens], 'IDR').size).toBe(0);
  });
});

describe('Flexible budget lists what is left of each budget after its bills (owner, 1 Dec 2026, 1a)', () => {
  // The mockup's invented month.
  const lines = [
    line('Utilities', [line('Electricity'), line('Internet'), line('Mobile')]),
    line('Household', [line('Groceries')]),
    line('Food', [line('Restaurants')]),
    line('Transport', [line('Fuel'), line('Car tax')]),
    line('Entertainment', [line('Music'), line('Video')]),
    line('Personal care', [line('Gym')]),
  ];
  const rank = new Map(['Household', 'Groceries', 'Food', 'Restaurants', 'Transport', 'Fuel', 'Car tax', 'Utilities', 'Electricity', 'Internet', 'Mobile', 'Entertainment', 'Music', 'Video', 'Personal care', 'Gym'].map((id, index) => [id, index]));
  const bill = (categoryId: string | undefined, minor: number) => ({ categoryId, minor });
  const budgets = [
    budget('Utilities', { amountAsSetMinor: 1_600_000 }),
    budget('Groceries', { amountAsSetMinor: 4_000_000 }),
    budget('Restaurants', { amountAsSetMinor: 1_500_000 }),
    budget('Fuel', { amountAsSetMinor: 1_200_000 }),
    budget('Entertainment', { amountAsSetMinor: 200_000 }),
  ];
  const bills = [bill('Electricity', 850_000), bill('Internet', 420_000), bill('Mobile', 150_000), bill('Music', 65_000), bill('Video', 135_000), bill('Gym', 350_000), bill(undefined, 400_000)];
  const shown = (plan: ReturnType<typeof flexiblePlan>) => plan.rows.map((row) => [row.id, row.figure]);
  const outerSum = (plan: ReturnType<typeof flexiblePlan>) => plan.groups.reduce((total, group) => total + group.outer.reduce((sum, outer) => sum + plan.rows.find((row) => row.id === outer.id)!.minor, 0), 0);

  it('a budget with bills in it shows what is left; one all in bills is not listed; the rows add up to the header', () => {
    const plan = flexiblePlan(lines, budgets, 'IDR', bills, rank);
    expect(shown(plan)).toEqual([
      ['Groceries', '4.000.000'],
      ['Restaurants', '1.500.000'],
      ['Fuel', '1.200.000'],
      // 1.600.000 less the three bills (1.420.000) in its sub-categories.
      ['Utilities', '180.000'],
    ]);
    expect(plan.rows.find((row) => row.id === 'Utilities')!.label).toBe('Utilities, 1.600.000 a month, 180.000 after bills');
    expect(plan.minor).toBe(6_880_000);
    expect(outerSum(plan)).toBe(plan.minor);
    expect(flexibleBudgetMinor(lines, budgets, 'IDR', bills)).toBe(plan.minor);
    // Headings add the figures under them.
    expect(plan.groups.map((group) => [group.root.id, plan.groupMinor(group)])).toEqual([
      ['Household', 4_000_000],
      ['Food', 1_500_000],
      ['Transport', 1_200_000],
      ['Utilities', 180_000],
    ]);
  });

  it('a bill in a sub-category takes its part of the parent budget; one more than the budget leaves nought and is not listed', () => {
    const plan = flexiblePlan(lines, [budget('Utilities', { amountAsSetMinor: 1_000_000 }), budget('Groceries', { amountAsSetMinor: 2_000_000 })], 'IDR', [bill('Internet', 400_000), bill('Groceries', 2_500_000)], rank);
    expect(shown(plan)).toEqual([['Utilities', '600.000']]);
    expect(plan.minor).toBe(600_000);
  });

  it('a parent budget and a child budget each show what is left; only the parent counts towards the header', () => {
    const nested = [budget('Transport', { amountAsSetMinor: 3_000_000 }), budget('Car tax', { amountAsSetMinor: 1_000_000 }), budget('Fuel', { amountAsSetMinor: 1_200_000 })];
    const plan = flexiblePlan(lines, nested, 'IDR', [bill('Car tax', 200_000), bill('Transport', 300_000)], rank);
    expect(shown(plan)).toEqual([
      ['Transport', '2.500.000'],
      ['Fuel', '1.200.000'],
      ['Car tax', '800.000'],
    ]);
    expect(plan.minor).toBe(2_500_000);
    expect(outerSum(plan)).toBe(plan.minor);
  });

  it('a child budget all in bills leaves the list, its parent stays with what is left', () => {
    const nested = [budget('Transport', { amountAsSetMinor: 3_000_000 }), budget('Car tax', { amountAsSetMinor: 1_000_000 })];
    const plan = flexiblePlan(lines, nested, 'IDR', [bill('Car tax', 1_000_000)], rank);
    expect(shown(plan)).toEqual([['Transport', '2.000.000']]);
    expect(plan.groups).toEqual([expect.objectContaining({ single: true })]);
  });

  it('a parent budget all in bills takes the budgets inside it off the list too, so the rows still add up', () => {
    const nested = [budget('Transport', { amountAsSetMinor: 500_000 }), budget('Fuel', { amountAsSetMinor: 1_200_000 })];
    const plan = flexiblePlan(lines, nested, 'IDR', [bill('Car tax', 500_000)], rank);
    expect(plan.rows).toEqual([]);
    expect(plan.minor).toBe(0);
  });

  it('two sub-category budgets under a parent with none: the heading adds what is left of each', () => {
    const two = [budget('Electricity', { amountAsSetMinor: 1_000_000 }), budget('Internet', { amountAsSetMinor: 500_000 })];
    const plan = flexiblePlan(lines, two, 'IDR', [bill('Electricity', 850_000)], rank);
    expect(shown(plan)).toEqual([
      ['Electricity', '150.000'],
      ['Internet', '500.000'],
    ]);
    expect(plan.groupMinor(plan.groups[0]!)).toBe(650_000);
    expect(plan.minor).toBe(650_000);
  });

  it('a budget of nought with no bills stays listed, so it can still be opened', () => {
    const plan = flexiblePlan(lines, [budget('Groceries', { amountAsSetMinor: 0 })], 'IDR', [], rank);
    expect(shown(plan)).toEqual([['Groceries', '0']]);
  });
});

describe('Fixed budget grouped like No budget yet (owner, 1 Dec 2026, 2a)', () => {
  const lines = [line('Utilities', [line('Electricity'), line('Internet')]), line('Personal care', [line('Gym')]), line('Entertainment', [line('Music'), line('Video')])];
  const rank = new Map(['Entertainment', 'Music', 'Video', 'Utilities', 'Electricity', 'Internet', 'Personal care', 'Gym'].map((id, index) => [id, index]));
  const bill = (id: string, categoryId: string | undefined, minor: number) => ({ id, categoryId, minor });

  it('puts each bill under its parent category, the headings in the category list\'s order, the bills as given, Other last', () => {
    const bills = [bill('fibre', 'Internet', 420_000), bill('music', 'Music', 65_000), bill('gym', 'Gym', 350_000), bill('cleaner', undefined, 400_000), bill('power', 'Electricity', 850_000), bill('video', 'Video', 135_000), bill('stray', 'Gone', 10_000)];
    const groups = fixedBillGroups(bills, lines, rank);
    expect(groups.map((group) => [group.name, group.minor, group.bills.map((one) => one.id)])).toEqual([
      ['Entertainment', 200_000, ['music', 'video']],
      ['Utilities', 1_270_000, ['fibre', 'power']],
      ['Personal care', 350_000, ['gym']],
      ['Other', 410_000, ['cleaner', 'stray']],
    ]);
    expect(groups.reduce((total, group) => total + group.minor, 0)).toBe(bills.reduce((total, one) => total + one.minor, 0));
  });

  it('a bill on a parent category itself goes under that parent; no Other without a bill for it', () => {
    const groups = fixedBillGroups([bill('rates', 'Utilities', 100_000)], lines, rank);
    expect(groups.map((group) => [group.id, group.bills.length])).toEqual([['Utilities', 1]]);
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

  it('with the category list order (Settings › Categories), roots and children follow it instead of A–Z', () => {
    const rank = new Map(['Food', 'Cafe', 'Household', 'Supplies', 'Soap', 'Groceries', 'Home repair', 'Education'].map((id, index) => [id, index]));
    const groups = addBudgetGroups(lines, budgets, history, 'IDR', '', rank);
    expect(groups.map((group) => [group.root.name, group.children.map((child) => child.name)])).toEqual([
      ['Food', ['Cafe']],
      ['Household', ['Supplies', 'Soap', 'Groceries', 'Home repair']],
      ['Education', []],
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
    expect(rows.find((r) => r.id === 'club')).toMatchObject({ figure: '500.000', approx: true, label: 'club, 250.000 a month and 1.500.000 twice a year, about 500.000 a month' });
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

describe('a budget of several monthly amounts is plain monthly (owner, 5 Dec 2026)', () => {
  // Courses or lessons: three amounts a month, 200.035 + 1.200.000 + 500.000 = 1.900.035; its bills come to exactly that.
  const monthlyAmount = (id: string, amountMinor: number) => ({ id, amountMinor, share: null, frequency: 'monthly' as const, every: null, startsOn: null, startsIn: null, copiedFromTemplateId: null, monthMinor: amountMinor, fund: null, fundPins: {}, fundRead: null });
  const courses = budget('Courses', {
    planMinor: 1_900_035,
    amountMinor: 1_900_035,
    amounts: [monthlyAmount('c1', 200_035), monthlyAmount('c2', 1_200_000), monthlyAmount('c3', 500_000)],
  });
  const lines = [line('Education', [line('Courses')])];
  const bill = (id: string, minor: number) => ({ id, billId: id, name: id, minor, exactMinor: minor, categoryId: 'Courses', approx: false, setting: { amountMinor: minor, currency: 'IDR', repeat: 'monthly' as const, every: 1 } });
  const bills = [bill('Piano', 200_035), bill('Language school', 1_200_000), bill('Swimming', 500_000)];

  it('reads its exact figure, 1.900.035, with no ≈, and adds exactly into the totals', () => {
    expect(shownPlanMinor(courses, 'IDR')).toBe(1_900_035);
    const [row] = planBudgetRows(lines, [courses], null, '2026-11', 'IDR');
    expect(row).toMatchObject({ minor: 1_900_035, figure: '1.900.035', approx: false });
    expect(planBudgetsMinor(lines, [courses], 'IDR')).toBe(1_900_035);
  });

  it('bills summing to it exactly are not above it, and leave nothing in Flexible budget', () => {
    expect(fixedBillOver(bills, lines, [courses], 'IDR').size).toBe(0);
    expect(flexiblePlan(lines, [courses], 'IDR', bills).minor).toBe(0);
  });

  it('a % share is monthly too; any amount not monthly still makes it ≈', () => {
    const share = { ...monthlyAmount('s1', 300_000), share: { basis: 'take-home' as const, bp: 500 } };
    expect(shownPlanMinor(budget('Mixed', { amounts: [monthlyAmount('m1', 100_007), share], averageMinor: 400_007 }), 'IDR')).toBe(400_007);
    const weekly = { ...monthlyAmount('w1', 100_000), frequency: 'weekly' as const, every: 1 };
    expect(shownPlanMinor(budget('Weekly', { amounts: [monthlyAmount('m2', 100_007), weekly], averageMinor: 533_340 }), 'IDR')).not.toBe(533_340);
  });
});

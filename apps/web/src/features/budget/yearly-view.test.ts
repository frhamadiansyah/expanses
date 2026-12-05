import type { BudgetLine } from '@expanses/core';
import type { BudgetAmountRow, BudgetRow, YearlyBudgetRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { flexiblePlan, planBox } from './plan-view';
import { flexibleAsides, yearlyRowOpens, missingBillsNote, monthlyFixedBills, monthlyPlanBudgets, setAsideRows, sinkingFundGroups, sinkingFundRows, sinkingFundText, yearlyDueWords, yearlyIncomeText, yearlyPlanBox, yearlyPlanGroups, yearlyPlanRowText, yearlyRowText } from './yearly-view';

/*
 * The Yearly budget on the monthly Plan and the yearly page (owner, 3 Dec 2026). Invented names and figures.
 */

const amount = (patch: Partial<BudgetAmountRow>): BudgetAmountRow => ({
  id: 'a',
  amountMinor: 0,
  share: null,
  frequency: 'monthly',
  every: null,
  startsOn: null,
  startsIn: null,
  copiedFromTemplateId: null,
  monthMinor: 0,
  fund: null,
  fundPins: {},
  fundRead: null,
  ...patch,
});

const row = (categoryAccountId: string, amounts: BudgetAmountRow[], averageMinor: number): BudgetRow => ({
  id: categoryAccountId,
  categoryAccountId,
  planMinor: 0,
  amountMinor: 0,
  overridden: false,
  frequency: 'monthly',
  amountAsSetMinor: 0,
  everyWeeks: null,
  startsOn: null,
  share: null,
  amounts,
  averageMinor,
  setAsideMinor: 0,
  fundPaidMinor: 0,
});

const fundRead = (planMinor: number, month: { markMinor: number; paidMinor: number; heldMinor: number; dueMonth: string } | null) => ({
  month: month ? { month: '2027-01', ...month } : null,
  planMinor,
  line: null,
  paidInMonth: month?.dueMonth ?? '2028-01',
  heldMinor: month?.heldMinor ?? 0,
  waiting: false,
});

const motorTax = row(
  'motor',
  [amount({ id: 'motor-1', amountMinor: 2_400_000, frequency: 'months', every: 12, startsIn: '2027-01', fund: { accountId: 'savings', startedMonth: '2026-01', openingMinor: 0 }, fundRead: fundRead(200_000, { markMinor: 200_000, paidMinor: 2_400_000, heldMinor: 0, dueMonth: '2027-01' }) })],
  200_000,
);
const landTax = row(
  'land',
  [amount({ id: 'land-1', amountMinor: 600_000, frequency: 'months', every: 12, startsIn: '2027-08', fund: { accountId: 'savings', startedMonth: '2026-08', openingMinor: 0 }, fundRead: fundRead(50_000, { markMinor: 50_000, paidMinor: 0, heldMinor: 400_000, dueMonth: '2027-08' }) })],
  50_000,
);
// 232.600 a month and 1.998.000 a year: only the month is the monthly Plan's.
const utilities = row('utilities', [amount({ id: 'u-1', amountMinor: 232_600 }), amount({ id: 'u-2', amountMinor: 1_998_000, frequency: 'months', every: 12, startsIn: '2027-05' })], 399_100);
const life = row('life', [amount({ id: 'l-1', amountMinor: 6_000_000, frequency: 'months', every: 12, startsIn: '2027-03' })], 500_000);
const groceries = row('groceries', [amount({ id: 'g-1', amountMinor: 3_500_000 })], 3_500_000);

describe('the monthly Plan without the Yearly budget', () => {
  it('keeps only each budget’s monthly amounts: a split budget its month, a yearly one and a fund’s nothing', () => {
    const monthly = monthlyPlanBudgets([groceries, utilities, life, motorTax]);
    expect(monthly.map((each) => [each.categoryAccountId, each.averageMinor, each.amounts.length])).toEqual([
      ['groceries', 3_500_000, 1],
      ['utilities', 232_600, 1],
    ]);
  });

  it('lists each fund once as Set aside, with its monthly figure, and its bill is not also in Fixed budget', () => {
    const rows = setAsideRows([groceries, motorTax, landTax], (id) => ({ motor: 'Motor vehicle tax', land: 'Land & building tax' })[id] ?? id, () => 'Savings', 'IDR');
    expect(rows.map((each) => [each.name, each.planLine, each.monthlyMinor])).toEqual([
      ['Motor vehicle tax', '2.400.000 a year · Jan · Kept in Savings', 200_000],
      ['Land & building tax', '600.000 a year · Aug · Kept in Savings', 50_000],
    ]);
    const box = planBox({ takeHomeMinor: 15_000_000, debtMinor: 0, goalsMinor: 0, fixedMinor: 5_050_000, budgetsMinor: 4_880_000, setAsideMinor: 250_000 });
    expect(box.rows.map((each) => [each.label, each.minor])).toEqual([
      ['Debt payments', 0],
      ['Goal funds', 0],
      ['Sinking funds', 250_000],
      ['Fixed budget', 5_050_000],
      ['Flexible budget', 4_880_000],
      ['Unplanned', 4_820_000],
    ]);
    const bills = [{ billId: 'electricity' }, { billId: 'car-tax' }, { billId: 'insurance' }];
    expect(monthlyFixedBills(bills, { yearlyBillIds: ['insurance'], setAsideBillIds: ['car-tax'] })).toEqual([{ billId: 'electricity' }]);
  });

  it('notes the bills a missing rate leaves out of Fixed budget', () => {
    expect(missingBillsNote([], 'IDR')).toBeNull();
    expect(missingBillsNote([{ currency: 'USD' }], 'IDR')).toBe('Bills in USD are not counted: no USD→IDR rate.');
    expect(missingBillsNote([{ currency: 'USD' }, { currency: 'EUR' }], 'IDR')).toBe('Bills in EUR and USD are not counted: no rate to IDR.');
  });
});

describe('the Plan’s Sinking funds laid out like Fixed budget (owner, 5 Dec 2026)', () => {
  const tree: BudgetLine[] = [
    { id: 'protection', name: 'Protection', ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children: [
      { id: 'health', name: 'Health insurance', ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children: [] },
      { id: 'lifecat', name: 'Life insurance', ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children: [] },
    ] },
    { id: 'transport', name: 'Transport', ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children: [{ id: 'motor', name: 'Motor vehicle tax', ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children: [] }] },
    { id: 'education', name: 'Education', ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children: [] },
  ];
  const rank = new Map([['protection', 0], ['transport', 1], ['education', 2]]);
  const setting = { amountMinor: 1_200_000, currency: 'IDR', repeat: 'yearly' as const, every: 12 };
  const billFund = (id: string, name: string, categoryId: string, minor: number, months: number[], accountName: string) => ({ id, billId: id, name, categoryId, minor, exactMinor: minor, setting, approx: false, accountName, months });
  // A budget's old fund (Health insurance, 0140, never moved onto a bill), and three bills' own funds.
  const health = row('health', [amount({ id: 'h-1', amountMinor: 1_200_000, frequency: 'months', every: 12, startsIn: '2027-03', fund: { accountId: 'city', startedMonth: '2026-03', openingMinor: 0 }, fundRead: fundRead(233_334, null) })], 233_334);
  const budgets = setAsideRows([health], () => 'Health insurance', () => 'City Savings', 'IDR');
  const bills = [
    billFund('car', 'Car tax', 'motor', 200_000, [9], 'City Savings'),
    billFund('school', 'School fee', 'education', 250_000, [1, 7], 'Bank Contoh'),
    billFund('life', 'Life insurance', 'lifecat', 83_333, [8], 'City Savings'),
    { ...billFund('misc', 'Club dues', '', 10_000, [5], 'City Savings'), categoryId: null as unknown as string },
  ];

  it('every row the same: its name, its figure a month, one grey line "Month · Account", and what it opens', () => {
    const rows = sinkingFundRows(budgets, bills);
    expect(rows.map((each) => [each.name, each.minor, sinkingFundText(each, 'IDR').notes[0]!.text, each.opens])).toEqual([
      ['Car tax', 200_000, 'September · City Savings', { to: 'bill', billId: 'car' }],
      ['Club dues', 10_000, 'May · City Savings', { to: 'bill', billId: 'misc' }],
      ['Health insurance', 233_334, 'March · City Savings', { to: 'budget', categoryId: 'health' }],
      ['Life insurance', 83_333, 'August · City Savings', { to: 'bill', billId: 'life' }],
      ['School fee', 250_000, 'January, July · Bank Contoh', { to: 'bill', billId: 'school' }],
    ]);
    expect(sinkingFundText(rows[4]!, 'IDR')).toEqual({ title: 'School fee', figure: '250.000', approx: false, notes: [{ text: 'January, July · Bank Contoh', over: false }], label: 'School fee, 250.000 a month set aside, paid in January, July, kept in Bank Contoh' });
  });

  it('grouped under their parent categories in the category order, each heading its sum a month; no category under Other, last', () => {
    const groups = sinkingFundGroups(sinkingFundRows(budgets, bills), tree, rank);
    expect(groups.map((group) => [group.name, group.minor, group.bills.map((each) => each.name)])).toEqual([
      ['Protection', 316_667, ['Health insurance', 'Life insurance']],
      ['Transport', 200_000, ['Car tax']],
      ['Education', 250_000, ['School fee']],
      ['Other', 10_000, ['Club dues']],
    ]);
  });
});

describe('one read of a month (review 4 Dec 2026, finding 4)', () => {
  // The land tax's fund set back to None, in a month it had already marked (kept as it was, Way 2): that month it is
  // still the fund's — Set aside on Spending, and nowhere in the monthly Plan's budgets — as the sheet counts it.
  const kept = row(
    'land',
    [amount({ id: 'land-1', amountMinor: 600_000, frequency: 'months', every: 12, startsIn: '2027-08', fund: null, fundRead: fundRead(50_000, { markMinor: 50_000, paidMinor: 0, heldMinor: 400_000, dueMonth: '2027-08' }) })],
    50_000,
  );

  it('is Set aside in the month its fund marked, and not a monthly budget', () => {
    expect(setAsideRows([kept], () => 'Land & building tax', () => 'Savings', 'IDR').map((each) => [each.name, each.monthlyMinor, each.savedMinor])).toEqual([['Land & building tax', 50_000, 400_000]]);
    expect(monthlyPlanBudgets([kept])).toEqual([]);
  });
});

describe('the Yearly budget page', () => {
  const yearly = (patch: Partial<YearlyBudgetRow>): YearlyBudgetRow => ({
    amountId: 'x',
    billId: null,
    original: null,
    nextDue: null,
    categoryId: 'c',
    name: 'Health insurance',
    amountMinor: 9_000_000,
    every: 12,
    startsIn: '2027-06',
    dueMonths: ['2027-06'],
    months: [6],
    averaged: false,
    yearMinor: 9_000_000,
    paidMinor: 0,
    stillMinor: 9_000_000,
    paidOn: null,
    ...patch,
  });

  it('a bill of the Yearly budget (5A: no fund, no yearly amount above it) opens its bill; a yearly amount its budget', () => {
    expect(yearlyRowOpens(yearly({ amountId: 'bill:b1', billId: 'b1', categoryId: 'insurance' }))).toEqual({ to: 'bill', billId: 'b1' });
    expect(yearlyRowOpens(yearly({ categoryId: 'insurance' }))).toEqual({ to: 'budget', categoryId: 'insurance' });
    // Its words are a yearly amount's: how it is set, its year's figure, and Paid with the day or its month.
    expect(yearlyRowText(yearly({ billId: 'b1', name: 'Health insurance', amountMinor: 1_200_000, yearMinor: 1_200_000, stillMinor: 1_200_000, dueMonths: ['2027-03'], startsIn: '2027-03' }), 'IDR')).toMatchObject({
      title: 'Health insurance',
      setting: '1.200.000 a year',
      status: 'Mar',
    });
  });

  it('says how each is set, its year, and Paid or its month', () => {
    expect(yearlyRowText(yearly({}), 'IDR')).toMatchObject({ title: 'Health insurance', setting: '9.000.000 a year', figure: '9.000.000', status: 'Jun', paid: false });
    expect(yearlyRowText(yearly({ name: 'Life insurance', paidMinor: 6_000_000, stillMinor: 0, yearMinor: 6_000_000, amountMinor: 6_000_000, paidOn: '2027-03-15', dueMonths: ['2027-03'] }), 'IDR')).toMatchObject({
      setting: '6.000.000 a year',
      status: 'Paid 15 Mar',
      paid: true,
    });
    expect(yearlyRowText(yearly({ amountMinor: 1_500_000, every: 6, dueMonths: ['2027-06', '2027-12'], yearMinor: 3_000_000, paidMinor: 1_500_000, stillMinor: 1_500_000 }), 'IDR')).toMatchObject({
      setting: '1.500.000 twice a year',
      figure: '3.000.000',
      status: '1.500.000 paid · Jun, Dec',
    });
  });

  it('says each Yearly income’s received and when', () => {
    expect(yearlyIncomeText({ categoryId: 'b', name: 'Bonus', receivedMinor: 20_000_000, lastOn: '2027-03-10' }, 'IDR')).toMatchObject({ figure: '20.000.000', status: '10 Mar' });
    expect(yearlyIncomeText({ categoryId: 'h', name: 'Holiday allowance', receivedMinor: 0, lastOn: null }, 'IDR').status).toBe('None yet');
  });

  it('plans the yearly budgets against the yearly income: 35.000.000 − 27.000.000 = 8.000.000 unplanned', () => {
    expect(yearlyPlanBox(35_000_000, 27_000_000)).toEqual({ unplannedMinor: 8_000_000, share: 27 / 35 });
    expect(yearlyPlanBox(0, 1_000_000)).toEqual({ unplannedMinor: -1_000_000, share: 1 });
  });
});

describe('a budget with an amount following a bill saving up (review 2, 4 Dec 2026)', () => {
  // Vehicle: Fuel 1.000.000 a month, and Car tax 2.400.000 a year copied from a bill saving up in its own fund (200.000
  // set aside this month). The amount is the bill's Set aside, already off the monthly Plan's budgets: the bill's
  // set-aside is not taken off Vehicle's Fuel again.
  const vehicle = row(
    'vehicle',
    [
      amount({ id: 'fuel', amountMinor: 1_000_000, monthMinor: 1_000_000 }),
      amount({ id: 'tax', amountMinor: 2_400_000, frequency: 'months', every: 12, startsIn: '2027-01', copiedFromTemplateId: 'car-tax', billFund: true, fundBillId: 'car-tax' }),
    ],
    1_200_000,
  );
  const carTax = { billId: 'car-tax', categoryId: 'vehicle', minor: 200_000 };
  const gym = { billId: 'gym-fee', categoryId: 'vehicle', minor: 150_000 };
  const lines = [{ id: 'vehicle', name: 'Vehicle', ownMinor: 0, totalMinor: 0, capMinor: 1_000_000, overMinor: 0, children: [] }];

  it('leaves out of Flexible budget the set-aside of a bill an amount follows; keeps one no amount follows', () => {
    expect(flexibleAsides([carTax, gym], [vehicle])).toEqual([gym]);
  });

  it('Flexible budget keeps Fuel whole: 1.000.000, not 800.000', () => {
    const monthly = monthlyPlanBudgets([vehicle]);
    expect(flexiblePlan(lines, monthly, 'IDR', flexibleAsides([carTax], [vehicle])).minor).toBe(1_000_000);
  });
});

describe('the Yearly Plan drawn like the Monthly Plan (owner, 5 Dec 2026)', () => {
  const row = (patch: Partial<YearlyBudgetRow>): YearlyBudgetRow => ({
    amountId: patch.billId ? `bill:${patch.billId}` : (patch.name ?? 'x'),
    billId: null,
    original: null,
    nextDue: null,
    categoryId: 'c',
    name: 'Row',
    amountMinor: 1_000_000,
    every: 12,
    startsIn: '2027-03',
    dueMonths: ['2027-03'],
    months: [3],
    averaged: false,
    yearMinor: 1_000_000,
    paidMinor: 0,
    stillMinor: 1_000_000,
    paidOn: null,
    ...patch,
  });
  const leaf = (id: string, children: BudgetLine[] = []): BudgetLine => ({ id, name: id, ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children });
  const lines = [leaf('Protection', [leaf('Health insurance'), leaf('Life insurance')]), leaf('Education', [leaf('School')]), leaf('Transport', [leaf('Car service')]), leaf('Gifts')];
  const rank = new Map(['Protection', 'Education', 'Transport', 'Gifts', 'Health insurance', 'Life insurance', 'School', 'Car service'].map((id, index) => [id, index]));

  it('bills and budgets in groups of their own, under their parents in the list order, a parent’s own row on its own', () => {
    const read = yearlyPlanGroups(
      [
        row({ billId: 'hi', name: 'Health insurance', categoryId: 'Health insurance', yearMinor: 3_000_000 }),
        row({ billId: 'li', name: 'Life insurance', categoryId: 'Life insurance', yearMinor: 1_000_000, dueMonths: ['2027-08'], months: [8] }),
        row({ billId: 'sf', name: 'School fee', categoryId: 'School', yearMinor: 6_000_000, dueMonths: ['2027-01', '2027-07'], months: [1, 7] }),
        row({ name: 'Car service', categoryId: 'Car service', yearMinor: 2_500_000 }),
        row({ name: 'Gifts', categoryId: 'Gifts', yearMinor: 1_800_000, dueMonths: ['2027-12'], months: [12] }),
      ],
      lines,
      rank,
    );
    expect(read.bills.minor).toBe(10_000_000);
    expect(read.bills.parents.map((parent) => [parent.name, parent.minor, parent.single, parent.rows.map((each) => each.name)])).toEqual([
      ['Protection', 4_000_000, false, ['Health insurance', 'Life insurance']],
      ['Education', 6_000_000, false, ['School fee']],
    ]);
    expect(read.budgets.minor).toBe(4_300_000);
    expect(read.budgets.parents.map((parent) => [parent.name, parent.single])).toEqual([
      ['Transport', false],
      ['Gifts', true],
    ]);
    expect(yearlyDueWords(row({ dueMonths: ['2027-01', '2027-07'] }))).toBe('January, July');
  });

  it('Spending: a bill due in none of the year’s months reads "next: March 2028" and a dash', () => {
    const next = row({ billId: 'late', name: 'Late bill', categoryId: 'Life insurance', dueMonths: [], yearMinor: 0, stillMinor: 0, nextDue: '2028-03' });
    expect(yearlyRowText(next, 'IDR')).toMatchObject({ figure: '—', status: 'next: March 2028' });
  });

  it('the Plan is a usual year (Y3): a bill first due next January reads January, counted, never a dash or a year', () => {
    // The Plan's read: its usual months, no due months of a real year, no next.
    const school = row({ billId: 'sf', name: 'School fee', categoryId: 'School', dueMonths: [], months: [1], nextDue: null, yearMinor: 4_100_000, amountMinor: 4_100_000 });
    const text = yearlyPlanRowText(school, 'IDR');
    expect(text).toMatchObject({ figure: '4.100.000', note: 'January', counted: true });
    expect(text.label).toBe('School fee, January, 4.100.000 a year');
    expect(text.note).not.toMatch(/\d{4}|next/);
    expect(yearlyPlanGroups([school], lines, rank).bills.minor).toBe(4_100_000);
  });

  it('the Plan: twice a year names both months, the amount twice', () => {
    const term = row({ billId: 'tf', name: 'Term fee', categoryId: 'School', every: 6, dueMonths: [], months: [1, 7], amountMinor: 3_000_000, yearMinor: 6_000_000 });
    expect(yearlyPlanRowText(term, 'IDR')).toMatchObject({ figure: '6.000.000', note: 'January, July', counted: true });
  });

  it('the Plan: every 8 months (months move year to year) is its average year with "≈", its gap on the grey line', () => {
    const tyres = row({ billId: 'ty', name: 'Tyres', categoryId: 'Car service', every: 8, dueMonths: [], months: [], averaged: true, amountMinor: 2_000_000, yearMinor: 3_000_000 });
    expect(yearlyPlanRowText(tyres, 'IDR')).toMatchObject({ figure: '≈ 3.000.000', note: 'Every 8 months', counted: true });
    expect(yearlyPlanRowText(tyres, 'IDR').label).toBe('Tyres, Every 8 months, about 3.000.000 a year');
  });

  it('the Plan: no rate keeps its own figure, its usual month, not counted', () => {
    const club = row({ billId: 'cl', name: 'Club', categoryId: 'Gifts', dueMonths: [], months: [4], amountMinor: 0, yearMinor: 0, original: { minor: 7_000, currency: 'MYR', noRate: true } });
    expect(yearlyPlanRowText(club, 'IDR')).toMatchObject({ figure: 'MYR\u00a070,00', note: 'April', counted: false });
  });

  it('a bill in another money: "≈" in the workspace’s money, its own figure on the grey line; no rate, its own figure alone, not counted', () => {
    const sgd = row({ billId: 'li', name: 'Life insurance', categoryId: 'Life insurance', dueMonths: ['2027-08'], months: [8], amountMinor: 2_350_000, yearMinor: 2_350_000, original: { minor: 20_000, currency: 'SGD', noRate: false } });
    expect(yearlyPlanRowText(sgd, 'IDR')).toMatchObject({ figure: '≈ 2.350.000', note: 'August · SGD\u00a0200,00', counted: true });
    const none = { ...sgd, amountMinor: 0, yearMinor: 0, stillMinor: 0, original: { minor: 20_000, currency: 'SGD', noRate: true } };
    expect(yearlyPlanRowText(none, 'IDR')).toMatchObject({ figure: 'SGD\u00a0200,00', note: 'August', counted: false });
    expect(yearlyRowText(sgd, 'IDR').figure).toBe('≈ 2.350.000');
    // The Plan's read (Y3): set up now, first due next January — "≈" and "January · SGD 200,00", counted.
    const january = { ...sgd, dueMonths: [], months: [1], nextDue: null };
    expect(yearlyPlanRowText(january, 'IDR')).toMatchObject({ figure: '≈ 2.350.000', note: 'January · SGD\u00a0200,00', counted: true });
  });
});

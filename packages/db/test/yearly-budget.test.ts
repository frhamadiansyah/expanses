import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  budgetSheetFor,
  BudgetError,
  createAccount,
  expectedYearlyIncome,
  getBudgetIncome,
  inBook,
  listBudgets,
  personalBook,
  postTransaction,
  recordBillPayments,
  saveBudgetAmounts,
  saveExpectedIncome,
  saveExpectedYearlyIncome,
  saveExpenseTemplate,
  setBookMonthStart,
  setYearlyIncome,
  yearlyBudgetFor,
  yearlyIncomeCategoryIds,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * The Yearly budget (owner, 3 Dec 2026). Yearly costs never mix into the monthly budget: every N months or a year
 * without a sinking fund is the Yearly budget's, paid from yearly income. Invented names and figures, as the mockup's:
 * Life insurance 6.000.000 (March, paid 15 March), Health insurance 9.000.000 (June), Academic fee 12.000.000 (July);
 * Bonus 20.000.000 (10 March) and Holiday allowance 15.000.000 (5 April). Today 20 April 2027.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  vi.useRealTimers();
});

const TODAY = '2027-04-20';

async function setup() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
  current = await setupDb();
  const { database } = current;
  const book = (await personalBook(database, current.ws)).id;
  const ws = inBook(current.ws, book);
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 90_000_000, openedOn: '2026-01-01' })).id;
  const savings = (await createAccount(database, ws, { name: 'Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-01-01' })).id;
  const category = async (name: string, kind: 'expense' | 'income' = 'expense') => (await createAccount(database, ws, { name, kind, subtype: 'category', currency: null })).id;
  const life = await category('Life insurance');
  const health = await category('Health insurance');
  const academic = await category('Academic fee');
  const groceries = await category('Groceries');
  const utilities = await category('Utilities');
  const carTax = await category('Motor vehicle tax');
  const bonus = await category('Bonus', 'income');
  const holiday = await category('Holiday allowance', 'income');
  const salary = await category('Salary', 'income');
  const yearly = (categoryAccountId: string, amountMinor: number, startsIn: string, fund: { accountId: string } | null = null) =>
    saveBudgetAmounts(database, ws, { categoryAccountId, amounts: [{ amountMinor, frequency: 'months', every: 12, startsIn, fund }] }, '2026-12-01');
  await yearly(life, 6_000_000, '2027-03');
  await yearly(health, 9_000_000, '2027-06');
  await yearly(academic, 12_000_000, '2027-07');
  await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: [{ amountMinor: 3_500_000, frequency: 'monthly' }] });
  // A split budget: 1.200.000 a month, and 1.998.000 a year in May for the water heater's service.
  const service = await saveExpenseTemplate(database, ws, { name: 'Water heater service', categoryAccountId: utilities, moneyAccountId: bank, amountMinor: 1_998_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 5 });
  const electricity = await saveExpenseTemplate(database, ws, { name: 'Electricity', categoryAccountId: utilities, moneyAccountId: bank, amountMinor: 900_000, dayOfMonth: 28 });
  await saveBudgetAmounts(database, ws, {
    categoryAccountId: utilities,
    amounts: [
      { amountMinor: 1_200_000, frequency: 'monthly' },
      { amountMinor: 1_998_000, frequency: 'months', every: 12, startsIn: '2027-05', copiedFromTemplateId: service },
    ],
  });
  const spend = (accountId: string, minor: number, on: string, from = bank) =>
    postTransaction(database, ws, {
      occurredOn: on,
      description: 'Spent',
      lines: [
        { accountId, amountMinor: minor, currency: 'IDR' },
        { accountId: from, amountMinor: -minor, currency: 'IDR' },
      ],
    });
  const earn = (accountId: string, minor: number, on: string) =>
    postTransaction(database, ws, {
      occurredOn: on,
      description: 'Income',
      lines: [
        { accountId: bank, amountMinor: minor, currency: 'IDR' },
        { accountId, amountMinor: -minor, currency: 'IDR' },
      ],
    });
  await spend(life, 6_000_000, '2027-03-15');
  await spend(groceries, 2_000_000, '2027-04-05');
  await spend(utilities, 120_000, '2027-04-10');
  await earn(bonus, 20_000_000, '2027-03-10');
  await earn(holiday, 15_000_000, '2027-04-05');
  await earn(salary, 15_000_000, '2027-04-01');
  return { database, ws, book, bank, savings, life, health, academic, groceries, utilities, carTax, bonus, holiday, salary, service, electricity, yearly, spend };
}

type Setup = Awaited<ReturnType<typeof setup>>;
const line = async (h: Setup, month: string, id: string) => {
  const find = (lines: readonly { id: string; children: readonly unknown[] }[]): unknown => {
    for (const each of lines) {
      if (each.id === id) return each;
      const found = find(each.children as typeof lines);
      if (found) return found;
    }
    return undefined;
  };
  return find((await budgetSheetFor(h.database, h.ws, month)).lines) as { capMinor: number | null; totalMinor: number } | undefined;
};

describe('the monthly budget leaves the Yearly budget out', () => {
  it('a budget every N months or a year without a fund: no line, no cap, no spending on the monthly sheet', async () => {
    const h = await setup();
    const march = await budgetSheetFor(h.database, h.ws, '2027-03');
    expect(await line(h, '2027-03', h.life)).toBeUndefined();
    expect(march.yearlyCategoryIds.sort()).toEqual([h.life, h.health, h.academic].sort());
    // Groceries 3.500.000 and Utilities' monthly 1.200.000; Life insurance's 6.000.000 neither budgeted nor spent.
    expect(march.capsTotalMinor).toBe(4_700_000);
    expect(march.spendingActualMinor).toBe(0);
    // It is still a category every form can name.
    expect(march.allLines.some((each) => each.id === h.life)).toBe(true);
  });

  it('a day, a week and a month stay monthly', async () => {
    const h = await setup();
    expect(await line(h, '2027-04', h.groceries)).toMatchObject({ capMinor: 3_500_000, totalMinor: 2_000_000 });
  });

  it('a split budget: its monthly part on the monthly page, its yearly bill and the bill’s payment off it', async () => {
    const h = await setup();
    await recordBillPayments(h.database, h.ws, { paidOn: '2027-05-10', payments: [{ templateId: h.service, billMonth: '2027-05', amountMinor: 1_998_000 }] });
    await h.spend(h.utilities, 130_000, '2027-05-12');
    const may = await budgetSheetFor(h.database, h.ws, '2027-05');
    // 1.200.000 a month, never 3.198.000 in May; the service paid is the Yearly budget's.
    expect(await line(h, '2027-05', h.utilities)).toMatchObject({ capMinor: 1_200_000, totalMinor: 130_000 });
    expect(may.yearlyBillIds).toEqual([h.service]);
    expect(may.setAsideBillIds).toEqual([]);
  });

  it('turning a fund on moves a yearly budget to the monthly page as its set-aside; off moves it back', async () => {
    const h = await setup();
    const carBill = await saveExpenseTemplate(h.database, h.ws, { name: 'Car tax', categoryAccountId: h.carTax, moneyAccountId: h.bank, amountMinor: 2_400_000, dayOfMonth: 12, repeat: 'yearly', repeatMonth: 1 });
    const id = async () => (await listBudgets(h.database, h.ws, '2027-04')).find((row) => row.categoryAccountId === h.carTax)?.amounts[0]?.id;
    await h.yearly(h.carTax, 2_400_000, '2028-01');
    let june = await budgetSheetFor(h.database, h.ws, '2027-06');
    expect(june.yearlyCategoryIds).toContain(h.carTax);
    expect(june.yearlyBillIds).toContain(carBill);
    await saveBudgetAmounts(h.database, h.ws, { categoryAccountId: h.carTax, amounts: [{ id: await id(), amountMinor: 2_400_000, frequency: 'months', every: 12, startsIn: '2028-01', fund: { accountId: h.savings } }] }, TODAY);
    june = await budgetSheetFor(h.database, h.ws, '2027-06');
    expect(june.yearlyCategoryIds).not.toContain(h.carTax);
    expect((await line(h, '2027-06', h.carTax))?.capMinor).toBeGreaterThan(0);
    expect(june.setAsideBillIds).toEqual([carBill]);
    expect(june.yearlyBillIds).not.toContain(carBill);
    expect((await yearlyBudgetFor(h.database, h.ws, '2027')).rows.map((row) => row.name)).not.toContain('Motor vehicle tax');
    await saveBudgetAmounts(h.database, h.ws, { categoryAccountId: h.carTax, amounts: [{ id: await id(), amountMinor: 2_400_000, frequency: 'months', every: 12, startsIn: '2028-01', fund: null }] }, TODAY);
    expect((await budgetSheetFor(h.database, h.ws, '2027-06')).yearlyCategoryIds).toContain(h.carTax);
    expect((await yearlyBudgetFor(h.database, h.ws, '2027')).rows.map((row) => row.name)).toContain('Motor vehicle tax');
  });
});

describe('a split budget with a fund and a yearly amount (review 4 Dec 2026, finding 2)', () => {
  // Car: fuel 1.000.000 a month; road tax 2.400.000 a year in March with a sinking fund (copied from its bill); insurance
  // 6.000.000 a year in August, no fund (copied from its bill). The road tax paid in March is the fund's: neither taken
  // off the monthly page as the Yearly budget's, nor counted as the insurance paid.
  async function car(h: Setup) {
    const carId = (await createAccount(h.database, h.ws, { name: 'Car', kind: 'expense', subtype: 'category', currency: null })).id;
    const roadTax = await saveExpenseTemplate(h.database, h.ws, { name: 'Road tax', categoryAccountId: carId, moneyAccountId: h.savings, amountMinor: 2_400_000, dayOfMonth: 12, repeat: 'yearly', repeatMonth: 3 });
    const insurance = await saveExpenseTemplate(h.database, h.ws, { name: 'Car insurance', categoryAccountId: carId, moneyAccountId: h.bank, amountMinor: 6_000_000, dayOfMonth: 5, repeat: 'yearly', repeatMonth: 8 });
    await saveBudgetAmounts(
      h.database,
      h.ws,
      {
        categoryAccountId: carId,
        amounts: [
          { amountMinor: 1_000_000, frequency: 'monthly' },
          { amountMinor: 2_400_000, frequency: 'months', every: 12, startsIn: '2027-03', copiedFromTemplateId: roadTax, fund: { accountId: h.savings } },
          { amountMinor: 6_000_000, frequency: 'months', every: 12, startsIn: '2027-08', copiedFromTemplateId: insurance },
        ],
      },
      '2026-12-01',
    );
    await h.spend(carId, 1_000_000, '2027-03-03');
    await recordBillPayments(h.database, h.ws, { paidOn: '2027-03-12', payments: [{ templateId: roadTax, billMonth: '2027-03', amountMinor: 2_400_000, moneyAccountId: h.savings }] });
    return { carId, roadTax, insurance };
  }

  it('the fund-paid road tax stays the fund’s on the monthly page: March reads fuel and the month’s set-aside', async () => {
    const h = await setup();
    const { carId, roadTax, insurance } = await car(h);
    const march = await budgetSheetFor(h.database, h.ws, '2027-03');
    expect(march.setAsideBillIds).toEqual([roadTax]);
    expect(march.yearlyBillIds).toContain(insurance);
    const carLine = (await line(h, '2027-03', carId)) as { totalMinor: number; setAsideMinor?: number };
    expect(carLine.totalMinor).toBe(1_000_000 + (carLine.setAsideMinor ?? 0));
  });

  it('the yearly page counts no fund-paid bill as the insurance paid', async () => {
    const h = await setup();
    await car(h);
    const year = await yearlyBudgetFor(h.database, h.ws, '2027', TODAY);
    expect(year.rows.filter((row) => row.name === 'Car').map((row) => [row.amountMinor, row.paidMinor, row.dueMonths])).toEqual([[6_000_000, 0, ['2027-08']]]);
  });
});

describe('the Mac Overview’s month (whole spending)', () => {
  it('counts every category’s spending, the Yearly budget’s too, while the budgets stay the monthly page’s', async () => {
    const h = await setup();
    const monthly = await budgetSheetFor(h.database, h.ws, '2027-03');
    const whole = await budgetSheetFor(h.database, h.ws, '2027-03', { wholeSpending: true });
    expect(monthly.spendingActualMinor).toBe(0);
    // Life insurance's 6.000.000 paid on 15 March is spending all the same.
    expect(whole.spendingActualMinor).toBe(6_000_000);
    expect(whole.capsTotalMinor).toBe(monthly.capsTotalMinor);
  });
});

describe('the Yearly budget page (Y2)', () => {
  it('lists each yearly amount, paid or its month, and reads Left after yearly costs against yearly income', async () => {
    const h = await setup();
    await setYearlyIncome(h.database, h.ws, h.bonus, true);
    await setYearlyIncome(h.database, h.ws, h.holiday, true);
    const year = await yearlyBudgetFor(h.database, h.ws, '2027', TODAY);
    expect(year.rows.map((row) => [row.name, row.yearMinor, row.dueMonths, row.paidMinor, row.paidOn])).toEqual([
      ['Life insurance', 6_000_000, ['2027-03'], 6_000_000, '2027-03-15'],
      ['Utilities', 1_998_000, ['2027-05'], 0, null],
      ['Health insurance', 9_000_000, ['2027-06'], 0, null],
      ['Academic fee', 12_000_000, ['2027-07'], 0, null],
    ]);
    expect(year.totalMinor).toBe(28_998_000);
    // Nothing typed: the base is what the Yearly income categories brought in; the salary is not one of them.
    expect(year.income.map((row) => [row.name, row.receivedMinor, row.lastOn])).toEqual([
      ['Bonus', 20_000_000, '2027-03-10'],
      ['Holiday allowance', 15_000_000, '2027-04-05'],
    ]);
    expect(year.reading).toEqual({ baseMinor: 35_000_000, fromReceived: true, paidMinor: 6_000_000, stillToPayMinor: 22_998_000, leftMinor: 6_002_000 });
    expect(year.monthsLeft).toBe(8);

    await saveExpectedYearlyIncome(h.database, h.ws, 40_000_000);
    const typed = await yearlyBudgetFor(h.database, h.ws, '2027', TODAY);
    expect(typed.reading).toMatchObject({ baseMinor: 40_000_000, fromReceived: false, leftMinor: 11_002_000 });
    expect(typed.expectedMinor).toBe(40_000_000);
  });

  it('Paid counts a Yearly budget’s whole category; a split budget’s only its yearly bill’s payment; Still to pay never below nought', async () => {
    const h = await setup();
    await h.spend(h.health, 9_500_000, '2027-06-02');
    await h.spend(h.utilities, 400_000, '2027-05-20');
    await recordBillPayments(h.database, h.ws, { paidOn: '2027-05-10', payments: [{ templateId: h.service, billMonth: '2027-05', amountMinor: 1_998_000 }] });
    const year = await yearlyBudgetFor(h.database, h.ws, '2027', '2027-06-10');
    const row = (name: string) => year.rows.find((each) => each.name === name)!;
    expect(row('Health insurance')).toMatchObject({ paidMinor: 9_500_000, stillMinor: 0, paidOn: '2027-06-02' });
    expect(row('Utilities')).toMatchObject({ paidMinor: 1_998_000, stillMinor: 0 });
    expect(year.reading.paidMinor).toBe(6_000_000 + 9_500_000 + 1_998_000);
    expect(year.reading.stillToPayMinor).toBe(12_000_000);
  });

  it('follows the month start: with months from the 25th, 2027 runs 25 Dec 2026 – 24 Dec 2027', async () => {
    const h = await setup();
    await setBookMonthStart(h.database, h.ws, h.book, 25);
    await h.spend(h.academic, 4_000_000, '2026-12-27');
    await h.spend(h.academic, 3_000_000, '2027-12-26');
    const year = await yearlyBudgetFor(h.database, h.ws, '2027', TODAY);
    expect([year.from, year.to]).toEqual(['2026-12-25', '2027-12-24']);
    expect(year.rows.find((row) => row.name === 'Academic fee')).toMatchObject({ paidMinor: 4_000_000, stillMinor: 8_000_000 });
  });
});

describe('Yearly income', () => {
  it('is an income category’s switch, off by default, and never changes the monthly take-home', async () => {
    const h = await setup();
    await saveExpectedIncome(h.database, h.ws, 15_000_000);
    expect(await yearlyIncomeCategoryIds(h.database, h.ws)).toEqual(new Set());
    await setYearlyIncome(h.database, h.ws, h.bonus, true);
    expect(await yearlyIncomeCategoryIds(h.database, h.ws)).toEqual(new Set([h.bonus]));
    await saveExpectedYearlyIncome(h.database, h.ws, 35_000_000);
    expect(await expectedYearlyIncome(h.database, h.ws)).toBe(35_000_000);
    expect((await getBudgetIncome(h.database, h.ws, '2027-04')).planMinor).toBe(15_000_000);
    // Monthly income is the month's as before: the bonus still counts in March's.
    expect((await budgetSheetFor(h.database, h.ws, '2027-03')).incomeActualMinor).toBe(20_000_000);
    await setYearlyIncome(h.database, h.ws, h.bonus, false);
    expect(await yearlyIncomeCategoryIds(h.database, h.ws)).toEqual(new Set());
  });

  it('typed before any take-home, leaves the take-home untyped', async () => {
    const h = await setup();
    await saveExpectedYearlyIncome(h.database, h.ws, 35_000_000);
    expect((await getBudgetIncome(h.database, h.ws, '2027-04')).planMinor).toBe(0);
  });

  it('is only for an income category', async () => {
    const h = await setup();
    await expect(setYearlyIncome(h.database, h.ws, h.groceries, true)).rejects.toBeInstanceOf(BudgetError);
  });
});

import { monthPeriod } from '@expanses/core';
import {
  budgetSheetFor,
  createAccount,
  createDatabase,
  createWorkspace,
  inBook,
  migrate,
  paydayPotFor,
  personalBook,
  planBillsFor,
  planBillsMonthly,
  recordBillPayments,
  saveBudgetAmounts,
  saveExpectedIncome,
  saveExpenseTemplate,
  yearlyBudgetFor,
} from '@expanses/db';
import { createNodeExecutor } from '@expanses/db/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capReadings } from '../transactions/budget-progress';
import { leftToSpend, monthlyBillsToPay } from './left-to-spend';

/*
 * A yearly bill saving up in its own sinking fund, copied into a budget amount (owner, 4 Dec 2026): its cost is counted
 * once — as the fund's set-aside, month by month — by the Plan and Until payday's pot; Left to spend and Cashflow's
 * Against budget (both `useLeftToSpend`'s reckoning over the month's sheet) take the amount in its month against the bill
 * itself, to pay or paid, so the gauge is never moved by it. Health insurance 1.200.000 a year,
 * due 15 March, its fund in City Savings with 500.000 reserved; the Insurance budget is 1.200.000 every 12 months from
 * March, copied from the bill; Food 3.000.000 a month keeps the gauge alive. Invented names and figures.
 */

let close: (() => void) | undefined;
afterEach(() => {
  close?.();
  close = undefined;
  vi.useRealTimers();
});

async function setup() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T12:00:00'));
  const executor = createNodeExecutor();
  close = () => executor.close();
  const database = createDatabase(executor);
  await migrate(database);
  const base = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  const ws = inBook(base, (await personalBook(database, base)).id);
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' })).id;
  const savings = (await createAccount(database, ws, { name: 'City Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 4_000_000, openedOn: '2026-01-01' })).id;
  const insurance = (await createAccount(database, ws, { name: 'Insurance', kind: 'expense', subtype: 'category', currency: null })).id;
  const food = (await createAccount(database, ws, { name: 'Food', kind: 'expense', subtype: 'category', currency: null })).id;
  const bill = await saveExpenseTemplate(database, ws, {
    name: 'Health insurance',
    categoryAccountId: insurance,
    moneyAccountId: bank,
    amountMinor: 1_200_000,
    dayOfMonth: 15,
    repeat: 'yearly',
    repeatMonth: 3,
    fund: { accountId: savings, alreadySavedMinor: 500_000 },
  });
  await saveBudgetAmounts(database, ws, { categoryAccountId: insurance, amounts: [{ amountMinor: 1_200_000, frequency: 'months', every: 12, startsIn: '2027-03', copiedFromTemplateId: bill }] }, '2026-12-03');
  await saveBudgetAmounts(database, ws, { categoryAccountId: food, amounts: [{ amountMinor: 3_000_000, frequency: 'monthly' }] }, '2026-12-03');
  await saveExpectedIncome(database, ws, 10_000_000);
  return { database, ws, bank, savings, insurance, bill };
}
type H = Awaited<ReturnType<typeof setup>>;

/** Every reader on `today`, for the workspace's month `month`, as the screens read them. */
async function readers(h: H, month: string, today: string) {
  vi.setSystemTime(new Date(`${today}T12:00:00`));
  const sheet = await budgetSheetFor(h.database, h.ws, month);
  // Left to spend and Cashflow › Against budget: `useLeftToSpend`.
  const planned = await planBillsFor(h.database, h.ws, { month, sheet, today, fundedWhole: true });
  const left = leftToSpend(sheet.lines, monthlyBillsToPay(planned.bills, sheet.yearlyBillIds), monthPeriod(month), today);
  const pot = await paydayPotFor(h.database, h.ws, { day: 1, weekend: 'before', today });
  const plan = await planBillsMonthly(h.database, h.ws, { today });
  // The Plan tab's Fixed budget leaves out the bills the sheet names as Set aside or Yearly (`monthlyFixedBills`).
  const away = new Set([...sheet.setAsideBillIds, ...sheet.yearlyBillIds]);
  return {
    left: { budgeted: left.capsMinor, spent: left.spentMinor, toPay: left.billsToPayMinor, left: left.leftMinor },
    againstBudget: capReadings(sheet.lines)[h.insurance] ?? null,
    pot: pot.bills.map((bill) => [bill.name, bill.minor]),
    planFixed: plan.bills.filter((bill) => !away.has(bill.billId)).map((bill) => [bill.name, bill.minor]),
    planSetAside: plan.setAside.map((bill) => [bill.name, bill.minor]),
  };
}

describe('a yearly bill saving up, copied into a budget amount: counted once by every reader', () => {
  it('in December: 233.334 set aside in the Plan and the pot; nothing in Left to spend or Against budget', async () => {
    const h = await setup();
    expect(await readers(h, '2026-12', '2026-12-03')).toEqual({
      left: { budgeted: 3_000_000, spent: 0, toPay: 0, left: 3_000_000 },
      againstBudget: null,
      pot: [['Health insurance · reserved', 233_334]],
      planFixed: [],
      planSetAside: [['Health insurance', 233_334]],
    });
    expect(JSON.stringify((await yearlyBudgetFor(h.database, h.ws, '2027', '2026-12-03')).rows)).not.toContain(h.insurance);
  });

  it('in March, its due month, before it is paid: the fund holds it all; the gauge has the budget and the bill to pay', async () => {
    const h = await setup();
    // The amount is Budgeted in its month and the bill still to pay against it: Left to spend is Food's alone, as in
    // December. The Plan and the pot have nothing more to find: the fund holds the 1.200.000.
    expect(await readers(h, '2027-03', '2027-03-05')).toEqual({
      left: { budgeted: 4_200_000, spent: 0, toPay: 1_200_000, left: 3_000_000 },
      againstBudget: { capMinor: 1_200_000, spentMinor: 0 },
      pot: [],
      planFixed: [],
      planSetAside: [['Health insurance', 0]],
    });
  });

  it('in March once paid from its fund: spent against its budget, never found again by the pot; the next round sets aside 100.000', async () => {
    const h = await setup();
    vi.setSystemTime(new Date('2027-03-15T12:00:00'));
    await recordBillPayments(h.database, h.ws, { paidOn: '2027-03-15', payments: [{ templateId: h.bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: h.savings }] });
    expect(await readers(h, '2027-03', '2027-03-16')).toEqual({
      left: { budgeted: 4_200_000, spent: 1_200_000, toPay: 0, left: 3_000_000 },
      againstBudget: { capMinor: 1_200_000, spentMinor: 1_200_000 },
      pot: [['Health insurance · reserved', 100_000]],
      planFixed: [],
      planSetAside: [['Health insurance', 100_000]],
    });
  });
});

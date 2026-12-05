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
  setSinkingMonthSkipped,
  yearlyBudgetFor,
} from '@expanses/db';
import { saveExpenseTemplate as saveBill } from '@expanses/db';

/**
 * A bill saved as before 0.5.22 (B + b1, owner 5 Dec 2026): its fund's months count by themselves — the path these
 * figures test (ruling A), not the ticks (spending-bills and sinking-ticks test those).
 */
async function saveExpenseTemplate(database: Parameters<typeof saveBill>[0], ws: Parameters<typeof saveBill>[1], input: Parameters<typeof saveBill>[2]): Promise<string> {
  const id = await saveBill(database, ws, input);
  await database.execScript(`DELETE FROM set_aside_links WHERE template_id = '${id}' AND link = 'from'`);
  return id;
}
import { createNodeExecutor } from '@expanses/db/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capReadings } from '../transactions/budget-progress';
import { leftToSpend, monthlyBillsToPay } from './left-to-spend';

/*
 * A yearly bill saving up in its own sinking fund, copied into a budget amount (owner, 4 Dec 2026): its cost is counted
 * once — as the fund's set-aside, month by month — by the Plan and Until payday's pot. Left to spend and Cashflow's
 * Against budget (both `useLeftToSpend`'s reckoning over the month's sheet) leave it out: the amount is no monthly budget
 * figure, and what the fund pays is no month's spending. Health insurance 1.200.000 a year,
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
  const planned = await planBillsFor(h.database, h.ws, { month, sheet, today });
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

  it('in March, its due month, before it is paid: the fund holds it all, so no reader counts the 1.200.000 again', async () => {
    const h = await setup();
    // The amount is the bill's Set aside, never also a monthly budget figure; the fund holds the 1.200.000.
    expect(await readers(h, '2027-03', '2027-03-05')).toEqual({
      left: { budgeted: 3_000_000, spent: 0, toPay: 0, left: 3_000_000 },
      againstBudget: null,
      pot: [],
      planFixed: [],
      planSetAside: [['Health insurance', 0]],
    });
  });

  it('in March once paid from its fund: the payment is the fund\'s, never the month\'s; the next round sets aside 100.000', async () => {
    const h = await setup();
    vi.setSystemTime(new Date('2027-03-15T12:00:00'));
    await recordBillPayments(h.database, h.ws, { paidOn: '2027-03-15', payments: [{ templateId: h.bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: h.savings }] });
    expect(await readers(h, '2027-03', '2027-03-16')).toEqual({
      left: { budgeted: 3_000_000, spent: 0, toPay: 0, left: 3_000_000 },
      againstBudget: null,
      pot: [['Health insurance · reserved', 100_000]],
      planFixed: [],
      planSetAside: [['Health insurance', 100_000]],
    });
  });
});

/*
 * Rulings (4 Dec 2026): (A) a bill saving up in its own fund under an ordinary monthly budget — not copied into it — is
 * paid by its fund in its due month: the fund's part of the payment is not that budget's spending, only what the fund did
 * not cover is, so the Plan (the budget less the bill's set-aside) and the budget agree. (B) A round paid while its fund
 * held less than the bill keeps its uncovered part where it counted before payment ('· not reserved').
 */
async function monthlyBudgetCase(fund: { alreadySavedMinor: number; createdOn: string }) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${fund.createdOn}T12:00:00`));
  const executor = createNodeExecutor();
  close = () => executor.close();
  const database = createDatabase(executor);
  await migrate(database);
  const base = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  const ws = inBook(base, (await personalBook(database, base)).id);
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' })).id;
  const savings = (await createAccount(database, ws, { name: 'City Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 4_000_000, openedOn: '2026-01-01' })).id;
  const insurance = (await createAccount(database, ws, { name: 'Insurance', kind: 'expense', subtype: 'category', currency: null })).id;
  const bill = await saveExpenseTemplate(database, ws, {
    name: 'Health insurance',
    categoryAccountId: insurance,
    moneyAccountId: bank,
    amountMinor: 1_200_000,
    dayOfMonth: 15,
    repeat: 'yearly',
    repeatMonth: 3,
    fund: { accountId: savings, alreadySavedMinor: fund.alreadySavedMinor },
  });
  // An ordinary monthly budget over the bill's category: not copied from it.
  await saveBudgetAmounts(database, ws, { categoryAccountId: insurance, amounts: [{ amountMinor: 300_000, frequency: 'monthly' }] }, fund.createdOn);
  await saveExpectedIncome(database, ws, 10_000_000);
  return { database, ws, bank, savings, insurance, bill };
}

describe('a bill saving up under an ordinary monthly budget (ruling A)', () => {
  it('paid in full from its fund: nothing of it is the budget\'s spending, before or after', async () => {
    const h = await monthlyBudgetCase({ alreadySavedMinor: 500_000, createdOn: '2026-12-03' });
    const before = await readers(h as unknown as H, '2027-03', '2027-03-05');
    expect(before.left).toEqual({ budgeted: 300_000, spent: 0, toPay: 0, left: 300_000 });
    vi.setSystemTime(new Date('2027-03-15T12:00:00'));
    await recordBillPayments(h.database, h.ws, { paidOn: '2027-03-15', payments: [{ templateId: h.bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: h.savings }] });
    const after = await readers(h as unknown as H, '2027-03', '2027-03-16');
    expect(after.left).toEqual({ budgeted: 300_000, spent: 0, toPay: 0, left: 300_000 });
    expect(after.againstBudget).toEqual({ capMinor: 300_000, spentMinor: 0 });
  });

  it('paid for more than its fund held: only the part the fund did not cover is spent against the budget', async () => {
    const h = await monthlyBudgetCase({ alreadySavedMinor: 500_000, createdOn: '2026-12-03' });
    vi.setSystemTime(new Date('2027-03-15T12:00:00'));
    // The insurer asked 1.350.000 this year: the fund held 1.200.000, the other 150.000 is the month's.
    await recordBillPayments(h.database, h.ws, { paidOn: '2027-03-15', payments: [{ templateId: h.bill, billMonth: '2027-03', amountMinor: 1_350_000, moneyAccountId: h.savings }] });
    const after = await readers(h as unknown as H, '2027-03', '2027-03-16');
    expect(after.left).toEqual({ budgeted: 300_000, spent: 150_000, toPay: 0, left: 150_000 });
  });
});

describe('a round paid while its fund held less than the bill (ruling B)', () => {
  it('keeps its uncovered 700.000 in the pot after payment, as before it', async () => {
    // Set up on 2 March with 500.000 reserved; March, its one month, skipped: the fund holds 500.000 of 1.200.000.
    const h = await monthlyBudgetCase({ alreadySavedMinor: 500_000, createdOn: '2027-03-02' });
    await setSinkingMonthSkipped(h.database, h.ws, h.bill, '2027-03', true, '2027-03-02');
    const before = await readers(h as unknown as H, '2027-03', '2027-03-05');
    expect(before.pot).toEqual([['Health insurance · not reserved', 700_000]]);
    expect(before.left).toEqual({ budgeted: 300_000, spent: 0, toPay: 700_000, left: -400_000 });
    vi.setSystemTime(new Date('2027-03-15T12:00:00'));
    await recordBillPayments(h.database, h.ws, { paidOn: '2027-03-15', payments: [{ templateId: h.bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: h.bank }] });
    const after = await readers(h as unknown as H, '2027-03', '2027-03-16');
    // Soonest first: the next round's March 100.000 is marked on the 1st, the bill due on the 15th.
    expect(after.pot).toEqual([
      ['Health insurance · reserved', 100_000],
      ['Health insurance · not reserved', 700_000],
    ]);
    // The 700.000 the fund did not hold is spent against the budget, as it was to pay before.
    expect(after.left).toEqual({ budgeted: 300_000, spent: 700_000, toPay: 0, left: -400_000 });
  });
});

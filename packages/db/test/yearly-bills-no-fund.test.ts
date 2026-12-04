import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  budgetSheetFor,
  createAccount,
  inBook,
  paydayPotFor,
  personalBook,
  recordBillPayments,
  saveBudgetAmounts,
  saveExpectedIncome,
  saveExpenseTemplate,
  yearlyBudgetFor,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * 5A in full (owner, 4 Dec 2026): a bill every few months or a year with no sinking fund is the Yearly budget's —
 * listed on the Yearly page, paid from yearly income, outside the monthly gauge — whatever budget its category has,
 * monthly or none. Health insurance 1.200.000 a year, due 15 March, no fund. Invented names and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  vi.useRealTimers();
});

async function setup(budget: 'monthly' | 'none' | 'yearly') {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T12:00:00'));
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' })).id;
  const insurance = (await createAccount(database, ws, { name: 'Insurance', kind: 'expense', subtype: 'category', currency: null })).id;
  const bill = await saveExpenseTemplate(database, ws, { name: 'Health insurance', categoryAccountId: insurance, moneyAccountId: bank, amountMinor: 1_200_000, dayOfMonth: 15, repeat: 'yearly', repeatMonth: 3 });
  if (budget === 'monthly') await saveBudgetAmounts(database, ws, { categoryAccountId: insurance, amounts: [{ amountMinor: 300_000, frequency: 'monthly' }] }, '2026-12-03');
  if (budget === 'yearly') {
    await saveBudgetAmounts(database, ws, { categoryAccountId: insurance, amounts: [{ amountMinor: 1_200_000, frequency: 'months', every: 12, startsIn: '2027-03', copiedFromTemplateId: bill }] }, '2026-12-03');
  }
  await saveExpectedIncome(database, ws, 10_000_000);
  const pay = async () => {
    vi.setSystemTime(new Date('2027-03-15T12:00:00'));
    await recordBillPayments(database, ws, { paidOn: '2027-03-15', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: bank }] });
  };
  const line = async (month: string) => (await budgetSheetFor(database, ws, month)).lines.find((row) => row.id === insurance);
  const year = (today: string) => yearlyBudgetFor(database, ws, '2027', today);
  return { database, ws, insurance, bill, pay, line, year };
}

const shape = (read: Awaited<ReturnType<typeof yearlyBudgetFor>>) =>
  read.rows.map((row) => ({ name: row.name, billId: row.billId, dueMonths: row.dueMonths, yearMinor: row.yearMinor, paidMinor: row.paidMinor, stillMinor: row.stillMinor, paidOn: row.paidOn }));

describe('a yearly bill with no fund under a monthly budget', () => {
  it('is on the Yearly page and never on the monthly sheet: its March payment leaves Insurance\'s 300.000 untouched', async () => {
    const h = await setup('monthly');
    const before = await h.year('2026-12-03');
    expect(shape(before)).toEqual([{ name: 'Health insurance', billId: h.bill, dueMonths: ['2027-03'], yearMinor: 1_200_000, paidMinor: 0, stillMinor: 1_200_000, paidOn: null }]);
    expect(before.totalMinor).toBe(1_200_000);
    expect(before.reading).toMatchObject({ paidMinor: 0, stillToPayMinor: 1_200_000 });
    expect(await h.line('2027-03')).toMatchObject({ capMinor: 300_000, totalMinor: 0 });

    await h.pay();
    expect(await h.line('2027-03')).toMatchObject({ capMinor: 300_000, totalMinor: 0 });
    const after = await h.year('2027-03-16');
    expect(shape(after)).toEqual([{ name: 'Health insurance', billId: h.bill, dueMonths: ['2027-03'], yearMinor: 1_200_000, paidMinor: 1_200_000, stillMinor: 0, paidOn: '2027-03-15' }]);
    expect(after.reading).toMatchObject({ paidMinor: 1_200_000, stillToPayMinor: 0 });
    // Paid from yearly income: no pay period finds money for it.
    const pot = await paydayPotFor(h.database, h.ws, { day: 1, weekend: 'before', today: '2027-03-16' });
    expect(pot.bills.map((bill) => bill.name)).not.toContain('Health insurance');
  });
});

describe('a yearly bill with no fund and no budget', () => {
  it('is on the Yearly page, and its payment is not the month\'s spending', async () => {
    const h = await setup('none');
    expect(shape(await h.year('2026-12-03')).map((row) => [row.name, row.yearMinor])).toEqual([['Health insurance', 1_200_000]]);
    await h.pay();
    expect((await h.line('2027-03'))?.totalMinor ?? 0).toBe(0);
    expect(shape(await h.year('2027-03-16'))[0]).toMatchObject({ paidMinor: 1_200_000, stillMinor: 0 });
  });
});

describe('a yearly bill copied into a Yearly budget amount', () => {
  it('is counted once, as the budget\'s row', async () => {
    const h = await setup('yearly');
    await h.pay();
    const read = await h.year('2027-03-16');
    expect(read.rows.map((row) => [row.name, row.billId, row.yearMinor, row.paidMinor])).toEqual([['Insurance', null, 1_200_000, 1_200_000]]);
    expect(read.totalMinor).toBe(1_200_000);
    expect(read.reading).toMatchObject({ paidMinor: 1_200_000 });
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  budgetSheetFor,
  createAccount,
  deleteExpenseTemplate,
  inBook,
  paydayPotFor,
  personalBook,
  recordBillPayments,
  recordBillsAsOnePayment,
  saveBudgetAmounts,
  saveExpectedIncome,
  saveExpenseTemplate,
  setBookMonthStart,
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
  return { database, ws, bank, insurance, bill, pay, line, year };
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

describe('one payment for a yearly bill and a monthly one (one payment, several bills)', () => {
  it('takes only the yearly bill\'s part off the month, and gives the Yearly row only that part', async () => {
    const h = await setup('monthly');
    const bank = (await createAccount(h.database, h.ws, { name: 'Kartu Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 5_000_000, openedOn: '2026-01-01' })).id;
    const internet = (await createAccount(h.database, h.ws, { name: 'Internet', kind: 'expense', subtype: 'category', currency: null })).id;
    const fibre = await saveExpenseTemplate(h.database, h.ws, { name: 'Fibre', categoryAccountId: internet, moneyAccountId: bank, amountMinor: 300_000, dayOfMonth: 15 });
    await saveBudgetAmounts(h.database, h.ws, { categoryAccountId: internet, amounts: [{ amountMinor: 400_000, frequency: 'monthly' }] }, '2026-12-03');
    vi.setSystemTime(new Date('2027-03-15T12:00:00'));
    // One 1.500.000 checkout: the 1.200.000 insurance (yearly, no fund) and March's 300.000 fibre.
    await recordBillsAsOnePayment(h.database, h.ws, {
      paidOn: '2027-03-15',
      moneyAccountId: bank,
      payments: [
        { templateId: h.bill, billMonth: '2027-03', amountMinor: 1_200_000 },
        { templateId: fibre, billMonth: '2027-03', amountMinor: 300_000 },
      ],
    });
    const march = await budgetSheetFor(h.database, h.ws, '2027-03');
    expect(march.lines.find((row) => row.id === h.insurance)).toMatchObject({ capMinor: 300_000, totalMinor: 0 });
    expect(march.lines.find((row) => row.id === internet)).toMatchObject({ capMinor: 400_000, totalMinor: 300_000 });
    const read = await h.year('2027-03-16');
    expect(shape(read)).toEqual([{ name: 'Health insurance', billId: h.bill, dueMonths: ['2027-03'], yearMinor: 1_200_000, paidMinor: 1_200_000, stillMinor: 0, paidOn: '2027-03-15' }]);
    expect(read.reading).toMatchObject({ paidMinor: 1_200_000 });
  });
});

describe('a paid yearly bill deleted or switched off later (review 1, 4 Dec 2026)', () => {
  for (const how of ['deleted', 'switched off'] as const) {
    it(`${how} in June: March and the Yearly page keep what was paid`, async () => {
      const h = await setup('monthly');
      await h.pay();
      vi.setSystemTime(new Date('2027-06-10T12:00:00'));
      if (how === 'deleted') await deleteExpenseTemplate(h.database, h.ws, h.bill);
      else await saveExpenseTemplate(h.database, h.ws, { id: h.bill, name: 'Health insurance', categoryAccountId: h.insurance, moneyAccountId: h.bank, amountMinor: 1_200_000, dayOfMonth: 15, repeat: 'yearly', repeatMonth: 3, active: false });
      // The March payment stays the Yearly budget's: Insurance spent nothing of its 300.000.
      expect(await h.line('2027-03')).toMatchObject({ capMinor: 300_000, totalMinor: 0 });
      const read = await h.year('2027-06-10');
      expect(read.rows.map((row) => [row.name, row.billId, row.yearMinor, row.paidMinor, row.stillMinor, row.paidOn])).toEqual([['Health insurance', h.bill, 1_200_000, 1_200_000, 0, '2027-03-15']]);
      expect(read.reading).toMatchObject({ paidMinor: 1_200_000, stillToPayMinor: 0 });
      // A year it was never paid in has no row.
      expect((await yearlyBudgetFor(h.database, h.ws, '2028', '2027-06-10')).rows).toEqual([]);
    });
  }
});

describe('a yearly bill out after the month start (review 2, months from the 25th)', () => {
  it('is due in the workspace month that holds its day: out 27 December 2026 is 2027\'s January, paid there', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T12:00:00'));
    current = await setupDb();
    const { database } = current;
    const book = (await personalBook(database, current.ws)).id;
    const ws = inBook(current.ws, book);
    await setBookMonthStart(database, ws, book, 25);
    const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' })).id;
    const club = (await createAccount(database, ws, { name: 'Club', kind: 'expense', subtype: 'category', currency: null })).id;
    const bill = await saveExpenseTemplate(database, ws, { name: 'Club membership', categoryAccountId: club, moneyAccountId: bank, amountMinor: 900_000, dayOfMonth: 27, repeat: 'yearly', repeatMonth: 12 });
    vi.setSystemTime(new Date('2026-12-27T12:00:00'));
    await recordBillPayments(database, ws, { paidOn: '2026-12-27', payments: [{ templateId: bill, billMonth: '2026-12', amountMinor: 900_000, moneyAccountId: bank }] });
    const y2027 = await yearlyBudgetFor(database, ws, '2027', '2026-12-28');
    expect(y2027.rows.map((row) => [row.name, row.dueMonths, row.yearMinor, row.paidMinor, row.stillMinor])).toEqual([['Club membership', ['2027-01'], 900_000, 900_000, 0]]);
    // Next year's round, out 27 December 2027, is 2028's January: nothing of it in 2027.
    const y2028 = await yearlyBudgetFor(database, ws, '2028', '2026-12-28');
    expect(y2028.rows.map((row) => [row.dueMonths, row.paidMinor, row.stillMinor])).toEqual([[['2028-01'], 0, 900_000]]);
  });
});

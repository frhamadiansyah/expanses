import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  budgetSheetFor,
  createAccount,
  inBook,
  paydayPotFor,
  personalBook,
  planBillsMonthly,
  recordBillPayments,
  saveBudgetAmounts,
  saveExpenseTemplate,
  setBookMonthStart,
  upsertRate,
  yearlyBudgetFor,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * A bill its own sinking fund pays is no month's spending for what the fund held (ruling A, 4 Dec 2026), read in the
 * workspace's own month: with months from the 25th, a bill out on 27 March is April's (25 March – 24 April). Invented
 * names and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  vi.useRealTimers();
});

const lineOf = (sheet: Awaited<ReturnType<typeof budgetSheetFor>>, id: string) => {
  const walk = (lines: typeof sheet.lines): (typeof sheet.lines)[number] | undefined => {
    for (const line of lines) {
      if (line.id === id) return line;
      const found = walk(line.children);
      if (found) return found;
    }
    return undefined;
  };
  return walk(sheet.lines)!;
};

describe('a bill its fund pays, in a workspace whose months start on the 25th', () => {
  it('is left out of the month that holds its day, not the calendar month of its name', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T12:00:00'));
    current = await setupDb();
    const { database } = current;
    const book = (await personalBook(database, current.ws)).id;
    const ws = inBook(current.ws, book);
    await setBookMonthStart(database, ws, book, 25);
    const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' })).id;
    const savings = (await createAccount(database, ws, { name: 'City Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 4_000_000, openedOn: '2026-01-01' })).id;
    const insurance = (await createAccount(database, ws, { name: 'Insurance', kind: 'expense', subtype: 'category', currency: null })).id;
    const bill = await saveExpenseTemplate(database, ws, {
      name: 'Health insurance',
      categoryAccountId: insurance,
      moneyAccountId: bank,
      amountMinor: 1_200_000,
      dayOfMonth: 27,
      repeat: 'yearly',
      repeatMonth: 3,
      fund: { accountId: savings, alreadySavedMinor: 1_200_000 },
    });
    await saveBudgetAmounts(database, ws, { categoryAccountId: insurance, amounts: [{ amountMinor: 300_000, frequency: 'monthly' }] }, '2026-12-03');
    vi.setSystemTime(new Date('2027-03-27T12:00:00'));
    await recordBillPayments(database, ws, { paidOn: '2027-03-27', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: savings }] });
    // 27 March is in April (25 March – 24 April): the fund paid it all, so April spent nothing of the 300.000.
    const april = lineOf(await budgetSheetFor(database, ws, '2027-04'), insurance);
    expect(april).toMatchObject({ capMinor: 300_000, totalMinor: 0 });
    expect(lineOf(await budgetSheetFor(database, ws, '2027-03'), insurance)).toMatchObject({ totalMinor: 0 });
    expect((await planBillsMonthly(database, ws, { today: '2027-03-27' })).setAside.map((row) => row.name)).toEqual(['Health insurance']);
  });
});

describe('a bill saving up in another money than the workspace (review 3, 4 Dec 2026)', () => {
  it('is read as a bill with no fund everywhere: the Yearly budget\'s, never half Set aside, nothing taken off in rupiah', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T12:00:00'));
    current = await setupDb();
    const { database } = current;
    const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
    await upsertRate(database, { fromCurrency: 'USD', toCurrency: 'IDR', onDate: '2026-11-30', rate: 16_000, source: 'manual', sourceDate: '2026-11-30' });
    const dollars = (await createAccount(database, ws, { name: 'Dollar Savings', kind: 'asset', subtype: 'savings', currency: 'USD', openingBalanceMinor: 50_000, openedOn: '2026-12-01', openingRateToBase: 16_000 })).id;
    const software = (await createAccount(database, ws, { name: 'Software', kind: 'expense', subtype: 'category', currency: null })).id;
    // 120.00 dollars a year, due 15 March, its fund in the dollar account holding all of it.
    const bill = await saveExpenseTemplate(database, ws, {
      name: 'Design suite',
      categoryAccountId: software,
      moneyAccountId: dollars,
      amountMinor: 12_000,
      currency: 'USD',
      dayOfMonth: 15,
      repeat: 'yearly',
      repeatMonth: 3,
      fund: { accountId: dollars, alreadySavedMinor: 12_000 },
    });
    const december = await budgetSheetFor(database, ws, '2026-12');
    expect(december.setAsideBillIds).not.toContain(bill);
    expect(december.yearlyBillIds).toContain(bill);
    expect((await planBillsMonthly(database, ws, { today: '2026-12-03' })).setAside).toEqual([]);

    vi.setSystemTime(new Date('2027-03-15T12:00:00'));
    await recordBillPayments(database, ws, { paidOn: '2027-03-15', payments: [{ templateId: bill, billMonth: '2027-03', amountMinor: 12_000, moneyAccountId: dollars }], ratesToBase: { USD: 16_000 } });
    // The Yearly budget's (5A), paid whole there in rupiah — no 12.000 (the dollar cents) taken off — and off the month.
    expect(lineOf(await budgetSheetFor(database, ws, '2027-03'), software)).toMatchObject({ totalMinor: 0 });
    expect((await yearlyBudgetFor(database, ws, '2027', '2027-03-16')).rows.map((row) => [row.name, row.yearMinor, row.paidMinor, row.stillMinor])).toEqual([
      ['Design suite', 1_920_000, 1_920_000, 0],
    ]);
    const pot = await paydayPotFor(database, ws, { day: 1, weekend: 'before', today: '2027-03-16' });
    expect(pot.bills.map((row) => row.name)).not.toContain('Design suite · not reserved');
    expect(pot.bills.map((row) => row.name)).not.toContain('Design suite');
  });
});

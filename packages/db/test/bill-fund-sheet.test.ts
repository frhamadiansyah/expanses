import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  budgetSheetFor,
  createAccount,
  inBook,
  personalBook,
  planBillsMonthly,
  recordBillPayments,
  saveBudgetAmounts,
  saveExpenseTemplate,
  setBookMonthStart,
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

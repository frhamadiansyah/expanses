import { afterEach, describe, expect, it, vi } from 'vitest';
import { budgetSheetFor, createAccount, inBook, monthBillItems, personalBook, recordBillPayments, saveBudgetAmounts, saveExpenseTemplate } from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * The month's bills as Budget › Spending reads them (owner, 5 Dec 2026, Option 1): monthly bills due in the month with
 * what they paid, and bills saving up in their own fund at what the fund puts aside this month. Invented names and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  vi.useRealTimers();
});

async function world() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T12:00:00'));
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' })).id;
  const savings = (await createAccount(database, ws, { name: 'City Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 1_000_000, openedOn: '2026-01-01' })).id;
  const power = (await createAccount(database, ws, { name: 'Power', kind: 'expense', subtype: 'category', currency: null })).id;
  const carTax = (await createAccount(database, ws, { name: 'Road tax', kind: 'expense', subtype: 'category', currency: null })).id;
  const domain = (await createAccount(database, ws, { name: 'Web name', kind: 'expense', subtype: 'category', currency: null })).id;
  const electricity = await saveExpenseTemplate(database, ws, { name: 'Electricity', categoryAccountId: power, moneyAccountId: bank, amountMinor: 610_000, dayOfMonth: 22 });
  const tax = await saveExpenseTemplate(database, ws, {
    name: 'Car tax',
    categoryAccountId: carTax,
    moneyAccountId: bank,
    amountMinor: 2_400_000,
    dayOfMonth: 10,
    repeat: 'yearly',
    repeatMonth: 9,
    fund: { accountId: savings },
  });
  // Yearly with no fund: the Yearly budget's, never Spending's.
  await saveExpenseTemplate(database, ws, { name: 'Domain', categoryAccountId: domain, moneyAccountId: bank, amountMinor: 210_000, dayOfMonth: 15, repeat: 'yearly', repeatMonth: 12 });
  return { database, ws, bank, power, carTax, electricity, tax };
}

describe('monthBillItems', () => {
  it('lists the monthly bill to pay and the funded bill to reserve, never a yearly bill with no fund', async () => {
    const { database, ws, power, carTax, electricity, tax } = await world();
    const items = await monthBillItems(database, ws, { month: '2026-12', today: '2026-12-05' });
    const byName = Object.fromEntries(items.map((item) => [item.name, item]));
    expect(Object.keys(byName).sort()).toEqual(['Car tax', 'Electricity']);
    expect(byName.Electricity).toMatchObject({ billId: electricity, kind: 'bill', categoryId: power, minor: 610_000, dueOn: '2026-12-22', paid: false, paidMinor: {} });
    expect(byName['Car tax']).toMatchObject({ billId: tax, kind: 'aside', categoryId: carTax, reservedMinor: 0, month: '2026-12' });
    // 2.400.000 by September: December to August, nine months, 266.667 rounded up to a whole rupiah.
    expect(byName['Car tax']!.minor).toBe(266_667);
  });

  it('a funded bill in a category on the Yearly budget is still listed, though the month’s tree leaves its category out (fix, 5 Dec 2026)', async () => {
    // The case Spending dropped: Road tax has a yearly budget, so the monthly sheet's lines leave it out; Car tax saves up
    // in its own fund, so it is the Monthly budget's (5A) and Spending must show it, placed from the whole tree.
    const { database, ws, carTax, tax } = await world();
    await saveBudgetAmounts(database, ws, { categoryAccountId: carTax, amounts: [{ amountMinor: 2_400_000, frequency: 'months', every: 12, startsIn: '2027-09' }] });
    const sheet = await budgetSheetFor(database, ws, '2026-12');
    expect(sheet.yearlyCategoryIds).toContain(carTax);
    const holds = (lines: typeof sheet.lines): boolean => lines.some((line) => line.id === carTax || holds(line.children));
    expect(holds(sheet.lines)).toBe(false);
    expect(holds(sheet.allLines)).toBe(true);
    const items = await monthBillItems(database, ws, { month: '2026-12', sheet, today: '2026-12-05' });
    expect(items.find((item) => item.billId === tax)).toMatchObject({ kind: 'aside', categoryId: carTax, minor: 266_667 });
  });

  it('a paid bill says what it cost, by category', async () => {
    const { database, ws, bank, power, electricity } = await world();
    await recordBillPayments(database, ws, { paidOn: '2026-12-20', payments: [{ templateId: electricity, billMonth: '2026-12', amountMinor: 625_000, moneyAccountId: bank }] });
    const sheet = await budgetSheetFor(database, ws, '2026-12');
    const item = (await monthBillItems(database, ws, { month: '2026-12', sheet, today: '2026-12-21' })).find((row) => row.billId === electricity)!;
    expect(item).toMatchObject({ paid: true, paidMinor: { [power]: 625_000 } });
  });

  describe('A1 (owner, 5 Dec 2026): a fund already holding its whole round', () => {
    async function fullySaved() {
      const w = await world();
      const reserve = (await createAccount(w.database, w.ws, { name: 'Harbour Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 3_000_000, openedOn: '2026-01-01' })).id;
      // Car tax's fund already holds all 2.400.000 of this round (due September): nothing left to reserve this month.
      await saveExpenseTemplate(w.database, w.ws, {
        id: w.tax,
        name: 'Car tax',
        categoryAccountId: w.carTax,
        moneyAccountId: w.bank,
        amountMinor: 2_400_000,
        dayOfMonth: 10,
        repeat: 'yearly',
        repeatMonth: 9,
        fund: { accountId: reserve, alreadySavedMinor: 2_400_000 },
      });
      return w;
    }

    it('is listed with nothing to reserve this month and the round’s target as what it holds', async () => {
      const { database, ws, tax, carTax } = await fullySaved();
      const item = (await monthBillItems(database, ws, { month: '2026-12', today: '2026-12-05' })).find((row) => row.billId === tax);
      expect(item).toMatchObject({ kind: 'aside', categoryId: carTax, minor: 0, reservedMinor: 0, fullySavedMinor: 2_400_000 });
    });

    it('a month to come up to its due month reads the same; one after the round, nothing', async () => {
      const { database, ws, tax } = await fullySaved();
      const at = async (month: string) => (await monthBillItems(database, ws, { month, today: '2026-12-05' })).find((row) => row.billId === tax);
      expect(await at('2027-03')).toMatchObject({ minor: 0, fullySavedMinor: 2_400_000 });
      expect(await at('2027-09')).toMatchObject({ minor: 0, fullySavedMinor: 2_400_000 });
      expect(await at('2027-10')).toBeUndefined();
    });

    it('a fund still saving is no fully saved one', async () => {
      const { database, ws, tax } = await world();
      const item = (await monthBillItems(database, ws, { month: '2026-12', today: '2026-12-05' })).find((row) => row.billId === tax);
      expect(item?.fullySavedMinor).toBeUndefined();
    });
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { budgetSheetFor, createAccount, inBook, listAccounts, paydayPotFor, personalBook, planBillsFor, plannedBillsBetween, recordBillPayments, saveBudgetAmounts, saveExpectedIncome, } from '../src/index';
import { saveExpenseTemplate } from './before-update';
import { setupDb, type TestDb } from './helpers';

/*
 * The bills the plan counts (owner, 28 Nov 2026): one reading for the Budget page's Plan tab, its Fixed budget (the
 * workspace's month), and Until payday's Automatic pot (a pay period). Invented bank, names and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  vi.useRealTimers();
});

async function setup() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T12:00:00'));
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const all = await listAccounts(database, ws);
  const category = (key: string) => all.find((a) => a.systemKey === key)!.id;
  const savings = (await createAccount(database, ws, { name: 'Tabungan Contoh', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-01-01' })).id;
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 5_000_000, openedOn: '2026-01-01' })).id;
  const internetCategory = category('utilities.internet_provider');
  const internet = await saveExpenseTemplate(database, ws, { name: 'Internet', categoryAccountId: internetCategory, moneyAccountId: bank, amountMinor: 310_000, dayOfMonth: 12, startsMonth: '2026-09' });
  // Car tax, 1.200.000 on 5 December, saving up from October: 600.000 in October and November.
  const carTax = await saveExpenseTemplate(database, ws, { name: 'Car tax', categoryAccountId: internetCategory, moneyAccountId: bank, amountMinor: 1_200_000, dayOfMonth: 5, repeat: 'yearly', repeatMonth: 12, fund: { accountId: savings } });
  // A budget with a fund of its own: 1.500.000 every 6 months from January, set up in October: 500.000 a month.
  const club = (await createAccount(database, ws, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null })).id;
  await saveBudgetAmounts(database, ws, { categoryAccountId: club, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', fund: { accountId: savings } }] }, '2026-10-10');
  await saveExpectedIncome(database, ws, 8_000_000);
  return { database, ws, internet, carTax, internetCategory, bank };
}

describe('the bills the plan counts', () => {
  it("reads the workspace's month for the Plan tab: each bill due in it, a funded bill as its fund's set-aside", async () => {
    const { database, ws, internet, carTax, internetCategory } = await setup();
    vi.setSystemTime(new Date('2026-11-15T12:00:00'));
    const november = await planBillsFor(database, ws, { today: '2026-11-15' });
    expect(november.bills.map((bill) => [bill.name, bill.dueOn, bill.minor, bill.billId, bill.categoryId])).toEqual([
      ['Car tax · reserved', '2026-11-01', 600_000, carTax, internetCategory],
      ['Internet', '2026-11-12', 310_000, internet, internetCategory],
    ]);
    expect(november.minor).toBe(910_000);
  });

  it("leaves a budget's own fund to the budgets on the Plan tab; the pot counts it", async () => {
    const { database, ws } = await setup();
    vi.setSystemTime(new Date('2026-12-03T12:00:00'));
    // December: Car tax is due but its fund pays it; the club's fund sets aside 500.000.
    const month = await plannedBillsBetween(database, ws, { month: '2026-12', from: '2026-12-01', to: '2026-12-31', today: '2026-12-03' });
    expect(month.bills.map((bill) => [bill.name, bill.minor, bill.budgetFund])).toEqual([
      ['After school club · reserved', 500_000, true],
      ['Internet', 310_000, false],
    ]);
    const plan = await planBillsFor(database, ws, { today: '2026-12-03' });
    expect(plan.bills.map((bill) => bill.name)).toEqual(['Internet']);
    expect(plan.minor).toBe(310_000);
    // The pot over the same days (paid on the 1st) is the same reading, budget funds included.
    const pot = await paydayPotFor(database, ws, { day: 1, weekend: 'before', today: '2026-12-03' });
    expect(pot.period).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(pot.bills).toEqual(month.bills);
    expect(pot.billsMinor).toBe(month.minor);
  });

  it('says which bills are paid already, and still counts them for the Plan and the pot', async () => {
    const { database, ws, internet } = await setup();
    vi.setSystemTime(new Date('2026-11-15T12:00:00'));
    const before = await planBillsFor(database, ws, { today: '2026-11-15' });
    expect(before.bills.find((bill) => bill.billId === internet)?.paid).toBe(false);
    // Paid for less than planned: still the planned 310.000 on the Plan; Left to spend reads `paid` to leave it out.
    await recordBillPayments(database, ws, { paidOn: '2026-11-12', payments: [{ templateId: internet, billMonth: '2026-11', amountMinor: 250_000 }] });
    const after = await planBillsFor(database, ws, { today: '2026-11-15' });
    expect(after.bills.find((bill) => bill.billId === internet)).toMatchObject({ paid: true, minor: 310_000 });
    expect(after.minor).toBe(before.minor);
  });

  it("reads the month from a sheet already read, the same as reading it itself", async () => {
    const { database, ws } = await setup();
    vi.setSystemTime(new Date('2026-11-15T12:00:00'));
    const sheet = await budgetSheetFor(database, ws, '2026-11');
    const own = await planBillsFor(database, ws, { month: '2026-11', today: '2026-11-15' });
    const given = await planBillsFor(database, ws, { month: '2026-11', today: '2026-11-15', sheet });
    expect(given).toEqual(own);
  });
});

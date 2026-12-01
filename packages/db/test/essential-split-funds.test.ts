import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  budgetSheetFor,
  createAccount,
  essentialSplitIn,
  fundMonthsIn,
  fundRowsIn,
  inBook,
  listBudgets,
  personalBook,
  postTransaction,
  recordBillPayments,
  saveBudgetAmounts,
  saveEvent,
  saveExpenseTemplate,
  tagTransaction,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * One way to count the month (owner, 28 Nov 2026): Cashflow's Income page 2, the Budget box and Financial health all read
 * `essentialSplitIn`. A bill with a sinking fund counts its month's mark — not its payment, not nothing — and events kept
 * out come off the income first. After school club (every 6 months from January, 1.500.000, a fund set up on 27 November
 * 2026), Car tax (yearly, no fund), a salary and a trip. Every name and figure is invented.
 */

let current: TestDb | undefined;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-02-20T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
  current?.executor.close();
  current = undefined;
});

const JAN = ['2027-01-01', '2027-01-31'] as const;
const FEB = ['2027-02-01', '2027-02-28'] as const;

async function setup() {
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const tagihan = await createAccount(database, ws, { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 6_400_000, openedOn: '2026-01-01' });
  const bank = await createAccount(database, ws, { name: 'Bank A', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 12_000_000, openedOn: '2026-01-01' });
  const salary = await createAccount(database, ws, { name: 'Pay', kind: 'income', subtype: 'category', currency: null });
  const club = await createAccount(database, ws, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null });
  const tax = await createAccount(database, ws, { name: 'Car tax', kind: 'expense', subtype: 'category', currency: null });
  const food = await createAccount(database, ws, { name: 'Market', kind: 'expense', subtype: 'category', currency: null });
  const post = (on: string, category: string, minor: number, description = 'Spent') =>
    postTransaction(database, ws, {
      occurredOn: on,
      description,
      lines: [
        { accountId: category, amountMinor: minor, currency: 'IDR' },
        { accountId: bank.id, amountMinor: -minor, currency: 'IDR' },
      ],
    });
  await post('2027-01-02', salary.id, -9_000_000, 'Salary');
  await post('2027-02-02', salary.id, -9_000_000, 'Salary');
  await post('2027-01-12', food.id, 1_100_000, 'Market');
  const clubBill = await saveExpenseTemplate(database, ws, { name: 'After school club', categoryAccountId: club.id, moneyAccountId: bank.id, amountMinor: 1_500_000, dayOfMonth: 8, repeat: 'months', repeatMonth: 1, repeatEvery: 6 });
  const taxBill = await saveExpenseTemplate(database, ws, { name: 'Car tax', categoryAccountId: tax.id, moneyAccountId: bank.id, amountMinor: 2_300_000, dayOfMonth: 15, repeat: 'yearly', repeatMonth: 1 });
  // The club's budget with its fund: 750.000 marked in December and January, then 250.000 a month for July.
  await saveBudgetAmounts(database, ws, { categoryAccountId: club.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', fund: { accountId: tagihan.id } }] }, '2026-11-27');
  await recordBillPayments(database, ws, { paidOn: '2027-01-08', payments: [{ templateId: clubBill, billMonth: '2027-01', amountMinor: 1_500_000, moneyAccountId: tagihan.id }] });
  await recordBillPayments(database, ws, { paidOn: '2027-01-15', payments: [{ templateId: taxBill, billMonth: '2027-01', amountMinor: 2_300_000, moneyAccountId: bank.id }] });
  return { database, ws, bank, club, tax, food, post };
}

describe('a bill with a sinking fund in the Essential · Lifestyle · Debts & savings split', () => {
  it('reads the same fund rows the Budget page does', async () => {
    const { database, ws, club } = await setup();
    const rows = await fundRowsIn(database, ws, ['2027-01', '2027-02']);
    // January: marked 750.000, the fund paid 1.500.000; February: 250.000 marked, nothing paid.
    expect(rows.get('2027-01')).toEqual([{ accountId: club.id, amountBaseMinor: 750_000 - 1_500_000 }]);
    expect(rows.get('2027-02')).toEqual([{ accountId: club.id, amountBaseMinor: 250_000 }]);
    expect((await budgetSheetFor(database, ws, '2027-01')).fundRows).toEqual(rows.get('2027-01'));
    const budget = (await listBudgets(database, ws, '2027-02')).find((row) => row.categoryAccountId === club.id)!;
    expect(budget.setAsideMinor - budget.fundPaidMinor).toBe(250_000);
  });

  it("Cashflow's month counts the club's 750.000 mark in January, not the 1.500.000 payment it leaves out, and not nothing", async () => {
    const { database, ws } = await setup();
    const cashflow = await essentialSplitIn(database, ws, ...JAN, { excludeEvents: true, leaveOutNotMonthly: true, eventsApart: true });
    // Market 1.100.000 + the club's mark 750.000; the car tax (no fund) stays left out, as Cashflow leaves it out.
    expect(cashflow.split.essentialMinor).toBe(1_850_000);
    // Nothing put away beside the fund, whose reserve is its mark above: not counted twice.
    expect(cashflow.split.debtsSavingsMinor).toBe(0);
    expect(cashflow.split.notSpentMinor).toBe(9_000_000 - 1_850_000);
    // February: nothing paid, the 250.000 mark is the month's share of the club.
    const february = await essentialSplitIn(database, ws, ...FEB, { excludeEvents: true, leaveOutNotMonthly: true, eventsApart: true });
    expect(february.split.essentialMinor).toBe(250_000);
  });

  it("the Budget box's read gives the club the same 750.000; only the car tax, which has no fund, differs", async () => {
    const { database, ws, club, food } = await setup();
    const budget = await essentialSplitIn(database, ws, ...JAN, { excludeEvents: true, eventsApart: true });
    expect(budget.split.essentialMinor).toBe(1_100_000 + 750_000 + 2_300_000);
    // The Budget page's own club line reads the same month.
    const line = (await budgetSheetFor(database, ws, '2027-01')).lines.find((row) => row.id === club.id)!;
    expect(line.totalMinor).toBe(750_000);
    expect((await budgetSheetFor(database, ws, '2027-01')).lines.find((row) => row.id === food.id)!.totalMinor).toBe(1_100_000);
  });

  it('a Paid with filter reads what one account paid: no mark, the payments as the filter reads them', async () => {
    const { database, ws, bank } = await setup();
    const paid = await essentialSplitIn(database, ws, ...JAN, { excludeEvents: true, leaveOutNotMonthly: true, paidAccountId: bank.id });
    expect(paid.split.essentialMinor).toBe(1_100_000);
  });

  it('a week counts no mark; a quarter counts each whole month up to this one', async () => {
    const { database, ws } = await setup();
    const week = await essentialSplitIn(database, ws, '2027-02-01', '2027-02-07', { excludeEvents: true, leaveOutNotMonthly: true });
    expect(week.split.essentialMinor).toBe(0);
    // Q1 on 20 February: January and February counted, March not yet.
    const quarter = await essentialSplitIn(database, ws, '2027-01-01', '2027-03-31', { excludeEvents: true, leaveOutNotMonthly: true });
    expect(quarter.split.essentialMinor).toBe(1_100_000 + 750_000 + 250_000);
  });
});

describe('events kept out, in the Budget box as on Cashflow', () => {
  it('are taken off the take-home first, not left in it as kept', async () => {
    const { database, ws, food, post } = await setup();
    const trip = await saveEvent(database, ws, { name: 'Lombok trip', startsOn: '2027-02-10', endsOn: '2027-02-14' });
    await tagTransaction(database, ws, await post('2027-02-11', food.id, 1_400_000, 'Hotel'), trip);
    const box = await essentialSplitIn(database, ws, ...FEB, { excludeEvents: true, eventsApart: true });
    expect(box.split.apartMinor).toBe(1_400_000);
    expect(box.events).toMatchObject([{ name: 'Lombok trip', amountMinor: 1_400_000 }]);
    // 9.000.000 in, the trip off first, the club's 250.000 mark: what is left is not spent yet.
    expect(box.split.debtsSavingsMinor).toBe(0);
    expect(box.split.notSpentMinor).toBe(9_000_000 - 1_400_000 - 250_000);
  });
});

describe('fundMonthsIn', () => {
  it('a month is itself, any month; a longer period its whole months up to this one, two years at most', () => {
    expect(fundMonthsIn('2027-05-01', '2027-05-31', 1, '2027-02')).toEqual(['2027-05']);
    expect(fundMonthsIn('2026-12-25', '2027-01-24', 25, '2027-02')).toEqual(['2027-01']);
    expect(fundMonthsIn('2027-02-01', '2027-02-07', 1, '2027-02')).toEqual([]);
    expect(fundMonthsIn('2027-01-01', '2027-12-31', 1, '2027-02')).toEqual(['2027-01', '2027-02']);
    const all = fundMonthsIn('0000-01-01', '9999-12-31', 1, '2027-02');
    expect(all).toHaveLength(24);
    expect(all.at(-1)).toBe('2027-02');
  });
});

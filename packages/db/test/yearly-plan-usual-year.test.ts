import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAccount,
  deleteExpenseTemplate,
  inBook,
  listBudgets,
  personalBook,
  recordBillPayments,
  saveBudgetAmounts,
  saveExpenseTemplate,
  setBookMonthStart,
  upsertRate,
  yearlyBudgetFor,
  yearlyPlanFor,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * The Yearly Plan is a usual year (owner, 5 Dec 2026, Y3: "plan will be always plan, no matter what year is"): every
 * yearly bill and yearly budget at its usual months, at what it comes to in a usual year, whatever today is. Only the
 * Yearly Spending follows real dates. Invented names and figures; today is 5 December 2026.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  vi.useRealTimers();
});

const TODAY = '2026-12-05';

async function world() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 40_000_000, openedOn: '2026-01-01' })).id;
  const category = async (name: string) => (await createAccount(database, ws, { name, kind: 'expense', subtype: 'category', currency: null })).id;
  return { database, ws, bank, category };
}

describe('the Yearly Plan: a usual year', () => {
  it('a yearly bill set up this month, first due next January, counts at January with no year and no dash', async () => {
    const { database, ws, bank, category } = await world();
    const school = await category('School');
    await saveExpenseTemplate(database, ws, { name: 'School fee', categoryAccountId: school, moneyAccountId: bank, amountMinor: 4_100_000, dayOfMonth: 12, repeat: 'yearly', repeatMonth: 1 });
    const plan = await yearlyPlanFor(database, ws, TODAY);
    const row = plan.rows.find((each) => each.name === 'School fee')!;
    expect(row).toMatchObject({ months: [1], yearMinor: 4_100_000, nextDue: null, averaged: false });
    expect(plan.usual).toBe(true);
    expect(plan.totalMinor).toBe(4_100_000);
  });

  it('Spending keeps real years: in 2026 the same bill is due in none of the months, next January 2027', async () => {
    const { database, ws, bank, category } = await world();
    const school = await category('School');
    await saveExpenseTemplate(database, ws, { name: 'School fee', categoryAccountId: school, moneyAccountId: bank, amountMinor: 4_100_000, dayOfMonth: 12, repeat: 'yearly', repeatMonth: 1 });
    const spending = await yearlyBudgetFor(database, ws, '2026', TODAY);
    expect(spending.usual).toBe(false);
    expect(spending.rows.find((each) => each.name === 'School fee')).toMatchObject({ dueMonths: [], yearMinor: 0, nextDue: '2027-01' });
    expect(spending.totalMinor).toBe(0);
    const next = await yearlyBudgetFor(database, ws, '2027', TODAY);
    expect(next.rows.find((each) => each.name === 'School fee')).toMatchObject({ dueMonths: ['2027-01'], yearMinor: 4_100_000, nextDue: null });
  });

  it('a bill in another money: its usual month, the converted figure counted, its own beside it', async () => {
    const { database, ws, bank, category } = await world();
    const cover = await category('Cover');
    await upsertRate(database, { fromCurrency: 'SGD', toCurrency: 'IDR', onDate: '2026-12-01', rate: 11_750, source: 'manual', sourceDate: '2026-12-01' });
    await saveExpenseTemplate(database, ws, { name: 'Life insurance', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 20_000, currency: 'SGD', dayOfMonth: 9, repeat: 'yearly', repeatMonth: 1 });
    const plan = await yearlyPlanFor(database, ws, TODAY);
    expect(plan.rows.find((each) => each.name === 'Life insurance')).toMatchObject({
      months: [1],
      amountMinor: 2_350_000,
      yearMinor: 2_350_000,
      original: { minor: 20_000, currency: 'SGD', noRate: false },
    });
    expect(plan.totalMinor).toBe(2_350_000);
  });

  it('no rate: its own figure, nothing counted, its money named', async () => {
    const { database, ws, bank, category } = await world();
    const cover = await category('Cover');
    await saveExpenseTemplate(database, ws, { name: 'Club', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 7_000, currency: 'MYR', dayOfMonth: 9, repeat: 'yearly', repeatMonth: 4 });
    const plan = await yearlyPlanFor(database, ws, TODAY);
    expect(plan.rows.find((each) => each.name === 'Club')).toMatchObject({ months: [4], yearMinor: 0, original: { minor: 7_000, currency: 'MYR', noRate: true } });
    expect(plan.totalMinor).toBe(0);
    expect(plan.missing.map((each) => each.currency)).toEqual(['MYR']);
  });

  it('twice a year: both months, the amount twice', async () => {
    const { database, ws, bank, category } = await world();
    const school = await category('School');
    await saveExpenseTemplate(database, ws, { name: 'Term fee', categoryAccountId: school, moneyAccountId: bank, amountMinor: 3_000_000, dayOfMonth: 12, repeat: 'months', repeatEvery: 6, repeatMonth: 1 });
    const plan = await yearlyPlanFor(database, ws, TODAY);
    expect(plan.rows.find((each) => each.name === 'Term fee')).toMatchObject({ months: [1, 7], yearMinor: 6_000_000, averaged: false });
  });

  it('every 8 months, whose months move year to year: no months, its average year (1.5 times), marked averaged', async () => {
    const { database, ws, bank, category } = await world();
    const car = await category('Car');
    await saveExpenseTemplate(database, ws, { name: 'Tyres', categoryAccountId: car, moneyAccountId: bank, amountMinor: 2_000_000, dayOfMonth: 3, repeat: 'months', repeatEvery: 8, repeatMonth: 2 });
    const plan = await yearlyPlanFor(database, ws, TODAY);
    expect(plan.rows.find((each) => each.name === 'Tyres')).toMatchObject({ months: [], every: 8, yearMinor: 3_000_000, averaged: true });
    expect(plan.totalMinor).toBe(3_000_000);
  });

  it('a yearly budget at its usual months; twice a year twice', async () => {
    const { database, ws, category } = await world();
    const service = await category('Car service');
    const gifts = await category('Gifts');
    await saveBudgetAmounts(database, ws, { categoryAccountId: service, amounts: [{ amountMinor: 1_250_000, frequency: 'months', every: 6, startsIn: '2027-06' }] }, '2026-12-01');
    await saveBudgetAmounts(database, ws, { categoryAccountId: gifts, amounts: [{ amountMinor: 1_800_000, frequency: 'months', every: 12, startsIn: '2027-12' }] }, '2026-12-01');
    const plan = await yearlyPlanFor(database, ws, TODAY);
    expect(plan.rows.find((each) => each.categoryId === service)).toMatchObject({ months: [6, 12], yearMinor: 2_500_000, nextDue: null });
    expect(plan.rows.find((each) => each.categoryId === gifts)).toMatchObject({ months: [12], yearMinor: 1_800_000 });
    expect(plan.totalMinor).toBe(4_300_000);
  });

  it('a yearly budget every 8 months (not from the form; months move year to year): no months, its average year, averaged', async () => {
    const { database, ws, category } = await world();
    const tyres = await category('Tyres');
    // The form offers every 2, 3, 4, 6 or 12 months; an amount every 8 can still arrive from elsewhere.
    await saveBudgetAmounts(database, ws, { categoryAccountId: tyres, amounts: [{ amountMinor: 2_000_000, frequency: 'months', every: 6, startsIn: '2027-06' }] }, '2026-12-01');
    await database.db.run(sql`UPDATE budget_amounts SET every_n = 8 WHERE workspace_id = ${ws.workspaceId}`);
    // The budget's own column holds its average month (2.000.000 ÷ 8), as a save would.
    await database.db.run(sql`UPDATE budgets SET amount_minor = 250000 WHERE workspace_id = ${ws.workspaceId} AND category_account_id = ${tyres}`);
    expect((await listBudgets(database, ws, '2026-12'))[0]!.amounts[0]).toMatchObject({ every: 8, startsIn: '2027-06' });
    const plan = await yearlyPlanFor(database, ws, TODAY);
    expect(plan.rows.find((each) => each.categoryId === tyres)).toMatchObject({ every: 8, months: [], yearMinor: 3_000_000, averaged: true });
  });

  it('an ended bill is off the Plan, though Spending keeps it in the year it was paid in', async () => {
    const { database, ws, bank, category } = await world();
    const cover = await category('Cover');
    // Set up in February, paid in March, deleted now.
    vi.setSystemTime(new Date('2026-02-01T12:00:00'));
    const gone = await saveExpenseTemplate(database, ws, { name: 'Old policy', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 1_100_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 3 });
    await recordBillPayments(database, ws, { paidOn: '2026-03-10', payments: [{ templateId: gone, billMonth: '2026-03', amountMinor: 1_100_000 }] });
    vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
    await deleteExpenseTemplate(database, ws, gone);
    await saveExpenseTemplate(database, ws, { name: 'Off policy', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 900_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 5, active: false });
    const plan = await yearlyPlanFor(database, ws, TODAY);
    expect(plan.rows.map((each) => each.name)).toEqual([]);
    expect(plan.totalMinor).toBe(0);
    const spending = await yearlyBudgetFor(database, ws, '2026', TODAY);
    expect(spending.rows.map((each) => each.name)).toEqual(['Old policy']);
  });

  it('a bill out late in December is January’s from the 25th: its usual month is January', async () => {
    const { database, ws, bank, category } = await world();
    await setBookMonthStart(database, ws, ws.bookId!, 25);
    const toll = await category('Toll');
    await saveExpenseTemplate(database, ws, { name: 'Road toll card', categoryAccountId: toll, moneyAccountId: bank, amountMinor: 600_000, dayOfMonth: 28, repeat: 'yearly', repeatMonth: 12 });
    const plan = await yearlyPlanFor(database, ws, TODAY);
    expect(plan.rows.find((each) => each.name === 'Road toll card')).toMatchObject({ months: [1], yearMinor: 600_000 });
    // The same in any year: the Plan never reads a date.
    vi.setSystemTime(new Date('2027-07-01T12:00:00'));
    const later = await yearlyPlanFor(database, ws, '2027-07-01');
    expect(later.rows.map((each) => [each.name, each.months, each.yearMinor])).toEqual(plan.rows.map((each) => [each.name, each.months, each.yearMinor]));
  });

  it('rows by their first usual month, a bill and a budget alike', async () => {
    const { database, ws, bank, category } = await world();
    const a = await category('A');
    const b = await category('B');
    await saveExpenseTemplate(database, ws, { name: 'May bill', categoryAccountId: a, moneyAccountId: bank, amountMinor: 100_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 5 });
    await saveBudgetAmounts(database, ws, { categoryAccountId: b, amounts: [{ amountMinor: 200_000, frequency: 'months', every: 12, startsIn: '2027-02' }] }, '2026-12-01');
    const plan = await yearlyPlanFor(database, ws, TODAY);
    expect(plan.rows.map((each) => each.months[0])).toEqual([2, 5]);
  });
});

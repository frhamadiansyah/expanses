import { incomeLines } from '@expanses/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccount, inBook, listAccounts, paydayPotFor, personalBook, postTransaction, saveBudgetAmounts, saveExpectedIncome, skipBill } from '../src/index';
import { saveExpenseTemplate } from './before-update';
import { setupDb, type TestDb } from './helpers';

/*
 * Until payday's Automatic pot (0137): the take-home less debt payments, goals and the bills due this pay period.
 * Paid on the 1st, the Friday before a weekend: 1 Nov 2026 is a Sunday, so October holds two paydays (1 and 30 Oct) and
 * November none. On 15 Nov the period is 30 Oct – 30 Nov and the last one 1–29 Oct. Invented bank, names and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const SALARY = 8_000_000;
const PAYDAY = { day: 1, weekend: 'before', today: '2026-11-15' } as const;

async function setup() {
  current = await setupDb();
  const { database, ws } = current;
  const all = await listAccounts(database, ws);
  const category = (key: string) => all.find((a) => a.systemKey === key)!.id;
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
  for (const occurredOn of ['2026-10-01', '2026-10-30']) {
    await postTransaction(database, ws, { occurredOn, description: 'Salary', lines: incomeLines({ incomeAccountId: category('income.salary'), depositAccountId: bank, amountMinor: SALARY, currency: 'IDR' }) });
  }
  const internet = await saveExpenseTemplate(database, ws, {
    name: 'Internet',
    categoryAccountId: category('utilities.internet_provider'),
    moneyAccountId: bank,
    amountMinor: 300_000,
    dayOfMonth: 10,
    startsMonth: '2026-09',
  });
  // A token every 2 weeks from 3 Nov: due 3 and 17 Nov in the period (1 Dec is the next one's).
  await saveExpenseTemplate(database, ws, {
    name: 'Electricity token',
    categoryAccountId: category('utilities.electricity'),
    moneyAccountId: bank,
    amountMinor: 200_000,
    dayOfMonth: 3,
    repeat: 'weeks',
    repeatEvery: 2,
    startsOn: '2026-11-03',
  });
  return { database, ws, internet };
}

describe('the automatic pot', () => {
  it('with no take-home typed, reads the last pay period’s income: one salary, not October’s two', async () => {
    const { database, ws } = await setup();
    const pot = await paydayPotFor(database, ws, PAYDAY);
    expect(pot.period).toEqual({ from: '2026-10-30', to: '2026-11-30' });
    expect(pot).toMatchObject({ takeHomeMinor: SALARY, takeHomeFromLastPeriod: true, debtMinor: 0, goalsMinor: 0 });
    // Internet on 10 Nov, the token on 3 and 17 Nov.
    expect(pot.bills.map((bill) => [bill.name, bill.dueOn])).toEqual([
      ['Electricity token', '2026-11-03'],
      ['Internet', '2026-11-10'],
      ['Electricity token', '2026-11-17'],
    ]);
    expect(pot.billsMinor).toBe(700_000);
    expect(pot.potMinor).toBe(SALARY - 700_000);
  });

  it('a period whose last one held no salary has no take-home to go by', async () => {
    const { database, ws } = await setup();
    // From 1 Dec the last period is 30 Oct – 30 Nov: the 30 Oct salary. From 1 Feb 2027 the last is 1 Dec – 29 Jan: none.
    expect((await paydayPotFor(database, ws, { ...PAYDAY, today: '2026-12-02' })).takeHomeMinor).toBe(SALARY);
    const later = await paydayPotFor(database, ws, { ...PAYDAY, today: '2027-02-02' });
    expect(later).toMatchObject({ takeHomeMinor: 0, takeHomeFromLastPeriod: false });
  });

  it('a typed take-home is used once a period, and the pot may come out below nothing', async () => {
    const { database, ws } = await setup();
    await saveExpectedIncome(database, ws, 500_000);
    const pot = await paydayPotFor(database, ws, PAYDAY);
    expect(pot).toMatchObject({ takeHomeMinor: 500_000, takeHomeFromLastPeriod: false, billsMinor: 700_000, potMinor: -200_000 });
  });

  it('leaves out a skipped bill', async () => {
    const { database, ws, internet } = await setup();
    await skipBill(database, ws, internet, '2026-11');
    const pot = await paydayPotFor(database, ws, PAYDAY);
    expect(pot.billsMinor).toBe(400_000);
    expect(pot.bills.map((bill) => bill.name)).toEqual(['Electricity token', 'Electricity token']);
  });
});

describe('the automatic pot with sinking funds (owner, 27 Nov 2026)', () => {
  afterEach(() => vi.useRealTimers());

  it('counts each fund\'s set-aside this month, never a funded bill whole, and knows the month a budget\'s fund pays', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-10T12:00:00'));
    current = await setupDb();
    const { database } = current;
    const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
    const all = await listAccounts(database, ws);
    const category = (key: string) => all.find((a) => a.systemKey === key)!.id;
    const savings = (await createAccount(database, ws, { name: 'Tabungan Contoh', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-01-01' })).id;
    const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 5_000_000, openedOn: '2026-01-01' })).id;
    // Car tax, 1.200.000 on 5 December, saving up from October: 600.000 in October and November.
    await saveExpenseTemplate(database, ws, { name: 'Car tax', categoryAccountId: category('utilities.internet_provider'), moneyAccountId: bank, amountMinor: 1_200_000, dayOfMonth: 5, repeat: 'yearly', repeatMonth: 12, fund: { accountId: savings } });
    // After school club, 1.500.000 every 6 months from January, its fund set up on 27 November: 750.000 in December.
    const club = (await createAccount(database, ws, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null })).id;
    await saveBudgetAmounts(database, ws, { categoryAccountId: club, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', fund: { accountId: savings } }] }, '2026-11-27');
    await saveExpectedIncome(database, ws, 8_000_000);

    vi.setSystemTime(new Date('2026-11-15T12:00:00'));
    const november = await paydayPotFor(database, ws, { day: 1, weekend: 'before', today: '2026-11-15' });
    // November: the bill's fund sets aside 600.000; the club's has not begun.
    expect(november.bills.map((bill) => [bill.name, bill.minor])).toEqual([['Car tax · reserved', 600_000]]);

    vi.setSystemTime(new Date('2026-12-03T12:00:00'));
    const december = await paydayPotFor(database, ws, { day: 1, weekend: 'before', today: '2026-12-03' });
    // Car tax is due in this period but its fund pays it: not taken off whole. The club's 750.000 is.
    expect(december.bills.map((bill) => [bill.name, bill.minor])).toEqual([['After school club · reserved', 750_000]]);
    expect(december).toMatchObject({ billsMinor: 750_000, potMinor: 8_000_000 - 750_000, fundCategoryIds: [] });

    vi.setSystemTime(new Date('2027-01-04T12:00:00'));
    const january = await paydayPotFor(database, ws, { day: 1, weekend: 'before', today: '2027-01-04' });
    // January: the club's fund pays its payment, so its spending is not the pot's.
    expect(january.fundCategoryIds).toEqual([club]);
  });

  it('a bill in a category whose budget fund pays this month is not taken off again, up to what the fund holds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-27T12:00:00'));
    current = await setupDb();
    const { database } = current;
    const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
    const savings = (await createAccount(database, ws, { name: 'Tabungan Contoh', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-01-01' })).id;
    const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 5_000_000, openedOn: '2026-01-01' })).id;
    const club = (await createAccount(database, ws, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null })).id;
    await saveBudgetAmounts(database, ws, { categoryAccountId: club, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', fund: { accountId: savings } }] }, '2026-11-27');
    // An ordinary bill of its own in the same category, 1.800.000 on 8 January: the fund holds 1.500.000 of it then.
    await saveExpenseTemplate(database, ws, { name: 'Club fee', categoryAccountId: club, moneyAccountId: bank, amountMinor: 1_800_000, dayOfMonth: 8, repeat: 'months', repeatMonth: 1, repeatEvery: 6 });
    await saveExpectedIncome(database, ws, 8_000_000);
    vi.setSystemTime(new Date('2027-01-04T12:00:00'));
    const january = await paydayPotFor(database, ws, { day: 1, weekend: 'before', today: '2027-01-04' });
    expect(january.bills.map((bill) => [bill.name, bill.minor])).toEqual([
      ['After school club · reserved', 750_000],
      ['Club fee', 300_000],
    ]);
    expect(january.billsMinor).toBe(1_050_000);
  });

  it('a funded bill due this period is taken off for what its fund does not cover: its account is short', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-10T12:00:00'));
    current = await setupDb();
    const { database } = current;
    const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
    const all = await listAccounts(database, ws);
    const savings = (await createAccount(database, ws, { name: 'Tabungan Contoh', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 700_000, openedOn: '2026-01-01' })).id;
    const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 5_000_000, openedOn: '2026-01-01' })).id;
    await saveExpenseTemplate(database, ws, { name: 'Car tax', categoryAccountId: all.find((a) => a.systemKey === 'utilities.internet_provider')!.id, moneyAccountId: bank, amountMinor: 1_200_000, dayOfMonth: 5, repeat: 'yearly', repeatMonth: 12, fund: { accountId: savings } });
    await saveExpectedIncome(database, ws, 8_000_000);
    vi.setSystemTime(new Date('2026-12-03T12:00:00'));
    const december = await paydayPotFor(database, ws, { day: 1, weekend: 'before', today: '2026-12-03' });
    // 1.200.000 saved, but the account holds 700.000: the 500.000 it is missing is still to find.
    expect(december.bills.map((bill) => [bill.name, bill.minor])).toEqual([['Car tax · not reserved', 500_000]]);
  });
});

describe('the Yearly budget (review 4 Dec 2026, finding 3)', () => {
  it('leaves out a bill of a yearly budget, as the Plan’s Fixed budget does: it is paid from yearly income', async () => {
    const { database, ws } = await setup();
    const bank = (await listAccounts(database, ws)).find((a) => a.name === 'Bank Contoh')!.id;
    const life = (await createAccount(database, ws, { name: 'Life cover', kind: 'expense', subtype: 'category', currency: null })).id;
    await saveExpenseTemplate(database, ws, { name: 'Life premium', categoryAccountId: life, moneyAccountId: bank, amountMinor: 6_000_000, dayOfMonth: 20, repeat: 'yearly', repeatMonth: 11, startsMonth: '2026-09' });
    // 5A (owner, 4 Dec 2026): a bill once a year with no sinking fund is the Yearly budget's even before a budget names it.
    const before = await paydayPotFor(database, ws, PAYDAY);
    expect(before.bills.map((bill) => bill.name)).not.toContain('Life premium');
    expect(before.billsMinor).toBe(700_000);
    // A budget a year with no sinking fund: the Yearly budget's, and its bill with it.
    await saveBudgetAmounts(database, ws, { categoryAccountId: life, amounts: [{ amountMinor: 6_000_000, frequency: 'months', every: 12, startsIn: '2026-11' }] }, '2026-11-01');
    const pot = await paydayPotFor(database, ws, PAYDAY);
    expect(pot.bills.map((bill) => bill.name)).not.toContain('Life premium');
    expect(pot.billsMinor).toBe(700_000);
  });
});

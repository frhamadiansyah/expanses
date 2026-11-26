import { incomeLines } from '@expanses/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createAccount, listAccounts, paydayPotFor, postTransaction, saveExpectedIncome, saveExpenseTemplate, skipBill } from '../src/index';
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

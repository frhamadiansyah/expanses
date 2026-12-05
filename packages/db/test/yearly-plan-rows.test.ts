import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccount, inBook, personalBook, planBillsMonthly, saveExpenseTemplate, setBookMonthStart, upsertRate, yearlyBudgetFor } from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * The Yearly Plan's rows (owner, 5 Dec 2026): a yearly bill due in none of the year's months says when it is next due
 * and adds nothing; a bill in another money keeps its own figure beside the converted one, or alone with no rate.
 * Invented names and figures.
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
  const cover = (await createAccount(database, ws, { name: 'Cover', kind: 'expense', subtype: 'category', currency: null })).id;
  return { database, ws, bank, cover };
}

describe('Yearly Plan rows', () => {
  it('a bill out late in December, so next year’s January from the 25th, says next and adds nothing to the year', async () => {
    const { database, ws, bank, cover } = await world();
    await setBookMonthStart(database, ws, ws.bookId!, 25);
    await saveExpenseTemplate(database, ws, { name: 'Road toll card', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 600_000, dayOfMonth: 28, repeat: 'yearly', repeatMonth: 12 });
    const read = await yearlyBudgetFor(database, ws, '2027', '2026-12-05');
    const row = read.rows.find((each) => each.name === 'Road toll card')!;
    // Out 28 December 2027 is 2028's January from the 25th; 28 December 2026 was 2027's January.
    expect(row.dueMonths).toEqual(['2027-01']);
    const later = await yearlyBudgetFor(database, ws, '2026', '2026-12-05');
    // In 2026 it is due in none of the months (its first, out 28 December 2026, is 2027's January): next, and nothing added.
    expect(later.rows.find((each) => each.name === 'Road toll card')).toMatchObject({ yearMinor: 0, dueMonths: [], nextDue: '2027-01' });
    expect(later.totalMinor).toBe(0);
  });

  it('a bill first due next year reads its next month, 0 in the year', async () => {
    const { database, ws, bank, cover } = await world();
    // Saved on 5 Dec 2026, every 2 years from March: first owed March 2027.
    await saveExpenseTemplate(database, ws, { name: 'Licence', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 900_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 3 });
    const read = await yearlyBudgetFor(database, ws, '2026', '2026-12-05');
    const row = read.rows.find((each) => each.name === 'Licence')!;
    expect(row).toMatchObject({ dueMonths: [], yearMinor: 0, nextDue: '2027-03' });
    expect(read.totalMinor).toBe(0);
  });

  it('a bill in another money: its own figure beside the converted one; with no rate, its own alone and nothing counted', async () => {
    const { database, ws, bank, cover } = await world();
    await upsertRate(database, { fromCurrency: 'SGD', toCurrency: 'IDR', onDate: '2026-12-01', rate: 11_750, source: 'manual', sourceDate: '2026-12-01' });
    await saveExpenseTemplate(database, ws, { name: 'Life insurance', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 20_000, currency: 'SGD', dayOfMonth: 10, repeat: 'yearly', repeatMonth: 8 });
    await saveExpenseTemplate(database, ws, { name: 'Club', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 5_000, currency: 'MYR', dayOfMonth: 10, repeat: 'yearly', repeatMonth: 8 });
    const read = await yearlyBudgetFor(database, ws, '2027', '2026-12-05');
    const life = read.rows.find((each) => each.name === 'Life insurance')!;
    expect(life).toMatchObject({ amountMinor: 2_350_000, yearMinor: 2_350_000, original: { minor: 20_000, currency: 'SGD', noRate: false } });
    const club = read.rows.find((each) => each.name === 'Club')!;
    expect(club).toMatchObject({ yearMinor: 0, original: { minor: 5_000, currency: 'MYR', noRate: true } });
    expect(read.totalMinor).toBe(2_350_000);
  });

  it('the Monthly Plan lists a bill no rate reaches apart, never in its sum', async () => {
    const { database, ws, bank, cover } = await world();
    await saveExpenseTemplate(database, ws, { name: 'Club', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 5_000, currency: 'MYR', dayOfMonth: 10 });
    await saveExpenseTemplate(database, ws, { name: 'Phone', categoryAccountId: cover, moneyAccountId: bank, amountMinor: 120_000, dayOfMonth: 10 });
    const read = await planBillsMonthly(database, ws, { today: '2026-12-05' });
    expect(read.bills.map((bill) => bill.name)).toEqual(['Phone']);
    expect(read.noRate.map((bill) => [bill.name, bill.setting.amountMinor, bill.setting.currency])).toEqual([['Club', 5_000, 'MYR']]);
    expect(read.minor).toBe(120_000);
  });
});

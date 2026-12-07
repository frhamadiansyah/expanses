import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AccountRow,
  createAccount,
  type Database,
  essentialSplitIn,
  postTransaction,
  recordTrade,
  saveAssetProfile,
  saveCategoryNeed,
  saveEarmark,
  saveGoal,
  savedAndInvestedIn,
  type WorkspaceContext,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * Broker cash counts like a savings account (owner, 7 Dec 2026, mockup 2026-12-07-shares-earlier-money.html, option 1):
 * money moved into the RDN is put away the month it moves, money taken back out to an everyday account comes off that
 * month (never below nought), and a buy paid from the RDN counts nothing — the money already counted when it moved.
 *
 * Invented example: take-home 20.000.000 a month, Essential 10.000.000, Lifestyle 4.000.000. 3.000.000 moved to the RDN in
 * each of December and January; in February 9.000.000 of shares bought from it (3.000.000 of it held there from before).
 */

let current: TestDb | undefined;
let database: Database;
let ws: WorkspaceContext;
let bank: AccountRow;
let rdn: AccountRow;
let pot: AccountRow;
let shares: AccountRow;
let salary: AccountRow;
let rent: AccountRow;
let cafe: AccountRow;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-03-28T09:00:00'));
  current = await setupDb();
  ({ database, ws } = current);
  bank = await createAccount(database, ws, { name: 'Bank Delapan', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-11-01' });
  rdn = await createAccount(database, ws, { name: 'Sekuritas Sembilan', kind: 'asset', subtype: 'fund', currency: 'IDR', openingBalanceMinor: 3_000_000, openedOn: '2026-11-01' });
  pot = await createAccount(database, ws, { name: 'Tabungan Sepuluh', kind: 'asset', subtype: 'savings', currency: 'IDR' });
  shares = await createAccount(database, ws, { name: 'Saham Sebelas', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: shares.id, assetKind: 'bond' });
  salary = await createAccount(database, ws, { name: 'Pay', kind: 'income', subtype: 'category', currency: null });
  rent = await createAccount(database, ws, { name: 'Rent', kind: 'expense', subtype: 'category', currency: null });
  cafe = await createAccount(database, ws, { name: 'Cafe', kind: 'expense', subtype: 'category', currency: null });
  await saveCategoryNeed(database, ws, rent.id, 'essential');
  await saveCategoryNeed(database, ws, cafe.id, 'lifestyle');
  for (const month of ['2026-12', '2027-01', '2027-02', '2027-03']) {
    await post(`${month}-01`, salary.id, -20_000_000);
    await post(`${month}-03`, rent.id, 10_000_000);
    await post(`${month}-04`, cafe.id, 4_000_000);
  }
});
afterEach(() => {
  vi.useRealTimers();
  current?.executor.close();
  current = undefined;
});

function post(occurredOn: string, category: string, amountMinor: number) {
  return postTransaction(database, ws, {
    occurredOn,
    description: 'Invented',
    lines: [
      { accountId: category, amountMinor, currency: 'IDR' },
      { accountId: bank.id, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
}
const move = (occurredOn: string, from: string, to: string, amountMinor: number) =>
  postTransaction(database, ws, {
    occurredOn,
    description: 'Move',
    lines: [
      { accountId: to, amountMinor, currency: 'IDR' },
      { accountId: from, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
const trade = (kind: 'buy' | 'sell', occurredOn: string, grossMinor: number, cashAccountId: string) =>
  recordTrade(database, ws, { accountId: shares.id, kind, occurredOn, unitsMicro: grossMinor, grossMinor, feeMinor: 0, taxMinor: 0, cashAccountId });
const month = (m: string) => [`${m}-01`, `${m}-${m.endsWith('-02') ? '28' : '31'}`] as const;
const saved = (m: string) => savedAndInvestedIn(database, ws, { from: month(m)[0], to: month(m)[1] }, { today: '2027-03-28' });
const split = async (m: string) => {
  const read = (await essentialSplitIn(database, ws, ...month(m), { excludeEvents: true, eventsApart: true })).split;
  return { essential: read.essentialMinor, lifestyle: read.lifestyleMinor, debtsSavings: read.debtsSavingsMinor, notSpent: read.notSpentMinor };
};

describe('the mockup: 3.000.000 to the RDN in December and January, 9.000.000 of shares bought from it in February', () => {
  beforeEach(async () => {
    await move('2026-12-10', bank.id, rdn.id, 3_000_000);
    await move('2027-01-10', bank.id, rdn.id, 3_000_000);
    await trade('buy', '2027-02-12', 9_000_000, rdn.id);
  });

  it('a month money moves to the RDN: the 3.000.000 is Debts & savings that month', async () => {
    expect(await split('2026-12')).toEqual({ essential: 10_000_000, lifestyle: 4_000_000, debtsSavings: 3_000_000, notSpent: 3_000_000 });
    expect(await split('2027-01')).toEqual({ essential: 10_000_000, lifestyle: 4_000_000, debtsSavings: 3_000_000, notSpent: 3_000_000 });
    expect((await saved('2026-12')).savingsParts.intoSavingsMinor).toBe(3_000_000);
  });

  it('the month shares are bought from it: the buy counts nothing, already counted when it moved', async () => {
    expect(await split('2027-02')).toEqual({ essential: 10_000_000, lifestyle: 4_000_000, debtsSavings: 0, notSpent: 6_000_000 });
    expect(await saved('2027-02')).toMatchObject({ savingsMinor: 0, investmentsMinor: 0, investmentParts: { boughtMinor: 0, soldMinor: 0 } });
  });
});

describe('broker cash, every other way money moves', () => {
  it('taken back out to the bank with nothing moved in: 0 put away that month, never below nought', async () => {
    await move('2027-03-10', rdn.id, bank.id, 2_000_000);
    expect(await saved('2027-03')).toMatchObject({ savingsMinor: 0, savingsParts: { intoSavingsMinor: -2_000_000 } });
    expect(await split('2027-03')).toEqual({ essential: 10_000_000, lifestyle: 4_000_000, debtsSavings: 0, notSpent: 6_000_000 });
  });

  it('taken back out in a month more was moved in: only the net is put away', async () => {
    await move('2027-03-08', bank.id, rdn.id, 5_000_000);
    await move('2027-03-20', rdn.id, bank.id, 1_500_000);
    expect((await saved('2027-03')).savingsMinor).toBe(3_500_000);
  });

  it('a buy paid straight from the bank still counts as Investments the month bought', async () => {
    await trade('buy', '2027-03-12', 2_500_000, bank.id);
    expect(await saved('2027-03')).toMatchObject({ savingsMinor: 0, investmentsMinor: 2_500_000 });
  });

  it('a sale whose money stays in the RDN counts nothing: neither sold nor new Savings', async () => {
    await trade('buy', '2027-02-12', 2_000_000, bank.id);
    await trade('sell', '2027-03-15', 2_000_000, rdn.id);
    expect(await saved('2027-03')).toMatchObject({ savingsMinor: 0, investmentsMinor: 0, investmentParts: { boughtMinor: 0, soldMinor: 0 } });
  });

  it('a move between a savings account and the RDN counts nothing', async () => {
    await move('2027-03-05', bank.id, pot.id, 4_000_000);
    await move('2027-03-09', pot.id, rdn.id, 4_000_000);
    expect((await saved('2027-03')).savingsMinor).toBe(4_000_000);
  });

  it('a goal reserve on the RDN is counted with the move that brought the money there, not again', async () => {
    await move('2027-03-06', bank.id, rdn.id, 2_000_000);
    const goalId = await saveGoal(database, ws, { name: 'House deposit', kind: 'home', growthBps: 0, returnBps: 0, stages: [{ name: 'House deposit', targetMinor: 50_000_000, targetMonths: null, dueOn: '2029-12-31' }] });
    vi.setSystemTime(new Date('2027-03-07T09:00:00'));
    await saveEarmark(database, ws, { goalId, accountId: rdn.id, amountMinor: 2_000_000 });
    const read = await saved('2027-03');
    expect(read.savingsParts.goalReservesMinor).toBe(0);
    expect(read.savingsMinor).toBe(2_000_000);
  });
});

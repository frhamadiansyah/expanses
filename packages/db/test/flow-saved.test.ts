import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AccountRow,
  categoryIdsByKey,
  categoryTotalsIn,
  createAccount,
  type Database,
  inBook,
  listBudgets,
  personalBook,
  postTransaction,
  recordTaggedTransfer,
  recordTrade,
  saveAssetProfile,
  saveBudgetAmounts,
  saveEarmark,
  saveGoal,
  savedAndInvestedIn,
  type WorkspaceContext,
} from '../src/index';
import { setupDb } from './helpers';

/*
 * Savings and Investments for Cashflow › Overview's money flow (owner 28 Nov 2026, mockup c). Every name and figure is
 * invented.
 */

const IN_MONTH = '2026-09-09';
const SEPTEMBER = { from: '2026-09-01', to: '2026-09-30' };

let database: Database;
let ws: WorkspaceContext;
let bca: AccountRow;
let tagihan: AccountRow;
let deposito: AccountRow;
let bond: AccountRow;
let categories: Record<string, string>;

// A set-aside is stamped by the clock: pin it inside the month read.
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${IN_MONTH}T09:00:00Z`));
  ({ database, ws } = await setupDb());
  bca = await createAccount(database, ws, { name: 'Bank Satu everyday', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 40_000_000, openedOn: '2026-09-01' });
  tagihan = await createAccount(database, ws, { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 5_000_000, openedOn: '2026-09-01' });
  deposito = await createAccount(database, ws, { name: 'Deposito Dua', kind: 'asset', subtype: 'savings', currency: 'IDR' });
  bond = await createAccount(database, ws, { name: 'Retail bond R7', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
  categories = await categoryIdsByKey(database, ws);
});
afterEach(() => vi.useRealTimers());

const transfer = (occurredOn: string, from: string, to: string, amountMinor: number) =>
  postTransaction(database, ws, {
    occurredOn,
    description: 'Transfer',
    lines: [
      { accountId: to, amountMinor, currency: 'IDR' },
      { accountId: from, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
const spend = (occurredOn: string, category: string, from: string, amountMinor: number) =>
  postTransaction(database, ws, {
    occurredOn,
    description: 'Bill',
    lines: [
      { accountId: category, amountMinor, currency: 'IDR' },
      { accountId: from, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
const buyBond = (occurredOn: string, grossMinor: number, cashAccountId: string, extra: { feeMinor?: number; taxMinor?: number; goalId?: string } = {}) =>
  recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn, unitsMicro: grossMinor, grossMinor, feeMinor: extra.feeMinor ?? 0, taxMinor: extra.taxMinor ?? 0, cashAccountId, ...(extra.goalId ? { goalId: extra.goalId } : {}) });
const emergencyGoal = () =>
  saveGoal(database, ws, { name: 'Emergency fund', kind: 'emergency', growthBps: 0, returnBps: 200, stages: [{ name: 'Emergency fund', targetMinor: 60_000_000, targetMonths: null, dueOn: '2027-09-30' }] });
const read = () => savedAndInvestedIn(database, ws, SEPTEMBER, { today: '2026-09-30' });

describe('Savings: money into savings accounts, net', () => {
  it('nets a bill paid from the savings account the same month (owner case): 3.000.000 in, 2.000.000 out → 1.000.000', async () => {
    const electricity = categories['utilities.electricity'] ?? Object.values(categories)[0]!;
    await transfer('2026-09-02', bca.id, tagihan.id, 3_000_000);
    await spend('2026-09-20', electricity, tagihan.id, 2_000_000);
    const result = await read();
    expect(result).toMatchObject({ savingsMinor: 1_000_000, investmentsMinor: 0, savingsParts: { intoSavingsMinor: 1_000_000, goalReservesMinor: 0 } });
    // The bill stays in its category: Savings never takes it out of spending.
    const totals = await categoryTotalsIn(database, ws, 'expense', SEPTEMBER.from, SEPTEMBER.to);
    expect(totals.rows.find((row) => row.accountId === electricity)?.amountBaseMinor).toBe(2_000_000);
  });

  it('leaves opening balances out, and a move between two savings accounts counts nothing', async () => {
    await transfer('2026-09-03', tagihan.id, deposito.id, 4_000_000);
    expect((await read()).savingsMinor).toBe(0);
  });

  it('is never below nought: more taken out of savings than put in', async () => {
    await transfer('2026-09-02', bca.id, tagihan.id, 1_000_000);
    await transfer('2026-09-12', tagihan.id, bca.id, 3_000_000);
    const result = await read();
    expect(result.savingsParts.intoSavingsMinor).toBe(-2_000_000);
    expect(result.savingsMinor).toBe(0);
  });

  it('reads only the period: a move the month before is not this month\'s', async () => {
    await transfer('2026-08-28', bca.id, tagihan.id, 2_500_000);
    expect((await read()).savingsMinor).toBe(0);
  });
});

describe('Savings: reserved for goals', () => {
  it('counts money set aside on an everyday account', async () => {
    const goalId = await emergencyGoal();
    await saveEarmark(database, ws, { goalId, accountId: bca.id, amountMinor: 2_000_000 });
    expect(await read()).toMatchObject({ savingsMinor: 2_000_000, savingsParts: { goalReservesMinor: 2_000_000 } });
  });

  it('does not count money set aside inside a savings account (it was counted when it moved there)', async () => {
    const goalId = await emergencyGoal();
    await transfer('2026-09-02', bca.id, tagihan.id, 2_000_000);
    await saveEarmark(database, ws, { goalId, accountId: tagihan.id, amountMinor: 2_000_000 });
    expect((await read()).savingsMinor).toBe(2_000_000);
  });

  it('counts money reserved and then moved into a savings account once', async () => {
    const goalId = await emergencyGoal();
    await saveEarmark(database, ws, { goalId, accountId: bca.id, amountMinor: 2_000_000 });
    await recordTaggedTransfer(database, ws, { occurredOn: '2026-09-15', description: 'Into the pot', fromAccountId: bca.id, toAccountId: tagihan.id, amountMinor: 2_000_000, goalId });
    expect((await read()).savingsMinor).toBe(2_000_000);
  });
});

describe('Investments: things bought', () => {
  it('counts a bond bought from the bank with its fee and tax, goal or no goal, and not as Savings', async () => {
    const goalId = await emergencyGoal();
    await buyBond('2026-09-10', 5_000_000, bca.id, { feeMinor: 25_000, taxMinor: 5_000 });
    await buyBond('2026-09-11', 1_000_000, bca.id, { goalId });
    expect(await read()).toMatchObject({ investmentsMinor: 6_030_000, savingsMinor: 0 });
  });

  it('counts a buy from reserved money as Investments only', async () => {
    const goalId = await emergencyGoal();
    await saveEarmark(database, ws, { goalId, accountId: bca.id, amountMinor: 3_000_000 });
    await buyBond('2026-09-12', 3_000_000, bca.id, { goalId });
    expect(await read()).toMatchObject({ investmentsMinor: 3_000_000, savingsMinor: 0 });
  });

  it('a buy paid from a savings account moves money out of Savings into Investments', async () => {
    await transfer('2026-09-02', bca.id, tagihan.id, 4_000_000);
    await buyBond('2026-09-12', 4_000_000, tagihan.id);
    expect(await read()).toMatchObject({ investmentsMinor: 4_000_000, savingsMinor: 0 });
  });

  const sellBond = (occurredOn: string, unitsMicro: number, grossMinor: number, cashAccountId: string) =>
    recordTrade(database, ws, { accountId: bond.id, kind: 'sell', occurredOn, unitsMicro, grossMinor, feeMinor: 0, taxMinor: 0, cashAccountId });

  it('takes off what a sale brought back to cash, its gain included: bought 5.000.000, sold for 5.600.000, bought 6.000.000 → 5.400.000', async () => {
    await buyBond('2026-09-03', 5_000_000, bca.id);
    await sellBond('2026-09-14', 5_000_000, 5_600_000, bca.id);
    await buyBond('2026-09-20', 6_000_000, bca.id);
    expect(await read()).toMatchObject({ investmentsMinor: 5_400_000, investmentParts: { boughtMinor: 11_000_000, soldMinor: 5_600_000 } });
  });

  it('is never below nought: sold more than bought', async () => {
    await buyBond('2026-08-03', 5_000_000, bca.id);
    await sellBond('2026-09-14', 5_000_000, 5_200_000, bca.id);
    expect((await read()).investmentsMinor).toBe(0);
  });

  it('a sale landing in a savings account is Savings there', async () => {
    await buyBond('2026-09-05', 2_000_000, bca.id);
    await sellBond('2026-09-25', 1_000_000, 1_000_000, tagihan.id);
    expect(await read()).toMatchObject({ investmentsMinor: 1_000_000, savingsMinor: 1_000_000 });
  });
});

describe('Savings: a budget\'s sinking fund on an everyday account', () => {
  it('counts the month\'s mark, and a mark paid out the same month cancels', async () => {
    vi.setSystemTime(new Date('2026-11-27T09:00:00Z'));
    const book = inBook(ws, (await personalBook(database, ws)).id);
    const club = await createAccount(database, book, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null });
    await saveBudgetAmounts(database, book, { categoryAccountId: club.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', fund: { accountId: bca.id } }] }, '2026-11-27');
    const december = await savedAndInvestedIn(database, book, { from: '2026-12-01', to: '2026-12-31' }, { today: '2026-12-31' });
    expect(december.savingsParts.fundReservesMinor).toBe(750_000);
    expect(december.savingsMinor).toBe(750_000);
    // January: marked 750.000 and paid 1.500.000 from it: the reserve went down by 750.000.
    await postTransaction(database, book, { occurredOn: '2027-01-08', description: 'After school club', lines: [{ accountId: club.id, amountMinor: 1_500_000, currency: 'IDR' }, { accountId: bca.id, amountMinor: -1_500_000, currency: 'IDR' }] });
    expect((await listBudgets(database, book, '2027-01')).find((row) => row.categoryAccountId === club.id)).toMatchObject({ setAsideMinor: 750_000, fundPaidMinor: 1_500_000 });
    const january = await savedAndInvestedIn(database, book, { from: '2027-01-01', to: '2027-01-31' }, { today: '2027-01-31' });
    expect(january.savingsParts.fundReservesMinor).toBe(-750_000);
    expect(january.savingsMinor).toBe(0);
  });

  it('leaves out a fund kept in a savings account: the money moved there is the saving', async () => {
    vi.setSystemTime(new Date('2026-11-27T09:00:00Z'));
    const book = inBook(ws, (await personalBook(database, ws)).id);
    const club = await createAccount(database, book, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null });
    await saveBudgetAmounts(database, book, { categoryAccountId: club.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', fund: { accountId: tagihan.id } }] }, '2026-11-27');
    const december = await savedAndInvestedIn(database, book, { from: '2026-12-01', to: '2026-12-31' }, { today: '2026-12-31' });
    expect(december.savingsParts.fundReservesMinor).toBe(0);
  });
});

describe('Investments: each trade in its own period, whatever paid it', () => {
  it('counts a March buy paid "Not recorded" in March, typed in whenever; September does not see it', async () => {
    // Not recorded: no paying account, against Opening Balances — still a buy on its own day.
    await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-03-14', unitsMicro: 4_000_000, grossMinor: 4_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: null });
    const march = await savedAndInvestedIn(database, ws, { from: '2026-03-01', to: '2026-03-31' }, { today: '2026-09-30' });
    expect(march).toMatchObject({ investmentsMinor: 4_000_000, savingsMinor: 0 });
    expect((await read()).investmentsMinor).toBe(0);
  });

  it('counts a buy dated before the paying account\'s records start in its own month', async () => {
    // Bank Satu is recorded from 1 September; a buy from it dated in August is August's.
    await buyBond('2026-08-20', 3_000_000, bca.id);
    const august = await savedAndInvestedIn(database, ws, { from: '2026-08-01', to: '2026-08-31' }, { today: '2026-09-30' });
    expect(august.investmentsMinor).toBe(3_000_000);
  });

  it('counts a buy on a card on its own day: the card owes it', async () => {
    const card = await createAccount(database, ws, { name: 'Kartu Empat', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
    await buyBond('2026-09-18', 2_500_000, card.id);
    expect((await read()).investmentsMinor).toBe(2_500_000);
  });
});

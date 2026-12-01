import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  type AccountRow,
  adoptBillFundsOnOpen,
  categoryIdsByKey,
  categoryTotalsIn,
  createAccount,
  type Database,
  inBook,
  listBudgets,
  listSinkingFunds,
  personalBook,
  recordBillPayments,
  postTransaction,
  recordTaggedTransfer,
  recordTrade,
  saveAssetProfile,
  saveBudgetAmounts,
  saveEarmark,
  saveExpenseTemplate,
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

  it('a sale landing in a savings account stayed put away: neither sold nor new Savings (owner review, 1 Dec 2026)', async () => {
    await buyBond('2026-09-05', 2_000_000, bca.id);
    await sellBond('2026-09-25', 1_000_000, 1_000_000, tagihan.id);
    expect(await read()).toMatchObject({ investmentsMinor: 2_000_000, savingsMinor: 0, investmentParts: { boughtMinor: 2_000_000, soldMinor: 0 } });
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

describe('Savings: a bill\'s own sinking fund (0101)', () => {
  /** School fee: 4.500.000 every April, its fund set up on 10 October — 750.000 a month over six months. */
  const schoolFee = async (fundAccountId: string, scope: WorkspaceContext = ws) => {
    vi.setSystemTime(new Date('2026-10-10T12:00:00'));
    const fee = await createAccount(database, scope, { name: 'School fee', kind: 'expense', subtype: 'category', currency: null });
    const billId = await saveExpenseTemplate(database, scope, { name: 'School fee', categoryAccountId: fee.id, moneyAccountId: bca.id, amountMinor: 4_500_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 4, fund: { accountId: fundAccountId } });
    return { billId, fee };
  };
  const month = (scope: WorkspaceContext, from: string, to: string, today = to) => savedAndInvestedIn(database, scope, { from, to }, { today });

  it('mockup case 3: a bill\'s fund on an everyday account reserving 750.000 is Savings 750.000', async () => {
    await schoolFee(bca.id);
    const october = await month(ws, '2026-10-01', '2026-10-31');
    expect(october.savingsParts.billFundReservesMinor).toBe(750_000);
    expect(october.savingsMinor).toBe(750_000);
    // Nothing before it began, and November its own 750.000.
    expect((await month(ws, '2026-09-01', '2026-09-30', '2026-11-30')).savingsParts.billFundReservesMinor).toBe(0);
    expect((await month(ws, '2026-11-01', '2026-11-30')).savingsParts.billFundReservesMinor).toBe(750_000);
  });

  it('leaves out a bill\'s fund kept in a savings account: the money moved there is the saving', async () => {
    await schoolFee(tagihan.id);
    expect((await month(ws, '2026-10-01', '2026-10-31')).savingsParts.billFundReservesMinor).toBe(0);
  });

  it('paid: the payment gives back what the fund held, on its own day, and the months before keep their reserve', async () => {
    const { billId, fee } = await schoolFee(bca.id);
    vi.setSystemTime(new Date('2026-11-20T12:00:00'));
    await recordBillPayments(database, ws, { paidOn: '2026-11-20', payments: [{ templateId: billId, billMonth: '2027-04', amountMinor: 4_500_000 }] });
    // Let go, but put aside rather than deleted, so October can still be read.
    expect(await listSinkingFunds(database.db, ws)).toEqual([]);
    expect(await database.db.values(sql`SELECT archived_reason, archived_bill_id FROM sinking_funds`)).toEqual([['paid', billId]]);
    expect((await month(ws, '2026-10-01', '2026-10-31', '2026-11-30')).savingsParts.billFundReservesMinor).toBe(750_000);
    // November: its 750.000, then the 1.500.000 held given back by the payment; the fee is spending in its category.
    const november = await month(ws, '2026-11-01', '2026-11-30');
    expect(november.savingsParts.billFundReservesMinor).toBe(-750_000);
    const totals = await categoryTotalsIn(database, ws, 'expense', '2026-11-01', '2026-11-30');
    expect(totals.rows.find((row) => row.accountId === fee.id)?.amountBaseMinor).toBe(4_500_000);
    // Over both months it nets to nought: reserved, then paid out.
    expect((await month(ws, '2026-10-01', '2026-11-30')).savingsParts.billFundReservesMinor).toBe(0);
    // December reserves nothing more.
    expect((await month(ws, '2026-12-01', '2026-12-31')).savingsParts.billFundReservesMinor).toBe(0);
  });

  it('taken over by a budget: counted once — the bill\'s fund up to the takeover, the budget\'s fund after', async () => {
    const book = inBook(ws, (await personalBook(database, ws)).id);
    vi.setSystemTime(new Date('2026-11-27T12:00:00'));
    const club = await createAccount(database, book, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null });
    const billId = await saveExpenseTemplate(database, book, { name: 'After school club', categoryAccountId: club.id, moneyAccountId: bca.id, amountMinor: 1_500_000, dayOfMonth: 8, repeat: 'months', repeatMonth: 1, repeatEvery: 6, fund: { accountId: bca.id } });
    expect((await month(book, '2026-11-01', '2026-11-30')).savingsParts).toMatchObject({ billFundReservesMinor: 750_000, fundReservesMinor: 0 });
    await saveBudgetAmounts(database, book, { categoryAccountId: club.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', copiedFromTemplateId: billId }] }, '2026-11-27');
    expect(await adoptBillFundsOnOpen(database, book, '2026-11-27')).toBe(1);
    expect(await database.db.values(sql`SELECT archived_reason FROM sinking_funds`)).toEqual([['adopted']]);
    // November: the bill's 750.000 (the budget's fund marks nothing in the month it was set up in). December: the
    // budget's 375.000 only — the bill's fund stopped at the takeover and gave nothing back: the budget carries it.
    expect((await month(book, '2026-11-01', '2026-11-30')).savingsParts).toMatchObject({ billFundReservesMinor: 750_000, fundReservesMinor: 0 });
    expect((await month(book, '2026-12-01', '2026-12-31')).savingsParts).toMatchObject({ billFundReservesMinor: 0, fundReservesMinor: 375_000 });
  });
});

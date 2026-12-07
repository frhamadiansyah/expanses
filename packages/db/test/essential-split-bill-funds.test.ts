import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AccountRow,
  budgetSheetFor,
  createAccount,
  type Database,
  essentialSplitIn,
  inBook,
  listSinkingFunds,
  markSetAsideHeld,
  monthBillItems,
  personalBook,
  postTransaction,
  recordBillPayments,
  saveBudgetAmounts,
  saveCategoryNeed,
  saveExpenseTemplate as saveTicked,
  savedAndInvestedIn,
  setBookMonthStart,
  type WorkspaceContext,
} from '../src/index';
import { saveExpenseTemplate } from './before-update';
import { setupDb, type TestDb } from './helpers';

/*
 * A bill's own sinking fund in Essential · Lifestyle · Debts & savings (owner, 7 Dec 2026, mockup
 * 2026-12-07-bill-fund-split.html): it counts exactly as a budget's sinking fund does. Each month's set-aside is spending in
 * the bill's category (so its mark), not put away; money moved into the savings account the fund is kept in is not put away
 * again; the month the fund pays the bill counts only what the fund did not hold.
 *
 * Invented example: take-home 20.000.000 a month. A yearly School fees bill (12.000.000, out on the 20th of January) saves
 * up 1.000.000 a month from January 2026 and is paid from its fund in January 2027. Each month: Pasar 9.000.000
 * (Essential), Cafe 4.000.000 (Lifestyle), 2.000.000 moved into a savings pot with no fund (Debts & savings).
 */

let current: TestDb | undefined;
let database: Database;
let ws: WorkspaceContext;
let bank: AccountRow;
let pot: AccountRow;
let tagihan: AccountRow;
let salary: AccountRow;
let fees: AccountRow;
let insurance: AccountRow;
let club: AccountRow;

const NOVEMBER = ['2026-11-01', '2026-11-30'] as const;
const JANUARY = ['2027-01-01', '2027-01-31'] as const;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // The funds are set up on 25 January 2026, after that month's bill went out: their next one is January 2027.
  vi.setSystemTime(new Date('2026-01-25T09:00:00'));
  current = await setupDb();
  database = current.database;
  ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  bank = await createAccount(database, ws, { name: 'Bank Lima', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' });
  pot = await createAccount(database, ws, { name: 'Tabungan Enam', kind: 'asset', subtype: 'savings', currency: 'IDR' });
  tagihan = await createAccount(database, ws, { name: 'Tabungan Tujuh', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 12_000_000, openedOn: '2026-01-01' });
  salary = await createAccount(database, ws, { name: 'Pay', kind: 'income', subtype: 'category', currency: null });
  const pasar = await createAccount(database, ws, { name: 'Pasar', kind: 'expense', subtype: 'category', currency: null });
  const cafe = await createAccount(database, ws, { name: 'Cafe', kind: 'expense', subtype: 'category', currency: null });
  fees = await createAccount(database, ws, { name: 'School fees', kind: 'expense', subtype: 'category', currency: null });
  insurance = await createAccount(database, ws, { name: 'Protection', kind: 'expense', subtype: 'category', currency: null });
  club = await createAccount(database, ws, { name: 'Swim club', kind: 'expense', subtype: 'category', currency: null });
  await saveCategoryNeed(database, ws, pasar.id, 'essential');
  await saveCategoryNeed(database, ws, fees.id, 'essential');
  await saveCategoryNeed(database, ws, club.id, 'essential');
  await saveCategoryNeed(database, ws, cafe.id, 'lifestyle');
  await saveCategoryNeed(database, ws, insurance.id, 'debts_savings');
  for (const month of ['2026-11', '2027-01']) {
    await post(`${month}-01`, salary.id, -20_000_000);
    await post(`${month}-05`, pasar.id, 9_000_000);
    await post(`${month}-06`, cafe.id, 4_000_000);
    await move(`${month}-07`, bank.id, pot.id, 2_000_000);
  }
});
afterEach(() => {
  vi.useRealTimers();
  current?.executor.close();
  current = undefined;
});

function post(occurredOn: string, category: string, amountMinor: number, from: string = bank.id) {
  return postTransaction(database, ws, {
    occurredOn,
    description: 'Invented',
    lines: [
      { accountId: category, amountMinor, currency: 'IDR' },
      { accountId: from, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
}
function move(occurredOn: string, from: string, to: string, amountMinor: number) {
  return postTransaction(database, ws, {
    occurredOn,
    description: 'Move',
    // Filed in the workspace read, so it counts there when the workspace is shared too.
    fileTransfer: true,
    lines: [
      { accountId: to, amountMinor, currency: 'IDR' },
      { accountId: from, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
}

/** School fees, 12.000.000 a year out on 20 January, saving up in its own fund kept in `fundAccount`: 1.000.000 a month. */
const schoolFees = (fundAccount: string, category: string = fees.id, name = 'School fees') =>
  saveExpenseTemplate(database, ws, { name, categoryAccountId: category, moneyAccountId: bank.id, amountMinor: 12_000_000, dayOfMonth: 20, repeat: 'yearly', repeatMonth: 1, fund: { accountId: fundAccount } });

/** Pays January 2027's round from the fund's account, on the day it goes out. */
async function payInJanuary(billId: string, from: string) {
  vi.setSystemTime(new Date('2027-01-20T09:00:00'));
  await recordBillPayments(database, ws, { paidOn: '2027-01-20', payments: [{ templateId: billId, billMonth: '2027-01', amountMinor: 12_000_000, moneyAccountId: from }] });
  vi.setSystemTime(new Date('2027-01-28T09:00:00'));
}

/** Cashflow's own month (not-monthly bills left out) and the Budget box's (kept in): both read the same month. */
const cashflow = async (range: readonly [string, string]) => (await essentialSplitIn(database, ws, ...range, { excludeEvents: true, leaveOutNotMonthly: true, eventsApart: true })).split;
const budgetBox = async (range: readonly [string, string]) => (await essentialSplitIn(database, ws, ...range, { excludeEvents: true, eventsApart: true })).split;
const parts = (split: Awaited<ReturnType<typeof cashflow>>) => ({
  essential: split.essentialMinor,
  lifestyle: split.lifestyleMinor,
  debtsSavings: split.debtsSavingsMinor,
  notSpent: split.notSpentMinor,
});
/** The mockup's Proposed column, every month: Essential 50% · 10.000.000, Lifestyle 20%, Debts & savings 10%, Not spent 20%. */
const PROPOSED = { essential: 10_000_000, lifestyle: 4_000_000, debtsSavings: 2_000_000, notSpent: 4_000_000 };

describe("a bill's sinking fund on an everyday account", () => {
  it('a usual month: the 1.000.000 set aside is School fees, so Essential — not Debts & savings', async () => {
    await schoolFees(bank.id);
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    expect(parts(await cashflow(NOVEMBER))).toEqual(PROPOSED);
    expect(parts(await budgetBox(NOVEMBER))).toEqual(PROPOSED);
    const read = await essentialSplitIn(database, ws, ...NOVEMBER, { excludeEvents: true, leaveOutNotMonthly: true, eventsApart: true });
    // The money flow draws School fees from the split's rows, and Savings is only the pot's 2.000.000.
    expect(read.rows.spending.filter((row) => row.accountId === fees.id).reduce((sum, row) => sum + row.amountBaseMinor, 0)).toBe(1_000_000);
    expect(read.putAway).toEqual({ savingsMinor: 2_000_000, investmentsMinor: 0 });
    // Cashflow › Overview's flow still reads the fund's reserve as Savings where no split is drawn.
    const saved = await savedAndInvestedIn(database, ws, { from: NOVEMBER[0], to: NOVEMBER[1] });
    expect(saved.savingsParts.billFundReservesMinor).toBe(1_000_000);
  });

  it('the month it is paid: only this month’s 1.000.000 counts, never the 12.000.000', async () => {
    const billId = await schoolFees(bank.id);
    await payInJanuary(billId, bank.id);
    // The paid round was put aside and a fresh one saves for January 2028 from this month on.
    expect((await listSinkingFunds(database.db, ws)).map((fund) => fund.startedMonth)).toEqual(['2027-01']);
    expect(parts(await cashflow(JANUARY))).toEqual(PROPOSED);
    expect(parts(await budgetBox(JANUARY))).toEqual(PROPOSED);
    // The Budget page takes the same 12.000.000 off the payment.
    expect((await budgetSheetFor(database, ws, '2027-01')).billFundTaken).toEqual({ [billId]: { [fees.id]: 12_000_000 } });
  });

  it('a week counts no month of the fund, as a budget’s fund counts none', async () => {
    await schoolFees(bank.id);
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    const week = await essentialSplitIn(database, ws, '2026-11-01', '2026-11-07', { excludeEvents: true, leaveOutNotMonthly: true });
    expect(week.split.essentialMinor).toBe(9_000_000);
    // Nor is its month's reserve put away there: a week reads no month whole, for the money flow's Savings either.
    expect(week.split.putAwayMinor).toBe(2_000_000);
    expect((await savedAndInvestedIn(database, ws, { from: '2026-11-01', to: '2026-11-07' })).savingsParts.billFundReservesMinor).toBe(0);
  });

  it('a period ending inside a month: the whole months count as spending, the month cut short in neither — nothing dropped', async () => {
    await schoolFees(bank.id);
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    // 1 October – 15 November: October whole, November cut short (months from the 1st).
    const range = ['2026-10-01', '2026-11-15'] as const;
    const read = await essentialSplitIn(database, ws, ...range, { excludeEvents: true, leaveOutNotMonthly: true });
    // October's 1.000.000 is School fees; November's is in neither, as a budget's fund's mark there.
    expect(read.split.essentialMinor).toBe(9_000_000 + 1_000_000);
    expect(read.split.putAwayMinor).toBe(2_000_000);
    // The money flow's Savings reads the reserve of the same whole months the split takes off it.
    expect((await savedAndInvestedIn(database, ws, { from: range[0], to: range[1] })).savingsParts.billFundReservesMinor).toBe(1_000_000);
  });

  it('a Paid with filter reads what one account paid: no set-aside', async () => {
    await schoolFees(bank.id);
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    const paid = await essentialSplitIn(database, ws, ...NOVEMBER, { excludeEvents: true, leaveOutNotMonthly: true, paidAccountId: bank.id });
    expect(paid.split.essentialMinor).toBe(9_000_000);
  });

  it('a quarter counts each whole month’s set-aside up to this one', async () => {
    await schoolFees(bank.id);
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    const quarter = await essentialSplitIn(database, ws, '2026-10-01', '2026-12-31', { excludeEvents: true, leaveOutNotMonthly: true });
    // October and November counted (December has not begun); Pasar only in November here.
    expect(quarter.split.essentialMinor).toBe(9_000_000 + 2_000_000);
  });
});

describe("a budget's fund and a bill's fund side by side", () => {
  it('give the same shape: each month its 1.000.000 in Essential, the pay month too', async () => {
    // Swim club: 12.000.000 a year due in January, its budget's fund set up in January 2026 marks 1.000.000 a month from February.
    await saveBudgetAmounts(database, ws, { categoryAccountId: club.id, amounts: [{ amountMinor: 12_000_000, frequency: 'months', every: 12, startsIn: '2027-01', fund: { accountId: bank.id } }] }, '2026-01-25');
    const billId = await schoolFees(bank.id);
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    const both = { ...PROPOSED, essential: PROPOSED.essential + 1_000_000, notSpent: PROPOSED.notSpent - 1_000_000 };
    expect(parts(await cashflow(NOVEMBER))).toEqual(both);
    const november = await essentialSplitIn(database, ws, ...NOVEMBER, { excludeEvents: true, eventsApart: true });
    const ofCategory = (id: string) => november.rows.spending.filter((row) => row.accountId === id).reduce((sum, row) => sum + row.amountBaseMinor, 0);
    expect(ofCategory(club.id)).toBe(1_000_000);
    expect(ofCategory(fees.id)).toBe(1_000_000);

    // January: the club paid 12.000.000 from its fund, School fees 12.000.000 from its own.
    await post('2027-01-15', club.id, 12_000_000);
    await payInJanuary(billId, bank.id);
    expect(parts(await cashflow(JANUARY))).toEqual(both);
    expect(parts(await budgetBox(JANUARY))).toEqual(both);
  });
});

describe('a bill whose category is marked Debts & savings', () => {
  it('stays in Debts & savings: its set-aside is that mark’s spending, no longer put away', async () => {
    await schoolFees(bank.id, insurance.id, 'Life insurance');
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    const split = await cashflow(NOVEMBER);
    expect(parts(split)).toEqual({ essential: 9_000_000, lifestyle: 4_000_000, debtsSavings: 3_000_000, notSpent: 4_000_000 });
    expect(split.debtsSavingsSpentMinor).toBe(1_000_000);
    expect(split.putAwayMinor).toBe(2_000_000);
  });
});

describe("a bill's sinking fund kept in a savings account", () => {
  it('the money moved into it each month is not put away again; the set-aside is Essential', async () => {
    const billId = await schoolFees(tagihan.id);
    for (const month of ['2026-11', '2027-01']) await move(`${month}-02`, bank.id, tagihan.id, 1_000_000);
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    expect(parts(await cashflow(NOVEMBER))).toEqual(PROPOSED);
    expect((await essentialSplitIn(database, ws, ...NOVEMBER, { excludeEvents: true })).putAway.savingsMinor).toBe(2_000_000);
    // The flow's own Savings still has the 1.000.000 moved there, and names it as the fund's share.
    const saved = await savedAndInvestedIn(database, ws, { from: NOVEMBER[0], to: NOVEMBER[1] });
    expect(saved.savingsParts).toMatchObject({ intoSavingsMinor: 3_000_000, intoFundAccountsMinor: 1_000_000, billFundReservesMinor: 0 });
    expect(saved.savingsMinor).toBe(3_000_000);

    // Paid from the savings account in January: the pay month is like any other.
    await payInJanuary(billId, tagihan.id);
    expect(parts(await cashflow(JANUARY))).toEqual(PROPOSED);
    expect(parts(await budgetBox(JANUARY))).toEqual(PROPOSED);
  });

  it('months from the 5th: a month’s set-aside counts in the month named for it, in the split and the money flow alike', async () => {
    await setBookMonthStart(database, ws, ws.bookId!, 5);
    await schoolFees(tagihan.id);
    await move('2026-11-10', bank.id, tagihan.id, 1_000_000);
    // "November" runs 5 November – 4 December; its set-aside sits on 1 November, inside "October".
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    const range = ['2026-11-05', '2026-12-04'] as const;
    const read = await essentialSplitIn(database, ws, ...range, { excludeEvents: true, leaveOutNotMonthly: true });
    expect(read.rows.spending.filter((row) => row.accountId === fees.id).reduce((sum, row) => sum + row.amountBaseMinor, 0)).toBe(1_000_000);
    // The 1.000.000 moved into its account is November's share, not put away again: only the pot's 2.000.000 is.
    expect(read.split.putAwayMinor).toBe(2_000_000);
    expect((await savedAndInvestedIn(database, ws, { from: range[0], to: range[1] })).savingsParts).toMatchObject({ intoSavingsMinor: 3_000_000, intoFundAccountsMinor: 1_000_000 });
  });

  it('only the fund’s part of what came in is left out: more moved in is put away as any saving', async () => {
    await schoolFees(tagihan.id);
    await move('2026-11-02', bank.id, tagihan.id, 1_500_000);
    vi.setSystemTime(new Date('2026-11-28T09:00:00'));
    const split = await cashflow(NOVEMBER);
    expect(split.essentialMinor).toBe(10_000_000);
    expect(split.putAwayMinor).toBe(2_000_000 + 500_000);
  });
});

describe('a fund whose months need a tick (B + b1)', () => {
  it('counts a month only once really put by — as Budget › Spending shows it — and never as put away either', async () => {
    const billId = await saveTicked(database, ws, { name: 'School fees', categoryAccountId: fees.id, moneyAccountId: bank.id, amountMinor: 12_000_000, dayOfMonth: 20, repeat: 'yearly', repeatMonth: 1, fund: { accountId: bank.id } });
    vi.setSystemTime(new Date('2026-12-05T09:00:00'));
    const november = async () => (await essentialSplitIn(database, ws, ...NOVEMBER, { excludeEvents: true, leaveOutNotMonthly: true })).split;
    // November not ticked: nothing set aside, nothing reserved; Spending shows no November line either.
    expect((await november()).essentialMinor).toBe(9_000_000);
    expect((await november()).putAwayMinor).toBe(2_000_000);
    expect((await monthBillItems(database, ws, { month: '2026-11', today: '2026-12-05' })).filter((item) => item.billId === billId)).toEqual([]);
    // Marked "Already in the account": its 1.000.000 is School fees, as Spending's November line reads it.
    await markSetAsideHeld(database, ws, { billId, month: '2026-11', today: '2026-12-05' });
    expect((await monthBillItems(database, ws, { month: '2026-11', today: '2026-12-05' })).find((item) => item.billId === billId)).toMatchObject({ kind: 'aside', minor: 1_000_000, reservedMinor: 1_000_000 });
    expect((await november()).essentialMinor).toBe(10_000_000);
    expect((await november()).putAwayMinor).toBe(2_000_000);
  });
});

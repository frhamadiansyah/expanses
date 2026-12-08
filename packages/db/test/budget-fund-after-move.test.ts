import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BudgetError,
  budgetFundsLeaving,
  createAccount,
  essentialSplitIn,
  fundHoldWords,
  inBook,
  listBudgetFundMoves,
  listBudgets,
  listSinkingFunds,
  markSetAsideHeld,
  monthBillItems,
  moveBudgetFundsOnOpen,
  personalBook,
  planBillsMonthly,
  removeBudget,
  savedAndInvestedIn,
  saveBudgetAmounts,
  saveBudgets,
  saveExpenseTemplate,
  setAsideView,
  putInSinkingExtra,
  setBookMonthStart,
  setSinkingMonthSkipped,
  sinkingFundOf,
  sinkingHistoryOf,
} from '../src/index';
import { configureCapture } from '../src/sync/capture';
import { setupDb, type TestDb } from './helpers';

/*
 * The four fixes "C" (owner, 7 Dec 2026, mockup 2026-12-07-c-sinking-fund-flow.html, "build all C"), from the diagnosis of
 * the owner's PBB and STNK: two yearly budgets whose sinking funds (0140) moved to their bills on 4 Dec, then removed with
 * Spending › Remove budget. Every name and figure is invented: PBB 1.200.000 a year due August, STNK 2.400.000 a year due
 * March, both budgets' funds set up on 10 September 2026 in Tabungan Tagihan (or an everyday account).
 */

let current: TestDb | undefined;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-10T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
  current?.executor.close();
  current = undefined;
});

const MOVE_DAY = '2026-12-04';
const TODAY = '2026-12-07';

async function setup(withBills: boolean, fundIn: 'savings' | 'bank' = 'savings') {
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const tagihan = await createAccount(database, ws, { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 9_000_000, openedOn: '2026-01-01' });
  const bca = await createAccount(database, ws, { name: 'BCA Tahapan', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 12_000_000, openedOn: '2026-01-01' });
  const pbb = await createAccount(database, ws, { name: 'PBB', kind: 'expense', subtype: 'category', currency: null });
  const stnk = await createAccount(database, ws, { name: 'STNK', kind: 'expense', subtype: 'category', currency: null });
  const bills: Record<string, string> = {};
  if (withBills) {
    bills.pbb = await saveExpenseTemplate(database, ws, { name: 'PBB rumah', categoryAccountId: pbb.id, moneyAccountId: bca.id, amountMinor: 1_200_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 8 });
    bills.stnk = await saveExpenseTemplate(database, ws, { name: 'STNK motor', categoryAccountId: stnk.id, moneyAccountId: bca.id, amountMinor: 2_400_000, dayOfMonth: 15, repeat: 'yearly', repeatMonth: 3 });
  }
  const keep = fundIn === 'savings' ? tagihan : bca;
  // The budgets as a build before 4 Dec 2026 saved them: a yearly amount with its own fund.
  await saveBudgetAmounts(database, ws, { categoryAccountId: pbb.id, amounts: [{ amountMinor: 1_200_000, frequency: 'months', every: 12, startsIn: '2027-08', fund: { accountId: keep.id } }] }, '2026-09-10');
  await saveBudgetAmounts(database, ws, { categoryAccountId: stnk.id, amounts: [{ amountMinor: 2_400_000, frequency: 'months', every: 12, startsIn: '2027-03', fund: { accountId: keep.id } }] }, '2026-09-10');
  const reserved = async (date: string) => (await setAsideView(database, ws, tagihan.id, { date }))?.setAsideMinor ?? 0;
  return { database, ws, tagihan, bca, keep, pbb, stnk, bills, reserved };
}

const at = (day: string) => vi.setSystemTime(new Date(`${day}T12:00:00`));

describe('C1 · Remove budget never frees reserved money', () => {
  it('a fund not moved yet moves to its bill first, then the budget goes: the money stays reserved, the bill has it', async () => {
    const h = await setup(true);
    at(TODAY);
    // PBB: 109.091 a month from October, so by December it holds 327.273; STNK 400.000 a month, 1.200.000.
    expect(await h.reserved(TODAY)).toBe(1_527_273);
    // What the sheet asks about first: where it goes, what it holds, in which account.
    const leaving = await budgetFundsLeaving(h.database, h.ws, h.pbb.id, TODAY);
    expect(leaving).toHaveLength(1);
    expect(leaving[0]).toMatchObject({ accountName: 'Tabungan Tagihan', to: { kind: 'bill', name: 'PBB rumah' }, hold: null, claim: { heldMinor: 327_273, currency: 'IDR' } });

    await removeBudget(h.database, h.ws, h.pbb.id, '2026-12', TODAY);
    expect((await listBudgets(h.database, h.ws, '2026-12')).map((row) => row.categoryAccountId)).toEqual([h.stnk.id]);
    expect(await listBudgetFundMoves(h.database.db, h.ws)).toMatchObject([{ categoryId: h.pbb.id, movedTo: 'bill', targetId: h.bills.pbb, heldMinor: 327_273, state: 'done', movedOn: TODAY }]);
    expect(await sinkingFundOf(h.database, h.ws, h.bills.pbb!, TODAY)).toMatchObject({ accountId: h.tagihan.id, savedMinor: 327_273, startedMonth: '2027-01' });
    // Nothing freed: the account reserves what it did before.
    expect(await h.reserved(TODAY)).toBe(1_527_273);
  });

  it('with no bill in its category, the bill is made from the budget (1A) and named so; removing it moves the fund there', async () => {
    const h = await setup(false);
    at(TODAY);
    expect(await budgetFundsLeaving(h.database, h.ws, h.stnk.id, TODAY)).toMatchObject([{ to: { kind: 'bill', name: 'STNK' }, claim: { heldMinor: 1_200_000 } }]);
    await removeBudget(h.database, h.ws, h.stnk.id, '2026-12', TODAY);
    const funds = await listSinkingFunds(h.database.db, h.ws);
    expect(funds).toHaveLength(1);
    expect(await sinkingFundOf(h.database, h.ws, funds[0]!.billId, TODAY)).toMatchObject({ name: 'STNK', savedMinor: 1_200_000 });
    expect(await h.reserved(TODAY)).toBe(1_527_273);
  });

  it('a fund kept in an account this device does not hold: nothing is moved or removed, and it says where to remove it', async () => {
    const h = await setup(true);
    const amountId = (await listBudgets(h.database, h.ws, '2026-12')).find((row) => row.categoryAccountId === h.pbb.id)!.amounts[0]!.id;
    await h.database.db.run(sql`UPDATE budget_amounts SET fund_account_id = 'an-account-elsewhere' WHERE id = ${amountId}`);
    at(TODAY);
    const [plan] = await budgetFundsLeaving(h.database, h.ws, h.pbb.id, TODAY);
    expect(plan).toMatchObject({ hold: { kind: 'account', accountName: null }, to: null });
    const refused = await removeBudget(h.database, h.ws, h.pbb.id, '2026-12', TODAY).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(BudgetError);
    expect(refused).toMatchObject({ code: 'FUND_NOT_MOVED' });
    expect((refused as Error).message).toBe('Its sinking fund is kept in an account on another device. Remove it on the device that holds that account.');
    expect((await listBudgets(h.database, h.ws, '2026-12')).find((row) => row.categoryAccountId === h.pbb.id)!.amounts[0]!.fund).toMatchObject({ accountId: 'an-account-elsewhere' });
    expect(await listBudgetFundMoves(h.database.db, h.ws)).toEqual([]);
  });

  it('a partner’s own account is named by its holder', async () => {
    expect(fundHoldWords({ accountName: 'Budi’s account', hold: { kind: 'account', accountName: 'Budi’s account' } })).toBe(
      'Its sinking fund is kept in Budi’s account. Remove it on the phone that holds Budi’s account.',
    );
  });

  it('while a linked device is on an older build: nothing is moved or removed, the device named', async () => {
    const h = await setup(true);
    const stamp = new Date().toISOString();
    await h.database.db.run(sql`INSERT INTO self_group (id, device_id, relay_book_id, epoch, cursor, state, joined_at) VALUES (1, 'phone-1', 'book-1', 1, 0, 'active', ${stamp})`);
    for (const [id, name, version] of [['phone-1', 'iPhone', '0.5.25'], ['mac-1', 'Mac', '0.5.18']] as const) {
      await h.database.db.run(sql`INSERT INTO self_devices (device_id, name, kind, sign_jwk, agree_jwk, app_version, added_at) VALUES (${id}, ${name}, 'other', '{}', '{}', ${version}, ${stamp})`);
    }
    at(TODAY);
    expect(await budgetFundsLeaving(h.database, h.ws, h.pbb.id, TODAY)).toMatchObject([{ hold: { kind: 'behind', names: ['Mac'] } }]);
    await expect(removeBudget(h.database, h.ws, h.pbb.id, '2026-12', TODAY)).rejects.toThrow('Update cicis on Mac first: its sinking fund moves to a bill before the budget goes.');
    expect((await listBudgets(h.database, h.ws, '2026-12')).some((row) => row.categoryAccountId === h.pbb.id)).toBe(true);
    expect(await h.reserved(TODAY)).toBe(1_527_273);
  });

  it('a fund already moved, or no fund at all: removing asks nothing and changes nothing else', async () => {
    const h = await setup(true);
    at(MOVE_DAY);
    expect(await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY)).toMatchObject({ moved: 2 });
    at(TODAY);
    expect(await budgetFundsLeaving(h.database, h.ws, h.pbb.id, TODAY)).toEqual([]);
    const counts = async () => (await h.database.db.values<[number, number, number]>(sql`SELECT (SELECT COUNT(*) FROM sinking_funds), (SELECT COUNT(*) FROM sinking_fund_entries), (SELECT COUNT(*) FROM budget_fund_moves)`))[0]!.map(Number);
    const before = await counts();
    await removeBudget(h.database, h.ws, h.pbb.id, '2026-12', TODAY);
    await removeBudget(h.database, h.ws, h.stnk.id, '2026-12', TODAY);
    expect(await counts()).toEqual(before);
    expect(await listBudgets(h.database, h.ws, '2026-12')).toEqual([]);
    expect(await h.reserved(TODAY)).toBe(1_527_273);
  });

  it('a budget removed on Edit budgets, and an amount left out of its budget, move their funds first too', async () => {
    const h = await setup(true);
    at(TODAY);
    await saveBudgets(h.database, h.ws, { save: [], remove: [h.pbb.id] }, '2026-12', TODAY);
    // STNK keeps its budget with a plain monthly amount; its yearly amount (with the fund) is left out.
    await saveBudgetAmounts(h.database, h.ws, { categoryAccountId: h.stnk.id, amounts: [{ amountMinor: 50_000, frequency: 'monthly' }] }, TODAY);
    expect((await listBudgetFundMoves(h.database.db, h.ws)).map((move) => [move.categoryId, move.state]).sort()).toEqual([[h.pbb.id, 'done'], [h.stnk.id, 'done']].sort());
    expect(await h.reserved(TODAY)).toBe(1_527_273);
  });

  it('Edit budgets saving a budget again as a plain monthly figure (the Mac’s typed cell) moves its fund first', async () => {
    const h = await setup(true);
    at(TODAY);
    await saveBudgets(h.database, h.ws, { save: [{ categoryAccountId: h.pbb.id, amountMinor: 100_000 }], remove: [] }, '2026-12', TODAY);
    expect(await listBudgetFundMoves(h.database.db, h.ws)).toMatchObject([{ categoryId: h.pbb.id, state: 'done', heldMinor: 327_273 }]);
    expect(await h.reserved(TODAY)).toBe(1_527_273);
  });

  it('an amount saved again as monthly (the Mac’s typed cell, the sheet) would end its fund: it moves first', async () => {
    const h = await setup(true);
    at(TODAY);
    const amount = (await listBudgets(h.database, h.ws, '2026-12')).find((row) => row.categoryAccountId === h.pbb.id)!.amounts[0]!;
    await saveBudgetAmounts(h.database, h.ws, { categoryAccountId: h.pbb.id, amounts: [{ id: amount.id, amountMinor: 100_000, frequency: 'monthly' }] }, TODAY);
    expect(await listBudgetFundMoves(h.database.db, h.ws)).toMatchObject([{ categoryId: h.pbb.id, state: 'done', heldMinor: 327_273 }]);
    expect(await h.reserved(TODAY)).toBe(1_527_273);
  });
});

describe('C2 · no confusing 0 for a month already covered', () => {
  /** PBB's line in Budget › Spending for a month, and its Plan › Sinking funds row. */
  async function read(h: Awaited<ReturnType<typeof setup>>, month: string, today: string) {
    const items = await monthBillItems(h.database, h.ws, { month, today });
    const plan = await planBillsMonthly(h.database, h.ws, { today });
    return {
      line: items.find((item) => item.billId === h.bills.pbb) ?? null,
      row: plan.setAside.find((row) => row.billId === h.bills.pbb) ?? null,
    };
  }

  it('December, the move month: the line stays, done (0 left at the usual month); the Plan row reads the usual month', async () => {
    const h = await setup(true);
    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    at(TODAY);
    // The bill's fund: 327.273 carried over, 124.676 a month from January (875.000 more by August's 1.200.000).
    for (const removed of [false, true]) {
      if (removed) await removeBudget(h.database, h.ws, h.pbb.id, '2026-12', TODAY);
      const december = await read(h, '2026-12', TODAY);
      expect(december.line).toMatchObject({ kind: 'aside', minor: 0, reservedMinor: 0, coveredMinor: 124_676 });
      expect(december.line?.fullySavedMinor).toBeUndefined();
      expect(december.row).toMatchObject({ name: 'PBB rumah', minor: 124_676, accountName: 'Tabungan Tagihan', months: [8] });
    }
  });

  it('January onwards: as before — the month’s figure to reserve, the Plan row the same', async () => {
    const h = await setup(true);
    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    at('2027-01-05');
    const january = await read(h, '2027-01', '2027-01-05');
    expect(january.line).toMatchObject({ minor: 124_676 });
    expect(january.line?.coveredMinor).toBeUndefined();
    expect(january.row).toMatchObject({ minor: 124_676 });
    // December, now over, still reads as covered.
    expect((await read(h, '2026-12', '2027-01-05')).line).toMatchObject({ coveredMinor: 124_676 });
    // November was before the move: the bill had nothing then (the budget's own line held it).
    expect((await read(h, '2026-11', '2027-01-05')).line).toBeNull();
  });

  it('a fund started again after its bill was paid early holds nothing: the month before it begins has no line, as before', async () => {
    const h = await setup(true);
    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    // The fund as a paid round leaves it: started again from January, nothing in it.
    await h.database.db.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${h.bills.pbb}`);
    at(TODAY);
    expect((await read(h, '2026-12', TODAY)).line).toBeNull();
  });
});

describe('C3 · fund months follow the workspace month start', () => {
  // The Family workspace's months start on the 25th: "January" is 25 December – 24 January.
  async function family(fundIn: 'savings' | 'bank' = 'savings') {
    const h = await setup(true, fundIn);
    await setBookMonthStart(h.database, h.ws, h.ws.bookId!, 25);
    return h;
  }

  it('27 December is in January: the line reads January’s figure to reserve, not December’s 0', async () => {
    const h = await family();
    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    expect(await sinkingFundOf(h.database, h.ws, h.bills.pbb!, MOVE_DAY)).toMatchObject({ startedMonth: '2027-01' });
    at('2026-12-27');
    const items = await monthBillItems(h.database, h.ws, { month: '2027-01', today: '2026-12-27' });
    expect(items.find((item) => item.billId === h.bills.pbb)).toMatchObject({ kind: 'aside', minor: 124_676 });
    expect(await sinkingFundOf(h.database, h.ws, h.bills.pbb!, '2026-12-27')).toMatchObject({ dueThisMonthMinor: 124_676, months: [{ month: '2027-01', current: true }] });
    // December (25 Nov – 24 Dec), the move month, reads as covered.
    expect((await monthBillItems(h.database, h.ws, { month: '2026-12', today: '2026-12-20' })).find((item) => item.billId === h.bills.pbb)).toMatchObject({ coveredMinor: 124_676 });
  });

  it('January’s set-aside, once marked, counts in January’s money flow from 25 December', async () => {
    const h = await family('bank');
    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    at('2026-12-27');
    await markSetAsideHeld(h.database, h.ws, { billId: h.bills.pbb!, month: '2027-01', today: '2026-12-27' });
    const january = await savedAndInvestedIn(h.database, h.ws, { from: '2026-12-25', to: '2027-01-24' }, { today: '2026-12-27' });
    expect(january.savingsParts.billFundReservesMinor).toBe(124_676);
  });

  it('shared with a device before 0.5.26: every phone walks the calendar’s months, which its put_away rows are sent by', async () => {
    const h = await family('bank');
    const book = h.ws.bookId!;
    configureCapture(h.database, { standInDeviceId: true });
    await h.database.db.run(sql`INSERT OR IGNORE INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${book}, 'relay-1', 1, 'member-1', 'active', '2026-10-01T00:00:00Z')`);
    await h.database.db.run(sql`INSERT INTO book_devices (book_id, device_id, member_id, name, sign_jwk, agree_jwk, added_at, removed_at, app_version)
      VALUES (${book}, 'partner-phone', 'member-2', 'Partner phone', '{}', '{}', '2026-10-01T00:00:00Z', NULL, '0.5.25')`);
    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    at('2026-12-27');
    await markSetAsideHeld(h.database, h.ws, { billId: h.bills.pbb!, month: '2027-01', today: '2026-12-27' });
    const january = async () => (await savedAndInvestedIn(h.database, h.ws, { from: '2026-12-25', to: '2027-01-24' }, { today: '2026-12-27', local: true })).savingsParts.billFundReservesMinor;
    expect(await january()).toBe(0);
    await h.database.db.run(sql`UPDATE book_devices SET app_version = '0.5.26' WHERE device_id = 'partner-phone'`);
    expect(await january()).toBe(124_676);
  });

  it('a fund moved on 27 December (in January) starts the bill in February: January is not reserved twice', async () => {
    const h = await family();
    at('2026-12-27');
    await moveBudgetFundsOnOpen(h.database, h.ws, '2026-12-27');
    // The budget's fund held January's mark too (four months, October to January).
    expect((await listBudgetFundMoves(h.database.db, h.ws)).find((move) => move.categoryId === h.pbb.id)).toMatchObject({ heldMinor: 4 * 109_091 });
    expect(await sinkingFundOf(h.database, h.ws, h.bills.pbb!, '2026-12-27')).toMatchObject({ startedMonth: '2027-02', dueThisMonthMinor: 0 });
    expect((await monthBillItems(h.database, h.ws, { month: '2027-01', today: '2026-12-27' })).find((item) => item.billId === h.bills.pbb)).toMatchObject({ minor: 0, coveredMinor: expect.any(Number) });
  });
});

describe('C3 · a fund’s changes follow the workspace month too', () => {
  // Months from the 25th: on 27 December "January" is running, so what is written reads from January, as the view does.
  async function insurance(createdOn: string) {
    const h = await setup(false, 'bank');
    await setBookMonthStart(h.database, h.ws, h.ws.bookId!, 25);
    const category = await createAccount(h.database, h.ws, { name: 'Asuransi', kind: 'expense', subtype: 'category', currency: null });
    at(createdOn);
    const billId = await saveExpenseTemplate(h.database, h.ws, { name: 'Asuransi mobil', categoryAccountId: category.id, moneyAccountId: h.bca.id, amountMinor: 1_800_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 9, fund: { accountId: h.bca.id } });
    return { ...h, billId };
  }
  const plans = async (h: Awaited<ReturnType<typeof insurance>>, today: string) =>
    (await sinkingFundOf(h.database, h.ws, h.billId, today))!.entries.filter((entry) => entry.kind === 'plan').map((entry) => entry.month);

  it('a fund set up on 27 December starts in January: no December closed, nothing carried into January', async () => {
    const h = await insurance('2026-12-27');
    const fund = (await sinkingFundOf(h.database, h.ws, h.billId, '2026-12-27'))!;
    expect(fund.startedMonth).toBe('2027-01');
    expect(fund.months.map((month) => month.month)).toEqual(['2027-01']);
    expect(fund.dueThisMonthMinor).toBe(fund.months[0]!.amountMinor);
    expect((await sinkingHistoryOf(h.database, h.ws, h.billId, '2026-12-27'))!.rows.filter((row) => row.kind === 'month').map((row) => row.key)).toEqual(['2027-01-01']);
  });

  it('money put in on 27 December recalculates from February, the month after the one running', async () => {
    const h = await insurance('2026-11-10');
    at('2026-12-27');
    await putInSinkingExtra(h.database, h.ws, h.billId, { amountMinor: 300_000, today: '2026-12-27' });
    expect(await plans(h, '2026-12-27')).toContain('2027-02');
    expect(await plans(h, '2026-12-27')).not.toContain('2027-01');
  });

  it('a month skipped on 27 December recalculates from February', async () => {
    const h = await insurance('2026-11-10');
    at('2026-12-27');
    await setSinkingMonthSkipped(h.database, h.ws, h.billId, '2026-12', true, '2026-12-27');
    expect(await plans(h, '2026-12-27')).toContain('2027-02');
    expect(await plans(h, '2026-12-27')).not.toContain('2027-01');
  });
});

describe('C4 · Cashflow history keeps the months before the move', () => {
  const MONTHS = [
    ['2026-10', '2026-10-01', '2026-10-31'],
    ['2026-11', '2026-11-01', '2026-11-30'],
    ['2026-12', '2026-12-01', '2026-12-31'],
  ] as const;

  /** Each month's money flow (the funds' parts) and the split's fund rows for PBB and STNK. */
  async function history(h: Awaited<ReturnType<typeof setup>>) {
    const out: Record<string, { reserves: number; billReserves: number; share: number; pbb: number; stnk: number }> = {};
    for (const [month, from, to] of MONTHS) {
      const flow = (await savedAndInvestedIn(h.database, h.ws, { from, to }, { today: TODAY })).savingsParts;
      const split = await essentialSplitIn(h.database, h.ws, from, to, { excludeEvents: true });
      const row = (id: string) => split.rows.spending.filter((each) => each.accountId === id).reduce((sum, each) => sum + each.amountBaseMinor, 0);
      out[month] = { reserves: flow.fundReservesMinor, billReserves: flow.billFundReservesMinor, share: flow.intoFundAccountsMinor, pbb: row(h.pbb.id), stnk: row(h.stnk.id) };
    }
    return out;
  }

  it('a fund kept in an everyday account: October, November and December read as before the move, budget kept or removed', async () => {
    const h = await setup(true, 'bank');
    at(TODAY);
    const before = await history(h);
    // 109.091 (PBB) + 400.000 (STNK) reserved each month, counted in its month; the split reads the marks as spending.
    expect(before['2026-10']).toEqual({ reserves: 509_091, billReserves: 0, share: 0, pbb: 109_091, stnk: 400_000 });
    expect(before['2026-12']).toEqual(before['2026-10']);

    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    at(TODAY);
    // Before the fix: October and November 0, December 1.527.273 at once (the bill funds' openings).
    expect(await history(h)).toEqual(before);
    await removeBudget(h.database, h.ws, h.pbb.id, '2026-12', TODAY);
    await removeBudget(h.database, h.ws, h.stnk.id, '2026-12', TODAY);
    expect(await history(h)).toEqual(before);
  });

  it('the bill’s own months add from January; its opening is counted in no month', async () => {
    const h = await setup(true, 'bank');
    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    at('2027-01-05');
    await markSetAsideHeld(h.database, h.ws, { billId: h.bills.pbb!, month: '2027-01', today: '2027-01-05' });
    const january = (await savedAndInvestedIn(h.database, h.ws, { from: '2027-01-01', to: '2027-01-31' }, { today: '2027-01-05' })).savingsParts;
    expect(january).toMatchObject({ fundReservesMinor: 0, billFundReservesMinor: 124_676 });
    // A whole year read: the old fund's three months, the bill's January, nothing for the move itself.
    const year = (await savedAndInvestedIn(h.database, h.ws, { from: '2026-02-01', to: '2027-01-31' }, { today: '2027-01-05' })).savingsParts;
    expect(year).toMatchObject({ fundReservesMinor: 3 * 509_091, billFundReservesMinor: 124_676 });
  });

  it('a fund kept in a savings account takes its share of what came in, month by month, as before the move', async () => {
    const h = await setup(true, 'savings');
    at(TODAY);
    const before = await history(h);
    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    at(TODAY);
    expect(await history(h)).toEqual(before);
  });

  it('in a shared workspace every phone keeps the rule before it, whatever build (its moves never reach the partner); unshared again, the new one', async () => {
    const h = await setup(true, 'bank');
    const book = h.ws.bookId!;
    configureCapture(h.database, { standInDeviceId: true });
    await h.database.db.run(sql`INSERT OR IGNORE INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${book}, 'relay-1', 1, 'member-1', 'active', '2026-10-01T00:00:00Z')`);
    await h.database.db.run(sql`UPDATE shared_books SET state = 'active' WHERE book_id = ${book}`);
    await h.database.db.run(sql`INSERT INTO book_devices (book_id, device_id, member_id, name, sign_jwk, agree_jwk, added_at, removed_at, app_version)
      VALUES (${book}, 'partner-phone', 'member-2', 'Partner phone', '{}', '{}', '2026-10-01T00:00:00Z', NULL, '0.5.26')`);
    at(MOVE_DAY);
    expect(await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY)).toMatchObject({ moved: 2 });
    at(TODAY);
    const local = async (from: string, to: string) => (await savedAndInvestedIn(h.database, h.ws, { from, to }, { today: TODAY, local: true })).savingsParts;
    // Every device on 0.5.26, yet the partner's phone never holds the move's record: both read the rule before it.
    expect(await local('2026-11-01', '2026-11-30')).toMatchObject({ fundReservesMinor: 0, billFundReservesMinor: 0 });
    expect(await local('2026-12-01', '2026-12-31')).toMatchObject({ fundReservesMinor: 0, billFundReservesMinor: 1_527_273 });
    // Left (no longer shared): the workspace is hers alone again, and its months before the move read back.
    await h.database.db.run(sql`UPDATE shared_books SET state = 'unshared' WHERE book_id = ${book}`);
    expect(await local('2026-11-01', '2026-11-30')).toMatchObject({ fundReservesMinor: 509_091, billFundReservesMinor: 0 });
    expect(await local('2026-12-01', '2026-12-31')).toMatchObject({ fundReservesMinor: 509_091, billFundReservesMinor: 0 });
  });

  it('a budget given a fund again after its move: the months up to the move are counted once', async () => {
    const h = await setup(true, 'bank');
    at(TODAY);
    const before = await history(h);
    at(MOVE_DAY);
    await moveBudgetFundsOnOpen(h.database, h.ws, MOVE_DAY);
    at(TODAY);
    const amount = (await listBudgets(h.database, h.ws, '2026-12')).find((row) => row.categoryAccountId === h.pbb.id)!.amounts[0]!;
    await saveBudgetAmounts(h.database, h.ws, { categoryAccountId: h.pbb.id, amounts: [{ id: amount.id, amountMinor: 1_200_000, frequency: 'months', every: 12, startsIn: '2027-08', fund: { accountId: h.bca.id } }] }, TODAY);
    expect(await history(h)).toEqual(before);
  });
});

import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  archiveSinkingFund,
  recordBillPayments,
  budgetFundClaims,
  createAccount,
  inBook,
  listBudgetFundMoves,
  listBudgets,
  listSinkingFunds,
  moveBudgetFundsOnOpen,
  personalBook,
  saveBudgetAmounts,
  saveExpenseTemplate,
  setAsideView,
  sinkingFundOf,
  yearlyBudgetFor,
} from '../src/index';
import { configureCapture } from '../src/sync/capture';
import { setupDb, type TestDb } from './helpers';

/*
 * A budget's sinking fund moves to its bill, or becomes a goal (owner, 4 Dec 2026, 4A: "nothing lost"). After school
 * club: 1.500.000 every 6 months from January, its budget's fund set up on 27 November 2026 in Tabungan Tagihan; by
 * 15 December it holds December's 750.000. Every name and figure is invented.
 */

let current: TestDb | undefined;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-27T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
  current?.executor.close();
  current = undefined;
});

const MOVE_DAY = '2026-12-15';

async function setup() {
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const tagihan = await createAccount(database, ws, { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 6_400_000, openedOn: '2026-01-01' });
  const bca = await createAccount(database, ws, { name: 'BCA Tahapan', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 12_400_000, openedOn: '2026-01-01' });
  const club = await createAccount(database, ws, { name: 'After school club', kind: 'expense', subtype: 'category', currency: null });
  const bill = (name: string, amountMinor = 1_500_000) =>
    saveExpenseTemplate(database, ws, { name, categoryAccountId: club.id, moneyAccountId: bca.id, amountMinor, dayOfMonth: 8, repeat: 'months', repeatMonth: 1, repeatEvery: 6 });
  /** The budget with its fund, as a build before 4 Dec 2026 saved it. */
  const fundedBudget = (copiedFromTemplateId: string | null = null) =>
    saveBudgetAmounts(
      database,
      ws,
      { categoryAccountId: club.id, amounts: [{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2027-01', copiedFromTemplateId, fund: { accountId: tagihan.id } }] },
      '2026-11-27',
    );
  const amount = async () => (await listBudgets(database, ws, '2026-12')).find((r) => r.categoryAccountId === club.id)!.amounts[0]!;
  const move = () => moveBudgetFundsOnOpen(database, ws, MOVE_DAY);
  const counts = async () =>
    (await database.db.values<[number, number, number, number]>(sql`SELECT
      (SELECT COUNT(*) FROM sinking_funds WHERE archived_at IS NULL), (SELECT COUNT(*) FROM sinking_fund_entries),
      (SELECT COUNT(*) FROM goals), (SELECT COUNT(*) FROM goal_earmarks)`))[0]!.map(Number);
  return { database, ws, tagihan, bca, club, bill, fundedBudget, amount, move, counts };
}

describe('a budget fund with its bill', () => {
  it('moves to the bill it was copied from: same account, what it held as Reserved, the budget a plain limit', async () => {
    const h = await setup();
    const billId = await h.bill('Club fee');
    await h.fundedBudget(billId);
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    expect((await budgetFundClaims(h.database, h.ws, MOVE_DAY))[0]).toMatchObject({ heldMinor: 750_000 });

    expect(await h.move()).toEqual({ moved: 1, behind: [] });
    // The bill: the same account, 750.000 reserved from today, January's 750.000 still to come.
    expect(await sinkingFundOf(h.database, h.ws, billId, MOVE_DAY)).toMatchObject({ accountId: h.tagihan.id, savedMinor: 750_000, startedMonth: '2027-01', dueMonth: '2027-01' });
    expect(await sinkingFundOf(h.database, h.ws, billId, '2027-01-05')).toMatchObject({ savedMinor: 1_500_000 });
    // The account holds the same money aside as before the move: nothing lost, nothing counted twice.
    expect((await setAsideView(h.database, h.ws, h.tagihan.id, { date: MOVE_DAY }))!.setAsideMinor).toBe(750_000);
    // The budget: no fund, every 6 months again; the old fund kept as it was in the record.
    expect((await h.amount()).fund).toBeNull();
    expect(await budgetFundClaims(h.database, h.ws, MOVE_DAY)).toEqual([]);
    expect(await listBudgetFundMoves(h.database.db, h.ws)).toMatchObject([
      { accountId: h.tagihan.id, startedMonth: '2026-11', openingMinor: 0, heldMinor: 750_000, movedTo: 'bill', targetId: billId, state: 'done', movedOn: MOVE_DAY },
    ]);
  });

  it('a bill in the category is found without the copy; with several, the one at the budget amount', async () => {
    const h = await setup();
    await h.bill('Club kit', 400_000);
    const fee = await h.bill('Club fee');
    await h.fundedBudget();
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    await h.move();
    expect((await listSinkingFunds(h.database.db, h.ws)).map((fund) => fund.billId)).toEqual([fee]);
  });

  it('the budget amount follows the bill found for it: Set aside with the bill, never also on the Yearly budget', async () => {
    const h = await setup();
    const fee = await h.bill('Club fee');
    await h.fundedBudget();
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    await h.move();
    // Not copied from the bill, but its fund went there: the 1.500.000 every 6 months is the bill's Set aside, once.
    const january = (await listBudgets(h.database, h.ws, '2027-01')).find((r) => r.categoryAccountId === h.club.id)!.amounts[0]!;
    expect(january).toMatchObject({ fund: null, billFund: true });
    expect(JSON.stringify((await yearlyBudgetFor(h.database, h.ws, '2027', MOVE_DAY)).rows)).not.toContain(h.club.id);
    expect((await sinkingFundOf(h.database, h.ws, fee, MOVE_DAY))!.accountId).toBe(h.tagihan.id);
  });

  it('asking again changes nothing; a move stopped before the budget was cleared finishes with the same rows', async () => {
    const h = await setup();
    const billId = await h.bill('Club fee');
    await h.fundedBudget(billId);
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    await h.move();
    const after = await h.counts();
    expect(await h.move()).toEqual({ moved: 0, behind: [] });
    expect(await h.counts()).toEqual(after);
    // As if the open had stopped after the bill was written: the budget still holds its fund, the record is pending.
    const amountId = (await h.amount()).id;
    await h.database.db.run(sql`UPDATE budget_amounts SET fund_account_id = ${h.tagihan.id}, fund_started_month = '2026-11' WHERE id = ${amountId}`);
    await h.database.db.run(sql`UPDATE budget_fund_moves SET state = 'pending'`);
    expect(await h.move()).toEqual({ moved: 1, behind: [] });
    expect(await h.counts()).toEqual(after);
    expect((await h.amount()).fund).toBeNull();
    expect(await sinkingFundOf(h.database, h.ws, billId, MOVE_DAY)).toMatchObject({ savedMinor: 750_000 });
  });
});

describe('a budget fund with no bill', () => {
  it('becomes a goal: same name, target, month and account, holding what it held, its Monthly from next month', async () => {
    const h = await setup();
    await h.fundedBudget();
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    expect(await h.move()).toEqual({ moved: 1, behind: [] });
    const [move] = await listBudgetFundMoves(h.database.db, h.ws);
    expect(move).toMatchObject({ movedTo: 'goal', heldMinor: 750_000, state: 'done' });
    const goal = await h.database.db.values(sql`SELECT g.name, s.target_minor, s.due_on FROM goals g JOIN goal_stages s ON s.goal_id = g.id WHERE g.id = ${move!.targetId}`);
    expect(goal).toEqual([['After school club', 1_500_000, '2027-01-01']]);
    expect(await h.database.db.values(sql`SELECT account_id, amount_minor FROM goal_earmarks WHERE goal_id = ${move!.targetId}`)).toEqual([[h.tagihan.id, 750_000]]);
    expect(await h.database.db.values(sql`SELECT kept_in_account_id, started_month, active FROM goal_dues WHERE goal_id = ${move!.targetId}`)).toEqual([[h.tagihan.id, '2027-01', 1]]);
    expect((await h.amount()).fund).toBeNull();
    // The account: the same 750.000 aside, now the goal's.
    expect((await setAsideView(h.database, h.ws, h.tagihan.id, { date: MOVE_DAY }))!.setAsideMinor).toBe(750_000);
    // Again: no second goal, no second earmark.
    const after = await h.counts();
    await h.move();
    expect(await h.counts()).toEqual(after);
  });
});

describe('what is not moved', () => {
  it('nothing while another linked device of the owner is on an older build, naming it', async () => {
    const h = await setup();
    await h.fundedBudget();
    const at = new Date().toISOString();
    await h.database.db.run(sql`INSERT INTO self_group (id, device_id, relay_book_id, epoch, cursor, state, joined_at) VALUES (1, 'phone-1', 'book-1', 1, 0, 'active', ${at})`);
    for (const [id, name, version] of [['phone-1', 'iPhone', '0.5.20'], ['mac-1', 'Mac', '0.5.18']] as const) {
      await h.database.db.run(sql`INSERT INTO self_devices (device_id, name, kind, sign_jwk, agree_jwk, app_version, added_at) VALUES (${id}, ${name}, 'other', '{}', '{}', ${version}, ${at})`);
    }
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    expect(await h.move()).toEqual({ moved: 0, behind: ['Mac'] });
    expect((await h.amount()).fund).not.toBeNull();
    expect(await listBudgetFundMoves(h.database.db, h.ws)).toEqual([]);
  });

  it('a fund kept in an account this phone does not hold (the partner’s own) is left for its phone', async () => {
    const h = await setup();
    await h.fundedBudget();
    const amountId = (await h.amount()).id;
    await h.database.db.run(sql`UPDATE budget_amounts SET fund_account_id = 'an-account-elsewhere' WHERE id = ${amountId}`);
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    expect(await h.move()).toEqual({ moved: 0, behind: [] });
    expect((await h.amount()).fund).toMatchObject({ accountId: 'an-account-elsewhere' });
  });
});

describe('a shared workspace', () => {
  // A bill's fund travels to the partner's phone from 0.5.21 (0150, owner 5 Dec 2026 "Family A"): until the partner's
  // phone says so, the budget keeps its fund and the partner's phone is named; then it moves, once.
  it('waits while the partner\'s phone is before 0.5.21, naming it; then moves once', async () => {
    const h = await setup();
    await h.fundedBudget();
    const book = h.ws.bookId!;
    configureCapture(h.database, { standInDeviceId: true });
    // The capture run shares the first book already: it stays as it is.
    await h.database.db.run(sql`INSERT OR IGNORE INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${book}, 'relay-1', 1, 'member-1', 'active', '2026-10-01T00:00:00Z')`);
    await h.database.db.run(sql`INSERT INTO book_devices (book_id, device_id, member_id, name, sign_jwk, agree_jwk, added_at, removed_at, app_version)
      VALUES (${book}, 'partner-phone', 'member-2', 'Partner phone', '{}', '{}', '2026-10-01T00:00:00Z', NULL, '0.5.18')`);
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    expect(await h.move()).toEqual({ moved: 0, behind: ['Partner phone'] });
    await h.database.db.run(sql`UPDATE book_devices SET app_version = '0.5.20' WHERE device_id = 'partner-phone'`);
    expect(await h.move()).toEqual({ moved: 0, behind: ['Partner phone'] });
    expect((await h.amount()).fund).toMatchObject({ accountId: h.tagihan.id });
    expect(await listBudgetFundMoves(h.database.db, h.ws)).toEqual([]);
    expect(await listSinkingFunds(h.database.db, h.ws)).toEqual([]);
    await h.database.db.run(sql`UPDATE book_devices SET app_version = '0.5.21' WHERE device_id = 'partner-phone'`);
    expect(await h.move()).toEqual({ moved: 1, behind: [] });
    // No bill in the category: it becomes a goal on the same account, the budget a plain limit.
    expect(await listBudgetFundMoves(h.database.db, h.ws)).toMatchObject([{ accountId: h.tagihan.id, movedTo: 'goal', state: 'done' }]);
    expect((await h.amount()).fund).toBeNull();
    expect(await h.move()).toEqual({ moved: 0, behind: [] });
  });

  it('a moved fund that comes back on the budget (the partner’s older word winning) is ended again on the next open', async () => {
    const h = await setup();
    const billId = await h.bill('Club fee');
    await h.fundedBudget(billId);
    const book = h.ws.bookId!;
    configureCapture(h.database, { standInDeviceId: true });
    await h.database.db.run(sql`INSERT OR IGNORE INTO shared_books (book_id, relay_book_id, epoch, member_id, state, shared_at) VALUES (${book}, 'relay-1', 1, 'member-1', 'active', '2026-10-01T00:00:00Z')`);
    await h.database.db.run(sql`INSERT INTO book_devices (book_id, device_id, member_id, name, sign_jwk, agree_jwk, added_at, removed_at, app_version)
      VALUES (${book}, 'partner-phone', 'member-2', 'Partner phone', '{}', '{}', '2026-10-01T00:00:00Z', NULL, '0.5.21')`);
    const amountId = (await h.amount()).id;
    const [before] = await h.database.db.values<[string, string, number, string | null]>(
      sql`SELECT fund_account_id, fund_started_month, fund_opening_minor, fund_marks FROM budget_amounts WHERE id = ${amountId}`,
    );
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    expect(await h.move()).toEqual({ moved: 1, behind: [] });
    const moved = await h.counts();
    const onBill = await sinkingFundOf(h.database, h.ws, billId, MOVE_DAY);
    expect(onBill).toMatchObject({ accountId: h.tagihan.id, savedMinor: 750_000 });

    // The partner's phone's older edit of the amount wins over the move's ending: the budget's fund is back as it was.
    const [account, started, opening, marks] = before!;
    await h.database.db.run(sql`UPDATE budget_amounts SET fund_account_id = ${account}, fund_started_month = ${started}, fund_opening_minor = ${opening}, fund_marks = ${marks} WHERE id = ${amountId}`);
    expect((await h.amount()).fund).not.toBeNull();

    // The next open ends it again: nothing moved a second time, the bill's fund as it was, the money aside counted once.
    vi.setSystemTime(new Date('2026-12-16T12:00:00'));
    expect(await h.move()).toEqual({ moved: 0, behind: [] });
    expect((await h.amount()).fund).toBeNull();
    expect(await budgetFundClaims(h.database, h.ws, '2026-12-16')).toEqual([]);
    expect(await h.counts()).toEqual(moved);
    expect(await sinkingFundOf(h.database, h.ws, billId, MOVE_DAY)).toEqual(onBill);
    expect((await setAsideView(h.database, h.ws, h.tagihan.id, { date: '2026-12-16' }))!.setAsideMinor).toBe(750_000);
    expect(await listBudgetFundMoves(h.database.db, h.ws)).toHaveLength(1);
  });
});

describe('migration 0149', () => {
  it('adds the moves record, empty', async () => {
    const h = await setup();
    expect(await h.database.db.values(sql`SELECT COUNT(*) FROM budget_fund_moves`)).toEqual([[0]]);
    expect(await h.database.db.values(sql`SELECT COUNT(*) FROM schema_migrations WHERE version = 149`)).toEqual([[1]]);
  });
});

describe('review fixes', () => {
  it('1: a bill already paid for this round saves for the next one: due a year on, the monthly over the months to it', async () => {
    const h = await setup();
    const billId = await saveExpenseTemplate(h.database, h.ws, { name: 'Club year', categoryAccountId: h.club.id, moneyAccountId: h.bca.id, amountMinor: 1_200_000, dayOfMonth: 20, repeat: 'yearly', repeatMonth: 12 });
    await saveBudgetAmounts(h.database, h.ws, { categoryAccountId: h.club.id, amounts: [{ amountMinor: 1_200_000, frequency: 'months', every: 12, startsIn: '2027-12', copiedFromTemplateId: billId, fund: { accountId: h.tagihan.id } }] }, '2026-11-27');
    vi.setSystemTime(new Date('2026-12-01T12:00:00'));
    await recordBillPayments(h.database, h.ws, { paidOn: '2026-12-01', payments: [{ templateId: billId, billMonth: '2026-12', amountMinor: 1_200_000, moneyAccountId: h.bca.id }] });
    vi.setSystemTime(new Date('2026-12-04T12:00:00'));
    await moveBudgetFundsOnOpen(h.database, h.ws, '2026-12-04');
    const fund = (await listSinkingFunds(h.database.db, h.ws)).find((f) => f.billId === billId)!;
    expect(fund.startedMonth).toBe('2027-01');
    expect(fund.monthlyMinor).toBeLessThan(200_000);
  });

  it('4: one fund that cannot move does not stop the others', async () => {
    const h = await setup();
    await h.fundedBudget();
    const other = await createAccount(h.database, h.ws, { name: 'Swimming', kind: 'expense', subtype: 'category', currency: null });
    await saveBudgetAmounts(h.database, h.ws, { categoryAccountId: other.id, amounts: [{ amountMinor: 600_000, frequency: 'months', every: 6, startsIn: '2027-01', fund: { accountId: h.tagihan.id } }] }, '2026-11-27');
    // The club's move already chose a bill that is gone.
    const amountId = (await h.amount()).id;
    const { stableId } = await import('../src/self/stable-id');
    await h.database.db.run(sql`INSERT INTO budget_fund_moves (id, workspace_id, amount_id, category_id, account_id, started_month, held_minor, moved_on, moved_to, target_id, state, created_at)
      VALUES (${await stableId(amountId, 'fund-move:2026-11')}, ${h.ws.workspaceId}, ${amountId}, ${h.club.id}, ${h.tagihan.id}, '2026-11', 750000, ${MOVE_DAY}, 'bill', 'a-bill-gone', 'pending', ${MOVE_DAY})`);
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    expect((await h.move()).moved).toBe(1);
    expect((await h.amount()).fund).not.toBeNull();
  });

  it('4: a redo never sets a goal\'s earmark back over what it reserved since', async () => {
    const h = await setup();
    await h.fundedBudget();
    vi.setSystemTime(new Date(`${MOVE_DAY}T12:00:00`));
    await h.move();
    const [move] = await listBudgetFundMoves(h.database.db, h.ws);
    await h.database.db.run(sql`UPDATE goal_earmarks SET amount_minor = 900000 WHERE goal_id = ${move!.targetId}`);
    await h.database.db.run(sql`UPDATE budget_amounts SET fund_account_id = ${h.tagihan.id}, fund_started_month = '2026-11' WHERE id = ${(await h.amount()).id}`);
    await h.database.db.run(sql`UPDATE budget_fund_moves SET state = 'pending'`);
    await h.move();
    expect(await h.database.db.values(sql`SELECT amount_minor FROM goal_earmarks WHERE goal_id = ${move!.targetId}`)).toEqual([[900_000]]);
  });

  it('5: a bill whose fund was put aside waiting for a budget saves up again, once', async () => {
    const h = await setup();
    const billId = await saveExpenseTemplate(h.database, h.ws, { name: 'Club fee', categoryAccountId: h.club.id, moneyAccountId: h.bca.id, amountMinor: 1_500_000, dayOfMonth: 8, repeat: 'months', repeatMonth: 1, repeatEvery: 6, fund: { accountId: h.tagihan.id } });
    await archiveSinkingFund(h.database.db, h.ws, billId, 'awaiting-budget', null, '2027-01-08T10:00:00.000Z');
    vi.setSystemTime(new Date('2027-01-10T12:00:00'));
    await moveBudgetFundsOnOpen(h.database, h.ws, '2027-01-10');
    expect((await listSinkingFunds(h.database.db, h.ws)).map((f) => [f.billId, f.startedMonth, f.accountId])).toEqual([[billId, '2027-01', h.tagihan.id]]);
    expect(await h.database.db.values(sql`SELECT archived_reason FROM sinking_funds WHERE archived_at IS NOT NULL`)).toEqual([['paid']]);
  });
});

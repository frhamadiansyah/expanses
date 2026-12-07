import { addMonths, isoDate, monthOf, monthsBetween, periodMonthOf, recalcMonthly, sinkingPlan } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { inBook, type WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { stableId } from '../self/stable-id';
import { withCapture } from '../sync/capture';
import { meetsVersion, SHARED_BILL_FUNDS_MIN_APP_VERSION, SINKING_BILL_MIN_APP_VERSION } from '../sync/events/version';
import { phonesBehindOf } from '../sync/weekly-bills';
import { bookOfCategory, hasBooks } from './books';
import { budgetAmountCopiedFrom, budgetFundClaims, type BudgetFundClaim, storedBudgetFunds } from './budget-funds';
import { BudgetError, setBudgetAmountFund } from './budgets';
import { privateFundMember } from '../sync/private-fund';
import { bookIsSharedTx } from './move-group';
import { budgetFundColumnsExist } from './share-tables';
import { billCurrencies } from './bill-currency';
import { billRoundSettled, listExpenseTemplates, renewBillFundTx, saveExpenseTemplate } from './expense-templates';
import { contextOf, listWorkspaces } from './workspaces';
import { billMonthStartOf } from './month-start';
import { saveGoalMonthly } from './goal-monthly';
import { saveEarmark, saveGoal } from './goals';
import { awaitingBudgetFunds, listSinkingFunds, sinkingArchiveExists, sinkingEntriesTableExists, writeSinkingFund } from './sinking-funds';
import { FROM_LINK, tickFromOf, writeTickMarkTx } from './set-aside-ticks';

/*
 * A sinking fund in one place: the bill (owner, 4 Dec 2026, 1A/4A, mockup "Sinking fund in one place"). Each budget
 * amount that still has a fund from before (0140) is moved on open — to its bill; with no bill in its category, to a bill
 * made from the amount (5 Dec 2026, 1A); with bills there that cannot take it, to a goal — and the budget stays a plain
 * spending limit. Nothing is lost: the same account, what the fund held carried over, the old fund
 * kept in `budget_fund_moves` (0149) before anything changes. The design note: .superpowers/sdd/sinking-fund-bill.
 */

export interface BudgetFundMove {
  id: string;
  amountId: string;
  categoryId: string;
  accountId: string;
  startedMonth: string;
  openingMinor: number;
  marks: string | null;
  heldMinor: number;
  movedOn: string;
  movedTo: 'bill' | 'goal';
  targetId: string;
  state: 'pending' | 'done';
}

export interface MoveRun {
  moved: number;
  /** Devices or phones on an older build, by name: nothing was moved while they are. */
  behind: string[];
}

async function movesTableExists(db: Db): Promise<boolean> {
  return (await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'budget_fund_moves'`)).length > 0;
}

/** The owner's other linked devices on a build before SINKING_BILL_MIN_APP_VERSION, by name. */
export async function devicesBehindSinkingBill(db: Db): Promise<string[]> {
  if ((await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'self_group'`)).length === 0) return [];
  const [group] = await db.values<[string, string]>(sql`SELECT device_id, state FROM self_group WHERE id = 1`);
  if (!group || group[1] !== 'active') return [];
  const rows = await db.values<[string, string, string | null]>(sql`SELECT device_id, name, app_version FROM self_devices WHERE removed_at IS NULL ORDER BY name, device_id`);
  return rows.filter(([id, , version]) => id !== group[0] && !meetsVersion(version, SINKING_BILL_MIN_APP_VERSION)).map(([, name]) => name || 'another device');
}

/** Every move kept, oldest first. */
export async function listBudgetFundMoves(db: Db, ws: WorkspaceContext): Promise<BudgetFundMove[]> {
  if (!(await movesTableExists(db))) return [];
  const rows = await db.values<[string, string, string, string, string, number, string | null, number, string, string, string, string]>(sql`
    SELECT id, amount_id, category_id, account_id, started_month, opening_minor, marks, held_minor, moved_on, moved_to, target_id, state
    FROM budget_fund_moves WHERE workspace_id = ${ws.workspaceId} ORDER BY created_at, id`);
  return rows.map(([id, amountId, categoryId, accountId, startedMonth, opening, marks, held, movedOn, movedTo, targetId, state]) => ({
    id,
    amountId,
    categoryId,
    accountId,
    startedMonth,
    openingMinor: Number(opening),
    marks,
    heldMinor: Number(held),
    movedOn,
    movedTo: movedTo as BudgetFundMove['movedTo'],
    targetId,
    state: state as BudgetFundMove['state'],
  }));
}

/** The accounts this phone holds money in (no placeholder of another member): only their funds are its to move. */
async function heldAccounts(db: Db, ws: WorkspaceContext): Promise<Map<string, string | null>> {
  const placeholders = (await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'book_member_accounts'`)).length > 0;
  const rows = await db.values<[string, string | null]>(
    placeholders
      ? sql`SELECT id, currency FROM accounts WHERE workspace_id = ${ws.workspaceId} AND kind = 'asset' AND id NOT IN (SELECT account_id FROM book_member_accounts)`
      : sql`SELECT id, currency FROM accounts WHERE workspace_id = ${ws.workspaceId} AND kind = 'asset'`,
  );
  return new Map(rows);
}

/** A category and every category under it. */
async function subtreeOf(db: Db, ws: WorkspaceContext, categoryId: string): Promise<Set<string>> {
  const rows = await db.values<[string, string | null]>(sql`SELECT id, parent_id FROM accounts WHERE workspace_id = ${ws.workspaceId} AND kind = 'expense'`);
  const out = new Set([categoryId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [id, parent] of rows) {
      if (parent && out.has(parent) && !out.has(id)) {
        out.add(id);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * The bill a fund moves to: the one its amount was copied from, else the one bill every few months or a year in the
 * budget's category or under it — active, a fixed amount in the account's money of at least what the fund holds, no
 * fund of its own running. Several: the one at the budget's amount. Still several, or none: null (a goal).
 */
async function billFor(database: Database, ws: WorkspaceContext, claim: BudgetFundClaim, currency: string): Promise<string | null> {
  const db = database.db;
  const under = await subtreeOf(db, ws, claim.categoryId);
  const running = new Set((await listSinkingFunds(db, ws)).map((fund) => fund.billId));
  const own = await billCurrencies(db, ws);
  const payers = new Map(await db.values<[string, string | null]>(sql`SELECT id, currency FROM accounts WHERE workspace_id = ${ws.workspaceId}`));
  const candidates = (await listExpenseTemplates(database, { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency })).filter(
    (bill) =>
      bill.active &&
      (bill.repeat === 'yearly' || bill.repeat === 'months') &&
      bill.amountMinor !== null &&
      bill.amountMinor >= claim.heldMinor &&
      under.has(bill.categoryAccountId) &&
      !running.has(bill.id) &&
      (own.get(bill.id) ?? payers.get(bill.moneyAccountId) ?? ws.baseCurrency) === currency,
  );
  const copied = claim.billId ? candidates.find((bill) => bill.id === claim.billId) : undefined;
  if (copied) return copied.id;
  if (candidates.length === 1) return candidates[0]!.id;
  const same = candidates.filter((bill) => bill.amountMinor === claim.targetMinor);
  return same.length === 1 ? same[0]!.id : null;
}

/** The id of the bill a move makes for a budget amount with no bill (1A): the same on every open and every device. */
const madeBillId = (amountId: string, startedMonth: string) => stableId(amountId, `fund-move-bill:${startedMonth}`);

/** The repeat a budget amount every few months or a year has, as a bill's: null for any other (no bill made for it). */
async function amountRepeat(db: Db, amountId: string): Promise<{ every: number } | null> {
  const [row] = await db.values<[string, number | null]>(sql`SELECT frequency, every_n FROM budget_amounts WHERE id = ${amountId}`);
  if (!row || row[0] !== 'months') return null;
  const every = Number(row[1] ?? 0);
  return every >= 2 && every <= 12 ? { every } : null;
}

/**
 * Whether a move makes a bill for its fund (1A): the budget amount repeats every few months or a year, and no active bill
 * every few months or a year is in its category or under it.
 */
async function billMadeFor(db: Db, ws: WorkspaceContext, claim: BudgetFundClaim): Promise<boolean> {
  if (!(await amountRepeat(db, claim.amountId))) return false;
  const under = await subtreeOf(db, ws, claim.categoryId);
  const bills = await db.values<[string]>(sql`
    SELECT category_account_id FROM expense_templates WHERE workspace_id = ${ws.workspaceId} AND active = 1 AND archived_at IS NULL AND repeat IN ('yearly', 'months')`);
  return !bills.some(([category]) => under.has(category));
}

/**
 * The bill a move with no bill makes (1A), before its fund goes there: the budget amount's name, amount, repeat and month,
 * paid from the account the fund is kept in. Made once: nothing when its id is a bill that was found, or one already made.
 */
async function makeBillOfMove(database: Database, ws: WorkspaceContext, move: BudgetFundMove, claim: BudgetFundClaim): Promise<void> {
  if (move.targetId !== (await madeBillId(move.amountId, move.startedMonth))) return;
  if ((await database.db.values(sql`SELECT 1 FROM expense_templates WHERE id = ${move.targetId}`)).length > 0) return;
  const repeat = await amountRepeat(database.db, move.amountId);
  if (!repeat) throw new Error('The budget amount a bill was to be made from no longer repeats every few months or a year');
  const repeatMonth = Number(claim.paidInMonth.slice(5, 7));
  await saveExpenseTemplate(database, ws, {
    id: move.targetId,
    name: claim.name,
    categoryAccountId: move.categoryId,
    moneyAccountId: move.accountId,
    amountMinor: claim.targetMinor,
    dayOfMonth: 1,
    ...(repeat.every === 12 ? { repeat: 'yearly' as const, repeatMonth } : { repeat: 'months' as const, repeatMonth, repeatEvery: repeat.every }),
  });
}

/** The bill's fund from the month after the move: Reserved what the budget's fund held, the rest over the months left. */
async function moveToBill(database: Database, ws: WorkspaceContext, move: BudgetFundMove, currency: string): Promise<void> {
  const bill = (await listExpenseTemplates(database, { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency })).find((each) => each.id === move.targetId);
  if (!bill || bill.amountMinor === null || bill.repeatMonth === null) throw new Error('The bill a sinking fund was moving to is gone');
  // The workspace month after the move's (owner, 7 Dec 2026, C3): what the budget's fund held was read for its workspace
  // month, that month's mark in it, so the bill's own months begin with the next one — from the 25th, a move on
  // 27 December (in "January") starts the bill in February, never January again.
  const startedMonth = addMonths(periodMonthOf(move.movedOn, await billMonthStartOf(database.db, ws, move.categoryId)), 1);
  let dueMonth = sinkingPlan({
    targetMinor: bill.amountMinor,
    today: move.movedOn,
    repeatMonth: bill.repeatMonth,
    dayOfMonth: bill.dayOfMonth,
    currency,
    repeatEvery: bill.repeat === 'months' ? bill.repeatEvery : null,
    startsMonth: bill.startsMonth,
  }).dueMonth;
  // The round still open (review, 4 Dec 2026): one already paid, or one before the fund starts, is not saved for.
  const every = bill.repeat === 'months' ? (bill.repeatEvery ?? 12) : 12;
  for (let step = 0; step < 6 && (dueMonth < startedMonth || (await billRoundSettled(database.db, ws, bill.id, dueMonth))); step += 1) dueMonth = addMonths(dueMonth, every);
  const monthly = recalcMonthly(bill.amountMinor - move.heldMinor, Math.max(1, monthsBetween(startedMonth, dueMonth)), currency);
  const openingId = await stableId(move.amountId, `fund-move-opening:${move.startedMonth}`);
  await database.transaction(async (tx) => {
    await writeSinkingFund(tx, ws, { billId: bill.id, accountId: move.accountId, monthlyMinor: monthly, startedMonth, custom: false });
    // b1: its months from its start need their ticks (Reserved holds what the budget's fund had saved).
    if (!(await tickFromOf(tx, ws, bill.id))) await writeTickMarkTx(tx, ws, { billId: bill.id, month: startedMonth, link: FROM_LINK });
    if (!(await sinkingEntriesTableExists(tx))) return;
    // Captured: in a shared workspace the bill's fund reaches the partner's phone (0150).
    await withCapture(tx, { entity: 'bill_fund_entry' }, async () => {
      await tx.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${bill.id} AND workspace_id = ${ws.workspaceId} AND kind = 'opening' AND id <> ${openingId}`);
      if (move.heldMinor > 0) {
        await tx.run(sql`INSERT OR REPLACE INTO sinking_fund_entries (id, bill_id, workspace_id, kind, month, amount_minor, occurred_on, created_at)
          VALUES (${openingId}, ${bill.id}, ${ws.workspaceId}, 'opening', NULL, ${move.heldMinor}, ${move.movedOn}, ${new Date().toISOString()})`);
      }
    });
  });
}

/** A goal of the same name, target and month, holding what the fund held, its Monthly kept in the same account. */
async function moveToGoal(database: Database, ws: WorkspaceContext, move: BudgetFundMove, claim: BudgetFundClaim): Promise<void> {
  const [made] = await database.db.values(sql`SELECT 1 FROM goals WHERE id = ${move.targetId}`);
  if (!made) {
    await saveGoal(database, ws, {
      id: move.targetId,
      name: claim.name,
      kind: 'other',
      growthBps: 0,
      returnBps: 0,
      currency: claim.currency,
      stages: [{ id: await stableId(move.amountId, `fund-move-stage:${move.startedMonth}`), name: claim.name, targetMinor: claim.targetMinor, targetMonths: null, dueOn: `${claim.paidInMonth}-01` }],
    });
  }
  // A redo never sets the earmark back: Monthly may have reserved more since (review, 4 Dec 2026).
  const [earmarked] = await database.db.values(sql`SELECT 1 FROM goal_earmarks WHERE goal_id = ${move.targetId} AND account_id = ${move.accountId}`);
  if (move.heldMinor > 0 && !earmarked) await saveEarmark(database, ws, { goalId: move.targetId, accountId: move.accountId, amountMinor: move.heldMinor }, { contributionId: await stableId(move.amountId, `fund-move-contribution:${move.startedMonth}`) });
  // From the month after: this month's mark is already in what it held.
  if (claim.monthlyMinor > 0) {
    await saveGoalMonthly(database, ws, { goalId: move.targetId, amountMinor: claim.monthlyMinor, keptInAccountId: move.accountId, day: 1 }, `${addMonths(monthOf(move.movedOn), 1)}-01`, { reserveNow: false });
  }
}

/** Why a budget's fund cannot move on this device now (owner, 7 Dec 2026, C1): nothing is moved, nor removed, then. */
export type FundMoveHold =
  /** Kept in an account another phone holds (the partner's own), or one this device cannot find: moved there. */
  | { kind: 'account'; accountName: string | null }
  /** A linked device, or another phone of its shared workspace, on a build before the move: named. */
  | { kind: 'behind'; names: string[] }
  /** A workspace that was shared and is no more: kept read-only, nothing moved there. */
  | { kind: 'read-only' }
  /** The move was tried and did not go through (its bill gone, a refusal): tried again later. */
  | { kind: 'failed' };

/** What a fund about to move is, and where it goes: what Remove budget says before it moves it (C1). */
export interface FundMovePlan {
  claim: BudgetFundClaim;
  /** The account's name on this device ("Budi’s account" for a partner's own); null when it cannot be said. */
  accountName: string | null;
  /** Where it goes (the bill's or the goal's name); null while it is held. */
  to: { kind: 'bill' | 'goal'; name: string } | null;
  hold: FundMoveHold | null;
}

/** One claim worked out to the point of moving: its record (found, or the one it would write), or why it is held. */
type Planned =
  | { claim: BudgetFundClaim; hold: FundMoveHold }
  | { claim: BudgetFundClaim; hold: null; move: BudgetFundMove; recorded: boolean; currency: string; book: string | null };

/** What every claim of one run reads alike: worked out once. */
interface MoveContext {
  owner: WorkspaceContext;
  devices: string[];
  held: Map<string, string | null>;
  stored: Awaited<ReturnType<typeof storedBudgetFunds>>;
  books: boolean;
  today: string;
}

async function moveContext(database: Database, ws: WorkspaceContext, today: string): Promise<MoveContext> {
  const owner: WorkspaceContext = { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency };
  return {
    owner,
    devices: await devicesBehindSinkingBill(database.db),
    held: await heldAccounts(database.db, owner),
    stored: await storedBudgetFunds(database.db, owner),
    books: await hasBooks(database.db),
    today,
  };
}

/**
 * One fund's move worked out, nothing written: the record already kept for it (its target fixed for good), or the one a
 * move today would write — to its bill, to a bill made from the amount (1A), or to a goal — or why it waits. The one
 * reading `moveBudgetFundsOnOpen` and Remove budget (C1) both go by, so the sheet names where the move will go.
 */
async function planMove(database: Database, ctx: MoveContext, claim: BudgetFundClaim): Promise<Planned> {
  const db = database.db;
  const { owner } = ctx;
  if (ctx.devices.length > 0) return { claim, hold: { kind: 'behind', names: ctx.devices } };
  const fund = ctx.stored.get(claim.amountId)?.fund;
  if (!fund || !ctx.held.has(claim.accountId)) return { claim, hold: { kind: 'account', accountName: await accountNameOf(db, claim.accountId) } };
  const currency = ctx.held.get(claim.accountId) ?? owner.baseCurrency;
  const book = ctx.books ? await bookOfCategory(db, claim.categoryId) : null;
  // A shared workspace (owner, 5 Dec 2026, "Family A"): a bill's fund now travels to the partner's phone (0150), so a
  // budget fund moves there as anywhere else — once every other phone in it reads bill funds. Until then it waits.
  // A workspace that was shared and is no more is kept read-only: nothing is moved there.
  if (book && (await bookIsSharedTx(db, book)) && !(await bookSharedActiveTx(db, book))) return { claim, hold: { kind: 'read-only' } };
  if (book) {
    const phones = await phonesBehindOf(db, book, (await bookIsSharedTx(db, book)) ? SHARED_BILL_FUNDS_MIN_APP_VERSION : SINKING_BILL_MIN_APP_VERSION);
    if (phones.length > 0) return { claim, hold: { kind: 'behind', names: phones } };
  }
  const id = await stableId(claim.amountId, `fund-move:${fund.startedMonth}`);
  const found = (await listBudgetFundMoves(db, owner)).find((each) => each.id === id);
  if (found) return { claim, hold: null, move: found, recorded: true, currency, book };
  // No bill in the category (owner, 5 Dec 2026, 1A): one is made from the budget amount, under an id worked out from
  // it, so a second open never makes a second one. Bills there that do not fit (several, or one with a fund of its
  // own already): a goal, as before. A record already made stays as it said — a goal from 0.5.20 stays a goal.
  const billId = (await billFor(database, owner, claim, currency)) ?? ((await billMadeFor(db, owner, claim)) ? await madeBillId(claim.amountId, fund.startedMonth) : null);
  const move: BudgetFundMove = {
    id,
    amountId: claim.amountId,
    categoryId: claim.categoryId,
    accountId: claim.accountId,
    startedMonth: fund.startedMonth,
    openingMinor: fund.openingMinor,
    marks: (await db.values<[string | null]>(sql`SELECT fund_marks FROM budget_amounts WHERE id = ${claim.amountId}`))[0]?.[0] ?? null,
    heldMinor: Math.max(0, Math.min(claim.heldMinor, claim.targetMinor)),
    movedOn: ctx.today,
    movedTo: billId ? 'bill' : 'goal',
    targetId: billId ?? (await stableId(claim.amountId, `fund-move-goal:${fund.startedMonth}`)),
    state: 'pending',
  };
  return { claim, hold: null, move, recorded: false, currency, book };
}

/**
 * Carries one planned move out: its record first (own write), then the bill's fund or the goal (ids the same on every
 * device), then the budget's fund ended as None ends it (captured), then the record marked done. Answers whether it went
 * through; one that did not is left for the next try and never stops the others.
 */
async function carryOut(database: Database, ctx: MoveContext, planned: Extract<Planned, { hold: null }>): Promise<boolean> {
  const db = database.db;
  const { owner } = ctx;
  const { claim, move, currency, book } = planned;
  if (!planned.recorded) {
    await db.run(sql`INSERT OR IGNORE INTO budget_fund_moves (id, workspace_id, amount_id, category_id, account_id, started_month, opening_minor, marks, held_minor, moved_on, moved_to, target_id, state, created_at)
      VALUES (${move.id}, ${owner.workspaceId}, ${move.amountId}, ${move.categoryId}, ${move.accountId}, ${move.startedMonth}, ${move.openingMinor}, ${move.marks}, ${move.heldMinor},
        ${move.movedOn}, ${move.movedTo}, ${move.targetId}, 'pending', ${new Date().toISOString()})`);
  }
  // One fund that cannot move (its bill gone, a refusal) is left for the next open and never stops the others.
  try {
    if (move.movedTo === 'bill') {
      await makeBillOfMove(database, book ? inBook(owner, book) : owner, move, claim);
      await moveToBill(database, owner, move, currency);
    } else await moveToGoal(database, owner, move, claim);
    await setBudgetAmountFund(database, book ? inBook(owner, book) : owner, claim.amountId, null, ctx.today);
    await db.run(sql`UPDATE budget_fund_moves SET state = 'done' WHERE id = ${move.id}`);
    return true;
  } catch (error) {
    console.warn(`A budget's sinking fund (${claim.name}) could not move yet`, error);
    return false;
  }
}

/**
 * Moves every budget fund kept in an account this phone holds (owner, 4 Dec 2026, 4A): its record first, then the bill's
 * fund or the goal (ids the same on every device), then the budget's fund ended as None ends it (captured: the partner's
 * and the linked devices' copies end too), then the record marked done. Nothing while another linked device, or another
 * phone of the budget's shared workspace, is on a build before SINKING_BILL_MIN_APP_VERSION. Run on open; asking again
 * changes nothing.
 */
export async function moveBudgetFundsOnOpen(database: Database, ws: WorkspaceContext, today: string = isoDate()): Promise<MoveRun> {
  const db = database.db;
  const run: MoveRun = { moved: 0, behind: [] };
  if (!(await movesTableExists(db))) return run;
  const devices = await devicesBehindSinkingBill(db);
  if (devices.length > 0) return { moved: 0, behind: devices };
  const owner: WorkspaceContext = { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency };
  await restartAwaitingBillFunds(database, owner);
  await endReturnedFunds(database, owner, today);
  const claims = await budgetFundClaims(database, owner, today);
  if (claims.length === 0) return run;
  const ctx = await moveContext(database, ws, today);
  for (const claim of claims) {
    const planned = await planMove(database, ctx, claim);
    if (planned.hold) {
      if (planned.hold.kind === 'behind') for (const name of planned.hold.names) if (!run.behind.includes(name)) run.behind.push(name);
      continue;
    }
    if (await carryOut(database, ctx, planned)) run.moved += 1;
  }
  return run;
}

/** The ids of a category's budget amounts in the workspace: none on a database from before budgets' funds (0140). */
async function amountIdsOf(db: Db, ws: WorkspaceContext, categoryAccountId: string): Promise<string[]> {
  if (!(await budgetFundColumnsExist(db))) return [];
  return (
    await db.values<[string]>(sql`SELECT a.id FROM budget_amounts a JOIN budgets b ON b.id = a.budget_id
      WHERE b.workspace_id = ${ws.workspaceId} AND b.category_account_id = ${categoryAccountId} ORDER BY a.id`)
  ).map(([id]) => id);
}

/**
 * The running funds (0140, never moved) of these budget amounts that hold money on an account — what removing them would
 * free (owner, 7 Dec 2026, C1) — each with where it would move and, when it cannot move on this device now, why. A fund
 * that marks nothing on any account (in another money than its budget's, or its account lost here) is no claim: it frees
 * nothing, so it is not listed. Empty before 0149.
 */
export async function fundsLeavingWith(database: Database, ws: WorkspaceContext, amountIds: readonly string[], today: string = isoDate()): Promise<FundMovePlan[]> {
  if (amountIds.length === 0 || !(await movesTableExists(database.db))) return [];
  const wanted = new Set(amountIds);
  const claims = (await budgetFundClaims(database, ws, today)).filter((claim) => wanted.has(claim.amountId));
  if (claims.length === 0) return [];
  const ctx = await moveContext(database, ws, today);
  const bills = new Map((await listExpenseTemplates(database, { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency }, { withArchived: true })).map((bill) => [bill.id, bill.name]));
  const out: FundMovePlan[] = [];
  for (const claim of claims) {
    const planned = await planMove(database, ctx, claim);
    const accountName = await accountNameOf(database.db, claim.accountId);
    if (planned.hold) {
      out.push({ claim, accountName, to: null, hold: planned.hold });
      continue;
    }
    const { move } = planned;
    // A bill made for it (1A) takes the budget's name, as `makeBillOfMove` names it; a goal too.
    const name = move.movedTo === 'bill' ? (bills.get(move.targetId) ?? claim.name) : ((await goalNameOf(database.db, move.targetId)) ?? claim.name);
    out.push({ claim, accountName, to: { kind: move.movedTo, name }, hold: null });
  }
  return out;
}

/** `fundsLeavingWith` for every amount of a category's budget: what Remove budget asks about first (C1). */
export async function budgetFundsLeaving(database: Database, ws: WorkspaceContext, categoryAccountId: string, today: string = isoDate()): Promise<FundMovePlan[]> {
  return fundsLeavingWith(database, ws, await amountIdsOf(database.db, ws, categoryAccountId), today);
}

/**
 * Moves the running funds of budget amounts about to go — Remove budget, a budget removed on Edit budgets, an amount
 * left out of its budget — exactly as `moveBudgetFundsOnOpen` moves them, before they go (owner, 7 Dec 2026, C1: "Remove
 * budget never frees reserved money"). A budget amount's fund lives on its row, so deleting the row would end the fund
 * and free the money it reserved, with no bill ever getting it. Each move is its own safe steps (record, target, end,
 * done); the removal comes after, so a stop between leaves the fund moved and the budget still there — never lost. One
 * that cannot move here now refuses the whole removal (FUND_NOT_MOVED), in words: nothing is moved or removed by halves
 * for a fund held elsewhere.
 */
export async function moveFundsBeforeRemoving(database: Database, ws: WorkspaceContext, amountIds: readonly string[], today: string = isoDate()): Promise<number> {
  const plans = await fundsLeavingWith(database, ws, amountIds, today);
  const held = plans.find((plan) => plan.hold);
  if (held) throw new BudgetError('FUND_NOT_MOVED', fundHoldWords(held), held.claim.categoryId);
  if (plans.length === 0) return 0;
  const ctx = await moveContext(database, ws, today);
  let moved = 0;
  for (const plan of plans) {
    const planned = await planMove(database, ctx, plan.claim);
    if (planned.hold || !(await carryOut(database, ctx, planned))) throw new BudgetError('FUND_NOT_MOVED', fundHoldWords({ ...plan, hold: planned.hold ?? { kind: 'failed' } }), plan.claim.categoryId);
    moved += 1;
  }
  return moved;
}

/** `moveFundsBeforeRemoving` for every amount of a category's budget. */
export async function moveBudgetFundsBeforeRemoving(database: Database, ws: WorkspaceContext, categoryAccountId: string, today: string = isoDate()): Promise<number> {
  return moveFundsBeforeRemoving(database, ws, await amountIdsOf(database.db, ws, categoryAccountId), today);
}

/**
 * Why a fund cannot move here now, as Remove budget says it (owner, 7 Dec 2026, C1; impersonal, never "you"): where to
 * remove it instead, or what it waits for.
 */
export function fundHoldWords(plan: Pick<FundMovePlan, 'accountName' | 'hold'>): string {
  const hold = plan.hold;
  if (!hold) return '';
  if (hold.kind === 'account') {
    const name = hold.accountName ?? plan.accountName;
    return name ? `Its sinking fund is kept in ${name}. Remove it on the phone that holds ${name}.` : 'Its sinking fund is kept in an account on another device. Remove it on the device that holds that account.';
  }
  if (hold.kind === 'behind') return `Update cicis on ${hold.names.join(' and ')} first: its sinking fund moves to a bill before the budget goes.`;
  if (hold.kind === 'read-only') return 'This workspace is no longer shared: its budgets stay as they are.';
  return 'Its sinking fund could not move to its bill yet. Nothing was removed; try again.';
}

/** An account as this device names it: its own name, or "Budi’s account" for a partner's own (a `private:` marker). */
async function accountNameOf(db: Db, accountId: string): Promise<string | null> {
  const [own] = await db.values<[string]>(sql`SELECT name FROM accounts WHERE id = ${accountId}`);
  if (own) return own[0];
  const member = privateFundMember(accountId);
  if (member === null) return null;
  const [named] = await db.values<[string]>(sql`SELECT name FROM book_members WHERE member_id = ${member} AND name <> '' LIMIT 1`).catch(() => [] as [string][]);
  return named ? `${named[0]}’s account` : null;
}

async function goalNameOf(db: Db, goalId: string): Promise<string | null> {
  const [row] = await db.values<[string]>(sql`SELECT name FROM goals WHERE id = ${goalId}`);
  return row?.[0] ?? null;
}

/** Whether a workspace's share is still on here (an unshared one is kept read-only, §8.6). */
async function bookSharedActiveTx(db: Db, bookId: string): Promise<boolean> {
  return (await db.values(sql`SELECT 1 FROM shared_books WHERE book_id = ${bookId} AND state = 'active' LIMIT 1`)).length > 0;
}

/**
 * A fund this phone moved that came back on the budget (a partner's older word on the amount, or an older linked
 * device's, won over the move's ending in a shared workspace): ended again, so it is never counted on the budget and on
 * its bill or goal at once for long. Only a fund from the same start month the move recorded; one set up later is
 * a fund of its own, moved by its own record.
 */
async function endReturnedFunds(database: Database, ws: WorkspaceContext, today: string): Promise<void> {
  const db = database.db;
  for (const move of await listBudgetFundMoves(db, ws)) {
    if (move.state !== 'done') continue;
    const [back] = await db.values<[string]>(sql`SELECT b.category_account_id FROM budget_amounts a JOIN budgets b ON b.id = a.budget_id
      WHERE a.id = ${move.amountId} AND a.fund_started_month = ${move.startedMonth}`);
    if (!back) continue;
    const book = (await hasBooks(db)) ? await bookOfCategory(db, back[0]) : null;
    try {
      await setBudgetAmountFund(database, book ? inBook(ws, book) : ws, move.amountId, null, today);
    } catch (error) {
      console.warn("A budget's sinking fund that came back after its move could not be ended yet", error);
    }
  }
}

/** `moveBudgetFundsOnOpen` in every workspace: after a pull, with the owner's devices linked. */
export async function moveBudgetFundsEverywhere(database: Database, today: string = isoDate()): Promise<MoveRun> {
  const total: MoveRun = { moved: 0, behind: [] };
  for (const workspace of await listWorkspaces(database)) {
    const done = await moveBudgetFundsOnOpen(database, contextOf(workspace), today);
    total.moved += done.moved;
    for (const name of done.behind) if (!total.behind.includes(name)) total.behind.push(name);
  }
  return total;
}

/**
 * A bill whose fund was put aside, paid, to wait for its budget to take it over (0141 'awaiting-budget') would never save
 * again now that budgets take nothing over (review, 4 Dec 2026): once, with no running fund and no budget fund, it starts
 * again in the same account from the month it was put aside, and the row is marked 'paid' so it is not asked again.
 */
async function restartAwaitingBillFunds(database: Database, ws: WorkspaceContext): Promise<void> {
  const db = database.db;
  if (!(await sinkingArchiveExists(db))) return;
  const running = new Set((await listSinkingFunds(db, ws)).map((fund) => fund.billId));
  for (const fund of await awaitingBudgetFunds(db, ws)) {
    const [at] = await db.values<[string]>(sql`SELECT archived_at FROM sinking_funds WHERE bill_id = ${fund.key}`);
    const budget = await budgetAmountCopiedFrom(db, ws, fund.billId);
    await database.transaction(async (tx) => {
      if (!running.has(fund.billId) && !budget?.stored.fund && at) await renewBillFundTx(tx, ws, fund.billId, fund.accountId, at[0].slice(0, 7));
      await withCapture(tx, { entity: 'bill_fund' }, () => tx.run(sql`UPDATE sinking_funds SET archived_reason = 'paid' WHERE bill_id = ${fund.key}`));
    });
    running.add(fund.billId);
  }
}

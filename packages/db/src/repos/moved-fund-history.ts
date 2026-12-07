import { addMonths, type BudgetFundFacts, monthsBetween, periodMonthOf, recalcMonthly } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { inBook, type WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { stableId } from '../self/stable-id';
import { bookOfCategory, hasBooks } from './books';
import { type BudgetFundMove, listBudgetFundMoves } from './budget-fund-moves';
import { fundSpendingReader, parsePins, readBudgetFund } from './budget-funds';
import { bookMoneyFor } from './book-currency';
import { monthStartFor } from './month-start';
import { budgetFundColumnsExist } from './share-tables';

/*
 * A budget's sinking fund after it moved to its bill or a goal (owner, 7 Dec 2026, C4; mockup
 * 2026-12-07-c-sinking-fund-flow.html, steps 12–14): Cashflow keeps the months before the move where they were. Before
 * the move, Cashflow counted the fund's months — October, November, December — each in its own month: the money flow's
 * Savings (a reserve on an everyday account, or the fund's share of its savings account) and the Essential · Lifestyle ·
 * Debts & savings split (its mark as spending in its category). The move ends the budget's fund (its amount keeps no
 * account, and Remove budget deletes it), and the bill's fund starts with one opening of everything it held — so October
 * and November lost their figures and December, the day of the move, got them all at once.
 *
 * Read here, never stored anew: the move's record (0149) keeps the old fund's account, start, carry-over, kept months and
 * what it held. Each month from its first to the move's own month reads what the old fund reserved in it — exactly as
 * before (the core walk over the budget amount, its kept months and the record's start) while the budget amount is
 * there; once it is removed, what it held over and above its carry-over, spread over those months as the fund's own rule
 * spreads a round (what is left ÷ the months left, rounded up). The bill's opening (or the goal's earmark) that carried
 * the money over is no new saving: it is counted in neither. The bill's own months add from the month after the move.
 * No money moves; nothing stored changes.
 *
 * The record is the owner's own (Link my devices), never the household's: the partner's phone never holds it. So in a
 * shared workspace no phone reads the months this way (`movedFundHistoryOn`), and both read one rule — the one before.
 */

/** One month a moved fund reserved before its move: its mark less what it paid that month, in its account's money. */
export interface MovedFundMonth {
  moveId: string;
  amountId: string;
  /** The budget's category: where the split counts the mark. */
  categoryId: string;
  accountId: string;
  /** YYYY-MM, the workspace month. */
  month: string;
  markMinor: number;
  paidMinor: number;
}

/**
 * Whether the months before a move are read back (C4): only in a workspace no household shares (owner's review, 7 Dec
 * 2026). The move's record (0149) travels to the owner's own linked devices alone, so on the partner's phone a shared
 * workspace's moves are not there: had the owner's phone read and sent (in its put_away rows) the months before a move,
 * the two phones' splits would differ for them. Shared — sharing or waiting on an invite — every phone keeps the rule
 * before it (the move month counts the bill fund's opening); left again, or never shared, the new one. Carrying the
 * history to the partner is a later step (it needs the months, or the record, in the household's own data).
 */
export async function movedFundHistoryOn(database: Database, ws: WorkspaceContext): Promise<boolean> {
  if (!ws.bookId) return true;
  const shared = await database.db
    .values(sql`SELECT 1 FROM shared_books WHERE book_id = ${ws.bookId} AND state IN ('active', 'needs_invite') LIMIT 1`)
    .catch(() => [] as unknown[][]);
  return shared.length === 0;
}

/** The moves whose fund counted in the workspace read: done, its category in it (every one with none open). */
async function movesHere(db: Db, ws: WorkspaceContext): Promise<BudgetFundMove[]> {
  const moves = (await listBudgetFundMoves(db, { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency })).filter((move) => move.state === 'done');
  if (moves.length === 0 || !ws.bookId) return moves;
  const inBookIds = new Set(
    (await db.values<[string]>(sql`SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId}`).catch(() => [] as [string][])).map(([id]) => id),
  );
  return moves.filter((move) => inBookIds.has(move.categoryId));
}

/** The workspace month a move was made in, by its budget's workspace's month start: the last month the old fund read. */
async function moveMonthOf(database: Database, ws: WorkspaceContext, move: BudgetFundMove): Promise<string> {
  const owner: WorkspaceContext = { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency };
  const book = (await hasBooks(database.db)) ? await bookOfCategory(database.db, move.categoryId) : null;
  return periodMonthOf(move.movedOn, await monthStartFor(database, book ? inBook(owner, book) : owner));
}

/**
 * The last month the old fund reserved in, by amount id: the move's own month (`moveMonthOf`). The split reads a moved
 * amount's months up to it from the move alone (`movedFundMonths`), never also from what the amount keeps.
 */
export async function movedUntilOf(database: Database, ws: WorkspaceContext): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const move of await movesHere(database.db, ws)) {
    const month = await moveMonthOf(database, ws, move);
    if ((out.get(move.amountId) ?? '') < month) out.set(move.amountId, month);
  }
  return out;
}

/** The facts the old fund was walked by, from its budget amount (still there) and the record; null when it cannot be. */
async function oldFundFacts(db: Db, move: BudgetFundMove, currency: string): Promise<BudgetFundFacts | null> {
  if (!(await budgetFundColumnsExist(db))) return null;
  const [row] = await db.values<[number, string, number | null, string | null, string | null, string | null]>(sql`
    SELECT amount_minor, frequency, every_n, starts_in, share_basis, fund_marks FROM budget_amounts WHERE id = ${move.amountId}`);
  if (!row) return null;
  const [amountMinor, frequency, every, startsIn, share, marks] = row;
  if (frequency !== 'months' || startsIn === null || share !== null || !every) return null;
  // The months the move kept on the amount (Way 2, every month before its own) over those the fund kept before it.
  return {
    amountMinor: Number(amountMinor),
    every: Number(every),
    startsIn,
    startedMonth: move.startedMonth,
    openingMinor: move.openingMinor,
    currency,
    pinned: { ...parsePins(move.marks), ...parsePins(marks) },
  };
}

/**
 * What each moved fund reserved in each of `months` up to its move (C4): mark and paid by month, for the moves of the
 * workspace read. A month after the move, or before the old fund's first, has none.
 */
export async function movedFundMonths(database: Database, ws: WorkspaceContext, months: readonly string[]): Promise<MovedFundMonth[]> {
  if (months.length === 0) return [];
  const moves = await movesHere(database.db, ws);
  if (moves.length === 0) return [];
  const wanted = new Set(months);
  const owner: WorkspaceContext = { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency };
  const spent = fundSpendingReader(database, owner);
  const out: MovedFundMonth[] = [];
  for (const move of moves) {
    const until = await moveMonthOf(database, ws, move);
    const first = addMonths(move.startedMonth, 1);
    const book = (await hasBooks(database.db)) ? await bookOfCategory(database.db, move.categoryId) : null;
    const currency = (await bookMoneyFor(database, book ? inBook(owner, book) : owner)).currency;
    const facts = await oldFundFacts(database.db, move, currency);
    const base = { moveId: move.id, amountId: move.amountId, categoryId: move.categoryId, accountId: move.accountId };
    if (facts) {
      // Exactly as the old fund read each month: its kept months as kept, the rest by its rule from its start.
      const read = [...wanted].filter((month) => month <= until && (month >= first || facts.pinned?.[month]));
      for (const month of read.sort()) {
        const state = (await readBudgetFund(facts, move.categoryId, month, month, spent)).month;
        if (state && (state.markMinor !== 0 || state.paidMinor !== 0)) out.push({ ...base, month, markMinor: state.markMinor, paidMinor: state.paidMinor });
      }
      continue;
    }
    // The budget amount is gone (removed after the move): what the fund held over its carry-over, spread over its months
    // as its rule spreads a round — exact for a fund that marked the same each month, as a steady one does.
    const count = monthsBetween(first, until) + 1;
    let left = Math.max(0, move.heldMinor - move.openingMinor);
    for (let i = 0; i < count && left > 0; i += 1) {
      const month = addMonths(first, i);
      const mark = Math.min(left, recalcMonthly(left, count - i, currency));
      left -= mark;
      if (wanted.has(month) && mark > 0) out.push({ ...base, month, markMinor: mark, paidMinor: 0 });
    }
  }
  return out;
}

/**
 * The rows that carried a moved fund's money over — the bill fund's opening entry and the goal's earmark contribution,
 * by the ids the move writes them under — which Cashflow counts as no new saving (C4).
 */
export async function movedFundCarriedIds(database: Database, ws: WorkspaceContext): Promise<{ openings: Set<string>; contributions: Set<string> }> {
  const openings = new Set<string>();
  const contributions = new Set<string>();
  for (const move of await listBudgetFundMoves(database.db, { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency })) {
    if (move.movedTo === 'bill') openings.add(await stableId(move.amountId, `fund-move-opening:${move.startedMonth}`));
    else contributions.add(await stableId(move.amountId, `fund-move-contribution:${move.startedMonth}`));
  }
  return { openings, contributions };
}

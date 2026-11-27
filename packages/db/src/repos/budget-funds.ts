import { addMonths, type BudgetFundFacts, type BudgetFundMonth, budgetFundLine, budgetFundMonth, type FundLine, fundPaidInMonth, monthPeriod, periodMonthOf } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { inBook, type WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { bookMoneyFor } from './book-currency';
import { bookOfCategory, hasBooks, listBooks } from './books';
import { monthStartFor } from './month-start';
import { categoryTotalsIn } from './reports';
import { budgetFundColumnsExist } from './share-tables';

/*
 * A budget's sinking fund (0140), read: the account and the month it was set up in, stored on the amount; everything
 * else worked out from the day by core's budget/funds.ts, from the category's spending in the months the amount is due
 * in. Read the way the Budget page reads a month (`budgetSheetFor`): the workspace's months, its events counted in or
 * not, the category with everything under it.
 */

/** An amount's fund as stored. */
export interface BudgetAmountFund {
  accountId: string;
  /** YYYY-MM it was set up in; the first mark is the month after. */
  startedMonth: string;
}

/** A fund as a month reads it. */
export interface BudgetFundRead {
  /** The month's mark, what the fund paid in it and what it holds at its end; null in the month it was set up and before. */
  month: BudgetFundMonth | null;
  /** The Plan tab's figure: the month's mark, or the first mark while it has not begun (exact, no ≈). */
  planMinor: number;
  /** The grey line under the Sinking fund row, from the next mark on. */
  line: FundLine;
  /** YYYY-MM the fund saves for now: this round's month, or the next once it paid. */
  paidInMonth: string;
}

/** Each amount's fund as stored, by amount id. Empty before 0140. */
export async function storedBudgetFunds(db: Db, ws: WorkspaceContext): Promise<Map<string, BudgetAmountFund>> {
  if (!(await budgetFundColumnsExist(db))) return new Map();
  const rows = await db.values<[string, string, string]>(
    sql`SELECT id, fund_account_id, fund_started_month FROM budget_amounts WHERE workspace_id = ${ws.workspaceId} AND fund_account_id IS NOT NULL AND fund_started_month IS NOT NULL`,
  );
  return new Map(rows.map(([id, accountId, startedMonth]) => [id, { accountId, startedMonth }]));
}

/** Writes an amount's fund, or takes it away (null). */
export async function writeBudgetFundTx(db: Db, amountId: string, fund: BudgetAmountFund | null): Promise<void> {
  if (!(await budgetFundColumnsExist(db))) {
    if (fund) throw new Error('This database cannot keep a sinking fund on a budget yet');
    return;
  }
  await db.run(sql`UPDATE budget_amounts SET fund_account_id = ${fund?.accountId ?? null}, fund_started_month = ${fund?.startedMonth ?? null} WHERE id = ${amountId}`);
}

/**
 * What a category spent in a budget month, everything under it included, as the Budget page counts it: one reader for
 * a run of funds, each month read once. A fund in a workspace other than the open one (the account page reads every
 * workspace's) is read as its own workspace's page reads it.
 */
export function fundSpendingReader(database: Database, ws: WorkspaceContext) {
  const months = new Map<string, Promise<Map<string, number>>>();
  let parents: Promise<Map<string, string | null>> | null = null;
  const bookOf = new Map<string, Promise<WorkspaceContext>>();

  const scopeOf = (categoryId: string): Promise<WorkspaceContext> => {
    let held = bookOf.get(categoryId);
    if (!held) {
      held = (async () => {
        if (ws.bookId || !(await hasBooks(database.db))) return ws;
        const book = await bookOfCategory(database.db, categoryId);
        return book ? inBook(ws, book) : ws;
      })();
      bookOf.set(categoryId, held);
    }
    return held;
  };

  const totalsOf = (scope: WorkspaceContext, month: string): Promise<Map<string, number>> => {
    const key = `${scope.bookId ?? ''}|${month}`;
    let held = months.get(key);
    if (!held) {
      held = (async () => {
        const { from, to } = monthPeriod(month, await monthStartFor(database, scope));
        const narrow = scope.bookId !== undefined && (await hasBooks(database.db));
        const countEvents = narrow ? ((await listBooks(database, scope)).find((book) => book.id === scope.bookId)?.countEventsInBudget ?? false) : false;
        const totals = await categoryTotalsIn(database, scope, 'expense', from, to, { excludeEvents: !countEvents, billMonths: true });
        const out = new Map<string, number>();
        for (const row of totals.rows) out.set(row.accountId, (out.get(row.accountId) ?? 0) + row.amountBaseMinor);
        return out;
      })();
      months.set(key, held);
    }
    return held;
  };

  return async (categoryId: string, month: string): Promise<number> => {
    parents ??= database.db
      .values<[string, string | null]>(sql`SELECT id, parent_id FROM accounts WHERE workspace_id = ${ws.workspaceId} AND kind = 'expense'`)
      .then((rows) => new Map(rows));
    const parentOf = await parents;
    const totals = await totalsOf(await scopeOf(categoryId), month);
    let sum = 0;
    for (const [accountId, minor] of totals) {
      // The category itself and everything under it.
      for (let at: string | null | undefined = accountId, steps = 0; at && steps < 32; at = parentOf.get(at), steps += 1) {
        if (at === categoryId) {
          sum += minor;
          break;
        }
      }
    }
    return sum;
  };
}

/** The facts core walks for an amount every few months with a fund; null for any other amount (no fund then). */
export function fundFactsOf(
  amount: { amountMinor: number; frequency: string; every: number | null; startsIn: string | null; share: unknown },
  fund: BudgetAmountFund,
  currency: string,
): BudgetFundFacts | null {
  if (amount.frequency !== 'months' || amount.startsIn === null || amount.share || !amount.every) return null;
  return { amountMinor: amount.amountMinor, every: amount.every, startsIn: amount.startsIn, startedMonth: fund.startedMonth, currency };
}

/**
 * A fund read for `month` (the month on screen) and for `currentMonth` (today's, for the grey line and the month it is
 * paid in). The walk reads only the months the amount is due in, so a fund set up this year reads a handful of months.
 */
export async function readBudgetFund(
  facts: BudgetFundFacts,
  categoryId: string,
  month: string,
  currentMonth: string,
  spent: (categoryId: string, month: string) => Promise<number>,
): Promise<BudgetFundRead> {
  // The walk asks for the spending of the months it is due in, synchronously; they are read first.
  const last = month > currentMonth ? month : currentMonth;
  const due = new Map<string, number>();
  for (let at = facts.startsIn; at <= last; at = addMonths(at, facts.every)) {
    if (at > facts.startedMonth) due.set(at, await spent(categoryId, at));
  }
  // Due months before Starts in (counted back from it) inside the run are read too.
  for (let at = addMonths(facts.startsIn, -facts.every); at > facts.startedMonth; at = addMonths(at, -facts.every)) {
    if (at <= last) due.set(at, await spent(categoryId, at));
  }
  const spentIn = (at: string) => due.get(at) ?? 0;
  const state = budgetFundMonth(facts, month, spentIn);
  const now = budgetFundMonth(facts, currentMonth, spentIn);
  const first = budgetFundMonth(facts, addMonths(facts.startedMonth, 1), spentIn)!;
  return {
    month: state,
    planMinor: state ? state.markMinor : first.markMinor,
    line: budgetFundLine(facts, currentMonth, spentIn),
    paidInMonth: now ? fundPaidInMonth(facts, now) : first.dueMonth,
  };
}

/** A budget's fund as the account page lists it: what it holds today, what it saves for, and the month it is paid in. */
export interface BudgetFundClaim {
  amountId: string;
  categoryId: string;
  name: string;
  accountId: string;
  heldMinor: number;
  targetMinor: number;
  paidInMonth: string;
}

/**
 * Every budget's fund in the workspace, every workspace of it (a fund marks money in an account, whichever workspace its
 * budget is in), with what it holds on `date`: each read as its own workspace's Budget page reads that month.
 */
export async function budgetFundClaims(database: Database, ws: WorkspaceContext, date: string): Promise<BudgetFundClaim[]> {
  if (!(await budgetFundColumnsExist(database.db))) return [];
  const owner: WorkspaceContext = { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency };
  const rows = await database.db.values<[string, string, string, number, string, number | null, string | null, string | null, string, string]>(sql`
    SELECT a.id, b.category_account_id, c.name, a.amount_minor, a.frequency, a.every_n, a.starts_in, a.share_basis, a.fund_account_id, a.fund_started_month
    FROM budget_amounts a
    JOIN budgets b ON b.id = a.budget_id AND b.workspace_id = ${ws.workspaceId}
    JOIN accounts c ON c.id = b.category_account_id
    WHERE a.workspace_id = ${ws.workspaceId} AND a.fund_account_id IS NOT NULL AND a.fund_started_month IS NOT NULL
    ORDER BY c.name, a.id`);
  if (rows.length === 0) return [];
  const spent = fundSpendingReader(database, owner);
  const out: BudgetFundClaim[] = [];
  for (const [amountId, categoryId, name, amountMinor, frequency, every, startsIn, shareBasis, accountId, startedMonth] of rows) {
    const book = (await hasBooks(database.db)) ? await bookOfCategory(database.db, categoryId) : null;
    const scope = book ? inBook(owner, book) : owner;
    const [money, monthStart] = await Promise.all([bookMoneyFor(database, scope), monthStartFor(database, scope)]);
    const facts = fundFactsOf({ amountMinor: Number(amountMinor), frequency, every: every === null ? null : Number(every), startsIn, share: shareBasis }, { accountId, startedMonth }, money.currency);
    if (!facts) continue;
    const month = periodMonthOf(date, monthStart);
    const read = await readBudgetFund(facts, categoryId, month, month, spent);
    out.push({ amountId, categoryId, name, accountId, heldMinor: read.month?.heldMinor ?? 0, targetMinor: facts.amountMinor, paidInMonth: read.paidInMonth });
  }
  return out;
}

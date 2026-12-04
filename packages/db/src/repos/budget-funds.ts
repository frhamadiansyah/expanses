import {
  addMonths,
  type BudgetFundFacts,
  type BudgetFundMonth,
  budgetFundHeld,
  budgetFundLine,
  budgetFundMonth,
  type FundLine,
  fundDueFrom,
  fundPaidInMonth,
  fundStartsOn,
  fundWaiting,
  monthPeriod,
  periodMonthOf,
  type PinnedFundMonth,
  pinFundMonths,
} from '@expanses/core';
import { sql } from 'drizzle-orm';
import { inBook, type WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { bookMoneyFor } from './book-currency';
import { bookOfCategory, hasBooks, listBooks } from './books';
import { monthStartFor } from './month-start';
import { categoryTotalsIn } from './reports';
import { budgetFundColumnsExist } from './share-tables';
import { fundAccountRead, ownFundMarker } from '../sync/private-fund';

/*
 * A budget's sinking fund (0140), read: the account, the month it was set up in, what it carried over, and the months
 * kept as they were (Way 2), stored on the amount; everything else worked out from the day by core's budget/funds.ts,
 * from the category's spending in the months the amount is due in. Read the way the Budget page reads a month
 * (`budgetSheetFor`): the workspace's months, its events counted in or not, the category with everything under it.
 */

/** An amount's running fund as stored. */
export interface BudgetAmountFund {
  accountId: string;
  /** YYYY-MM it was set up in; the first mark is the month after. */
  startedMonth: string;
  /** What it held when set up: Already saved on the sheet, or a bill's own fund's savings, carried over. */
  openingMinor: number;
}

/** The months a fund marked, kept as they were: by YYYY-MM. */
export type FundPins = Record<string, PinnedFundMonth>;

/** A fund as a month reads it. */
export interface BudgetFundRead {
  /** The month's mark, what the fund paid in it and what it holds at its end; null in a month it marks nothing in. */
  month: BudgetFundMonth | null;
  /** The Plan tab's figure: the month's mark, or the first mark while it has not begun (exact, no ≈). */
  planMinor: number;
  /** The grey line under the Sinking fund row, from the next mark on; null once the fund has ended. */
  line: FundLine | null;
  /** YYYY-MM the fund saves for now: this round's month, or the next once it paid. */
  paidInMonth: string;
  /** What it holds in the month on screen: the month's end, or what was already saved in the month it was set up in. */
  heldMinor: number;
  /** Today it has reserved nothing yet and its first mark is still to come: it says when it starts (option 1). */
  waiting: boolean;
}

/** An amount's fund columns as stored: its running fund (account and start, read as a pair) and its kept months. */
export interface StoredFund {
  fund: BudgetAmountFund | null;
  pins: FundPins;
}

/** `fund_marks` read: {"YYYY-MM": [mark, due]}. Anything unreadable is no months kept. */
export function parsePins(text: string | null): FundPins {
  if (!text) return {};
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const out: FundPins = {};
    for (const [month, value] of Object.entries(raw)) {
      if (!/^\d{4}-\d{2}$/.test(month) || !Array.isArray(value)) continue;
      const mark = Number(value[0]);
      if (!Number.isSafeInteger(mark) || mark < 0) continue;
      out[month] = { markMinor: mark, due: Number(value[1]) === 1 };
    }
    return out;
  } catch {
    return {};
  }
}

/** `fund_marks` written: months in order, so two phones writing the same months write the same text. */
export function pinsText(pins: FundPins): string | null {
  const months = Object.keys(pins).sort();
  if (months.length === 0) return null;
  return JSON.stringify(Object.fromEntries(months.map((month) => [month, [pins[month]!.markMinor, pins[month]!.due ? 1 : 0]])));
}

/**
 * Each amount's fund columns, by amount id: only amounts with a running fund or kept months. An account without its
 * start month (a mix two phones' edits could leave) is no running fund, on every phone alike. Empty before 0140.
 */
export async function storedBudgetFunds(db: Db, ws: WorkspaceContext): Promise<Map<string, StoredFund>> {
  if (!(await budgetFundColumnsExist(db))) return new Map();
  const rows = await db.values<[string, string | null, string | null, number | null, string | null]>(
    sql`SELECT id, ${fundAccountRead(sql`fund_account_id`)}, fund_started_month, fund_opening_minor, fund_marks FROM budget_amounts
        WHERE workspace_id = ${ws.workspaceId} AND ((fund_account_id IS NOT NULL AND fund_started_month IS NOT NULL) OR fund_marks IS NOT NULL)`,
  );
  return new Map(
    rows.map(([id, accountId, startedMonth, opening, marks]) => [
      id,
      { fund: accountId && startedMonth ? { accountId, startedMonth, openingMinor: Math.max(0, Number(opening ?? 0)) } : null, pins: parsePins(marks) },
    ]),
  );
}

/** Writes an amount's fund columns, all four together: its running fund (or none) and its kept months. */
export async function writeBudgetFundTx(db: Db, amountId: string, stored: StoredFund): Promise<void> {
  if (!(await budgetFundColumnsExist(db))) {
    if (stored.fund) throw new Error('This database cannot keep a sinking fund on a budget yet');
    return;
  }
  const { fund } = stored;
  await db.run(sql`UPDATE budget_amounts SET fund_account_id = ${fund?.accountId ?? null}, fund_started_month = ${fund?.startedMonth ?? null},
    fund_opening_minor = ${fund?.openingMinor ?? 0}, fund_marks = ${pinsText(stored.pins)} WHERE id = ${amountId}`);
}

/**
 * What a category spent in a budget month, everything under it included, as the Budget page counts it: one reader for
 * a run of funds, each month read once. A fund in a workspace other than the open one (the account page reads every
 * workspace's) is read as its own workspace's page reads it.
 */
export function fundSpendingReader(database: Database, ws: WorkspaceContext, excludeTransactionId: string | null = null) {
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
        // Read as if this transaction had not been recorded (how an edit asks about itself).
        if (excludeTransactionId) {
          const lines = await database.db.values<[string, number]>(sql`
            SELECT e.account_id, e.amount_base_minor FROM entries e JOIN transactions t ON t.id = e.transaction_id
            WHERE e.transaction_id = ${excludeTransactionId} AND t.status = 'posted' AND t.occurred_on BETWEEN ${from} AND ${to}`);
          for (const [accountId, minor] of lines) if (out.has(accountId)) out.set(accountId, out.get(accountId)! - Number(minor));
        }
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

/**
 * The facts core walks for an amount: its running fund (an amount every few months only) and its kept months. Null when
 * it has neither.
 */
export function fundFactsOf(
  amount: { amountMinor: number; frequency: string; every: number | null; startsIn: string | null; share: unknown },
  stored: StoredFund | null,
  currency: string,
): BudgetFundFacts | null {
  if (!stored) return null;
  const takes = amount.frequency === 'months' && amount.startsIn !== null && !amount.share && Boolean(amount.every);
  const fund = takes ? stored.fund : null;
  if (!fund && Object.keys(stored.pins).length === 0) return null;
  return {
    amountMinor: amount.amountMinor,
    every: takes ? amount.every! : 1,
    startsIn: takes ? amount.startsIn! : '2000-01',
    startedMonth: fund?.startedMonth ?? null,
    openingMinor: fund?.openingMinor ?? 0,
    currency,
    pinned: stored.pins,
  };
}

/** The spending of every month the walk may pay in, up to `last`, read first: the walk asks for it synchronously. */
async function dueSpending(facts: BudgetFundFacts, categoryId: string, last: string, spent: (categoryId: string, month: string) => Promise<number>): Promise<(month: string) => number> {
  const due = new Map<string, number>();
  for (const [month, pin] of Object.entries(facts.pinned ?? {})) if (pin.due && month <= last) due.set(month, await spent(categoryId, month));
  if (facts.startedMonth !== null) {
    for (let at = fundDueFrom(facts, addMonths(facts.startedMonth, 1)); at <= last; at = addMonths(at, Math.max(1, facts.every))) {
      if (!due.has(at)) due.set(at, await spent(categoryId, at));
    }
  }
  return (month) => due.get(month) ?? 0;
}

/**
 * A fund read for `month` (the month on screen) and for `currentMonth` (today's, for the grey line and the month it is
 * paid in). Only the months the amount is due in are read.
 */
export async function readBudgetFund(
  facts: BudgetFundFacts,
  categoryId: string,
  month: string,
  currentMonth: string,
  spent: (categoryId: string, month: string) => Promise<number>,
): Promise<BudgetFundRead> {
  const spentIn = await dueSpending(facts, categoryId, month > currentMonth ? month : currentMonth, spent);
  const state = budgetFundMonth(facts, month, spentIn);
  const now = budgetFundMonth(facts, currentMonth, spentIn);
  const first = facts.startedMonth !== null ? budgetFundMonth(facts, addMonths(facts.startedMonth, 1), spentIn) : null;
  return {
    month: state,
    planMinor: state ? state.markMinor : (first?.markMinor ?? 0),
    line: facts.startedMonth !== null ? budgetFundLine(facts, currentMonth, spentIn) : null,
    paidInMonth: now ? fundPaidInMonth(facts, now) : (first?.dueMonth ?? currentMonth),
    heldMinor: budgetFundHeld(facts, month, spentIn),
    waiting: fundWaiting(facts, currentMonth),
  };
}

/** The months before `before` kept as the fund reads them now (Way 2), before a change is written. */
export async function pinsBefore(facts: BudgetFundFacts, categoryId: string, before: string, spent: (categoryId: string, month: string) => Promise<number>): Promise<FundPins> {
  const spentIn = await dueSpending(facts, categoryId, addMonths(before, -1), spent);
  return pinFundMonths(facts, before, spentIn);
}

/** A budget's fund as the account page and a bill's page list it: what it holds today, what it saves for, and when. */
export interface BudgetFundClaim {
  amountId: string;
  categoryId: string;
  name: string;
  accountId: string;
  /** The account's money, which the fund's figures are in. */
  currency: string;
  heldMinor: number;
  targetMinor: number;
  paidInMonth: string;
  /** This month's mark, or the first one before it begins: "Z a month". */
  monthlyMinor: number;
  line: FundLine | null;
  /** The bill the amount was copied from: its fund is this one (one fund per cost). */
  billId: string | null;
  /**
   * YYYY-MM-DD its first mark is made on, while it has reserved nothing yet (set up this month, nothing already saved):
   * its row says "Starts 25 Dec · … a month · paid in March" rather than an empty bar. Null once it holds or marks.
   */
  startsOn: string | null;
}

/**
 * Every budget's running fund in the workspace, every workspace of it (a fund marks money in an account, whichever
 * workspace its budget is in), with what it holds on `date`: each read as its own workspace's Budget page reads that
 * month. A fund whose account is not in the budget's money (its workspace changed money since) is not counted against
 * the account: the two are never compared across currencies.
 */
export async function budgetFundClaims(database: Database, ws: WorkspaceContext, date: string, excludeTransactionId: string | null = null): Promise<BudgetFundClaim[]> {
  if (!(await budgetFundColumnsExist(database.db))) return [];
  const owner: WorkspaceContext = { workspaceId: ws.workspaceId, baseCurrency: ws.baseCurrency };
  const rows = await database.db.values<
    [string, string, string, number, string, number | null, string | null, string | null, string, string, number | null, string | null, string | null, string | null]
  >(sql`
    SELECT a.id, b.category_account_id, c.name, a.amount_minor, a.frequency, a.every_n, a.starts_in, a.share_basis, a.fund_account_id, a.fund_started_month,
      a.fund_opening_minor, a.fund_marks, a.copied_from_template_id, f.currency
    FROM budget_amounts a
    JOIN budgets b ON b.id = a.budget_id AND b.workspace_id = ${ws.workspaceId}
    JOIN accounts c ON c.id = b.category_account_id
    LEFT JOIN accounts f ON f.id = a.fund_account_id
    WHERE a.workspace_id = ${ws.workspaceId} AND a.fund_account_id IS NOT NULL AND a.fund_started_month IS NOT NULL AND NOT ${ownFundMarker(sql`a.fund_account_id`)}
    ORDER BY c.name, a.id`);
  if (rows.length === 0) return [];
  const spent = fundSpendingReader(database, owner, excludeTransactionId);
  const out: BudgetFundClaim[] = [];
  for (const [amountId, categoryId, name, amountMinor, frequency, every, startsIn, shareBasis, accountId, startedMonth, opening, marks, billId, accountCurrency] of rows) {
    const book = (await hasBooks(database.db)) ? await bookOfCategory(database.db, categoryId) : null;
    const scope = book ? inBook(owner, book) : owner;
    const [money, monthStart] = await Promise.all([bookMoneyFor(database, scope), monthStartFor(database, scope)]);
    if ((accountCurrency ?? ws.baseCurrency) !== money.currency) continue;
    const stored: StoredFund = { fund: { accountId, startedMonth, openingMinor: Math.max(0, Number(opening ?? 0)) }, pins: parsePins(marks) };
    const facts = fundFactsOf({ amountMinor: Number(amountMinor), frequency, every: every === null ? null : Number(every), startsIn, share: shareBasis }, stored, money.currency);
    if (!facts || facts.startedMonth === null) continue;
    const month = periodMonthOf(date, monthStart);
    const read = await readBudgetFund(facts, categoryId, month, month, spent);
    out.push({
      amountId,
      categoryId,
      name,
      accountId,
      currency: money.currency,
      // Already saved is held from the day it is saved: in the month it was set up in too, before the first mark.
      heldMinor: read.heldMinor,
      targetMinor: facts.amountMinor,
      paidInMonth: read.paidInMonth,
      monthlyMinor: read.planMinor,
      line: read.line,
      billId,
      startsOn: read.waiting ? fundStartsOn(facts.startedMonth, monthStart) : null,
    });
  }
  return out;
}

/** The budget amount that owns a bill's fund: the first amount every few months copied from the bill, with its fund columns. */
export interface BillBudgetAmount {
  amountId: string;
  budgetId: string;
  categoryId: string;
  stored: StoredFund;
}

export async function budgetAmountCopiedFrom(db: Db, ws: WorkspaceContext, billId: string): Promise<BillBudgetAmount | null> {
  if (!(await budgetFundColumnsExist(db))) return null;
  const [row] = await db.values<[string, string, string, string | null, string | null, number | null, string | null]>(sql`
    SELECT a.id, a.budget_id, b.category_account_id, ${fundAccountRead(sql`a.fund_account_id`)}, a.fund_started_month, a.fund_opening_minor, a.fund_marks
    FROM budget_amounts a JOIN budgets b ON b.id = a.budget_id
    WHERE a.workspace_id = ${ws.workspaceId} AND a.copied_from_template_id = ${billId} AND a.frequency = 'months' AND a.starts_in IS NOT NULL AND a.share_basis IS NULL
    ORDER BY a.created_at, a.id LIMIT 1`);
  if (!row) return null;
  const [amountId, budgetId, categoryId, accountId, startedMonth, opening, marks] = row;
  return {
    amountId,
    budgetId,
    categoryId,
    stored: { fund: accountId && startedMonth ? { accountId, startedMonth, openingMinor: Math.max(0, Number(opening ?? 0)) } : null, pins: parsePins(marks) },
  };
}

import {
  addMonths,
  DEFAULT_SPENDING_GUIDE,
  type EssentialSplit,
  essentialSplit,
  isoDate,
  isValidGuide,
  type MonthStartDay,
  monthPeriod,
  periodMonthOf,
  readGuide,
  type SpendingGuide,
} from '@expanses/core';
import { and, eq, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import { books } from '../schema-books';
import type { Database } from '../database';
import { calculatorInputs } from '../schema-health';
import type { Unconverted } from './book-currency';
import { resolvedCategoryNeeds } from './category-needs';
import { healthTablesExist } from './health-tables';
import { type FundRow, fundRowsIn } from './budgets';
import { monthStartFor } from './month-start';
import { categoryTotalsIn, type CategoryTotalsOptions, type EventTotal, eventTotalsIn } from './reports';
import { type SavedAndInvested, savedAndInvestedIn } from './flow-saved';

export interface EssentialSplitResult {
  split: EssentialSplit;
  /**
   * What the split counted as put away (`split.putAwayMinor`), told apart as the money flow draws it: Savings and
   * Investments. Both 0 in a business book.
   */
  putAway: { savingsMinor: number; investmentsMinor: number };
  /** The rows the split was read from: the income categories, and the spending ones with any sinking funds' months. */
  rows: { income: { accountId: string; amountBaseMinor: number }[]; spending: { accountId: string; amountBaseMinor: number }[] };
  currency: string;
  missing: Unconverted[];
  /** The events taken off the income first (`eventsApart`), biggest first; empty when none were. */
  events: EventTotal[];
}

/** No more months of sinking funds than this are read for one period: two years, the newest. */
const FUND_MONTHS_MAX = 24;

/**
 * The workspace months whose sinking funds a period counts: the period's own month when it is exactly one (any month,
 * as the Budget page reads it); otherwise each whole month inside it up to this month, the newest `FUND_MONTHS_MAX`.
 */
export function fundMonthsIn(from: string, to: string, monthStart: MonthStartDay, currentMonth: string): string[] {
  const first = periodMonthOf(from, monthStart);
  const own = monthPeriod(first, monthStart);
  if (own.from === from && own.to === to) return [first];
  const last = [periodMonthOf(to, monthStart), currentMonth].sort()[0]!;
  const months: string[] = [];
  for (let at = last; months.length < FUND_MONTHS_MAX && at >= first; at = addMonths(at, -1)) {
    const days = monthPeriod(at, monthStart);
    if (days.from >= from && days.to <= to) months.push(at);
  }
  return months.reverse();
}

/**
 * Essential · Lifestyle · Debts & savings over a period, read through exactly what Cashflow's two rings read: the
 * category totals on each side, bills in the month they came out, events held out unless the workspace counts them,
 * and the Paid with filter when one is on. No second definition of income or spending is made here.
 *
 * One way to count the month for every reader — Cashflow's Income page 2 and Overview, the Budget box, Financial health
 * (owner, 28 Nov 2026):
 *
 * `eventsApart`: when events are held out, what they cost in the period is taken off the income first, so a trip's
 * money is not read as kept. The three parts share the rest. Read through the same rows the rings would read with
 * events kept in (`eventTotalsIn`). With events counted (`excludeEvents` false) nothing is taken.
 *
 * Sinking funds: a budget with a fund counts its month's mark in its category's part, not its payment and not nothing —
 * each month's fund rows (`fundRowsIn`, what the Budget page reads), added to the spending. Where Cashflow leaves a
 * not-monthly bill's payment out (`leaveOutNotMonthly`), the payments under a funded category are read back in first,
 * so the fund's row replaces them exactly as on the Budget page; elsewhere a not-monthly payment stays left out. A Paid
 * with filter reads what one account paid, and a mark is paid by no account: no fund rows then.
 *
 * Debts & savings is what was put away or paid on debts (owner, 1 Dec 2026, D1): the spending marked so, and Savings
 * and Investments exactly as Cashflow › Overview's money flow reads them (`savedAndInvestedIn`, over the same period
 * and workspace, not narrowed by Paid with or Not monthly, as the flow does). A budget's sinking fund already counts
 * its month's mark in its category here, so what that fund reserved is not counted again as put away (`putAwayFor`).
 */
export async function essentialSplitIn(
  database: Database,
  ws: WorkspaceContext,
  from: string,
  to: string,
  /** `leaveOutNotMonthly`: Cashflow's own month, which leaves not-monthly bills out of its rings (see `categoryTotalsIn`). */
  opts: {
    excludeEvents: boolean;
    paidAccountId?: string;
    leaveOutNotMonthly?: boolean;
    eventsApart?: boolean;
  },
): Promise<EssentialSplitResult> {
  const read = { excludeEvents: opts.excludeEvents, billMonths: true, paidAccountId: opts.paidAccountId, leaveOutNotMonthly: opts.leaveOutNotMonthly };
  const apart = opts.eventsApart === true && opts.excludeEvents;
  const [income, spending, needs, events, funds, saved] = await Promise.all([
    categoryTotalsIn(database, ws, 'income', from, to, read),
    categoryTotalsIn(database, ws, 'expense', from, to, read),
    resolvedCategoryNeeds(database.db, ws),
    apart ? eventTotalsIn(database, ws, from, to, { billMonths: true, paidAccountId: opts.paidAccountId, leaveOutNotMonthly: opts.leaveOutNotMonthly }) : null,
    opts.paidAccountId ? [] : fundRowsOver(database, ws, from, to),
    savedAndInvestedIn(database, ws, { from, to }),
  ]);
  // A business book puts nothing away (owner review, 1 Dec 2026): accounts belong to the whole workspace, so its moves into
  // savings are the household's, not the business's — as Cashflow's business Overview already reads it.
  const business = ws.bookId ? (await database.db.select({ kind: books.kind }).from(books).where(eq(books.id, ws.bookId)))[0]?.kind === 'business' : false;
  const putAway = business ? { savingsMinor: 0, investmentsMinor: 0 } : putAwayFor(saved, funds.length > 0);
  const extra = funds.length > 0 && opts.leaveOutNotMonthly ? await paymentsUnderFunds(database, ws, from, to, read, spending.rows, funds) : [];
  const missing = new Map<string, string>();
  for (const row of [...income.missing, ...spending.missing, ...(events?.missing ?? []), ...saved.missing]) {
    const held = missing.get(row.currency);
    if (!held || row.onDate < held) missing.set(row.currency, row.onDate);
  }
  const spendingRows = (funds.length > 0 ? [...spending.rows, ...extra, ...funds] : spending.rows).map((row) => ({ accountId: row.accountId, amountBaseMinor: row.amountBaseMinor }));
  const incomeRows = await takeHomeRows(database, ws, income.rows);
  return {
    split: essentialSplit({
      // Take-home: the rows already hold each top-level category at nought at least (`takeHomeRows`).
      incomeMinor: incomeRows.reduce((sum, row) => sum + row.amountBaseMinor, 0),
      spending: spendingRows,
      needs,
      apartMinor: (events?.events ?? []).reduce((sum, event) => sum + event.amountMinor, 0),
      putAwayMinor: putAway.savingsMinor + putAway.investmentsMinor,
    }),
    putAway,
    rows: { income: incomeRows, spending: spendingRows },
    currency: spending.currency,
    missing: [...missing].map(([currency, onDate]) => ({ currency, onDate })),
    events: events?.events ?? [],
  };
}

/**
 * What the split counts as put away: Savings and Investments as `savedAndInvestedIn` reads them, less what budgets'
 * sinking funds hold when their months are already counted as spending in their categories (`fundsCounted`), so a fund
 * counts once (owner review, 1 Dec 2026): the reserve on an everyday account, and the money moved into the savings
 * account a fund is kept in, are not put away again.
 */
export function putAwayFor(saved: SavedAndInvested, fundsCounted: boolean): { savingsMinor: number; investmentsMinor: number } {
  const parts = saved.savingsParts;
  const savingsMinor = fundsCounted ? Math.max(0, parts.intoSavingsMinor - parts.intoFundAccountsMinor + parts.goalReservesMinor + parts.billFundReservesMinor) : saved.savingsMinor;
  return { savingsMinor, investmentsMinor: saved.investmentsMinor };
}

/**
 * The income rows take-home is read from (owner re-review, 1 Dec 2026): each top-level income category at nought at
 * least — a loss on a sale is not negative pay. A top-level category whose rows, its own and its children's, come to
 * below nought is left out whole; one at nought or above keeps its rows, a child below nought netting inside it, as
 * Cashflow's ring and money flow draw it. So the rows add up to take-home (`takeHomeMinor` of the top-level totals).
 */
async function takeHomeRows(database: Database, ws: WorkspaceContext, rows: readonly { accountId: string; amountBaseMinor: number }[]): Promise<{ accountId: string; amountBaseMinor: number }[]> {
  if (rows.every((row) => row.amountBaseMinor >= 0)) return rows.map((row) => ({ accountId: row.accountId, amountBaseMinor: row.amountBaseMinor }));
  const parents = new Map(
    await database.db.values<[string, string | null]>(sql`SELECT id, parent_id FROM accounts WHERE workspace_id = ${ws.workspaceId} AND kind = 'income'`),
  );
  const rootOf = (id: string) => {
    let at = id;
    for (let steps = 0; steps < 32; steps += 1) {
      const parent = parents.get(at);
      if (!parent) break;
      at = parent;
    }
    return at;
  };
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(rootOf(row.accountId), (totals.get(rootOf(row.accountId)) ?? 0) + row.amountBaseMinor);
  return rows.filter((row) => (totals.get(rootOf(row.accountId)) ?? 0) >= 0).map((row) => ({ accountId: row.accountId, amountBaseMinor: row.amountBaseMinor }));
}

/** Every fund row of the months the period counts (`fundMonthsIn`), in one list. */
async function fundRowsOver(database: Database, ws: WorkspaceContext, from: string, to: string): Promise<FundRow[]> {
  const monthStart = await monthStartFor(database, ws);
  const months = fundMonthsIn(from, to, monthStart, periodMonthOf(isoDate(), monthStart));
  return [...(await fundRowsIn(database, ws, months)).values()].flat();
}

/**
 * The not-monthly payments Cashflow left out under each funded category (the category and everything under it): what
 * the same read counts with them kept in, less what it counted without. A fund's row takes off what the fund paid,
 * payment included, so the payment has to be counted first.
 */
async function paymentsUnderFunds(
  database: Database,
  ws: WorkspaceContext,
  from: string,
  to: string,
  read: CategoryTotalsOptions,
  without: readonly { accountId: string; amountBaseMinor: number }[],
  funds: readonly FundRow[],
): Promise<FundRow[]> {
  const kept = await categoryTotalsIn(database, ws, 'expense', from, to, { ...read, leaveOutNotMonthly: false });
  const parents = new Map(
    await database.db.values<[string, string | null]>(sql`SELECT id, parent_id FROM accounts WHERE workspace_id = ${ws.workspaceId} AND kind = 'expense'`),
  );
  const funded = new Set(funds.map((row) => row.accountId));
  const underFund = (id: string) => {
    for (let at: string | null | undefined = id, steps = 0; at && steps < 32; at = parents.get(at), steps += 1) if (funded.has(at)) return true;
    return false;
  };
  const counted = new Map(without.map((row) => [row.accountId, row.amountBaseMinor]));
  return kept.rows
    .filter((row) => underFund(row.accountId))
    .map((row) => ({ accountId: row.accountId, amountBaseMinor: row.amountBaseMinor - (counted.get(row.accountId) ?? 0) }))
    .filter((row) => row.amountBaseMinor !== 0);
}

/*
 * The guide is kept the way the debt plan's settings are: one row in `calculator_inputs` (0053), which already has a
 * row per workspace and kind. Each workspace the owner opens keeps its own, so the kind names the open one. A way of
 * reading the money, not a fact about it, so it stays on this device as the debt plan does.
 */
const GUIDE = 'spending_guide';
const guideKind = (ws: WorkspaceContext) => (ws.bookId ? `${GUIDE}:${ws.bookId}` : GUIDE);

export class SpendingGuideError extends Error {
  constructor(
    public readonly code: 'NO_TABLES' | 'INVALID',
    message: string,
  ) {
    super(message);
    this.name = 'SpendingGuideError';
  }
}

/** The open workspace's guide, or 50 / 30 / 20 when none was saved, the row cannot be read, or the database predates 0053. */
export async function getSpendingGuide(database: Database, ws: WorkspaceContext): Promise<SpendingGuide> {
  if (!(await healthTablesExist(database.db))) return DEFAULT_SPENDING_GUIDE;
  const [row] = await database.db
    .select()
    .from(calculatorInputs)
    .where(and(eq(calculatorInputs.workspaceId, ws.workspaceId), eq(calculatorInputs.kind, guideKind(ws))));
  if (!row) return DEFAULT_SPENDING_GUIDE;
  try {
    return readGuide(JSON.parse(row.inputsJson));
  } catch {
    return DEFAULT_SPENDING_GUIDE;
  }
}

/** Keeps the open workspace's guide. Three whole percents that add up to 100, or nothing is written. */
export async function saveSpendingGuide(database: Database, ws: WorkspaceContext, guide: SpendingGuide): Promise<void> {
  if (!(await healthTablesExist(database.db))) {
    throw new SpendingGuideError('NO_TABLES', 'This database is too old to keep a guide; reopen the app to update it');
  }
  if (!isValidGuide(guide)) throw new SpendingGuideError('INVALID', 'Essential, Lifestyle and Debts & savings must add up to 100%');
  const kept = { version: 1, essential: guide.essential, lifestyle: guide.lifestyle, debtsSavings: guide.debtsSavings };
  const row = { workspaceId: ws.workspaceId, kind: guideKind(ws), inputsJson: JSON.stringify(kept), updatedAt: new Date().toISOString() };
  await database.db
    .insert(calculatorInputs)
    .values(row)
    .onConflictDoUpdate({ target: [calculatorInputs.workspaceId, calculatorInputs.kind], set: { inputsJson: row.inputsJson, updatedAt: row.updatedAt } });
}

/** Back to 50 / 30 / 20: the saved row goes, so a later change of the default reaches this workspace too. */
export async function resetSpendingGuide(database: Database, ws: WorkspaceContext): Promise<void> {
  if (!(await healthTablesExist(database.db))) return;
  await database.db.delete(calculatorInputs).where(and(eq(calculatorInputs.workspaceId, ws.workspaceId), eq(calculatorInputs.kind, guideKind(ws))));
}

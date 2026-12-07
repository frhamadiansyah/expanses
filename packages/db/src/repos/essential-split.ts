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
import type { Database } from '../database';
import { calculatorInputs } from '../schema-health';
import type { Unconverted } from './book-currency';
import { resolvedCategoryNeeds } from './category-needs';
import { healthTablesExist } from './health-tables';
import { type FundRow, fundRowsIn } from './budgets';
import { monthStartFor } from './month-start';
import { categoryTotalsIn, type CategoryTotalsOptions, type EventTotal, eventTotalsIn } from './reports';
import { billFundPaidIn, takenByBillFund } from './bill-fund-paid';
import { billFundWalks, type SavedAndInvested, savedAndInvestedIn } from './flow-saved';

export interface EssentialSplitResult {
  split: EssentialSplit;
  /**
   * What the split counted as put away (`split.putAwayMinor`), told apart as the money flow draws it: Savings and
   * Investments, each what was recorded in this workspace (0145).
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
 * with filter reads what one account paid, and a mark is paid by no account: no fund rows then. A bill's own sinking fund
 * counts exactly so (owner, 7 Dec 2026, `billFundRowsIn`): each month's set-aside in the bill's category, and in the
 * month it pays the bill only what it did not hold.
 *
 * Debts & savings is what was put away or paid on debts (owner, 1 Dec 2026, D1): the spending marked so, and Savings
 * and Investments exactly as Cashflow › Overview's money flow reads them (`savedAndInvestedIn`, over the same period
 * and workspace, not narrowed by Paid with or Not monthly, as the flow does). A sinking fund — a budget's or a bill's —
 * already counts its month's mark in its category here, so what that fund reserved is not counted again as put away
 * (`putAwayFor`).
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
  // The months whose sinking funds count: none with a Paid with filter (a mark is paid by no account).
  const fundMonths = opts.paidAccountId ? { months: [], monthStart: 1 as MonthStartDay } : await fundMonthsOver(database, ws, from, to);
  const [income, spending, needs, events, funds, saved] = await Promise.all([
    categoryTotalsIn(database, ws, 'income', from, to, read),
    categoryTotalsIn(database, ws, 'expense', from, to, read),
    resolvedCategoryNeeds(database.db, ws),
    apart ? eventTotalsIn(database, ws, from, to, { billMonths: true, paidAccountId: opts.paidAccountId, leaveOutNotMonthly: opts.leaveOutNotMonthly }) : null,
    fundMonths.months.length > 0 ? fundRowsIn(database, ws, fundMonths.months).then((byMonth) => [...byMonth.values()].flat()) : [],
    savedAndInvestedIn(database, ws, { from, to }),
  ]);
  // Each workspace puts away only what was recorded in it (0145, owner 2 Dec 2026), a Business one included: its own
  // investments and savings, never the household's (`savedAndInvestedIn` reads the workspace alone).
  const extra = funds.length > 0 && opts.leaveOutNotMonthly ? await paymentsUnderFunds(database, ws, from, to, read, spending.rows, funds) : [];
  const billFunds = await billFundRowsIn(database, ws, fundMonths, read, spending.currency, funds);
  // Whenever the split reads funds' months, every fund's reserve is read as its months' spending, never also as put away
  // (with no fund at all the two readings are one): an opening or ＋ Reserve of a bill's fund counts in neither.
  const fundsCounted = fundMonths.months.length > 0;
  const putAway = putAwayFor(saved, fundsCounted);
  const missing = new Map<string, string>();
  for (const row of [...income.missing, ...spending.missing, ...(events?.missing ?? []), ...saved.missing]) {
    const held = missing.get(row.currency);
    if (!held || row.onDate < held) missing.set(row.currency, row.onDate);
  }
  const spendingRows = (fundsCounted ? [...spending.rows, ...extra, ...funds, ...billFunds] : spending.rows).map((row) => ({ accountId: row.accountId, amountBaseMinor: row.amountBaseMinor }));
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
 * What the split counts as put away: Savings and Investments as `savedAndInvestedIn` reads them, less what sinking funds
 * — budgets' and bills' own alike (owner, 7 Dec 2026) — hold when their months are already counted as spending in their
 * categories (`fundsCounted`), so a fund counts once (owner review, 1 Dec 2026): the reserve on an everyday account, and
 * the money moved into the savings account a fund is kept in, are not put away again.
 */
export function putAwayFor(saved: SavedAndInvested, fundsCounted: boolean): { savingsMinor: number; investmentsMinor: number } {
  const parts = saved.savingsParts;
  const savingsMinor = fundsCounted ? Math.max(0, parts.intoSavingsMinor - parts.intoFundAccountsMinor + parts.goalReservesMinor) : saved.savingsMinor;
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

/** The months the period counts sinking funds in (`fundMonthsIn`), and the day the workspace's months start on. */
async function fundMonthsOver(database: Database, ws: WorkspaceContext, from: string, to: string): Promise<{ months: string[]; monthStart: MonthStartDay }> {
  const monthStart = await monthStartFor(database, ws);
  return { months: fundMonthsIn(from, to, monthStart, periodMonthOf(isoDate(), monthStart)), monthStart };
}

/**
 * A bill's own sinking fund, counted as a budget's is (owner, 7 Dec 2026, mockup 2026-12-07-bill-fund-split.html): each
 * month's set-aside is spending in the bill's category (so its mark), what the money flow's Savings counts as its reserve
 * (`billFundWalks`, the same steps); the month the fund pays the bill, what it held comes off the payment
 * (`billFundPaidIn`, as the Budget page takes it off), so only what it did not hold counts there. Where Cashflow leaves
 * the not-monthly payment out (`leaveOutNotMonthly`), it is read back in first — unless a budget's fund above its
 * category already read it back (`paymentsUnderFunds`) — so the fund's taking replaces it exactly. A fund in another money
 * than the split's is no fund here, as the Plan reads it: its bill's payment is spent whole.
 */
async function billFundRowsIn(
  database: Database,
  ws: WorkspaceContext,
  fundMonths: { months: readonly string[]; monthStart: MonthStartDay },
  read: CategoryTotalsOptions,
  currency: string,
  budgetFunds: readonly FundRow[],
): Promise<FundRow[]> {
  const { months, monthStart } = fundMonths;
  if (months.length === 0) return [];
  const counted = new Set(months);
  const walks = (await billFundWalks(database, ws, isoDate(), ws.bookId ?? null)).filter((walk) => (walk.currency ?? ws.baseCurrency) === currency);
  const paidIn = await billFundPaidIn(database, ws, months, monthStart, currency);
  if (walks.length === 0 && [...paidIn.values()].every((list) => list.length === 0)) return [];
  const categoryOf = new Map(
    await database.db.values<[string, string | null]>(sql`SELECT id, category_account_id FROM expense_templates WHERE workspace_id = ${ws.workspaceId}`),
  );
  const out: FundRow[] = [];
  // Each month's set-aside, in the fund's month: what it really put by (B + b1), never past the bill's amount.
  for (const walk of walks) {
    const category = categoryOf.get(walk.billId);
    if (!category) continue;
    for (const step of walk.steps) if (step.month !== null && counted.has(step.month) && step.minor !== 0) out.push({ accountId: category, amountBaseMinor: step.minor });
  }
  // The rounds the funds paid: the payment read whole, less what the fund held, less what the split already counted of it.
  const underBudgetFund = read.leaveOutNotMonthly && budgetFunds.length > 0 ? await underFundsOf(database, ws, budgetFunds) : () => false;
  for (const month of months) {
    const { from, to } = monthPeriod(month, monthStart);
    for (const { billId, heldMinor } of paidIn.get(month)!) {
      const whole = (await categoryTotalsIn(database, ws, 'expense', from, to, { ...read, leaveOutNotMonthly: false, onlyBillIds: [billId] })).rows;
      const already = read.leaveOutNotMonthly ? new Map((await categoryTotalsIn(database, ws, 'expense', from, to, { ...read, onlyBillIds: [billId] })).rows.map((row) => [row.accountId, row.amountBaseMinor])) : null;
      const taken = takenByBillFund(whole, heldMinor);
      for (const row of whole) {
        const before = !already || underBudgetFund(row.accountId) ? row.amountBaseMinor : (already.get(row.accountId) ?? 0);
        const change = row.amountBaseMinor - before - (taken.get(row.accountId) ?? 0);
        if (change !== 0) out.push({ accountId: row.accountId, amountBaseMinor: change });
      }
    }
  }
  return out;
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
  const underFund = await underFundsOf(database, ws, funds);
  const counted = new Map(without.map((row) => [row.accountId, row.amountBaseMinor]));
  return kept.rows
    .filter((row) => underFund(row.accountId))
    .map((row) => ({ accountId: row.accountId, amountBaseMinor: row.amountBaseMinor - (counted.get(row.accountId) ?? 0) }))
    .filter((row) => row.amountBaseMinor !== 0);
}

/** Whether a category is a funded one or under it: a budget's fund pays the spending of its category and everything under it. */
async function underFundsOf(database: Database, ws: WorkspaceContext, funds: readonly FundRow[]): Promise<(id: string) => boolean> {
  const parents = new Map(
    await database.db.values<[string, string | null]>(sql`SELECT id, parent_id FROM accounts WHERE workspace_id = ${ws.workspaceId} AND kind = 'expense'`),
  );
  const funded = new Set(funds.map((row) => row.accountId));
  return (id: string) => {
    for (let at: string | null | undefined = id, steps = 0; at && steps < 32; at = parents.get(at), steps += 1) if (funded.has(at)) return true;
    return false;
  };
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

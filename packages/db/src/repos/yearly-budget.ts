import {
  amountSideRead,
  billMonthIn,
  billMonthName,
  type BudgetLine,
  budgetSheet,
  dueMonthsIn,
  dueMonthsOfYear,
  isCardCashbackKey,
  isExchangeResultKey,
  isOwedMonth,
  isoDate,
  isUncategorisedKey,
  monthsLeftInYear,
  nearestBudgeted,
  periodMonthOf,
  sharePaid,
  timesInYear,
  yearlyReading,
  type YearlyReading,
  yearMonths,
  yearPeriod,
} from '@expanses/core';
import { and, eq, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { accounts } from '../schema';
import { NOT_IN_A_SET } from '../schema-category-sets';
import { withCapture } from '../sync/capture';
import { bookMoneyFor, type Unconverted } from './book-currency';
import { hasBooks } from './books';
import { budgetCategoriesOf } from './budget-sheet';
import { expectedYearlyIncome } from './budget-settings';
import { BudgetError, listBudgets } from './budgets';
import { budgetSplitOf } from './budget-split';
import { billEstimates, listExpenseTemplates } from './expense-templates';
import { monthStartFor } from './month-start';
import { categoryLinesIn } from './reports';

/*
 * The Yearly budget (owner, 3 Dec 2026): yearly costs never mix into the monthly budget. The rule is core's
 * (`amountSide`): every N months or a year without a sinking fund is yearly. Here it is read against the workspace's
 * budgets, bills and spending — which categories and bills belong to the Yearly budget, and the year's page itself.
 */

/* ------------------------------------------------------------------ yearly income switch */

/** Turns an income category's Yearly income on or off: counted on the Yearly budget page, nowhere else changed. */
export async function setYearlyIncome(database: Database, ws: WorkspaceContext, categoryId: string, on: boolean): Promise<void> {
  await database.transaction(async (tx) => {
    const [row] = await tx
      .select({ kind: accounts.kind, subtype: accounts.subtype })
      .from(accounts)
      .where(and(eq(accounts.id, categoryId), eq(accounts.workspaceId, ws.workspaceId)));
    if (!row) throw new BudgetError('NOT_FOUND', 'That category is not here any more');
    if (row.kind !== 'income' || row.subtype !== 'category') throw new BudgetError('NOT_A_CATEGORY', 'Only an income category can be yearly income');
    await withCapture(tx, { entity: 'category', id: categoryId }, () =>
      tx.run(sql`UPDATE accounts SET yearly_income = ${on ? 1 : 0} WHERE id = ${categoryId} AND workspace_id = ${ws.workspaceId}`),
    );
  });
}

/** The open workspace's income categories marked Yearly income (the whole workspace when none is open). */
export async function yearlyIncomeCategoryIds(database: Database, ws: WorkspaceContext): Promise<Set<string>> {
  const narrow = ws.bookId !== undefined && (await hasBooks(database.db));
  const rows = await database.db.values<[string]>(sql`
    SELECT id FROM accounts WHERE workspace_id = ${ws.workspaceId} AND kind = 'income' AND yearly_income = 1
      ${narrow ? sql`AND id IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId})` : sql``}`);
  return new Set(rows.map((row) => row[0]));
}

/* ------------------------------------------------------------------ the year */

/** One yearly amount on the Yearly budget page, or a bill of the Yearly budget that no yearly amount stands for. */
export interface YearlyBudgetRow {
  /** The amount's id; a bill's row is keyed `bill:<id>`. */
  amountId: string;
  /** A bill's row (5A: every few months or a year, no sinking fund, no yearly amount above it): the bill; else null. */
  billId: string | null;
  categoryId: string;
  name: string;
  /** As typed: each time it is due — in the workspace's money (a bill in another, at today's rate). */
  amountMinor: number;
  /**
   * A bill in another money than the workspace's (owner, 5 Dec 2026): its own figure, shown beside the approximate one;
   * `noRate` when no rate reaches the workspace's money — then the row adds nothing to any total. Null for the rest.
   */
  original: { minor: number; currency: string; noRate: boolean } | null;
  /** Months apart: 12 for a year. */
  every: number;
  startsIn: string | null;
  /**
   * The months of the year it is due in (YYYY-MM); none for one spread over the months. The Plan's read (`usual`) reads
   * no real year: none there, its `months` instead.
   */
  dueMonths: string[];
  /**
   * The months of a usual year it is due in, 1–12, whatever the year (Y3, owner 5 Dec 2026): the Plan's grey line. None
   * for one spread over the months, or one every N months whose months move from year to year (every 8 months).
   */
  months: number[];
  /**
   * What it comes to in the year: the amount × the times it is due. In the Plan's read (`usual`), what it comes to in a
   * usual year: the amount × 12 ÷ its months apart, whatever the year.
   */
  yearMinor: number;
  /** The Plan's read: its usual year is an average (every 8 months: 1.5 times a year), read "≈". False otherwise. */
  averaged: boolean;
  /**
   * Due in none of the year's months (first due next year, or out late in December and so next year's January, owner
   * 5 Dec 2026): the first month it is due after the year (YYYY-MM); null otherwise. Its `yearMinor` is 0, never added.
   * Always null in the Plan's read, which has no year.
   */
  nextDue: string | null;
  /** Its part of what its budget paid this year. */
  paidMinor: number;
  stillMinor: number;
  /** The day of its budget's last payment this year, once it is paid in full; null otherwise. */
  paidOn: string | null;
}

/** One Yearly income category on the page: what came in this year, and when last. */
export interface YearlyIncomeRow {
  categoryId: string;
  name: string;
  receivedMinor: number;
  lastOn: string | null;
}

export interface YearlyBudgetRead {
  year: string;
  /**
   * The Plan's read (Y3, owner 5 Dec 2026, "plan will be always plan, no matter what year is"): every running yearly bill
   * and budget at its usual months and what it comes to in a usual year; nothing paid. False for Spending's, a real year.
   */
  usual: boolean;
  /** The days the year covers, by the workspace's month start. */
  from: string;
  to: string;
  currency: string;
  /** Each yearly amount, soonest due first; one spread over the months last. */
  rows: YearlyBudgetRow[];
  /** The yearly amounts added: what the year's yearly costs come to. */
  totalMinor: number;
  /** The gauge (Y2): the base, Paid, Still to pay and what is left after them. */
  reading: YearlyReading;
  /** The yearly income typed on the Plan; 0 when none. */
  expectedMinor: number;
  /** What the Yearly income categories brought in this year. */
  receivedMinor: number;
  income: YearlyIncomeRow[];
  /** Budget months of the year still to come after this one. */
  monthsLeft: number;
  /** Every spending category of the open workspace's tree, for ＋ Add budget. */
  lines: BudgetLine[];
  missing: Unconverted[];
}

const merge = (...lists: readonly Unconverted[][]): Unconverted[] => {
  const earliest = new Map<string, string>();
  for (const list of lists) for (const row of list) if (!earliest.has(row.currency) || row.onDate < earliest.get(row.currency)!) earliest.set(row.currency, row.onDate);
  return [...earliest].map(([currency, onDate]) => ({ currency, onDate })).sort((a, b) => a.currency.localeCompare(b.currency));
};

/**
 * The Yearly budget for `year` (YYYY): the twelve budget months of that year by the workspace's month start.
 *
 * - Its rows are every yearly amount (every N months or a year, no sinking fund), each × the times it is due that year,
 *   and every bill of the Yearly budget no yearly amount stands for (5A: every few months or a year, no sinking fund,
 *   under a monthly budget or none), at its amount × the times it is due, paid by its own payments.
 * - Paid: what was spent this year on the yearly budgets — a Yearly budget's whole category (and everything under it
 *   that has no budget of its own); a split budget's payments of bills that are not monthly — shared over its yearly
 *   amounts in the order they fall due (`sharePaid`).
 * - Still to pay: each amount's year less its part of Paid, never below nought.
 * - The base: the yearly income typed, else what the Yearly income categories brought in so far (`yearlyReading`).
 */
export async function yearlyBudgetFor(database: Database, ws: WorkspaceContext, year: string, today: string = isoDate()): Promise<YearlyBudgetRead> {
  if (!/^\d{4}$/.test(year)) throw new BudgetError('BAD_MONTH', `"${year}" is not a year; write it as YYYY`);
  return readYear(database, ws, year, today, false);
}

/**
 * The Yearly budget's Plan (Y3, owner 5 Dec 2026): a usual year, as the Monthly Plan (N1) reads no dates. Every yearly
 * bill and yearly budget running now — started or not — at its usual months and what it comes to in a usual year
 * (`usualYearMinor`); a bill no longer running is not in it; nothing paid. The yearly income is the year holding today's.
 */
export async function yearlyPlanFor(database: Database, ws: WorkspaceContext, today: string = isoDate()): Promise<YearlyBudgetRead> {
  const monthStart = await monthStartFor(database, ws);
  return readYear(database, ws, periodMonthOf(today, monthStart).slice(0, 4), today, true);
}

/** What an amount every `every` months comes to in a usual year: × 12 ÷ `every`, rounded when it does not divide 12. */
export function usualYearMinor(amountMinor: number, every: number): number {
  const gap = Math.max(1, every);
  return 12 % gap === 0 ? amountMinor * (12 / gap) : Math.round((amountMinor * 12) / gap);
}

async function readYear(database: Database, ws: WorkspaceContext, year: string, today: string, usual: boolean): Promise<YearlyBudgetRead> {
  const monthStart = await monthStartFor(database, ws);
  const { from, to } = yearPeriod(year, monthStart);
  const currentMonth = periodMonthOf(today, monthStart);
  // The amounts are the plan as it stands; the month only reads their funds, which a yearly amount has none of.
  const [{ categories, countEvents }, budgets, expectedMinor, flagged] = await Promise.all([
    budgetCategoriesOf(database, ws),
    listBudgets(database, ws, currentMonth),
    expectedYearlyIncome(database, ws),
    yearlyIncomeCategoryIds(database, ws),
  ]);
  const lined = categories.filter((category) => !isUncategorisedKey(category.systemKey) && !isCardCashbackKey(category.systemKey) && !isExchangeResultKey(category.systemKey));
  const nameOf = new Map(categories.map((category) => [category.id, category.name]));
  const split = await budgetSplitOf(database, ws, categories, budgets);
  const nearest = nearestBudgeted(categories, new Set(budgets.map((row) => row.categoryAccountId)));

  const yearlyBills = new Set(split.yearlyBillIds);
  // A bill of the Yearly budget whose category no yearly amount covers (5A: no fund, under a monthly budget or none):
  // a row of its own, paid by its own payments. One under a Yearly budget, or a split one's yearly part, is that
  // budget's row already and is never counted twice.
  const ownRow = new Set(split.yearlyBillIds);
  // Deleted or switched-off bills too: one paid this year keeps its row for the year it was paid in (review 1).
  const templates = (await listExpenseTemplates(database, ws, { withArchived: true })).filter((bill) => yearlyBills.has(bill.id));
  for (const bill of templates) {
    const budgetId = nearest.get(bill.categoryAccountId);
    const side = budgetId ? split.sides.get(budgetId) : undefined;
    if (side === 'yearly' || side === 'split') ownRow.delete(bill.id);
  }
  const spending = await categoryLinesIn(database, ws, 'expense', from, to, { excludeEvents: !countEvents, billMonths: true });
  const paidOf = new Map<string, { minor: number; lastOn: string | null }>();
  const billPaid = new Map<string, { minor: number; lastOn: string | null }>();
  for (const line of spending.lines) {
    // A payment of a bill with a row of its own is that row's, never a budget's too; one payment of several bills gives
    // each its own part (`billIds` is the part's bill).
    const own = line.billIds.find((id) => ownRow.has(id));
    if (own) {
      const held = billPaid.get(own) ?? { minor: 0, lastOn: null };
      held.minor += line.amountBaseMinor;
      held.lastOn = !held.lastOn || line.onDate > held.lastOn ? line.onDate : held.lastOn;
      billPaid.set(own, held);
      continue;
    }
    const budgetId = nearest.get(line.accountId);
    if (!budgetId) continue;
    const side = split.sides.get(budgetId);
    // A split budget's yearly part paid only its yearly bills, never one its sinking fund pays (review finding 2).
    if (side !== 'yearly' && !(side === 'split' && line.billIds.some((id) => yearlyBills.has(id)))) continue;
    const held = paidOf.get(budgetId) ?? { minor: 0, lastOn: null };
    held.minor += line.amountBaseMinor;
    held.lastOn = !held.lastOn || line.onDate > held.lastOn ? line.onDate : held.lastOn;
    paidOf.set(budgetId, held);
  }

  const rows: YearlyBudgetRow[] = [];
  let paidMinor = 0;
  for (const budget of budgets) {
    // Read as the month the budgets were listed for reads it, as the sheet does (`amountSideRead`).
    const yearly = budget.amounts.filter((amount) => amountSideRead(amount) === 'yearly');
    if (yearly.length === 0) continue;
    if (usual) {
      // The Plan (Y3): each amount at its usual months, × the times in a usual year; nothing paid, no year.
      for (const amount of yearly) {
        const every = amount.every ?? 12;
        const yearMinor = usualYearMinor(amount.amountMinor, every);
        // As a bill's: every N months that does not divide the year moves month to month, so it names none.
        const averaged = 12 % Math.max(1, every) !== 0;
        rows.push({
          amountId: amount.id,
          billId: null,
          original: null,
          categoryId: budget.categoryAccountId,
          name: nameOf.get(budget.categoryAccountId) ?? 'Budget',
          amountMinor: amount.amountMinor,
          every,
          startsIn: amount.startsIn,
          dueMonths: [],
          months: !averaged && amount.startsIn ? dueMonthsOfYear(every, amount.startsIn) : [],
          yearMinor,
          averaged,
          nextDue: null,
          paidMinor: 0,
          stillMinor: yearMinor,
          paidOn: null,
        });
      }
      continue;
    }
    const paid = paidOf.get(budget.categoryAccountId) ?? { minor: 0, lastOn: null };
    paidMinor += paid.minor;
    const shaped = yearly.map((amount) => {
      const dueMonths = dueMonthsIn(amount, year);
      return { amount, dueMonths, yearMinor: amount.amountMinor * timesInYear(amount, year) };
    });
    const shared = sharePaid(
      shaped.map(({ amount, dueMonths, yearMinor }) => ({ key: amount.id, yearMinor, firstDue: dueMonths[0] ?? null })),
      paid.minor,
    );
    shaped.forEach(({ amount, dueMonths, yearMinor }, index) => {
      const part = shared[index]!;
      const later = String(Number(year) + 1);
      const nextDue = amount.startsIn && dueMonths.length === 0 && yearMinor === 0 ? (dueMonthsIn(amount, later)[0] ?? null) : null;
      rows.push({
        amountId: amount.id,
        billId: null,
        original: null,
        categoryId: budget.categoryAccountId,
        name: nameOf.get(budget.categoryAccountId) ?? 'Budget',
        amountMinor: amount.amountMinor,
        every: amount.every ?? 12,
        startsIn: amount.startsIn,
        dueMonths,
        months: amount.startsIn ? dueMonthsOfYear(amount.every ?? 12, amount.startsIn) : [],
        yearMinor,
        averaged: false,
        nextDue,
        paidMinor: part.paidMinor,
        stillMinor: part.stillMinor,
        paidOn: yearMinor > 0 && part.stillMinor === 0 && part.paidMinor > 0 ? paid.lastOn : null,
      });
    });
  }
  // The bills with a row of their own: at their amount (in the workspace's money, at today's rate for one in another),
  // × the times they are due in the year.
  const billMissing: Unconverted[] = [];
  const own = templates.filter((bill) => ownRow.has(bill.id));
  if (own.length > 0) {
    const [money, estimates] = await Promise.all([bookMoneyFor(database, ws, { foreign: true }), billEstimates(database, ws, own)]);
    const payers = new Map((await database.db.select({ id: accounts.id, currency: accounts.currency }).from(accounts).where(eq(accounts.workspaceId, ws.workspaceId))).map((row) => [row.id, row.currency]));
    for (const bill of own) {
      const estimate = estimates.get(bill.id) ?? null;
      if (estimate === null) continue;
      const currency = bill.currency ?? payers.get(bill.moneyAccountId) ?? ws.baseCurrency;
      const convert = bill.currency ? (money.convertForeign ?? money.convert) : money.convert;
      const converted = convert(estimate, currency, today);
      // No rate (owner, 5 Dec 2026): listed with its own figure alone, adding nothing to the year; named under the list.
      if (converted === null) billMissing.push({ currency, onDate: today });
      const amountMinor = converted ?? 0;
      const original = currency !== money.currency ? { minor: estimate, currency, noRate: converted === null } : null;
      const every = bill.repeat === 'yearly' ? 12 : (bill.repeatEvery ?? 12);
      const paid = billPaid.get(bill.id) ?? { minor: 0, lastOn: null };
      const current = bill.active && !bill.archived;
      // A bill no longer running is listed only in a year it was paid in, up to that payment; never on the Plan, which
      // is for what runs now (Y3).
      if (!current && (usual || paid.minor <= 0)) continue;
      // Its usual months (Y3): the workspace months it is due in, read in any year — its first month not minded — when
      // its months apart divide the year; one whose months move from year to year (every 8 months) has none.
      const gap = bill.repeat === 'months' ? bill.repeatEvery : null;
      // Its month of the year by the workspace month it comes out in (`billMonthName`, owner 7 Dec 2026): from the 25th, a
      // yearly bill out 28 December starts in January.
      const namedStart = bill.repeatMonth ? `${year}-${billMonthName(`${year}-${String(bill.repeatMonth).padStart(2, '0')}`, bill.dayOfMonth, monthStart).slice(5, 7)}` : null;
      const owedUsually = (month: string) => isOwedMonth(billMonthIn(month, bill.dayOfMonth, monthStart), bill.repeatMonth, gap, bill.startsMonth);
      const months = 12 % every === 0 ? yearMonths(year).filter(owedUsually).map((month) => Number(month.slice(5, 7))) : [];
      if (usual) {
        const yearMinor = usualYearMinor(amountMinor, every);
        rows.push({
          amountId: `bill:${bill.id}`,
          billId: bill.id,
          original,
          categoryId: bill.categoryAccountId,
          name: bill.name,
          amountMinor,
          every,
          startsIn: namedStart,
          dueMonths: [],
          months,
          yearMinor,
          averaged: 12 % every !== 0,
          nextDue: null,
          paidMinor: 0,
          stillMinor: yearMinor,
          paidOn: null,
        });
        continue;
      }
      // Each workspace month is due when the bill month its out day falls in is (`billMonthIn`, review 2): from the 25th,
      // a bill out on 27 December is January's, as its payment is counted.
      const lastMonth = !current && paid.lastOn ? periodMonthOf(paid.lastOn, monthStart) : null;
      const dueMonths = yearMonths(year).filter((month) => {
        const billMonth = billMonthIn(month, bill.dayOfMonth, monthStart);
        if (billMonth < bill.startsMonth || !isOwedMonth(billMonth, bill.repeatMonth, bill.repeat === 'months' ? bill.repeatEvery : null, bill.startsMonth)) return false;
        return lastMonth === null || month <= lastMonth;
      });
      const yearMinor = amountMinor * dueMonths.length;
      // Due in none of this year's months: the first one after it, for its grey line (never counted in the year).
      const owedIn = (month: string) => {
        const billMonth = billMonthIn(month, bill.dayOfMonth, monthStart);
        return billMonth >= bill.startsMonth && isOwedMonth(billMonth, bill.repeatMonth, bill.repeat === 'months' ? bill.repeatEvery : null, bill.startsMonth);
      };
      const nextDue = dueMonths.length === 0 && current ? ([...yearMonths(String(Number(year) + 1)), ...yearMonths(String(Number(year) + 2))].find(owedIn) ?? null) : null;
      paidMinor += paid.minor;
      const stillMinor = Math.max(0, yearMinor - paid.minor);
      rows.push({
        amountId: `bill:${bill.id}`,
        billId: bill.id,
        original,
        categoryId: bill.categoryAccountId,
        name: bill.name,
        amountMinor,
        every,
        startsIn: dueMonths[0] ?? namedStart,
        dueMonths,
        months,
        yearMinor,
        averaged: false,
        nextDue,
        paidMinor: paid.minor,
        stillMinor,
        paidOn: yearMinor > 0 && stillMinor === 0 && paid.minor > 0 ? paid.lastOn : null,
      });
    }
  }
  // Soonest due first; the Plan's, by its first usual month. One with no month of its own last.
  const firstOf = (row: YearlyBudgetRow) => (usual ? (row.months[0] ? `${year}-${String(row.months[0]).padStart(2, '0')}` : '9999-99') : (row.dueMonths[0] ?? '9999-99'));
  rows.sort((a, b) => firstOf(a).localeCompare(firstOf(b)) || a.name.localeCompare(b.name) || a.amountId.localeCompare(b.amountId));
  const totalMinor = rows.reduce((sum, row) => sum + row.yearMinor, 0);
  // Still to pay is per budget, so one paid past its figure never makes up for another.
  const stillToPayMinor = rows.reduce((sum, row) => sum + row.stillMinor, 0);

  // Yearly income: each line counted once, under the nearest marked category at or above its own.
  const incomeCategories = await database.db
    .select({ id: accounts.id, parentId: accounts.parentId, name: accounts.name })
    .from(accounts)
    .where(
      and(
        eq(accounts.workspaceId, ws.workspaceId),
        eq(accounts.kind, 'income'),
        NOT_IN_A_SET,
        ...(ws.bookId && (await hasBooks(database.db)) ? [sql`${accounts.id} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId})`] : []),
      ),
    );
  const marked = nearestBudgeted(incomeCategories, flagged);
  const income = new Map<string, YearlyIncomeRow>(
    incomeCategories.filter((category) => flagged.has(category.id)).map((category) => [category.id, { categoryId: category.id, name: category.name, receivedMinor: 0, lastOn: null }]),
  );
  let incomeMissing: Unconverted[] = [];
  if (income.size > 0) {
    const received = await categoryLinesIn(database, ws, 'income', from, to);
    incomeMissing = received.missing;
    for (const line of received.lines) {
      const row = income.get(marked.get(line.accountId) ?? '');
      if (!row) continue;
      row.receivedMinor += line.amountBaseMinor;
      row.lastOn = !row.lastOn || line.onDate > row.lastOn ? line.onDate : row.lastOn;
    }
  }
  const incomeRows = [...income.values()].sort((a, b) => (a.lastOn ?? '9999').localeCompare(b.lastOn ?? '9999') || a.name.localeCompare(b.name));
  const receivedMinor = incomeRows.reduce((sum, row) => sum + row.receivedMinor, 0);

  // The whole tree, for ＋ Add budget: every spending category, whichever page its budget is on.
  const tree = budgetSheet({
    month: `${year}-01`,
    categories: lined,
    amounts: [],
    caps: budgets.map((row) => ({ categoryId: row.categoryAccountId, amountMinor: row.amountMinor })),
    incomePlanMinor: 0,
    incomeActualMinor: 0,
    debtPaymentsPlanMinor: 0,
    debtPaymentsActualMinor: 0,
    savings: [],
    eventSpendingMinor: 0,
    eventsInCaps: countEvents,
  });

  return {
    year,
    usual,
    from,
    to,
    currency: spending.currency,
    rows,
    totalMinor,
    reading: yearlyReading({ expectedMinor, receivedMinor, paidMinor, stillToPayMinor }),
    expectedMinor,
    receivedMinor,
    income: incomeRows,
    monthsLeft: monthsLeftInYear(year, currentMonth),
    lines: tree.lines,
    missing: merge(spending.missing, incomeMissing, billMissing),
  };
}

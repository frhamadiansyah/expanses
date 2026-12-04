import { addMonths, billMonthIn, type BudgetLine, type BudgetSheet, budgetSheet, isCardCashbackKey, isExchangeResultKey, isUncategorisedKey, monthPeriod } from '@expanses/core';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { accounts } from '../schema';
import { NOT_IN_A_SET } from '../schema-category-sets';
import { monthStartFor } from './month-start';
import { bookMoneyFor, type Unconverted } from './book-currency';
import { hasBooks, listBooks } from './books';
import { budgetTakeHome } from './budget-settings';
import { goalContributionsFor } from './goal-contributions';
import { listBudgets } from './budgets';
import { resolvedCategoryNeeds } from './category-needs';
import { committedByCategory, listExpenseTemplates } from './expense-templates';
import { periodFlows } from './flows';
import { listLoans, scheduleFor } from './loans';
import { goalPlansFor } from './goal-funding';
import { categoryTotalsIn, eventSpendingBetween } from './reports';
import { budgetSplitOf, monthlyCapOf } from './budget-split';
import { fundPaidRounds } from './sinking-funds';
import { eventOnlyExists, notShareCategory } from './event-only';

export interface BudgetSheetResult extends BudgetSheet {
  /** True when this month's income is a bonus-month figure rather than the plan. */
  incomeOverridden: boolean;
  /** True when no take-home was typed and the plan reads last month's income instead (option A, 26 Nov 2026). */
  incomeFromLastMonth: boolean;
  /** The currency the sheet reads in: the open workspace's own. */
  currency: string;
  /** Amounts left out of the figures above: no rate reaches `currency` for that date or earlier. */
  unconverted: Unconverted[];
  /**
   * What the sinking funds change in the category totals the sheet read: per category of a budget's fund (0140), the
   * month's mark less what the fund paid; per category of a bill its own fund paid this month, less what that fund held.
   * Inside every figure above; named so a reader of the plain totals can read the same month.
   */
  fundRows: { accountId: string; amountBaseMinor: number }[];
  /**
   * The Yearly budget (owner, 3 Dec 2026): the categories whose budget is yearly, left out of every figure above — their
   * spending, their budgets and their lines — and the bills that are the Yearly budget's (a Yearly budget's, or a split
   * budget's yearly part's): never Bills still to pay here, nor in the Plan's Fixed budget.
   */
  yearlyCategoryIds: string[];
  yearlyBillIds: string[];
  /** Bills a budget's sinking fund pays: the Plan counts them once, as Set aside, not in Fixed budget too. */
  setAsideBillIds: string[];
  /** Every spending category's line, the yearly ones too: the tree ＋ Add budget and a budget's sheet read names from. */
  allLines: BudgetLine[];
}

/** One list of currencies, each with the earliest day a rate was wanted for and not found. */
function mergeMissing(...lists: readonly Unconverted[][]): Unconverted[] {
  const earliest = new Map<string, string>();
  for (const list of lists) {
    for (const row of list) {
      const held = earliest.get(row.currency);
      if (!held || row.onDate < held) earliest.set(row.currency, row.onDate);
    }
  }
  return [...earliest].map(([currency, onDate]) => ({ currency, onDate })).sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * One month's sheet, assembled from what already exists: the ledger's category totals, the budget
 * plan with its overrides, the period's flows, and what each goal needs every month.
 *
 * Debt payments are shown as plan and actual alike. What a loan contractually asks for lives in the
 * loan schedules, and reading it back belongs to its own slice; until then no variance is invented.
 */
/**
 * The categories a budget sheet speaks for, and whether the open workspace counts its events in its caps: every expense
 * category of the open workspace's monthly tree (a set's are an event's business), Uncategorised and the rest included —
 * the sheet decides what has a line.
 */
export async function budgetCategoriesOf(
  database: Database,
  ws: WorkspaceContext,
): Promise<{ categories: { id: string; parentId: string | null; name: string; systemKey: string | null }[]; countEvents: boolean }> {
  // A database stopped before migration 0042 has no book_categories to narrow by, and read the whole workspace
  // before workspaces existed — which is what it must keep doing.
  const narrowToBook = ws.bookId !== undefined && (await hasBooks(database.db));
  // Whether this workspace's caps are meant to feel an event is the workspace's own decision, and there is no
  // workspace to ask when none is open (or before migration 0042) — so the old behaviour, events held apart.
  const countEvents = narrowToBook ? ((await listBooks(database, ws)).find((book) => book.id === ws.bookId)?.countEventsInBudget ?? false) : false;
  // Unnarrowed, the tree would take in a shared event's local copies of its categories (M7): they are no cap's.
  const shareCategories = !narrowToBook && (await eventOnlyExists(database.db));
  const categories = await database.db
    .select({ id: accounts.id, parentId: accounts.parentId, name: accounts.name, systemKey: accounts.systemKey })
    .from(accounts)
    // The monthly sheet speaks for the monthly tree: a set's categories are an event's business, not a cap's.
    .where(
      and(
        eq(accounts.workspaceId, ws.workspaceId),
        eq(accounts.kind, 'expense'),
        NOT_IN_A_SET,
        // …and for one workspace's tree when one is open: a Business sheet is about Business categories.
        ...(narrowToBook ? [sql`${accounts.id} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId})`] : []),
        ...(shareCategories ? [notShareCategory(accounts.id)] : []),
      ),
    );
  return { categories, countEvents };
}

export async function budgetSheetFor(
  database: Database,
  ws: WorkspaceContext,
  month: string,
  /**
   * `leaveOutNotMonthly`: the month's spending as Cashflow's month reads it (`categoryTotalsIn`), a bill paid yearly or
   * every 2 months or more left out — Overview's month figures (owner, 2026-11-18). The Budget page never asks it.
   */
  opts: {
    leaveOutNotMonthly?: boolean;
    /**
     * `wholeSpending`: every category's spending counts, the Yearly budget's too (the Mac Overview's month, as Cashflow
     * reads it). The budgets stay the monthly page's: a yearly one has no cap here either. The Budget page never asks it.
     */
    wholeSpending?: boolean;
  } = {},
): Promise<BudgetSheetResult> {
  // The workspace's month: the calendar month, or from its "Month starts on" day (0118), 25 Oct – 24 Nov for November.
  const startDay = await monthStartFor(database, ws);
  const { from, to } = monthPeriod(month, startDay);
  const { categories: allCategories, countEvents } = await budgetCategoriesOf(database, ws);

  const [amounts, budgets, income, flows, goals, contributions, eventSpending, committed, needs] = await Promise.all([
    // Events are held out of the caps unless this workspace asked for them; either way they get their own line,
    // and budgetSheet subtracts them from what is left only when the caps have not already counted them.
    categoryTotalsIn(database, ws, 'expense', from, to, { excludeEvents: !countEvents, billMonths: true, leaveOutNotMonthly: opts.leaveOutNotMonthly }),
    listBudgets(database, ws, month),
    budgetTakeHome(database, ws, month),
    periodFlows(database, ws, { from, to }),
    // As the month ends, so a goal due inside it still says what it asked for.
    goalPlansFor(database, ws, to),
    goalContributionsFor(database, ws, month),
    eventSpendingBetween(database, ws, from, to),
    // Only for what it could not convert: the per-category figures are the budget page's own read. A bill left out
    // of "… of it is bills" is a gap in what this page shows, so the sheet's own banner has to name it.
    committedByCategory(database, ws),
    // Each category's essential or lifestyle, walked once by the reader flows uses too.
    resolvedCategoryNeeds(database.db, ws),
  ]);

  // The Yearly budget's categories leave the monthly sheet whole; a split budget's yearly bills' payments leave its part.
  const split = await budgetSplitOf(database, ws, allCategories, budgets);
  // `wholeSpending` (the Mac Overview's month, as Cashflow reads it): every category and every payment counts whole.
  const categories = opts.wholeSpending ? allCategories : allCategories.filter((category) => !split.yearlyCategoryIds.has(category.id));
  // The rounds bills' own sinking funds paid, each in the workspace month its bill comes out in (`billMonthIn`): from the
  // 25th, one out on 27 March is April's. Read with deleted bills too: a month already paid keeps its reading.
  // With `leaveOutNotMonthly` every bill paid yearly or every 2 months or more is out of the spending already — a yearly
  // bill's payment and a fund-paid round alike — so neither is taken off a second time below.
  const wholeOrOut = opts.wholeSpending || opts.leaveOutNotMonthly;
  const rounds = wholeOrOut ? new Map<string, { heldMinor: number; currency: string }>() : await fundPaidRounds(database.db, ws);
  const outDay =
    rounds.size > 0 ? new Map((await listExpenseTemplates(database, ws, { withArchived: true })).map((bill) => [bill.id, bill.dayOfMonth])) : new Map<string, number>();
  const fundPaidHere = [...rounds].flatMap(([round, held]) => {
    const [billId, billMonth] = round.split('|') as [string, string];
    const day = outDay.get(billId);
    // A fund in another money than the sheet's is no fund here (review 3): its bill's payment is spent whole.
    return day !== undefined && held.currency === amounts.currency && billMonthIn(month, day, startDay) === billMonth ? [{ billId, heldMinor: held.heldMinor }] : [];
  });
  const paidByFund = new Set(fundPaidHere.map((round) => round.billId));
  // The Yearly budget's bills' payments (`yearlyBillIds`), in their bill's month, leave the monthly sheet whatever
  // budget their category has — a split one's yearly part, a monthly one, or none (owner, 4 Dec 2026, 5A: no fund, the
  // Yearly page, paid from yearly income). A Yearly budget's categories are out whole already; a round a bill's own fund
  // paid is the fund's (below), never also taken off here (review finding 2).
  const yearlyHere = wholeOrOut ? [] : split.yearlyBillIds.filter((id) => !paidByFund.has(id));
  const yearlyPart =
    yearlyHere.length > 0
      ? (await categoryTotalsIn(database, ws, 'expense', from, to, { excludeEvents: !countEvents, billMonths: true, onlyBillIds: yearlyHere })).rows
          .filter((row) => !split.yearlyCategoryIds.has(row.accountId))
          .map((row) => ({ accountId: row.accountId, amountBaseMinor: -row.amountBaseMinor }))
      : [];
  // A bill's own sinking fund paying its round this month (ruling A, 4 Dec 2026): what the fund held is not the month's
  // spending — the months before set it aside (the Plan's Set aside) — as a budget's fund paying the bills in its
  // category is not; only what it did not hold is. Cashflow still lists the whole payment.
  const billFundRows: { accountId: string; amountBaseMinor: number }[] = [];
  for (const { billId, heldMinor } of fundPaidHere) {
    if (heldMinor <= 0) continue;
    let left = heldMinor;
    const paid = await categoryTotalsIn(database, ws, 'expense', from, to, { excludeEvents: !countEvents, billMonths: true, onlyBillIds: [billId] });
    for (const row of paid.rows) {
      if (left <= 0 || row.amountBaseMinor <= 0 || split.yearlyCategoryIds.has(row.accountId)) continue;
      const take = Math.min(left, row.amountBaseMinor);
      left -= take;
      billFundRows.push({ accountId: row.accountId, amountBaseMinor: -take });
    }
  }
  const monthlyRows = opts.wholeSpending ? amounts.rows : [...amounts.rows.filter((row) => !split.yearlyCategoryIds.has(row.accountId)), ...yearlyPart, ...billFundRows];

  // A goal is kept in the owner's currency, and what it asks for every month is a plan rather than a payment: the
  // month's last day is the one rate that speaks for the whole of it.
  const money = await bookMoneyFor(database, ws);
  const asOfMonthEnd = (amountMinor: number) => (money.converts ? (money.convert(amountMinor, ws.baseCurrency, to) ?? 0) : amountMinor);

  // Uncategorised carries no cap and has no line here (it is a wait for a category, not a category); what is in it
  // still counts as spent.
  const unfiled = new Set(categories.filter((category) => isUncategorisedKey(category.systemKey)).map((category) => category.id));
  // Cashback & rewards into a credit card has no line and takes no cap either: it lowers what was spent, never a
  // category's figure, so Groceries keeps its full amount against its budget.
  const cashback = new Set(categories.filter((category) => isCardCashbackKey(category.systemKey)).map((category) => category.id));
  // Exchange gain and Exchange loss count nowhere (owner, 17 Nov 2026): no line, no cap, nothing in the month's figures.
  const exchange = new Set(categories.filter((category) => isExchangeResultKey(category.systemKey)).map((category) => category.id));
  const lined = (id: string) => !unfiled.has(id) && !cashback.has(id) && !exchange.has(id);
  // A budget with a sinking fund (0140) is monthly: the month's mark counts as spent — its budget, used — and what the
  // fund paid out of the category's spending is not counted again. Cashflow still lists the payment.
  const setAside: Record<string, number> = {};
  const fundRows = budgets.flatMap((row) => {
    if (row.setAsideMinor === 0 && row.fundPaidMinor === 0) return [];
    if (split.yearlyCategoryIds.has(row.categoryAccountId)) return [];
    if (row.setAsideMinor > 0) setAside[row.categoryAccountId] = row.setAsideMinor;
    return [{ accountId: row.categoryAccountId, amountBaseMinor: row.setAsideMinor - row.fundPaidMinor }];
  });
  const sheet = budgetSheet({
    month,
    categories: categories.filter((category) => lined(category.id)),
    amounts: [...monthlyRows.filter((row) => lined(row.accountId)), ...fundRows],
    setAside,
    unfiledMinor: amounts.rows.filter((row) => unfiled.has(row.accountId)).reduce((sum, row) => sum + row.amountBaseMinor, 0),
    cashbackMinor: amounts.rows.filter((row) => cashback.has(row.accountId)).reduce((sum, row) => sum + row.amountBaseMinor, 0),
    caps: budgets.flatMap((row) => {
      const cap = monthlyCapOf(row);
      return cap === null ? [] : [{ categoryId: row.categoryAccountId, amountMinor: cap }];
    }),
    incomePlanMinor: income.amountMinor,
    incomeActualMinor: flows.incomeMinor,
    debtPaymentsPlanMinor: flows.debtPaymentsMinor,
    debtPaymentsActualMinor: flows.debtPaymentsMinor,
    savings: goals.plans.map((plan) => ({
      goalId: plan.goalId,
      name: plan.goal.name,
      planMinor: asOfMonthEnd(plan.ownNeededMonthlyBaseMinor ?? 0),
      actualMinor: asOfMonthEnd(contributions[plan.goalId] ?? 0),
    })),
    eventSpendingMinor: eventSpending.amountMinor,
    eventsInCaps: countEvents,
    needs,
  });

  // Every category's line, the Yearly budget's too, for the forms that pick or name one.
  const allLines =
    split.yearlyCategoryIds.size === 0
      ? sheet.lines
      : budgetSheet({
          month,
          categories: allCategories.filter((category) => lined(category.id)),
          amounts: amounts.rows.filter((row) => lined(row.accountId)),
          caps: budgets.map((row) => ({ categoryId: row.categoryAccountId, amountMinor: row.amountMinor })),
          incomePlanMinor: 0,
          incomeActualMinor: 0,
          debtPaymentsPlanMinor: 0,
          debtPaymentsActualMinor: 0,
          savings: [],
          eventSpendingMinor: 0,
          eventsInCaps: countEvents,
        }).lines;

  return {
    ...sheet,
    yearlyCategoryIds: [...split.yearlyCategoryIds],
    yearlyBillIds: split.yearlyBillIds,
    setAsideBillIds: split.setAsideBillIds,
    allLines,
    incomeOverridden: income.overridden,
    incomeFromLastMonth: income.fromLastMonth,
    currency: amounts.currency,
    fundRows: [...fundRows, ...billFundRows],
    unconverted: mergeMissing(amounts.missing, eventSpending.missing, flows.missing, committed.missing, money.missing()),
  };
}

/** One debt payment on the Budget page's Plan tab: what it is, what it paid in the month, and where it opens. */
export interface PlanDebtPayment {
  key: string;
  name: string;
  /** Who it is owed to and how many payments are left, when known: "Bank A · 120 of 180 left". */
  line: string | null;
  minor: number;
  /** Where a tap goes: the loan's page, or a card's instalment plan. */
  opens: { to: 'loan'; accountId: string } | { to: 'instalment'; cardId: string; planId: string };
}

/**
 * The month's debt payments one by one — the lines `budgetSheetFor`'s debt figure adds up — named, with a short line
 * each, largest first.
 */
export async function planDebtPayments(database: Database, ws: WorkspaceContext, month: string): Promise<PlanDebtPayment[]> {
  const { from, to } = monthPeriod(month, await monthStartFor(database, ws));
  const flows = await periodFlows(database, ws, { from, to });
  if (flows.debtPaymentLines.length === 0) return [];
  const ids = [...new Set(flows.debtPaymentLines.map((line) => (line.kind === 'loan' ? line.accountId : line.cardAccountId)))];
  const names = new Map(
    (await database.db.select({ id: accounts.id, name: accounts.name }).from(accounts).where(inArray(accounts.id, ids))).map((row) => [row.id, row.name]),
  );
  const loans = new Map((await listLoans(database, ws)).map((loan) => [loan.accountId, loan]));
  const rows: PlanDebtPayment[] = [];
  for (const line of flows.debtPaymentLines) {
    if (line.kind === 'loan') {
      const loan = loans.get(line.accountId);
      const name = names.get(line.accountId) ?? 'Loan';
      if (!loan) {
        rows.push({ key: line.accountId, name, line: null, minor: line.minor, opens: { to: 'loan', accountId: line.accountId } });
        continue;
      }
      // What is still to pay after this month, against the term it was taken for.
      const left = (await scheduleFor(database, ws, line.accountId, addDay(to))).length;
      // "120 of 180 left" once some of the term is paid; "120 left" while the term is all still to come.
      const count = left <= 0 ? null : loan.tenorMonths > left ? `${left} of ${loan.tenorMonths} left` : `${left} left`;
      const parts = [loan.lenderName, count].filter(Boolean);
      rows.push({ key: line.accountId, name, line: parts.join(' · ') || null, minor: line.minor, opens: { to: 'loan', accountId: line.accountId } });
      continue;
    }
    // Billed through this month: the first billed month counts as one.
    let billed = 0;
    for (let at = line.firstBilledMonth; at <= month && billed < line.months; at = addMonths(at, 1)) billed += 1;
    const card = names.get(line.cardAccountId);
    const parts = [card ?? null, `${line.months - billed} of ${line.months} left`].filter(Boolean);
    rows.push({
      key: line.planId,
      name: line.description || 'Card instalment',
      line: parts.join(' · '),
      minor: line.minor,
      opens: { to: 'instalment', cardId: line.cardAccountId, planId: line.planId },
    });
  }
  return rows.sort((a, b) => b.minor - a.minor || a.name.localeCompare(b.name));
}

function addDay(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

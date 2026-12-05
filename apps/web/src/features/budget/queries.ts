import { addMonths, isoDate, monthPeriod } from '@expanses/core';
import { budgetMonthOf, type BudgetSheetResult, budgetSheetFor, categoryLinesIn, committedByCategory, listBudgets, monthBillItems, planBillsFor, planBillsMonthly, planDebtPayments, yearlyBudgetFor, yearlyIncomeCategoryIds } from '@expanses/db';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApp } from '../../app/context';
import { useMonthStart } from '../workspaces/queries';
import { historyOf, incomeHistoryOf } from './budget-view';
import { type LeftToSpend, leftToSpend, monthlyBillsToPay } from './left-to-spend';
import { bareFigure } from '../networth/debt-rows';
import { type SpendingBills, spendingBills } from './spending-bills';

export function useBudgetSheet(month: string, enabled = true) {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['budget-sheet', ws.workspaceId, ws.bookId ?? null, month], queryFn: () => budgetSheetFor(database, ws, month), enabled });
}

/** The plan rows themselves, so the sheet can mark which caps this month overrode. */
export function useBudgets(month: string) {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['budgets', ws.workspaceId, ws.bookId ?? null, month], queryFn: () => listBudgets(database, ws, month) });
}

/** The days the month covers and the due dates of each bill by weeks in them: what a day or a week is counted against. */
export function useBudgetMonth(month: string) {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['budget-month', ws.workspaceId, ws.bookId ?? null, month], queryFn: () => budgetMonthOf(database, ws, month) });
}

/**
 * What each category already owes to recurring bills, so a budget can say what is spoken for.
 *
 * Only the figures: a bill no rate reached is named by the sheet's own `unconverted`, so the page says it once.
 */
export function useCommittedBills() {
  const { database, ws } = useApp();
  return useQuery({
    queryKey: ['bills-committed', ws.workspaceId, ws.bookId ?? null],
    queryFn: async () => (await committedByCategory(database, ws)).committed,
  });
}

/**
 * What each category spent in the three months before `month`, read from those months' own sheets — the same
 * queries the page reads a month with, so a figure here is what a cap there would have measured. Null until all three
 * are read.
 */
export function useSpendingHistory(month: string, currency: string) {
  const { database, ws } = useApp();
  const months = [1, 2, 3].map((back) => addMonths(month, -back));
  const sheets = useQueries({
    queries: months.map((each) => ({ queryKey: ['budget-sheet', ws.workspaceId, ws.bookId ?? null, each], queryFn: () => budgetSheetFor(database, ws, each) })),
  });
  if (!sheets.every((sheet) => sheet.data)) return null;
  return historyOf(
    sheets.map((sheet) => sheet.data!.lines),
    currency,
    // A month with nothing at all kept in it (before the app was used) is not a month of nothing spent.
    sheets.map((sheet) => sheet.data!.spendingActualMinor !== 0 || sheet.data!.incomeActualMinor !== 0),
  );
}

/**
 * The take-home sheet's figures: what came in last month, and on average over the three months before `month` — read
 * from those months' own sheets, the "Take-home received" each one's Month so far shows. Null until all three are read.
 */
export function useIncomeHistory(month: string, currency: string) {
  const { database, ws } = useApp();
  const months = [1, 2, 3].map((back) => addMonths(month, -back));
  const sheets = useQueries({
    queries: months.map((each) => ({ queryKey: ['budget-sheet', ws.workspaceId, ws.bookId ?? null, each], queryFn: () => budgetSheetFor(database, ws, each) })),
  });
  if (!sheets.every((sheet) => sheet.data)) return null;
  return incomeHistoryOf(
    sheets.map((sheet) => sheet.data!.incomeActualMinor),
    currency,
  );
}

/**
 * The Plan tab's Fixed budget without dates (owner, 3 Dec 2026, N1): every bill at its usual month, the same in every
 * month (`planBillsMonthly`). A bill in another currency is read at today's rate, so the key carries today.
 */
export function usePlanBills() {
  const { database, ws } = useApp();
  const today = isoDate();
  return useQuery({ queryKey: ['plan-bills', ws.workspaceId, ws.bookId ?? null, today], queryFn: () => planBillsMonthly(database, ws, { today }) });
}

const A_MONTH = /^\d{4}-\d{2}$/;

/**
 * Left to spend, J2 (owner, 2 Dec 2026), for a month whose sheet the screen has read: Budgeted − Spent − Bills still to
 * pay, the one reckoning Budget › Spending and Cashflow › Against budget both draw (`leftToSpend`). The bills are the
 * Plan's own Fixed budget for that month (`planBillsFor`), read with the screen's sheet rather than a second one, each
 * saying whether it is paid; a fund's set-aside ("· reserved") is money put by, not a bill to pay, so it is not one. A
 * bill its own fund pays is one only for what the fund does not hold ("· not reserved"): the fund's part is no month's
 * spending (ruling A, 4 Dec 2026).
 *
 * Null until the sheet and its bills are both in: the gauge never shows a month with its bills not yet taken off. Read
 * as one answer for one sheet (its key carries when the sheet was read), so after a write — every query invalidated at
 * once — the reading is not taken again from the sheet as it was: it waits for the new sheet, and the last reading
 * stays on screen until then, so a bill just paid is never in Spent and in Bills still to pay at once. A year or all
 * time (Cashflow) has no month and so no reading.
 */
export function useLeftToSpend(month: string, sheet: { data?: BudgetSheetResult; dataUpdatedAt: number }, enabled = true): LeftToSpend | null {
  return useMonthSpending(month, sheet, enabled)?.reading ?? null;
}

/** The month's Left to spend and the bills and set-asides Spending shows (owner, 5 Dec 2026, Option 1): one reading. */
export interface MonthSpending {
  reading: LeftToSpend;
  bills: SpendingBills;
}

/**
 * Left to spend (`useLeftToSpend`) with the month's bills and set-asides placed in Spending (`spendingBills`), read
 * together from one sheet so a line and the gauge never disagree. Null until both are in, as `useLeftToSpend`.
 */
export function useMonthSpending(month: string, sheet: { data?: BudgetSheetResult; dataUpdatedAt: number }, enabled = true): MonthSpending | null {
  const { database, ws } = useApp();
  const queryClient = useQueryClient();
  const monthStart = useMonthStart();
  const sheetKey = ['budget-sheet', ws.workspaceId, ws.bookId ?? null, month];
  const read = sheet.data;
  // Which bills are paid, and whether the month is over, are read as of today.
  const today = isoDate();
  const query = useQuery({
    queryKey: ['left-to-spend', ws.workspaceId, ws.bookId ?? null, month, monthStart, sheet.dataUpdatedAt, today],
    queryFn: async (): Promise<MonthSpending> => {
      const period = monthPeriod(month, monthStart);
      const past = period.to < today;
      // A month already over counts no bills still to pay (owner, 2 Dec 2026): its bills are not even read for the gauge.
      const [bills, items, budgets] = await Promise.all([
        past ? Promise.resolve([]) : planBillsFor(database, ws, { month, sheet: read!, today }).then((planned) => planned.bills),
        monthBillItems(database, ws, { month, sheet: read!, today }),
        listBudgets(database, ws, month),
      ]);
      const toPay = monthlyBillsToPay(bills, read!.yearlyBillIds);
      // A budget amount following a bill's own fund is off the budget's month (`monthlyCapOf`): its set-aside adds back.
      const followed = new Set(budgets.flatMap((row) => row.amounts.flatMap((amount) => (amount.fundBillId ? [amount.fundBillId] : []))));
      const placed = spendingBills(read!.lines, items, { followed, past, format: (minor) => bareFigure(minor, read!.currency) });
      return { reading: leftToSpend(read!.lines, toPay, period, today, placed.gauge), bills: placed };
    },
    // Not while the sheet it would be read with is out of date: a write has invalidated it and its new read is coming.
    enabled: () => enabled && A_MONTH.test(month) && read !== undefined && !queryClient.getQueryState(sheetKey)?.isInvalidated,
    // The last reading of the same month stays while the next is read; another month's never stands in.
    placeholderData: (previous, previousQuery) =>
      previousQuery && previousQuery.queryKey[1] === ws.workspaceId && previousQuery.queryKey[2] === (ws.bookId ?? null) && previousQuery.queryKey[3] === month ? previous : undefined,
  });
  return enabled && A_MONTH.test(month) ? (query.data ?? null) : null;
}

/** The month's debt payments one by one, for the Plan tab's Debt payments group. */
export function usePlanDebtPayments(month: string) {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['plan-debt-payments', ws.workspaceId, ws.bookId ?? null, month], queryFn: () => planDebtPayments(database, ws, month) });
}

/** The Yearly budget for `year` (YYYY), as of today (owner, 3 Dec 2026). */
export function useYearlyBudget(year: string, enabled = true) {
  const { database, ws } = useApp();
  const today = isoDate();
  return useQuery({ queryKey: ['yearly-budget', ws.workspaceId, ws.bookId ?? null, year, today], queryFn: () => yearlyBudgetFor(database, ws, year, today), enabled });
}

/** The open workspace's income categories marked Yearly income. */
export function useYearlyIncomeCategories() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['yearly-income-categories', ws.workspaceId, ws.bookId ?? null], queryFn: () => yearlyIncomeCategoryIds(database, ws) });
}

/** The month's spending line by line, with its days: when a sinking fund paid (only read while one did). */
export function useMonthSpendingLines(month: string, enabled: boolean) {
  const { database, ws } = useApp();
  const monthStart = useMonthStart();
  return useQuery({
    queryKey: ['month-spending-lines', ws.workspaceId, ws.bookId ?? null, month, monthStart],
    enabled,
    queryFn: async () => {
      const { from, to } = monthPeriod(month, monthStart);
      return (await categoryLinesIn(database, ws, 'expense', from, to, { billMonths: true })).lines;
    },
  });
}

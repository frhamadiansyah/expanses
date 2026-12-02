import { addMonths, type BudgetLine, monthPeriod } from '@expanses/core';
import { budgetMonthOf, budgetSheetFor, committedByCategory, listBudgets, planBillsFor, planDebtPayments } from '@expanses/db';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useApp } from '../../app/context';
import { useMonthStart } from '../workspaces/queries';
import { historyOf, incomeHistoryOf } from './budget-view';
import { type LeftToSpend, leftToSpend } from './left-to-spend';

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
 * The Plan tab's Fixed budget (owner, 28 Nov 2026): the bills due in the workspace's month, counted as Until payday's pot
 * counts a pay period's (`planBillsFor`).
 */
export function usePlanBills(month: string, enabled = true) {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['plan-bills', ws.workspaceId, ws.bookId ?? null, month], queryFn: () => planBillsFor(database, ws, { month }), enabled });
}

/**
 * Left to spend, J2 (owner, 2 Dec 2026), for a month whose sheet is read: Budgeted − Spent − Bills still to pay, the one
 * reckoning Budget › Spending and Cashflow › Against budget both draw (`leftToSpend`). The bills are the Plan's own Fixed
 * budget for that month (`planBillsFor`), each saying whether it is paid; a fund's set-aside ("· reserved") is money put
 * by, not a bill to pay, so it is not one of them. Until the bills are read, none are taken off.
 */
export function useLeftToSpend(month: string, lines: readonly BudgetLine[] | undefined, enabled = true): LeftToSpend {
  const monthStart = useMonthStart();
  const bills = usePlanBills(month, enabled && /^\d{4}-\d{2}$/.test(month)).data?.bills ?? [];
  const toPay = bills.filter((bill) => bill.billId !== null && !bill.id.startsWith('fund|'));
  // Cashflow may be on a year or all time, where there is no month and so no gauge: nothing to read then.
  const aMonth = /^\d{4}-\d{2}$/.test(month);
  return leftToSpend(lines ?? [], aMonth ? toPay : [], aMonth ? monthPeriod(month, monthStart) : undefined);
}

/** The month's debt payments one by one, for the Plan tab's Debt payments group. */
export function usePlanDebtPayments(month: string) {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['plan-debt-payments', ws.workspaceId, ws.bookId ?? null, month], queryFn: () => planDebtPayments(database, ws, month) });
}

import { type BudgetLine, monthPeriod } from '@expanses/core';
import { type BudgetSheetResult, type Database, listBudgets, monthBillItems, planBillsFor, type WorkspaceContext } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';
import { type LeftToSpend, leftToSpend, monthlyBillsToPay } from './left-to-spend';
import { budgetFundsToReserve, type SpendingBills, spendingBills } from './spending-bills';

/** A category's name from a tree of lines; '' for none. */
function nameIn(lines: readonly BudgetLine[], id: string): string {
  for (const line of lines) {
    if (line.id === id) return line.name;
    const below = nameIn(line.children, id);
    if (below) return below;
  }
  return '';
}

/** The month's Left to spend and the bills and set-asides Spending shows (owner, 5 Dec 2026, Option 1): one reading. */
export interface MonthSpending {
  reading: LeftToSpend;
  bills: SpendingBills;
}

/**
 * Left to spend with the month's bills and set-asides placed in Spending (`spendingBills`), read together from one sheet
 * so a line and the gauge never disagree (`useMonthSpending` reads it for the screen).
 */
export async function readMonthSpending(
  database: Database,
  ws: WorkspaceContext,
  input: { month: string; sheet: BudgetSheetResult; today: string; monthStart: number },
): Promise<MonthSpending> {
  const { month, sheet, today } = input;
  const period = monthPeriod(month, input.monthStart);
  const past = period.to < today;
  // A month already over counts no bills still to pay (owner, 2 Dec 2026): its bills are not even read for the gauge.
  const [bills, items, budgets] = await Promise.all([
    past ? Promise.resolve([]) : planBillsFor(database, ws, { month, sheet, today }).then((planned) => planned.bills),
    monthBillItems(database, ws, { month, sheet, today }),
    listBudgets(database, ws, month),
  ]);
  const toPay = monthlyBillsToPay(bills, sheet.yearlyBillIds);
  // A budget amount following a bill's own fund is off the budget's month (`monthlyCapOf`): its set-aside adds back.
  const followed = new Set(budgets.flatMap((row) => row.amounts.flatMap((amount) => (amount.fundBillId ? [amount.fundBillId] : []))));
  const placed = spendingBills(sheet.lines, items, { followed, past, funds: budgetFundsToReserve(budgets, (id) => nameIn(sheet.allLines, id)), format: (minor) => bareFigure(minor, sheet.currency) });
  return { reading: leftToSpend(sheet.lines, toPay, period, today, placed.gauge), bills: placed };
}

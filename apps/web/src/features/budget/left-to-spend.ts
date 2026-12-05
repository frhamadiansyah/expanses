import type { BudgetLine } from '@expanses/core';
import { type BudgetProgress, budgetProgress } from '../transactions/budget-progress';

/*
 * Left to spend, J2 (owner, 2 Dec 2026), the one reckoning Budget › Spending and Cashflow › Expense › Against budget both
 * draw:
 *
 *   Left to spend = Budgeted − Spent − Bills still to pay
 *
 * - Budgeted: every budget the month has, only the outermost in each branch (a budget inside a budget is a tighter cap,
 *   not more money) — the bills inside those budgets included, as the Plan counts them. The Plan is not changed by this.
 * - Spent: what those budgets saw go out in the month, bills already paid included, each at what it really cost.
 * - Bills still to pay: the planned amount of each bill due in the month and not paid yet, when a budget covers its
 *   category. A bill no budget covers is in neither Budgeted nor Spent, so it is not taken off here either. A month
 *   already over has none: its gauge is Budgeted − Spent.
 *
 * A paid bill counts what it cost: one that came in cheaper than planned leaves the difference in Left to spend, with
 * nothing shown apart; one that cost more takes the extra out of it.
 */

/** One of the month's bills as the reckoning reads it (a planned bill from `planBillsFor`, or any bill in that shape). */
export interface MonthBill {
  /** Its category; none, or one no budget covers, leaves it out. */
  categoryId?: string | null;
  /** What it is planned to come to, in the sheet's money. */
  minor: number;
  /** The day it is due (its pay-by day). */
  dueOn: string;
  /** Paid for its month already: its payment is in Spent, at what it really cost. */
  paid?: boolean;
  /** A skipped or paused one comes out for nothing. */
  settled?: 'skipped' | 'paused' | null;
}

/** The month's figures: the gauge's, under both names. */
export interface LeftToSpend extends BudgetProgress {
  billsToPayMinor: number;
  /** Below nought once the month is over its budgets. */
  leftMinor: number;
}

/** Every category a budget covers: each budgeted line and everything under it. */
function coveredCategories(lines: readonly BudgetLine[]): Set<string> {
  const covered = new Set<string>();
  const walk = (rows: readonly BudgetLine[], inside: boolean) => {
    for (const row of rows) {
      const here = inside || row.capMinor !== null;
      if (here) covered.add(row.id);
      walk(row.children, here);
    }
  };
  walk(lines, false);
  return covered;
}

/**
 * The month's Left to spend from its budget lines and its bills. `period` is the month's days (the workspace's month):
 * a bill due outside them is not this month's. Left out, every bill given is taken as the month's.
 *
 * `today`: a month already over by then counts no bills still to pay (owner ruling, 2 Dec 2026) — a past month's gauge
 * is Budgeted − Spent. This month and months to come keep theirs.
 */
export function leftToSpend(
  lines: readonly BudgetLine[],
  bills: readonly MonthBill[],
  period?: { from: string; to: string },
  today?: string,
  /**
   * The month's bills and set-asides in Spending (owner, 5 Dec 2026, Option 1; `spendingBills`'s `gauge`): lines of
   * their own add their month to Budgeted, what is paid or reserved to Spent and the rest to the striped piece, so Left to
   * spend is as it was; set-asides inside budgets add what is reserved to Spent and what is still to reserve to the
   * striped piece. Already read for a month over (nothing still to come).
   */
  extra: { capsMinor: number; spentMinor: number; toPayMinor: number } = { capsMinor: 0, spentMinor: 0, toPayMinor: 0 },
): LeftToSpend {
  const progress = budgetProgress(lines);
  const covered = coveredCategories(lines);
  const past = period !== undefined && today !== undefined && period.to < today;
  const billsToPayMinor = (past ? [] : bills)
    .filter((bill) => !bill.paid && !bill.settled && !!bill.categoryId && covered.has(bill.categoryId))
    .filter((bill) => !period || (bill.dueOn >= period.from && bill.dueOn <= period.to))
    .reduce((sum, bill) => sum + Math.max(0, bill.minor), 0);
  // Refunds above the month's spending are nothing spent, as the gauge draws it (`gaugeSpent`).
  const spentMinor = Math.max(0, progress.spentMinor) + extra.spentMinor;
  const capsMinor = progress.capsMinor + extra.capsMinor;
  const toPay = billsToPayMinor + extra.toPayMinor;
  return { ...progress, capsMinor, any: progress.any || capsMinor > 0, spentMinor, billsToPayMinor: toPay, leftMinor: capsMinor - spentMinor - toPay };
}

/**
 * The month's planned bills the gauge takes off as still to pay: real bills only (a fund's set-aside, "· reserved", is
 * money put by, not a bill), and never one of the Yearly budget's — paid from yearly income (owner, 3 Dec 2026).
 */
export function monthlyBillsToPay<T extends { id: string; billId: string | null }>(bills: readonly T[], yearlyBillIds: readonly string[]): T[] {
  const yearly = new Set(yearlyBillIds);
  return bills.filter((bill) => bill.billId !== null && !bill.id.startsWith('fund|') && !yearly.has(bill.billId));
}

import { automaticPot, type AutomaticPotParts, billsThisPeriod, isoDate, lastPayPeriodOf, type PaydayWeekend, payPeriodOf, type PeriodBill, periodMonthOf } from '@expanses/core';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import type { Unconverted } from './book-currency';
import { getBudgetIncome } from './budget-settings';
import { budgetSheetFor } from './budget-sheet';
import { billsDueBetween } from './expense-templates';
import { periodFlows } from './flows';
import { monthStartFor } from './month-start';

/*
 * Until payday's Automatic pot (owner, 26 Nov 2026): what the plan leaves this pay period. Worked out live from today's
 * figures, never kept.
 *
 * Debt payments and Goals are the Budget page's Plan tab figures for the workspace's month holding today, once a period
 * (a pay period is a month long). The take-home is the one typed there; with none typed, the income of the last finished
 * pay period — not last calendar month's, which can hold two salaries or none once the weekend rule moves a payday —
 * counted as the Plan tab's fallback counts it (`periodFlows`), over that period's dates. Bills are the ones due inside
 * this pay period.
 */

export interface PaydayPotRead extends AutomaticPotParts {
  /** Take-home less debt payments, goals and bills; may be below nothing. */
  potMinor: number;
  /** The bills due this period that `billsMinor` adds up, soonest first. */
  bills: PeriodBill[];
  period: { from: string; to: string };
  currency: string;
  missing: Unconverted[];
}

export async function paydayPotFor(database: Database, ws: WorkspaceContext, input: { day: number; weekend: PaydayWeekend; today?: string }): Promise<PaydayPotRead> {
  const today = input.today ?? isoDate();
  const month = periodMonthOf(today, await monthStartFor(database, ws));
  const period = payPeriodOf(today, input.day, input.weekend);
  const [income, sheet, due] = await Promise.all([getBudgetIncome(database, ws, month), budgetSheetFor(database, ws, month), billsDueBetween(database, ws, period.from, period.to, today)]);
  let takeHomeMinor = income.amountMinor;
  let takeHomeFromLastPeriod = false;
  let flowsMissing: Unconverted[] = [];
  // Nothing typed (as the Plan tab reads it: no figure for this month, and no usual one above nought).
  if (!income.overridden && income.planMinor <= 0) {
    const last = lastPayPeriodOf(today, input.day, input.weekend);
    const flows = await periodFlows(database, ws, { from: last.from, to: last.to });
    flowsMissing = flows.missing;
    takeHomeMinor = Math.max(0, flows.incomeMinor);
    takeHomeFromLastPeriod = takeHomeMinor > 0;
  }
  const bills = billsThisPeriod(due.bills, period);
  const parts = { takeHomeMinor, takeHomeFromLastPeriod, debtMinor: sheet.debtPaymentsPlanMinor, goalsMinor: sheet.savingsPlanMinor, billsMinor: bills.minor };
  return { ...parts, potMinor: automaticPot(parts), bills: bills.bills, period: { from: period.from, to: period.to }, currency: sheet.currency, missing: [...sheet.unconverted, ...due.missing, ...flowsMissing] };
}

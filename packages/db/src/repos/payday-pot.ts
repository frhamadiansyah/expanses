import { automaticPot, type AutomaticPotParts, isoDate, lastPayPeriodOf, type PaydayWeekend, payPeriodOf, periodMonthOf } from '@expanses/core';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import type { Unconverted } from './book-currency';
import { getBudgetIncome } from './budget-settings';
import { budgetSheetFor } from './budget-sheet';
import { type PlannedBill, plannedBillsBetween } from './planned-bills';
import { periodFlows } from './flows';
import { monthStartFor } from './month-start';

/*
 * Until payday's Automatic pot (owner, 26 Nov 2026): what the plan leaves this pay period. Worked out live from today's
 * figures, never kept.
 *
 * Debt payments and Goals are the Budget page's Plan tab figures for the workspace's month holding today, once a period
 * (a pay period is a month long). The take-home is the one typed there; with none typed, the income of the last finished
 * pay period — not last calendar month's, which can hold two salaries or none once the weekend rule moves a payday —
 * counted as the Plan tab's fallback counts it (`periodFlows`), over that period's dates. Its Fixed budget row (owner,
 * 28 Nov 2026; was "Bills this period") is the bills due inside this pay period, counted as the Plan tab's Fixed budget
 * counts its month (`plannedBillsBetween`): sinking funds take off what they set aside this month, and a funded bill only
 * what its fund does not cover. The payment a budget's fund makes (its category's spending in the month it is due) is
 * not taken from the pot again (`fundCategoryIds`). The Yearly budget's bills are not this pay period's either: they are
 * paid from yearly income, and the Plan's Fixed budget leaves them out too (review 4 Dec 2026, finding 3).
 */

export interface PaydayPotRead extends AutomaticPotParts {
  /** Take-home less debt payments, goals and bills; may be below nothing. */
  potMinor: number;
  /** The bills due this period that `billsMinor` adds up (the Fixed budget row), soonest first: a fund's set-aside this month among them. */
  bills: PlannedBill[];
  /** The categories whose budget's sinking fund pays this month: their spending is the fund's, not the pot's. */
  fundCategoryIds: string[];
  period: { from: string; to: string };
  currency: string;
  missing: Unconverted[];
}

export async function paydayPotFor(database: Database, ws: WorkspaceContext, input: { day: number; weekend: PaydayWeekend; today?: string }): Promise<PaydayPotRead> {
  const today = input.today ?? isoDate();
  const month = periodMonthOf(today, await monthStartFor(database, ws));
  const period = payPeriodOf(today, input.day, input.weekend);
  const [income, sheet] = await Promise.all([getBudgetIncome(database, ws, month), budgetSheetFor(database, ws, month)]);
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
  // Bills and funds (owner, 27 Nov 2026): read as the Plan tab's Fixed budget reads its month (`plannedBillsBetween`), over
  // this pay period, the budgets' own funds counted too — the pot takes no budget off.
  const bills = await plannedBillsBetween(database, ws, { month, from: period.from, to: period.to, today, sheet });
  const parts = { takeHomeMinor, takeHomeFromLastPeriod, debtMinor: sheet.debtPaymentsPlanMinor, goalsMinor: sheet.savingsPlanMinor, billsMinor: bills.minor };
  return {
    ...parts,
    potMinor: automaticPot(parts),
    bills: bills.bills,
    fundCategoryIds: bills.fundCategoryIds,
    period: { from: period.from, to: period.to },
    currency: sheet.currency,
    missing: [...sheet.unconverted, ...bills.missing, ...flowsMissing],
  };
}

import { automaticPot, type AutomaticPotParts, billsThisPeriod, isoDate, lastPayPeriodOf, type PaydayWeekend, payPeriodOf, type PeriodBill, periodMonthOf } from '@expanses/core';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import type { Unconverted } from './book-currency';
import { getBudgetIncome } from './budget-settings';
import { budgetSheetFor } from './budget-sheet';
import { billsDueBetween } from './expense-templates';
import { listBudgets } from './budgets';
import { sinkingFundViews } from './sinking-views';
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
 *
 * Sinking funds (owner, 27 Nov 2026): a bill saving up is not taken off whole in the period it is due — its fund pays it,
 * so it would be counted twice — and every fund, a bill's or a budget's, takes off what it sets aside this month: the
 * money that has to go to the fund's account from this take-home. The payment a budget's fund makes (its category's
 * spending in the month it is due) is not taken from the pot again (`fundCategoryIds`).
 */

export interface PaydayPotRead extends AutomaticPotParts {
  /** Take-home less debt payments, goals and bills; may be below nothing. */
  potMinor: number;
  /** The bills due this period that `billsMinor` adds up, soonest first: a fund's set-aside this month among them. */
  bills: PeriodBill[];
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
  // Funds: a bill saving up is paid by its fund; each fund's set-aside this month is taken off instead, on the 1st.
  const [funds, budgets] = await Promise.all([sinkingFundViews(database, ws, today), listBudgets(database, ws, month)]);
  const funded = new Set(funds.map((fund) => fund.billId));
  const markOn = `${month}-01` < period.from ? period.from : `${month}-01` > period.to ? period.to : `${month}-01`;
  const marks: PeriodBill[] = [
    ...funds.flatMap((fund) => {
      // What this month adds, the fund never past its bill: nothing once it holds the whole amount.
      const minor = Math.max(0, fund.savedMinor - Math.min(fund.targetMinor, fund.closedMinor));
      return minor > 0 && fund.currency === sheet.currency ? [{ id: `fund|${fund.billId}`, name: `${fund.name} · set aside`, dueOn: markOn, minor, settled: null }] : [];
    }),
    ...budgets.flatMap((row) =>
      row.amounts.flatMap((amount) => {
        const minor = amount.fundRead?.month?.markMinor ?? 0;
        const name = findName(sheet.lines, row.categoryAccountId) ?? 'Budget';
        return minor > 0 ? [{ id: `fund|${amount.id}`, name: `${name} · set aside`, dueOn: markOn, minor, settled: null }] : [];
      }),
    ),
  ];
  const fundCategoryIds = budgets.filter((row) => row.amounts.some((amount) => amount.fundRead?.month?.dueMonth === month)).map((row) => row.categoryAccountId);
  const bills = billsThisPeriod([...due.bills.filter((bill) => !funded.has(bill.id.split('|')[0]!)), ...marks], period);
  const parts = { takeHomeMinor, takeHomeFromLastPeriod, debtMinor: sheet.debtPaymentsPlanMinor, goalsMinor: sheet.savingsPlanMinor, billsMinor: bills.minor };
  return { ...parts, potMinor: automaticPot(parts), bills: bills.bills, fundCategoryIds, period: { from: period.from, to: period.to }, currency: sheet.currency, missing: [...sheet.unconverted, ...due.missing, ...flowsMissing] };
}

/** A category's name, from the sheet's tree. */
function findName(lines: readonly { id: string; name: string; children: readonly unknown[] }[], id: string): string | null {
  for (const line of lines) {
    if (line.id === id) return line.name;
    const found = findName(line.children as typeof lines, id);
    if (found) return found;
  }
  return null;
}

import { automaticPot, type AutomaticPotParts, billsThisPeriod, isoDate, lastPayPeriodOf, type PaydayWeekend, payPeriodOf, type PeriodBill, periodMonthOf } from '@expanses/core';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import type { Unconverted } from './book-currency';
import { getBudgetIncome } from './budget-settings';
import { budgetSheetFor } from './budget-sheet';
import { billsDueBetween } from './expense-templates';
import { listBudgets } from './budgets';
import { sinkingFundViews } from './sinking-views';
import { setAsideViews } from './set-aside';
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
  // Funds (owner, 27 Nov 2026). Each fund's set-aside this month is taken off, on the 1st: the money that has to reach its
  // account from this take-home. A bill whose own fund is counted so is not taken off whole when due — the fund pays it —
  // only what the fund does not cover (it saved less, or its account is short). A fund in another currency than the
  // workspace's is not counted, and its bill is taken off as any bill is.
  const [funds, budgets, views] = await Promise.all([sinkingFundViews(database, ws, today), listBudgets(database, ws, month), setAsideViews(database, ws, { date: today })]);
  const coveredOf = (key: string) => {
    for (const view of Object.values(views)) {
      const share = view.funds.find((fund) => fund.key === key);
      if (share) return share.coveredMinor;
    }
    return 0;
  };
  const markOn = `${month}-01` < period.from ? period.from : `${month}-01` > period.to ? period.to : `${month}-01`;
  const counted = funds.filter((fund) => fund.currency === sheet.currency);
  const funded = new Map(counted.map((fund) => [fund.billId, fund]));
  const marks: PeriodBill[] = [
    ...counted.flatMap((fund) => {
      // What this month adds, the fund never past its bill: nothing once it holds the whole amount.
      const minor = Math.max(0, fund.savedMinor - Math.min(fund.targetMinor, fund.closedMinor));
      return minor > 0 ? [{ id: `fund|${fund.billId}`, name: `${fund.name} · set aside`, dueOn: markOn, minor, settled: null }] : [];
    }),
    ...budgets.flatMap((row) =>
      row.amounts.flatMap((amount) => {
        const minor = amount.fundRead?.month?.markMinor ?? 0;
        const name = findName(sheet.lines, row.categoryAccountId) ?? 'Budget';
        return minor > 0 ? [{ id: `fund|${amount.id}`, name: `${name} · set aside`, dueOn: markOn, minor, settled: null }] : [];
      }),
    ),
  ];
  let bills_: PeriodBill[] = due.bills.flatMap((bill) => {
    const fund = funded.get(bill.id.split('|')[0]!);
    if (!fund) return [bill];
    const short = Math.max(0, bill.minor - coveredOf(fund.billId));
    return short > 0 ? [{ ...bill, id: `${bill.id}|short`, name: `${bill.name} · not set aside`, minor: short }] : [];
  });
  // A budget's fund paying this month pays the bills in its category (and under it) too, up to what it holds: they are
  // not taken off again.
  const paying = budgets.flatMap((row) =>
    row.amounts.flatMap((amount) => {
      const at = amount.fundRead?.month;
      return at && at.dueMonth === month ? [{ under: subtreeOf(sheet.lines, row.categoryAccountId), left: at.heldMinor + at.paidMinor }] : [];
    }),
  );
  if (paying.length > 0) {
    bills_ = [...bills_]
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name))
      .flatMap((bill) => {
        let minor = bill.minor;
        for (const fund of paying) {
          if (!bill.categoryId || !fund.under.has(bill.categoryId) || fund.left <= 0) continue;
          const take = Math.min(fund.left, minor);
          fund.left -= take;
          minor -= take;
        }
        return minor > 0 ? [{ ...bill, minor }] : [];
      });
  }
  const fundCategoryIds = budgets.filter((row) => row.amounts.some((amount) => amount.fundRead?.month?.dueMonth === month)).map((row) => row.categoryAccountId);
  const bills = billsThisPeriod([...bills_, ...marks], period);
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

/** A category and every category under it, from the sheet's tree. */
function subtreeOf(lines: readonly { id: string; children: readonly unknown[] }[], id: string): Set<string> {
  const out = new Set<string>();
  const collect = (line: { id: string; children: readonly unknown[] }) => {
    out.add(line.id);
    for (const child of line.children as typeof lines) collect(child);
  };
  const find = (rows: typeof lines): boolean => {
    for (const line of rows) {
      if (line.id === id) {
        collect(line);
        return true;
      }
      if (find(line.children as typeof lines)) return true;
    }
    return false;
  };
  if (!find(lines)) out.add(id);
  return out;
}

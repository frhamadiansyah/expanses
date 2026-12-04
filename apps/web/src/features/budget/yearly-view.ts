import { amountAverageMinor, amountSideRead, dueMonthsOfYear } from '@expanses/core';
import type { BudgetAmountRow, BudgetRow, YearlyBudgetRow, YearlyIncomeRow } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';
import { amountWords } from './plan-view';

/*
 * The Yearly budget (owner, 3 Dec 2026), worked out apart from the screens: the monthly Plan's budgets without their
 * yearly amounts and funds, the Set aside rows, and the yearly page's rows. Pure, so the words and figures are tested on
 * their own.
 */

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Mar" for 2027-03. */
export const shortMonthName = (month: string) => SHORT[Number(month.slice(5, 7)) - 1] ?? month;

/** "15 Mar" for 2027-03-15. */
export const dayMonth = (date: string) => `${Number(date.slice(8, 10))} ${shortMonthName(date)}`;

/**
 * The budgets as the monthly Plan's Flexible budget reads them: only their monthly amounts (by the day, week or month,
 * or a %), each budget's figure their average month. A fund's amount is Set aside and a yearly one the Yearly budget's,
 * so neither is here; a budget left with nothing is not either.
 */
export function monthlyPlanBudgets(budgets: readonly BudgetRow[]): BudgetRow[] {
  return budgets.flatMap((row) => {
    const amounts = row.amounts.filter((amount) => amountSideRead(amount) === 'monthly');
    if (amounts.length === row.amounts.length) return [row];
    if (amounts.length === 0) return [];
    const averageMinor = amounts.reduce((sum, amount) => sum + (amount.share ? amount.monthMinor : amountAverageMinor(amount)), 0);
    return [{ ...row, amounts, averageMinor }];
  });
}

/** The months of the year an amount every few months is due in: "Jan", "Jan, Jul". Empty for one spread over the months. */
export function dueMonthsWords(amount: Pick<BudgetAmountRow, 'every' | 'startsIn'>): string {
  if (!amount.startsIn) return '';
  return dueMonthsOfYear(amount.every ?? 12, amount.startsIn)
    .map((month) => SHORT[month - 1])
    .join(', ');
}

/** One sinking fund on the monthly page: the Plan's Set aside group, and Spending's Set aside box. */
export interface SetAsideRow {
  amountId: string;
  categoryId: string;
  name: string;
  /** The account it is kept in; null for none. */
  accountId: string | null;
  /** What it sets aside a month: the fund's Plan figure (its mark, or its first one before it begins). */
  monthlyMinor: number;
  /** "2.400.000 a year · Jan · Kept in Savings": the Plan's grey line. */
  planLine: string;
  /** What it holds for this round (before paying, in the month it paid) and what it saves for. */
  savedMinor: number;
  targetMinor: number;
  /** YYYY-MM it saves for. */
  dueMonth: string | null;
  /** What it paid in the month read, or 0. */
  paidMinor: number;
}

/** Every amount with a sinking fund (Set aside), in the budgets' order: what each sets aside and holds. */
export function setAsideRows(
  budgets: readonly BudgetRow[],
  nameOf: (categoryId: string) => string,
  accountName: (accountId: string) => string,
  currency: string,
): SetAsideRow[] {
  return budgets.flatMap((row) =>
    row.amounts
      // An amount following a bill's own fund is the bill's row (planBillsMonthly's setAside), never a second one.
      .filter((amount) => amountSideRead(amount) === 'set-aside' && !amount.billFund)
      .map((amount) => {
        const read = amount.fundRead;
        const month = read?.month ?? null;
        const due = dueMonthsWords(amount);
        const kept = amount.fund ? `Kept in ${accountName(amount.fund.accountId)}` : null;
        return {
          amountId: amount.id,
          categoryId: row.categoryAccountId,
          name: nameOf(row.categoryAccountId),
          accountId: amount.fund?.accountId ?? null,
          monthlyMinor: read?.planMinor ?? amountAverageMinor(amount),
          planLine: [amountWords(amount, currency, null), due || null, kept].filter(Boolean).join(' · '),
          savedMinor: month ? month.heldMinor + month.paidMinor : (read?.heldMinor ?? 0),
          targetMinor: amount.amountMinor,
          dueMonth: month?.dueMonth ?? read?.paidInMonth ?? null,
          paidMinor: month?.paidMinor ?? 0,
        };
      }),
  );
}

/**
 * The Set aside box's grey line (owner, 3 Dec 2026): "400.000 of 600.000 · due Aug · Kept in Savings", or once the fund
 * paid in the month read "2.400.000 of 2.400.000 · paid 12 Jan from the fund" (the month when the day is not known).
 */
export function setAsideLine(row: SetAsideRow, currency: string, kept: string | null, paidOn: string | null): string {
  const held = `${bareFigure(row.savedMinor, currency)} of ${bareFigure(row.targetMinor, currency)}`;
  if (row.paidMinor > 0) {
    const when = paidOn ? dayMonth(paidOn) : row.dueMonth ? `in ${shortMonthName(row.dueMonth)}` : null;
    return `${held} · paid${when ? ` ${when}` : ''} from the fund`;
  }
  return [held, row.dueMonth ? `due ${shortMonthName(row.dueMonth)}` : null, kept].filter(Boolean).join(' · ');
}

/** The Plan's Fixed budget without the bills a yearly budget or a fund pays (owner, 3 Dec 2026): each counted once, elsewhere. */
export function monthlyFixedBills<T extends { billId: string }>(bills: readonly T[], away: { yearlyBillIds: readonly string[]; setAsideBillIds: readonly string[] }): T[] {
  const out = new Set([...away.yearlyBillIds, ...away.setAsideBillIds]);
  return bills.filter((bill) => !out.has(bill.billId));
}

/**
 * The bills saving up that Flexible budget takes off their budget (review 2, 4 Dec 2026): only those no budget amount
 * follows. An amount following a bill (`fundBillId`) is that bill's Set aside and already off the monthly Plan's budgets
 * (`monthlyPlanBudgets`); taking the bill's set-aside off the budget's other amounts too would count it twice.
 */
export function flexibleAsides<T extends { billId: string }>(asides: readonly T[], budgets: readonly Pick<BudgetRow, 'amounts'>[]): T[] {
  const followed = new Set(budgets.flatMap((row) => row.amounts.flatMap((amount) => (amount.fundBillId ? [amount.fundBillId] : []))));
  return asides.filter((bill) => !followed.has(bill.billId));
}

/** "Bills in USD are not counted: no USD→IDR rate." under Fixed budget, when a bill's money has no rate; null otherwise. */
export function missingBillsNote(missing: readonly { currency: string }[], currency: string): string | null {
  if (missing.length === 0) return null;
  const names = [...new Set(missing.map((row) => row.currency))].sort();
  const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `Bills in ${list} are not counted: no ${names.length === 1 ? `${names[0]}→${currency} rate` : `rate to ${currency}`}.`;
}

/** Where a Yearly budget row opens: a bill's row its bill (5A), a yearly amount its budget. */
export function yearlyRowOpens(row: Pick<YearlyBudgetRow, 'billId' | 'categoryId'>): { to: 'bill'; billId: string } | { to: 'budget'; categoryId: string } {
  return row.billId ? { to: 'bill', billId: row.billId } : { to: 'budget', categoryId: row.categoryId };
}

/** What a Yearly budget row says: its name, how it is set, its year's figure, and paid or when it is due. */
export interface YearlyRowText {
  title: string;
  setting: string;
  figure: string;
  /** "Paid 15 Mar" (green), "Jun", "3.000.000 paid · Dec", or "" for one spread over the months not yet paid. */
  status: string;
  paid: boolean;
  label: string;
}

/** A yearly amount as the Yearly budget page lists it (Y2). */
export function yearlyRowText(row: YearlyBudgetRow, currency: string): YearlyRowText {
  const setting = amountWords({ amountMinor: row.amountMinor, share: null, frequency: 'months', every: row.every, startsOn: null, startsIn: row.startsIn }, currency, null);
  const figure = bareFigure(row.yearMinor, currency);
  const due = row.dueMonths.map(shortMonthName).join(', ');
  const paid = row.stillMinor === 0 && row.paidMinor > 0;
  const status = paid ? `Paid${row.paidOn ? ` ${dayMonth(row.paidOn)}` : ''}` : row.paidMinor > 0 ? `${bareFigure(row.paidMinor, currency)} paid${due ? ` · ${due}` : ''}` : due;
  return { title: row.name, setting, figure, status, paid, label: [`${row.name}, ${setting}`, `${figure} this year`, status].filter(Boolean).join(', ') };
}

/** A Yearly income row: what came in, and when last ("10 Mar"); nothing yet reads "None yet". */
export function yearlyIncomeText(row: YearlyIncomeRow, currency: string): { title: string; figure: string; status: string; label: string } {
  const figure = bareFigure(row.receivedMinor, currency);
  const status = row.lastOn ? dayMonth(row.lastOn) : 'None yet';
  return { title: row.name, figure, status, label: `${row.name}, ${figure} received, ${row.lastOn ? `last on ${dayMonth(row.lastOn)}` : 'none yet'}` };
}

/** The Yearly budget's Plan box (D): the yearly income, the yearly budgets and what is unplanned, a bar of the two. */
export function yearlyPlanBox(incomeMinor: number, budgetsMinor: number): { unplannedMinor: number; share: number } {
  const scale = Math.max(incomeMinor, budgetsMinor);
  return { unplannedMinor: incomeMinor - budgetsMinor, share: scale > 0 ? Math.max(0, budgetsMinor) / scale : 0 };
}

/** "8 months", "1 month": what is left of the year. */
export const monthsWords = (months: number) => (months === 1 ? '1 month' : `${months} months`);

/** A category and every category under it, from a tree of lines. */
export function subtreeIds(lines: readonly { id: string; children: readonly unknown[] }[], id: string): Set<string> {
  const out = new Set<string>([id]);
  const collect = (line: { id: string; children: readonly unknown[] }) => {
    out.add(line.id);
    for (const child of line.children as typeof lines) collect(child);
  };
  const find = (rows: typeof lines): boolean => rows.some((line) => (line.id === id ? (collect(line), true) : find(line.children as typeof lines)));
  find(lines);
  return out;
}

/** The last day anything was spent in a category or under it, of the lines given; null for none. */
export function lastSpentOn(spent: readonly { accountId: string; onDate: string; amountBaseMinor: number }[], under: ReadonlySet<string>): string | null {
  let last: string | null = null;
  for (const line of spent) if (line.amountBaseMinor > 0 && under.has(line.accountId) && (!last || line.onDate > last)) last = line.onDate;
  return last;
}

/**
 * The budgets as a month's plan holds them (the Mac's Edit plan): a budget with a yearly amount keeps only the rest — a
 * split one reads as its monthly part, one figure a month — and a wholly yearly one is not the monthly plan's at all. A
 * fund's amount is monthly (Set aside) and stays; any other budget is returned as it is.
 */
export function withoutYearlyAmounts(budgets: readonly BudgetRow[]): BudgetRow[] {
  return budgets.flatMap((row) => {
    const amounts = row.amounts.filter((amount) => amountSideRead(amount) !== 'yearly');
    if (amounts.length === row.amounts.length) return [row];
    if (amounts.length === 0) return [];
    const averageMinor = amounts.reduce((sum, amount) => sum + (amount.share ? amount.monthMinor : amount.fundRead ? amount.fundRead.planMinor : amountAverageMinor(amount)), 0);
    return [{ ...row, amounts, averageMinor, amountAsSetMinor: averageMinor, frequency: 'monthly' as const, everyWeeks: null, startsOn: null, share: null }];
  });
}

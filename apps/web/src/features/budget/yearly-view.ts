import { amountAverageMinor, amountSideRead, dueMonthsOfYear, formatMinor } from '@expanses/core';
import type { BudgetAmountRow, BudgetRow, PlanSetAsideBill, YearlyBudgetRow, YearlyIncomeRow } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';
import { amountWords, type FixedBillGroup, type FixedBillText, fixedBillGroups } from './plan-view';
import type { BudgetLine } from '@expanses/core';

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
  /** That account's name; null for none. */
  keptIn: string | null;
  /** What it sets aside a month: the fund's Plan figure (its mark, or its first one before it begins). */
  monthlyMinor: number;
  /** "2.400.000 a year · Jan · Kept in Savings": the Plan's grey line. */
  planLine: string;
  /** What it holds for this round (before paying, in the month it paid) and what it saves for. */
  savedMinor: number;
  targetMinor: number;
  /** YYYY-MM it saves for. */
  dueMonth: string | null;
  /** The months of the year it is paid in, 1–12. */
  months: number[];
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
          keptIn: amount.fund ? accountName(amount.fund.accountId) : null,
          monthlyMinor: read?.planMinor ?? amountAverageMinor(amount),
          planLine: [amountWords(amount, currency, null), due || null, kept].filter(Boolean).join(' · '),
          savedMinor: month ? month.heldMinor + month.paidMinor : (read?.heldMinor ?? 0),
          targetMinor: amount.amountMinor,
          dueMonth: month?.dueMonth ?? read?.paidInMonth ?? null,
          months: amount.startsIn ? dueMonthsOfYear(amount.every ?? 12, amount.startsIn) : month?.dueMonth ? [Number(month.dueMonth.slice(5, 7))] : [],
          paidMinor: month?.paidMinor ?? 0,
        };
      }),
  );
}

/**
 * One row of the Plan's Sinking funds, laid out like Fixed budget (owner, 5 Dec 2026, mockup 2026-12-05-sinking-funds-
 * like-fixed.html, right): a bill saving up in its own fund, or a budget's old fund not moved onto a bill yet — every row
 * the same, each opening what it is (the bill's page, the budget's sheet).
 */
export interface SinkingFundRow {
  id: string;
  name: string;
  /** Its category; null for none (under Other). */
  categoryId: string | null;
  /** What it sets aside a month: the Plan's figure. */
  minor: number;
  /** The months of the year it is paid in, 1–12. */
  months: readonly number[];
  /** The account it is kept in; null for none. */
  accountName: string | null;
  opens: { to: 'bill'; billId: string } | { to: 'budget'; categoryId: string };
}

/** Every sinking fund of the monthly Plan, by name: the budgets' old ones (`setAsideRows`) and the bills' own. */
export function sinkingFundRows(budgetFunds: readonly SetAsideRow[], billFunds: readonly PlanSetAsideBill[]): SinkingFundRow[] {
  const rows: SinkingFundRow[] = [
    ...budgetFunds.map((row) => ({
      id: `budget|${row.amountId}`,
      name: row.name,
      categoryId: row.categoryId,
      minor: row.monthlyMinor,
      months: row.months,
      accountName: row.keptIn,
      opens: { to: 'budget' as const, categoryId: row.categoryId },
    })),
    ...billFunds.map((bill) => ({
      id: `bill|${bill.id}`,
      name: bill.name,
      categoryId: bill.categoryId || null,
      minor: bill.minor,
      months: bill.months,
      accountName: bill.accountName || null,
      opens: { to: 'bill' as const, billId: bill.billId },
    })),
  ];
  return rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "January, July": the months of the year, in full. */
export const monthNames = (months: readonly number[]) => months.map((month) => LONG[month - 1]).join(', ');

/** A Sinking funds row: its name, its figure a month, and one grey line, "March · City Savings" (the month it is paid · where it is kept). */
export function sinkingFundText(row: SinkingFundRow, currency: string): FixedBillText {
  const figure = bareFigure(row.minor, currency);
  const months = monthNames(row.months);
  const note = [months, row.accountName].filter(Boolean).join(' · ');
  return {
    title: row.name,
    figure,
    approx: false,
    notes: note ? [{ text: note, over: false }] : [],
    label: [`${row.name}, ${figure} a month set aside`, months ? `paid in ${months}` : null, row.accountName ? `kept in ${row.accountName}` : null].filter(Boolean).join(', '),
  };
}

/**
 * The Sinking funds list under each parent category, as Fixed budget's (`fixedBillGroups`): the headings in the category
 * list's order, each its rows' sum a month; a fund with no category, or one the tree does not hold, under Other, last.
 * `lines` is every category's tree (the sheet's `allLines`): a fund whose category has a yearly budget still has its parent.
 */
export function sinkingFundGroups(rows: readonly SinkingFundRow[], lines: readonly BudgetLine[], rank: ReadonlyMap<string, number>): FixedBillGroup<SinkingFundRow>[] {
  return fixedBillGroups(rows, lines, rank);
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
  // A bill in another money says its own figure (owner, 5 Dec 2026): "SGD 200,00 a year".
  const setting = row.original
    ? `${row.original.currency} ${amountWords({ amountMinor: row.original.minor, share: null, frequency: 'months', every: row.every, startsOn: null, startsIn: row.startsIn }, row.original.currency, null)}`
    : amountWords({ amountMinor: row.amountMinor, share: null, frequency: 'months', every: row.every, startsOn: null, startsIn: row.startsIn }, currency, null);
  if (row.original?.noRate) {
    const figure = formatMinor(row.original.minor, row.original.currency);
    const due = yearlyDueWords(row);
    return { title: row.name, setting, figure, status: due, paid: false, label: `${row.name}, ${setting}, no rate to ${currency}, not counted${due ? `, ${due}` : ''}` };
  }
  // Due in none of the year's months (owner, 5 Dec 2026): no 0, never added; when it is next due instead.
  if (row.nextDue && row.yearMinor === 0) {
    const status = nextDueWords(row.nextDue);
    return { title: row.name, setting, figure: NOT_THIS_YEAR, status, paid: false, label: `${row.name}, ${setting}, nothing this year, ${status}` };
  }
  const figure = `${row.original ? '≈ ' : ''}${bareFigure(row.yearMinor, currency)}`;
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

/** The figure of a row due in none of the year's months: a dash, never 0. */
export const NOT_THIS_YEAR = '—';


/** "next: March 2027". */
export const nextDueWords = (month: string) => `next: ${LONG[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/**
 * A Yearly Spending row's due months in its real year, "March", "January, July"; "next: March 2027" when none falls in
 * it; nothing for one spread over the months. The Plan reads no year (`yearlyUsualWords`).
 */
export function yearlyDueWords(row: Pick<YearlyBudgetRow, 'dueMonths' | 'nextDue' | 'yearMinor'>): string {
  if (row.dueMonths.length > 0) return row.dueMonths.map((month) => LONG[Number(month.slice(5, 7)) - 1]).join(', ');
  if (row.nextDue && row.yearMinor === 0) return nextDueWords(row.nextDue);
  return '';
}

/** One parent of a Yearly Plan group: its rows under it, or one row of the parent's own (a heading on its own). */
export interface YearlyPlanParent {
  id: string;
  name: string;
  /** What its rows come to in a usual year (a row no rate reaches adds nothing). */
  minor: number;
  rows: YearlyBudgetRow[];
  /** The parent's own one row: drawn as one row with the parent's mark, nothing to fold (like Food on the Monthly Plan). */
  single: boolean;
}

export interface YearlyPlanGroups {
  bills: { parents: YearlyPlanParent[]; minor: number };
  budgets: { parents: YearlyPlanParent[]; minor: number };
}

/**
 * The Yearly Plan drawn like the Monthly Plan (owner, 5 Dec 2026, mockup 2026-12-05-yearly-plan-like-monthly.html):
 * Yearly bills (bills on the Yearly page) and Yearly budgets (yearly amounts), each under its parent categories in the
 * category list's order, as the Monthly Plan's Fixed budget groups its bills (`fixedBillGroups`), each with its total.
 */
export function yearlyPlanGroups(rows: readonly YearlyBudgetRow[], lines: readonly BudgetLine[], rank: ReadonlyMap<string, number> = new Map()): YearlyPlanGroups {
  const side = (list: readonly YearlyBudgetRow[]) => {
    const parents = fixedBillGroups(
      list.map((row) => ({ row, categoryId: row.categoryId, minor: row.yearMinor })),
      lines,
      rank,
    ).map((group) => ({
      id: group.id,
      name: group.name,
      minor: group.minor,
      rows: group.bills.map((each) => each.row),
      single: group.bills.length === 1 && group.bills[0]!.row.categoryId === group.id,
    }));
    return { parents, minor: parents.reduce((sum, parent) => sum + parent.minor, 0) };
  };
  return { bills: side(rows.filter((row) => row.billId !== null)), budgets: side(rows.filter((row) => row.billId === null)) };
}

/**
 * A Yearly Plan row's grey line (Y3, owner 5 Dec 2026): its usual months, "March", "January, July", with no year; "Every 8
 * months" for one whose months move from year to year; nothing for one spread over the months.
 */
export function yearlyUsualWords(row: Pick<YearlyBudgetRow, 'months' | 'averaged' | 'every'>): string {
  if (row.months.length > 0) return monthNames(row.months);
  return row.averaged ? `Every ${row.every} months` : '';
}

/**
 * A Yearly Plan row's figure and grey line (Y3, owner 5 Dec 2026: "plan will be always plan, no matter what year is"):
 * what it comes to in a usual year, "≈ 2.350.000" for a bill in another money (its own figure on the grey line, "January ·
 * SGD 200,00") or an average year (every 8 months); its own figure alone, not counted, when no rate reaches the
 * workspace's money. Never a dash or a year. Only `counted` rows add to a total.
 */
export function yearlyPlanRowText(row: YearlyBudgetRow, currency: string): { figure: string; note: string; counted: boolean; label: string } {
  const due = yearlyUsualWords(row);
  const own = row.original ? formatMinor(row.original.minor, row.original.currency) : null;
  const note = [due, own].filter(Boolean).join(' · ');
  if (row.original?.noRate) return { figure: own!, note: due, counted: false, label: `${row.name}, ${own}${due ? `, ${due}` : ''}, no rate to ${currency}, not counted` };
  const about = row.original !== null || row.averaged;
  const figure = `${about ? '≈ ' : ''}${bareFigure(row.yearMinor, currency)}`;
  return { figure, note, counted: true, label: `${row.name}, ${note ? `${note}, ` : ''}${about ? 'about ' : ''}${bareFigure(row.yearMinor, currency)} a year` };
}

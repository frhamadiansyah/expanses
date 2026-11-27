import { recalcMonthly, monthsBetween } from '../bills/sinking';
import { addMonths } from '../reports/periods';
import { isDueIn } from './amounts';

/*
 * A budget's sinking fund (owner, 27 Nov 2026, mockup "Sinking funds"): an amount every few months (After school club,
 * 1.500.000 every 6 months from January) marks part of an account's money for itself on the 1st of every month. No
 * money moves. One rule, worked out from the day like a bill's fund (bills/sinking.ts), so nothing is kept but the
 * account and the month it was set up in:
 *
 *   - the first mark is the month after the one it was set up in;
 *   - each month marks what is left ÷ the months left up to and including the month it is due in, rounded up to a
 *     whole unit of the money (`recalcMonthly`): set up in November for January, 750.000 in December and January;
 *     from February 250.000 a month for July;
 *   - in a month it is due, the spending in the budget's category comes out of the fund, up to what it holds; anything
 *     over is plain spending that month. What it does not pay stays held and counts towards the next round.
 *
 * On Budget the amount is then monthly: each month's budget is that month's mark, used. The payment the fund made is
 * not counted against the budget again.
 */

export interface BudgetFundFacts {
  /** The amount, in the budget's money. */
  amountMinor: number;
  /** Months apart (2, 3, 6, or 12 for a year). */
  every: number;
  /** YYYY-MM the amount is first due in; it falls every `every` months from it, forwards and back. */
  startsIn: string;
  /** YYYY-MM the fund was set up in. The first mark is the month after. */
  startedMonth: string;
  currency: string;
}

export interface BudgetFundMonth {
  month: string;
  /** YYYY-MM the month's mark saves for: the first month the amount is due in, this one or later. */
  dueMonth: string;
  /** What the fund marked on the 1st. */
  markMinor: number;
  /** What the fund paid this month: the category's spending, in a month it is due, up to what it held. */
  paidMinor: number;
  /** What it holds at the month's end, after paying. */
  heldMinor: number;
}

/** The first month on or after `month` the amount is due in. */
export function fundDueFrom(fund: Pick<BudgetFundFacts, 'every' | 'startsIn'>, month: string): string {
  const every = Math.max(1, fund.every);
  for (let i = 0; i < every; i += 1) {
    const at = addMonths(month, i);
    if (isDueIn({ frequency: 'months', every, startsIn: fund.startsIn }, at)) return at;
  }
  return month;
}

/** The most months walked: fifty years of a fund is more than anyone keeps. */
const MAX_WALK = 600;

/**
 * Every month the fund has marked, from the month after it was set up up to `until`, oldest first. `spentIn` is the
 * category's spending in a month (read only for the months it is due in; a month still to come spent nothing yet).
 */
export function budgetFundWalk(fund: BudgetFundFacts, until: string, spentIn: (month: string) => number): BudgetFundMonth[] {
  const out: BudgetFundMonth[] = [];
  let held = 0;
  const first = addMonths(fund.startedMonth, 1);
  const count = Math.min(MAX_WALK, monthsBetween(first, until) + 1);
  for (let i = 0; i < count; i += 1) {
    const month = addMonths(first, i);
    const dueMonth = fundDueFrom(fund, month);
    const left = Math.max(0, fund.amountMinor - held);
    const markMinor = Math.min(left, recalcMonthly(left, monthsBetween(month, dueMonth) + 1, fund.currency));
    held += markMinor;
    let paidMinor = 0;
    if (dueMonth === month) {
      paidMinor = Math.min(held, Math.max(0, spentIn(month)));
      held -= paidMinor;
    }
    out.push({ month, dueMonth, markMinor, paidMinor, heldMinor: held });
  }
  return out;
}

/** The fund's month: its mark, what it paid, what it holds. Null for the month it was set up in and the ones before. */
export function budgetFundMonth(fund: BudgetFundFacts, month: string, spentIn: (month: string) => number): BudgetFundMonth | null {
  if (month <= fund.startedMonth) return null;
  return budgetFundWalk(fund, month, spentIn).at(-1) ?? null;
}

/** The figure a round marks each month once a whole round is saved from nothing: the amount ÷ its months, rounded up. */
export const steadyMonthlyMinor = (fund: Pick<BudgetFundFacts, 'amountMinor' | 'every' | 'currency'>): number => recalcMonthly(fund.amountMinor, Math.max(1, fund.every), fund.currency);

/**
 * What the fund's grey line says from the next mark on: "750.000 a month until January, then 250.000 a month" while
 * this round needs more than the steady figure, else "250.000 a month · paid in January".
 */
export type FundLine = { kind: 'catch-up'; monthlyMinor: number; untilMonth: string; thenMinor: number } | { kind: 'steady'; monthlyMinor: number; dueMonth: string };

/**
 * The grey line for a fund set up (or kept) on `currentMonth`: from the next month's mark. A fund not saved yet is
 * read as set up this month.
 */
export function budgetFundLine(fund: BudgetFundFacts, currentMonth: string, spentIn: (month: string) => number): FundLine {
  const next = addMonths(currentMonth > fund.startedMonth ? currentMonth : fund.startedMonth, 1);
  const state = budgetFundMonth(fund, next, (month) => (month < next ? spentIn(month) : 0))!;
  const steady = steadyMonthlyMinor(fund);
  if (state.markMinor > steady) return { kind: 'catch-up', monthlyMinor: state.markMinor, untilMonth: state.dueMonth, thenMinor: steady };
  return { kind: 'steady', monthlyMinor: state.markMinor, dueMonth: state.dueMonth };
}

/**
 * The month a fund saves for, as the account page and bill page say it ("paid in January"): this month's due month,
 * or — once the month it is due in has paid — the next one.
 */
export function fundPaidInMonth(fund: Pick<BudgetFundFacts, 'every' | 'startsIn'>, state: Pick<BudgetFundMonth, 'month' | 'dueMonth' | 'paidMinor'>): string {
  if (state.dueMonth === state.month && state.paidMinor > 0) return fundDueFrom(fund, addMonths(state.month, 1));
  return state.dueMonth;
}

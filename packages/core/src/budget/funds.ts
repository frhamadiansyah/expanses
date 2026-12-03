import { recalcMonthly, monthsBetween } from '../bills/sinking';
import { type MonthStartDay, monthPeriod } from '../reports/month-start';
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
 *   - Already saved (owner, 3 Dec 2026, mockup "Sinking fund flow"): money in the account before the fund was set up,
 *     reserved from the day it is saved and never counted in any month's budget. The marks only cover the rest: 1.200.000
 *     a year paid in March, set up in December with 500.000 already saved, marks 233.334, 233.333 and 233.333.
 *
 * On Budget the amount is then monthly: each month's budget is that month's mark, used. The payment the fund made is
 * not counted against the budget again.
 */

/** A month a fund marked, kept as it was (Way 2): its mark, and whether the amount was due in it then. */
export interface PinnedFundMonth {
  markMinor: number;
  due: boolean;
}

export interface BudgetFundFacts {
  /** The amount, in the budget's money. */
  amountMinor: number;
  /** Months apart (2, 3, 6, or 12 for a year). */
  every: number;
  /** YYYY-MM the amount is first due in; it falls every `every` months from it, forwards and back. */
  startsIn: string;
  /** YYYY-MM the fund was set up in (the first mark is the month after); null once it has ended. */
  startedMonth: string | null;
  currency: string;
  /**
   * What the fund held when it was set up: Already saved on the sheet, or what a bill's own fund had saved, carried over.
   * Held from the month it was set up in; never a month's mark.
   */
  openingMinor?: number;
  /**
   * The months already over when the fund or its amount last changed, as they were then: their marks stay, so a change
   * counts from the month it is made in and never rewrites a month already read.
   */
  pinned?: Readonly<Record<string, PinnedFundMonth>>;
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

/** Whether the fund marks `month` by the rule (not kept): it has begun and has not ended. */
const activeIn = (fund: BudgetFundFacts, month: string) => fund.startedMonth !== null && month > fund.startedMonth;

/**
 * Every month the fund has marked up to `until`, oldest first: the months kept as they were (`pinned`), then, from the
 * month after it was set up, the months worked out by the rule. A month neither kept nor in a running fund marks
 * nothing, and the fund lets go of what it held. `spentIn` is the category's spending in a month (read only for the
 * months it is due in; a month still to come spent nothing yet).
 */
export function budgetFundWalk(fund: BudgetFundFacts, until: string, spentIn: (month: string) => number): BudgetFundMonth[] {
  const out: BudgetFundMonth[] = [];
  const pinned = fund.pinned ?? {};
  const firstActive = fund.startedMonth === null ? null : addMonths(fund.startedMonth, 1);
  const starts = [...Object.keys(pinned), ...(firstActive ? [firstActive] : [])].sort();
  if (starts.length === 0) return out;
  let held = 0;
  const count = Math.min(MAX_WALK, monthsBetween(starts[0]!, until) + 1);
  for (let i = 0; i < count; i += 1) {
    const month = addMonths(starts[0]!, i);
    const pin = pinned[month];
    const active = activeIn(fund, month);
    if (!pin && !active) {
      // No fund this month: what it held is let go.
      held = 0;
      continue;
    }
    // A fund set up afresh starts from what it carried over, whatever an earlier one held.
    if (month === firstActive) held = Math.max(0, fund.openingMinor ?? 0);
    let markMinor: number;
    let dueMonth: string;
    if (pin) {
      markMinor = pin.markMinor;
      dueMonth = pin.due ? month : active ? fundDueFrom(fund, month) : month;
    } else {
      dueMonth = fundDueFrom(fund, month);
      const left = Math.max(0, fund.amountMinor - held);
      markMinor = Math.min(left, recalcMonthly(left, monthsBetween(month, dueMonth) + 1, fund.currency));
    }
    held += markMinor;
    let paidMinor = 0;
    if (pin ? pin.due : dueMonth === month) {
      paidMinor = Math.min(held, Math.max(0, spentIn(month)));
      held -= paidMinor;
    }
    out.push({ month, dueMonth, markMinor, paidMinor, heldMinor: held });
  }
  return out;
}

/** The months before `before` as the fund reads them now, kept so a change made today leaves them as they were. */
export function pinFundMonths(fund: BudgetFundFacts, before: string, spentIn: (month: string) => number): Record<string, PinnedFundMonth> {
  const out: Record<string, PinnedFundMonth> = { ...(fund.pinned ?? {}) };
  for (const m of budgetFundWalk(fund, addMonths(before, -1), spentIn)) out[m.month] = { markMinor: m.markMinor, due: m.dueMonth === m.month };
  return out;
}

/** The fund's month: its mark, what it paid, what it holds. Null for a month it marks nothing in (set up then, or ended). */
export function budgetFundMonth(fund: BudgetFundFacts, month: string, spentIn: (month: string) => number): BudgetFundMonth | null {
  const last = budgetFundWalk(fund, month, spentIn).at(-1);
  return last && last.month === month ? last : null;
}

/**
 * What the fund holds in `month`: the month's end, after paying; in the month it was set up in (before its first mark),
 * what it was set up with (Already saved). Nothing in a month it marks nothing in otherwise.
 */
export function budgetFundHeld(fund: BudgetFundFacts, month: string, spentIn: (month: string) => number): number {
  const state = budgetFundMonth(fund, month, spentIn);
  if (state) return state.heldMinor;
  return fund.startedMonth !== null && month === fund.startedMonth ? Math.max(0, fund.openingMinor ?? 0) : 0;
}

/**
 * Option 1 for the empty fund (owner, 3 Dec 2026): a fund that has reserved nothing yet and whose first mark is still to
 * come — set up this month with nothing already saved — says when it starts rather than drawing an empty bar.
 */
export function fundWaiting(fund: Pick<BudgetFundFacts, 'startedMonth' | 'openingMinor' | 'pinned'>, currentMonth: string): boolean {
  return fund.startedMonth !== null && currentMonth <= fund.startedMonth && (fund.openingMinor ?? 0) <= 0 && !(fund.pinned ?? {})[currentMonth];
}

/** YYYY-MM-DD the first mark is made on: the first day of the month after the set-up month, by the book's month start. */
export function fundStartsOn(startedMonth: string, monthStart: MonthStartDay = 1): string {
  return monthPeriod(addMonths(startedMonth, 1), monthStart).from;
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
  const started = fund.startedMonth ?? currentMonth;
  const next = addMonths(currentMonth > started ? currentMonth : started, 1);
  const state = budgetFundMonth({ ...fund, startedMonth: started }, next, (month) => (month < next ? spentIn(month) : 0))!;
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

import { addMonths } from '../reports/periods';
import { monthPeriod, type MonthStartDay } from '../reports/month-start';
import type { AmountFrequency, BudgetAmount } from './amounts';
import { isDueIn } from './amounts';

/*
 * The Yearly budget (owner, 3 Dec 2026): yearly costs never mix into the monthly budget. The monthly budget is paid
 * from the salary; big yearly costs from a bonus or other yearly income. One rule for every amount of a budget:
 *
 * - set by the day, the week or the month: monthly;
 * - set every N months or a year with a sinking fund ("Kept in"): monthly too, as its monthly set-aside — the fund
 *   pays it when it is due;
 * - set every N months or a year without a fund: the Yearly budget page, never the monthly one.
 *
 * Turning a fund on or off moves the amount. A budget of both kinds splits: its monthly part is monthly, its yearly
 * part yearly. A % is a month's figure, so always monthly.
 */

/** Where an amount is counted: the monthly budget, the monthly budget as a fund's set-aside, or the Yearly budget. */
export type AmountSide = 'monthly' | 'set-aside' | 'yearly';

/** What the rule reads of an amount: how it repeats, whether it is a %, and whether it has a sinking fund. */
export interface SidedAmount {
  frequency: AmountFrequency;
  share: unknown;
  /** Its running sinking fund, or null for none. */
  fund: unknown;
  /** Copied from a bill that saves up in its own sinking fund: it follows that bill, set aside (review, 4 Dec 2026). */
  billFund?: boolean;
  /**
   * P4 (owner, 5 Dec 2026): the Every list's group it was picked from — 'monthly' for "every N months" (the Monthly
   * budget: the whole amount in the months it falls in). Null or absent: today's rule, the Yearly budget ("N times a
   * year"), so nothing set before moves.
   */
  side?: EverySide | null;
}

/** Which group of the Every list an amount or a bill was picked from (P4); only 'monthly' is stored. */
export type EverySide = 'monthly';

/**
 * The one rule: every N months or a year is yearly unless a sinking fund sets it aside month by month — or it was picked
 * as "every N months" (P4), which is the Monthly budget's. A fund still wins.
 */
export function amountSide(amount: SidedAmount): AmountSide {
  if (amount.share || amount.frequency !== 'months') return 'monthly';
  if (amount.fund || amount.billFund) return 'set-aside';
  return amount.side === 'monthly' ? 'monthly' : 'yearly';
}

/**
 * The rule as one month reads it (review 4 Dec 2026, finding 4): a month its sinking fund marked is that fund's even
 * once the fund is set back to None, since no month already read is rewritten (Way 2). `fundRead` is the amount's fund
 * as that month reads it; every reader of a month — the sheet, the Plan, the Set aside box, the Yearly budget — asks
 * this, so a month is counted on one side only.
 */
export function amountSideRead(amount: SidedAmount & { fundRead?: { month: unknown } | null }): AmountSide {
  return amountSide(amount.fund || !amount.fundRead?.month ? amount : { ...amount, fund: amount.fundRead.month });
}

/** How a budget's amounts fall: all yearly, none, or some of each. */
export type BudgetSide = 'monthly' | 'yearly' | 'split';

/** A budget with every amount yearly is a Yearly budget; one with some yearly ones is split; any other is monthly. */
export function budgetSide(amounts: readonly SidedAmount[]): BudgetSide {
  const yearly = amounts.filter((amount) => amountSide(amount) === 'yearly').length;
  if (yearly === 0) return 'monthly';
  return yearly === amounts.length ? 'yearly' : 'split';
}

/**
 * Where a bill belongs, by the budget nearest above its category (its own, else its parent's): with no budget, or a
 * monthly one, the monthly budget. Under a Yearly budget, the Yearly budget — the whole category is yearly. A bill that
 * repeats every N months or a year under a split budget goes with the amount it was copied into when there is one,
 * else with the budget's yearly part when it has one, else with its fund ("set-aside": the fund pays it, so the Plan
 * counts it once, as Set aside). A monthly bill under a split budget stays monthly.
 */
export function billSide(
  bill: { id: string; notMonthly: boolean; ownFund?: boolean; side?: EverySide | null },
  budget: { amounts: readonly (SidedAmount & { copiedFromTemplateId?: string | null })[] } | null,
): AmountSide {
  // 5A (owner, 4 Dec 2026): a bill every N months or a year with its own sinking fund is on the Monthly budget, as Set
  // aside, whatever budget it is under; without one, on the Yearly budget.
  if (bill.notMonthly && bill.ownFund) return 'set-aside';
  // P4: picked as "every N months", the bill is the Monthly budget's — paid in the months it falls in.
  const monthlyPick = bill.notMonthly && bill.side === 'monthly';
  if (!budget || budget.amounts.length === 0) return bill.notMonthly && !monthlyPick ? 'yearly' : 'monthly';
  const side = budgetSide(budget.amounts);
  if (side === 'yearly') return 'yearly';
  if (!bill.notMonthly || monthlyPick) return 'monthly';
  const copied = budget.amounts.find((amount) => amount.copiedFromTemplateId === bill.id);
  if (copied) return amountSide(copied);
  if (side === 'split') return 'yearly';
  // A budget's fund from before 4 Dec 2026 pays it until that fund moves to the bill.
  return budget.amounts.some((amount) => amountSide(amount) === 'set-aside') ? 'set-aside' : 'yearly';
}

/** The twelve budget months of `year` (YYYY): January to December, each the workspace's month of that name. */
export function yearMonths(year: string): string[] {
  return Array.from({ length: 12 }, (_, i) => addMonths(`${year}-01`, i));
}

/** The days a budget year covers: from its January's first day to its December's last, by the month start. */
export function yearPeriod(year: string, monthStart: MonthStartDay = 1): { from: string; to: string } {
  return { from: monthPeriod(`${year}-01`, monthStart).from, to: monthPeriod(`${year}-12`, monthStart).to };
}

/**
 * The months of `year` a yearly amount is due in. One every few months with no Starts in (a Quarter or a Year kept from
 * before amounts, spread) has no month of its own: none are named, and it is due 12 ÷ N times all the same.
 */
export function dueMonthsIn(amount: Pick<BudgetAmount, 'frequency' | 'every' | 'startsIn'>, year: string): string[] {
  if (amount.frequency !== 'months' || amount.startsIn === null) return [];
  return yearMonths(year).filter((month) => isDueIn(amount, month));
}

/** How many times a yearly amount is due in a year: its due months, or 12 ÷ N for one spread over the months. */
export function timesInYear(amount: Pick<BudgetAmount, 'frequency' | 'every' | 'startsIn'>, year: string): number {
  if (amount.frequency !== 'months') return 0;
  if (amount.startsIn === null) return Math.floor(12 / Math.max(1, amount.every ?? 1));
  return dueMonthsIn(amount, year).length;
}

/** One yearly amount on the Yearly budget page. */
export interface YearlyAmountIn {
  key: string;
  /** What it comes to in the year: the amount × the times it is due. */
  yearMinor: number;
  /** Its first due month in the year (YYYY-MM), or null for one spread over the months: paid in that order. */
  firstDue: string | null;
}

/** One yearly amount with what was paid on it. */
export interface YearlyAmountPaid {
  key: string;
  yearMinor: number;
  paidMinor: number;
  stillMinor: number;
}

/**
 * What a budget paid this year, shared over its yearly amounts in the order they fall due: each takes up to what it
 * comes to, and the last takes anything over. Still to pay is each one's figure less its part, never below nought.
 */
export function sharePaid(amounts: readonly YearlyAmountIn[], paidMinor: number): YearlyAmountPaid[] {
  const order = [...amounts].sort((a, b) => (a.firstDue ?? '9999-99').localeCompare(b.firstDue ?? '9999-99') || a.key.localeCompare(b.key));
  let left = paidMinor;
  const out = new Map<string, YearlyAmountPaid>();
  order.forEach((amount, index) => {
    const take = index === order.length - 1 ? left : Math.max(0, Math.min(left, amount.yearMinor));
    left -= take;
    out.set(amount.key, { key: amount.key, yearMinor: amount.yearMinor, paidMinor: take, stillMinor: Math.max(0, amount.yearMinor - take) });
  });
  return amounts.map((amount) => out.get(amount.key)!);
}

/** The Yearly budget's gauge (Y2): what the year's income leaves after its yearly costs. */
export interface YearlyReading {
  /** The base: the expected yearly income, else what yearly income came in so far. */
  baseMinor: number;
  /** True when nothing was typed and the base is the yearly income received so far. */
  fromReceived: boolean;
  paidMinor: number;
  stillToPayMinor: number;
  /** Left after yearly costs: the base less Paid less Still to pay. Below nought when the costs are more. */
  leftMinor: number;
}

/** Left after yearly costs = base − Paid − Still to pay, the base being the typed yearly income or, with none, what came in. */
export function yearlyReading(input: { expectedMinor: number; receivedMinor: number; paidMinor: number; stillToPayMinor: number }): YearlyReading {
  const fromReceived = !(input.expectedMinor > 0);
  const baseMinor = fromReceived ? Math.max(0, input.receivedMinor) : input.expectedMinor;
  return {
    baseMinor,
    fromReceived,
    paidMinor: input.paidMinor,
    stillToPayMinor: input.stillToPayMinor,
    leftMinor: baseMinor - input.paidMinor - input.stillToPayMinor,
  };
}

/** The budget months of `year` still to come after the month holding today: 0 once the year is over, 12 before it. */
export function monthsLeftInYear(year: string, currentMonth: string): number {
  const months = yearMonths(year);
  if (currentMonth < months[0]!) return 12;
  return months.filter((month) => month > currentMonth).length;
}

/**
 * Each category's nearest budget: its own when it has one, else its parent's, and so on up; none when nothing above it
 * has one. A budget covers everything under it, so this is the budget a category's spending and bills count against.
 */
export function nearestBudgeted(categories: readonly { id: string; parentId: string | null }[], budgeted: ReadonlySet<string>): Map<string, string> {
  const parentOf = new Map(categories.map((category) => [category.id, category.parentId]));
  const out = new Map<string, string>();
  for (const category of categories) {
    const seen = new Set<string>();
    for (let at: string | null | undefined = category.id; at && !seen.has(at); at = parentOf.get(at)) {
      seen.add(at);
      if (budgeted.has(at)) {
        out.set(category.id, at);
        break;
      }
    }
  }
  return out;
}

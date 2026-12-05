import { divRound } from '../assets/units';
import { currencyInfo } from '../money/currencies';
import type { BudgetFrequency } from './frequency';
import { averageMonthlyMinor, budgetMonthMinor, type BudgetPeriod } from './repeat';
import type { BudgetShare } from './shares';

/*
 * A budget made of several amounts, each with its own repeat (owner, 27 Nov 2026, mockup D): After school club is
 * 250.000 every month and 1.500.000 every 6 months from January. One rule:
 *
 * - a month's budget is every amount due that month: a day or a week counted by the month's days, Mondays or dates
 *   (Budget C, repeat.ts); a month every month; every N months (a year is every 12) only in the months it falls in,
 *   counted from its Starts in, forwards and back;
 * - the Plan tab reads each budget's average month: the sum of each amount's own average month.
 *
 * So After school club is 250.000 in November and 1.750.000 in January and July, and 500.000 a month on average.
 *
 * One kind stays from before: an every-few-months amount with no Starts in (a Quarter or a Year set before amounts
 * existed) is spread over every month as its average, as it always was. Nothing new is made that way.
 */

/** How an amount repeats: a day, a week (every 1 to 8 weeks), a month, or every few months (2, 3, 6, or 12 for a year). */
export type AmountFrequency = 'daily' | 'weekly' | 'monthly' | 'months';

/** The gaps every few months can take on the Every list: 2, 3 and 6 months, and 12 for a year. */
// 4: "3 times a year" (P4, owner 5 Dec 2026).
export const AMOUNT_MONTH_GAPS: readonly number[] = [2, 3, 4, 6, 12];

/** One amount of a budget. */
export interface BudgetAmount {
  /** As typed, in the budget's money. A % keeps the figure it came to when saved, for a reader that cannot resolve it. */
  amountMinor: number;
  /** Set as a % of take-home or of the parent's budget: a month's figure, resolved each month. Null for an amount. */
  share: BudgetShare | null;
  frequency: AmountFrequency;
  /** Weeks apart for a week (1 to 8), months apart for every few months (2 to 12); null for a day or a month. */
  every: number | null;
  /** YYYY-MM-DD: the day every 2 weeks or more is counted from. Null otherwise. */
  startsOn: string | null;
  /** YYYY-MM: the first month every few months is due in. Null for one spread over every month (kept from before). */
  startsIn: string | null;
  /** P4: picked as "every N months" — the Monthly budget's. Null or absent: "N times a year", the Yearly budget's. */
  side?: 'monthly' | null;
}

const monthIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

/** Whether every few months is spread over every month as its average: a Quarter or a Year set before amounts existed. */
export const isSpread = (amount: Pick<BudgetAmount, 'frequency' | 'startsIn'>): boolean => amount.frequency === 'months' && amount.startsIn === null;

/** Whether the amount is due in `month` (YYYY-MM): always, except every few months outside the months it falls in. */
export function isDueIn(amount: Pick<BudgetAmount, 'frequency' | 'every' | 'startsIn'>, month: string): boolean {
  if (amount.frequency !== 'months' || amount.startsIn === null) return true;
  const every = amount.every ?? 1;
  return (((monthIndex(month) - monthIndex(amount.startsIn)) % every) + every) % every === 0;
}

/** The months of the year (1 to 12) every few months falls in, from its Starts in: every 6 months from January is [1, 7]. */
export function dueMonthsOfYear(every: number, startsIn: string): number[] {
  const first = Number(startsIn.slice(5, 7));
  const out: number[] = [];
  for (let m = 1; m <= 12; m += 1) if ((((m - first) % every) + every) % every === 0) out.push(m);
  return out;
}

const gapOf = (amount: Pick<BudgetAmount, 'every'>) => (amount.every && amount.every > 1 ? amount.every : null);

/**
 * What one amount comes to in a month: a day or a week × the times it comes up in the month's days (`billDates`, the
 * category's bill by the same weeks, as Budget C reads it), a month as typed, every few months as typed when due and
 * nothing when not, or spread as its average month. A % is resolved by the caller (`resolveCaps`); here it is the
 * figure it was saved at.
 */
export function amountMonthMinor(amount: BudgetAmount, month: string, period: BudgetPeriod, billDates: readonly string[] | null = null): number {
  if (amount.share) return amount.amountMinor;
  if (amount.frequency === 'daily' || amount.frequency === 'weekly') {
    return budgetMonthMinor(amount.amountMinor, { frequency: amount.frequency, everyWeeks: gapOf(amount), startsOn: amount.startsOn }, period, billDates);
  }
  if (amount.frequency === 'monthly') return amount.amountMinor;
  if (amount.startsIn === null) return amountAverageMinor(amount);
  return isDueIn(amount, month) ? amount.amountMinor : 0;
}

/** One amount's average month: a day × 365 ÷ 12, a week × 52 ÷ 12 ÷ its weeks apart, every few months ÷ their number. */
export function amountAverageMinor(amount: BudgetAmount): number {
  if (!Number.isSafeInteger(amount.amountMinor)) throw new RangeError('An amount must be a whole number of minor units');
  if (amount.share) return amount.amountMinor;
  if (amount.frequency === 'daily') return averageMonthlyMinor(amount.amountMinor, 'daily', null);
  if (amount.frequency === 'weekly') return averageMonthlyMinor(amount.amountMinor, 'weekly', gapOf(amount));
  if (amount.frequency === 'monthly') return amount.amountMinor;
  return Number(divRound(BigInt(amount.amountMinor), BigInt(amount.every ?? 1)));
}

/** How a bill repeats, as the bill is set: every month, once a year, every `every` months, or every `every` weeks. */
export interface BillRepeatAmount {
  amountMinor: number;
  repeat: 'monthly' | 'yearly' | 'months' | 'weeks';
  /** Months apart for 'months', weeks apart for 'weeks' (1 = a week); ignored otherwise. */
  every: number | null;
}

/**
 * A bill as the budget amount set the same way (Plan without dates, owner 3 Dec 2026): a yearly bill is every 12 months,
 * every few weeks is a week's amount every N weeks. Its average month (`amountAverageMinor`) is then exactly the figure
 * a budget set like it comes to — a bill and its budget never differ by a rounding.
 */
export function billAsAmount(bill: BillRepeatAmount): BudgetAmount {
  const base = { amountMinor: bill.amountMinor, share: null, startsOn: null, startsIn: null };
  if (bill.repeat === 'weeks') return { ...base, frequency: 'weekly', every: bill.every && bill.every > 1 ? bill.every : null };
  if (bill.repeat === 'yearly') return { ...base, frequency: 'months', every: 12 };
  if (bill.repeat === 'months') return { ...base, frequency: 'months', every: bill.every ?? 1 };
  return { ...base, frequency: 'monthly', every: null };
}

/**
 * A figure as the Plan tab shows it: to the nearest 1.000 in a currency with no cents (the last digits are noise from
 * dividing a week or a year into months), to the whole unit in one with cents. The sheet keeps the exact figure.
 */
export function roundPlanMinor(minor: number, currency: string): number {
  const exponent = currencyInfo(currency).exponent;
  const step = exponent === 0 ? 1000 : 10 ** exponent;
  return Math.round(minor / step) * step;
}

/** A budget's figure for the month: the sum of what each of its amounts comes to then. `billDatesOf` is Budget C's. */
export function amountsMonthMinor(
  amounts: readonly BudgetAmount[],
  month: string,
  period: BudgetPeriod,
  billDatesOf: (amount: BudgetAmount) => readonly string[] | null = () => null,
): number {
  return amounts.reduce((sum, amount) => sum + amountMonthMinor(amount, month, period, billDatesOf(amount)), 0);
}

/** A budget's average month: the sum of each amount's own. */
export function amountsAverageMinor(amounts: readonly BudgetAmount[]): number {
  return amounts.reduce((sum, amount) => sum + amountAverageMinor(amount), 0);
}

/**
 * Whether the Plan tab reads the budget as "a month on average": more than one amount, or one due only in some months.
 * Every other budget reads as it always did, in its own unit.
 */
export function readsAsAverage(amounts: readonly Pick<BudgetAmount, 'frequency' | 'startsIn'>[]): boolean {
  return amounts.length > 1 || amounts.some((amount) => amount.frequency === 'months' && amount.startsIn !== null);
}

/** What the columns from before amounts (budgets.amount_minor, budget_frequencies, budget_shares) hold for a budget. */
export interface LegacyBudget {
  /** The average month: what every reader that does not know amounts reads as the budget. */
  amountMinor: number;
  /** A budget_frequencies row: the unit it was typed in, when not a month. */
  unit: { frequency: Exclude<BudgetFrequency, 'monthly'>; amountAsSetMinor: number; everyWeeks: number | null; startsOn: string | null } | null;
  share: BudgetShare | null;
}

/**
 * The columns from before amounts, as a build that does not know amounts reads them (kept in step for one version, so
 * an older phone in a shared workspace reads a sensible single figure):
 *
 * - one amount is written exactly as it was before: its unit, and its average month (every 3 months as a quarter,
 *   every 12 as a year; every 2 or 6 months, which had no unit, as a month of its average);
 * - several amounts are one monthly figure, the budget's average month.
 */
export function legacyOf(amounts: readonly BudgetAmount[]): LegacyBudget {
  const average = amountsAverageMinor(amounts);
  if (amounts.length !== 1) return { amountMinor: average, unit: null, share: null };
  const [amount] = amounts as [BudgetAmount];
  if (amount.share) return { amountMinor: amount.amountMinor, unit: null, share: amount.share };
  const asSet = amount.amountMinor;
  if (amount.frequency === 'daily') return { amountMinor: average, unit: { frequency: 'daily', amountAsSetMinor: asSet, everyWeeks: null, startsOn: null }, share: null };
  if (amount.frequency === 'weekly') {
    const everyWeeks = gapOf(amount);
    return { amountMinor: average, unit: { frequency: 'weekly', amountAsSetMinor: asSet, everyWeeks, startsOn: everyWeeks ? amount.startsOn : null }, share: null };
  }
  if (amount.frequency === 'months' && amount.every === 3) return { amountMinor: average, unit: { frequency: 'quarterly', amountAsSetMinor: asSet, everyWeeks: null, startsOn: null }, share: null };
  if (amount.frequency === 'months' && amount.every === 12) return { amountMinor: average, unit: { frequency: 'yearly', amountAsSetMinor: asSet, everyWeeks: null, startsOn: null }, share: null };
  return { amountMinor: average, unit: null, share: null };
}

/**
 * The one amount a budget from before amounts is (and what 0138 backfills): its unit and amount as typed, its share,
 * or its monthly figure. A quarter and a year are every 3 and 12 months spread over every month, as they always read.
 */
export function amountOfLegacy(legacy: LegacyBudget): BudgetAmount {
  const base = { share: null, every: null, startsOn: null, startsIn: null } as const;
  if (legacy.share) return { ...base, amountMinor: legacy.amountMinor, share: legacy.share, frequency: 'monthly' };
  const unit = legacy.unit;
  if (!unit) return { ...base, amountMinor: legacy.amountMinor, frequency: 'monthly' };
  if (unit.frequency === 'daily') return { ...base, amountMinor: unit.amountAsSetMinor, frequency: 'daily' };
  if (unit.frequency === 'weekly') {
    const every = unit.everyWeeks && unit.everyWeeks > 1 ? unit.everyWeeks : 1;
    return { ...base, amountMinor: unit.amountAsSetMinor, frequency: 'weekly', every, startsOn: every > 1 ? unit.startsOn : null };
  }
  return { ...base, amountMinor: unit.amountAsSetMinor, frequency: 'months', every: unit.frequency === 'quarterly' ? 3 : 12 };
}

/** Whether two sets of the columns from before amounts are the same, field by field. */
export function sameLegacy(a: LegacyBudget, b: LegacyBudget): boolean {
  // Every week is kept as no gap (NULL) by every build, but a gap of 1 says the same: the two are one setting.
  const unit = (u: LegacyBudget['unit']) => (u ? `${u.frequency}|${u.amountAsSetMinor}|${u.everyWeeks && u.everyWeeks > 1 ? u.everyWeeks : ''}|${u.startsOn ?? ''}` : '');
  const share = (s: BudgetShare | null) => (s ? `${s.basis}|${s.bp}` : '');
  return a.amountMinor === b.amountMinor && unit(a.unit) === unit(b.unit) && share(a.share) === share(b.share);
}

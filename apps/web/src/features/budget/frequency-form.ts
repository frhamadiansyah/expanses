import { addMonths, type AmountFrequency, averageMonthlyMinor, type BudgetAmount, type BudgetFrequency, budgetMonthMinor, dueMonthsOfYear, isCountedRepeat, parseMajor, perMonthMinor } from '@expanses/core';
import { type BudgetMonth, type BudgetRow, followedBill } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';

/** The words for each unit. "Monthly amount" is the label the page has always had, so existing specs still find it. */
export const FREQUENCY_WORDS: Record<BudgetFrequency, { every: string; amount: string; per: string }> = {
  daily: { every: 'Day', amount: 'Daily amount', per: 'a day' },
  weekly: { every: 'Week', amount: 'Weekly amount', per: 'a week' },
  monthly: { every: 'Month', amount: 'Monthly amount', per: 'a month' },
  quarterly: { every: 'Quarter', amount: 'Quarterly amount', per: 'a quarter' },
  yearly: { every: 'Year', amount: 'Yearly amount', per: 'a year' },
};

/**
 * What a budget is typed per, as one choice (Budget C): a unit, or a week's gap of 2 to 8 weeks ("weeks-3" is every 3
 * weeks). Every week is 'weekly'.
 */
export type BudgetUnit = BudgetFrequency | `weeks-${number}`;

const GAPS = [2, 3, 4, 5, 6, 7, 8] as const;

/** Every choice, in the order the Every list shows them. */
export const BUDGET_UNITS: readonly BudgetUnit[] = ['daily', 'weekly', ...GAPS.map((n) => `weeks-${n}` as const), 'monthly', 'quarterly', 'yearly'];

/** The unit a stored budget is typed per. */
export function unitOf(frequency: BudgetFrequency, everyWeeks: number | null | undefined): BudgetUnit {
  return frequency === 'weekly' && everyWeeks && everyWeeks > 1 ? `weeks-${everyWeeks}` : frequency;
}

/** A unit as a budget keeps it: its frequency, and for every few weeks their number. */
export function repeatOfUnit(unit: BudgetUnit): { frequency: BudgetFrequency; everyWeeks: number | null } {
  const weeks = /^weeks-(\d)$/.exec(unit);
  return weeks ? { frequency: 'weekly', everyWeeks: Number(weeks[1]) } : { frequency: unit as BudgetFrequency, everyWeeks: null };
}

/** Whether the unit is every few weeks, which is counted from a start date. */
export const isWeeksUnit = (unit: BudgetUnit) => repeatOfUnit(unit).everyWeeks !== null;

/** "Day", "Week", "3 weeks", "Month": the Every list's words. */
export function unitWord(unit: BudgetUnit): string {
  const { frequency, everyWeeks } = repeatOfUnit(unit);
  return everyWeeks !== null ? `${everyWeeks} weeks` : FREQUENCY_WORDS[frequency].every;
}

/** Where a unit is counted (Budget C): the month's days, and the category it is for with its start. */
export interface CountedIn {
  month: BudgetMonth;
  categoryId: string;
  startsOn: string | null;
}

/**
 * What an amount in `unit` comes to in the month: a day or a week × the times it comes up in `at`'s month (a week on
 * the dates of the category's bill by the same weeks, when it has one); a month, a quarter or a year as it always was.
 * Without the month's days to count, the average month.
 */
export function monthFigureOf(amountMinor: number, unit: BudgetUnit, at: CountedIn | null | undefined): number {
  const { frequency, everyWeeks } = repeatOfUnit(unit);
  const repeat = { frequency, everyWeeks, startsOn: at?.startsOn ?? null };
  if (!isCountedRepeat(repeat)) return perMonthMinor(amountMinor, frequency);
  if (!at) return averageMonthlyMinor(amountMinor, frequency, everyWeeks);
  return budgetMonthMinor(amountMinor, repeat, at.month.period, followedBill(at.month, at.categoryId, repeat)?.dates ?? null);
}

/** What a typed figure comes to in the month, or null while it cannot be read. `parseMajor` is the one reader. */
export function perMonthPreview(typed: string, unit: BudgetUnit, currency: string, at?: CountedIn | null): number | null {
  if (typed.trim() === '') return null;
  try {
    return monthFigureOf(parseMajor(typed, currency), unit, at);
  } catch {
    return null;
  }
}

/**
 * The second line under a budget by days or weeks on the Budget page: "100.000 a week", "50.000 a day",
 * "1.000.000 every 3 weeks". Null for every other budget, which keeps its row exactly as it was.
 */
export function repeatLine(row: BudgetRow | undefined, currency: string): string | null {
  if (!row || row.share || !isCountedRepeat(row)) return null;
  const figure = bareFigure(row.amountAsSetMinor, currency);
  if (row.frequency === 'weekly' && row.everyWeeks !== null && row.everyWeeks > 1) return `${figure} every ${row.everyWeeks} weeks`;
  return `${figure} ${FREQUENCY_WORDS[row.frequency].per}`;
}

/*
 * Budget amounts (owner, 27 Nov 2026, mockup D): each amount of a budget has its own Every — a day, a week, every 2 to 8
 * weeks, a month, every 2, 3 or 6 months, or a year — and every few months and a year are due in their own months,
 * counted from a Starts in. The units above stay as they were for the screens that set a budget of one amount the way
 * it was set before.
 */

/**
 * What an amount is typed per, as one choice of the Every list: "weeks-3" is every 3 weeks; "months-6" every 6 months on
 * the Monthly budget; "times-2" twice a year on the Yearly budget (P4, owner 5 Dec 2026). "yearly" is read as
 * once a year.
 */
export type AmountUnit = 'daily' | 'weekly' | `weeks-${number}` | 'monthly' | `months-${number}` | `times-${number}` | 'yearly';

/** The Monthly group's head in the Every list (P4). */
export const MONTHLY_EVERY_HEADER = 'On the Monthly budget · paid from monthly income';
/** The Yearly group's head in the Every list (P4). */
export const YEARLY_EVERY_HEADER = 'On the Yearly budget · paid from yearly income';

/** The Every list of an amount, in two headed groups (P4): what each one is paid from. */
export const AMOUNT_UNIT_GROUPS: readonly { header: string; units: readonly AmountUnit[] }[] = [
  { header: MONTHLY_EVERY_HEADER, units: ['daily', 'weekly', ...GAPS.map((n) => `weeks-${n}` as const), 'monthly', 'months-2', 'months-3', 'months-6'] },
  { header: YEARLY_EVERY_HEADER, units: ['yearly', 'times-2', 'times-3', 'times-4'] },
];

/** The Every list of an amount, in its order. */
export const AMOUNT_UNITS: readonly AmountUnit[] = AMOUNT_UNIT_GROUPS.flatMap((group) => group.units);

/**
 * A unit as an amount keeps it: its frequency, its weeks or months apart, and — every few months — its side: "every N
 * months" is the Monthly budget's ('monthly'), "N times a year" the Yearly budget's (null).
 */
export function amountRepeatOf(unit: AmountUnit): { frequency: AmountFrequency; every: number | null; side: 'monthly' | null } {
  const weeks = /^weeks-(\d+)$/.exec(unit);
  if (weeks) return { frequency: 'weekly', every: Number(weeks[1]), side: null };
  const months = /^months-(\d+)$/.exec(unit);
  if (months) return { frequency: 'months', every: Number(months[1]), side: 'monthly' };
  const times = /^times-(\d+)$/.exec(unit);
  if (times) return { frequency: 'months', every: 12 / Number(times[1]), side: null };
  if (unit === 'weekly') return { frequency: 'weekly', every: 1, side: null };
  if (unit === 'yearly') return { frequency: 'months', every: 12, side: null };
  return { frequency: unit as 'daily' | 'monthly', every: null, side: null };
}

/**
 * The unit a stored amount is typed per. Every few months on the Yearly budget — everything set before P4 — reads as
 * "N times a year" where 12 ÷ N is whole; any other gap keeps "N months" words on the Yearly side ("every 5 months").
 */
export function amountUnitOf(amount: Pick<BudgetAmount, 'frequency' | 'every' | 'side'>): AmountUnit {
  if (amount.frequency === 'weekly') return amount.every && amount.every > 1 ? `weeks-${amount.every}` : 'weekly';
  if (amount.frequency === 'months') {
    const every = amount.every ?? 12;
    if (amount.side === 'monthly') return `months-${every}`;
    if (every === 12) return 'yearly';
    return 12 % every === 0 ? `times-${12 / every}` : `months-${every}`;
  }
  return amount.frequency;
}

const TIMES = ['', 'Once a year', 'Twice a year'];

/** "Day", "Week", "3 weeks", "Month", "6 months", "Once a year", "Twice a year", "3 times a year": the Every list's words. */
export function amountUnitWord(unit: AmountUnit): string {
  const times = /^times-(\d+)$/.exec(unit);
  if (times) return TIMES[Number(times[1])] ?? `${times[1]} times a year`;
  if (unit === 'yearly') return 'Once a year';
  const { frequency, every } = amountRepeatOf(unit);
  if (frequency === 'weekly' && every !== null && every > 1) return `${every} weeks`;
  if (frequency === 'months') return `${every} months`;
  return FREQUENCY_WORDS[frequency as BudgetFrequency].every;
}

/** Whether the unit is on the Yearly budget's side of the Every list ("N times a year"). */
export const isYearlyUnit = (unit: AmountUnit) => unit === 'yearly' || unit.startsWith('times-');

/** Whether the unit is every few months or a year, which is due in its own months from a Starts in. */
export const isMonthsUnit = (unit: AmountUnit) => amountRepeatOf(unit).frequency === 'months';

/** Whether the unit is every 2 weeks or more, which is counted from a start date. */
export const isAmountWeeksUnit = (unit: AmountUnit) => {
  const { frequency, every } = amountRepeatOf(unit);
  return frequency === 'weekly' && every !== null && every > 1;
};

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "January 2026", for a Starts in. */
export const monthWords = (month: string) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** "Jan, Jul" or "March": the months of the year every few months falls in — short names for more than one. */
export function dueMonthsWords(every: number, startsIn: string): string {
  const months = dueMonthsOfYear(every, startsIn);
  if (months.length === 1) return MONTH_NAMES[months[0]! - 1]!;
  return months.map((m) => MONTH_NAMES[m - 1]!.slice(0, 3)).join(', ');
}

/**
 * "Every month", "Every 3 weeks", "Every 6 months · Jan, Jul", "Every year · March": an amount's line on the budget
 * sheet. A Quarter or a Year kept from before amounts reads "spread over the months".
 */
export function everyLine(amount: Pick<BudgetAmount, 'frequency' | 'every' | 'startsIn' | 'share' | 'side'>, shareOf?: string): string {
  if (amount.share) return shareOf ? `Every month · ${shareOf}` : 'Every month';
  const unit = amountUnitOf(amount);
  if (amount.frequency === 'months') {
    const head = isYearlyUnit(unit) ? amountUnitWord(unit) : `Every ${amount.every} months`;
    return amount.startsIn ? `${head} · ${dueMonthsWords(amount.every ?? 1, amount.startsIn)}` : `${head}, spread over the months`;
  }
  return `Every ${amountUnitWord(unit).toLowerCase()}`;
}

/** The months a Starts in offers: a year back and a year ahead of `month`, and the one already chosen if outside them. */
export function startsInChoices(month: string, chosen: string | null): string[] {
  const out = Array.from({ length: 25 }, (_, i) => addMonths(month, i - 12));
  if (chosen && !out.includes(chosen)) out.push(chosen);
  return out.sort();
}

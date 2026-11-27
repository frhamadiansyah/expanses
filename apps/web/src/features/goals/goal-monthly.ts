import { ordinal } from '@expanses/core';

/*
 * A goal's Monthly, kept in one account and reserved by itself (owner, 28 Nov 2026, mockup goals batch §14): the words
 * the Monthly sheet and the goal page draw, and the goal a buy's Goal row starts on, worked out here so they can be
 * tested without a screen.
 */

/** The day picker's "Last day", as the database keeps it. */
export const LAST_DAY = 31;

/** The day picker: the 1st to the 28th, then Last day — every month has those. */
export const DUE_DAYS: readonly { value: number; label: string }[] = [
  ...Array.from({ length: 28 }, (_, index) => ({ value: index + 1, label: ordinal(index + 1) })),
  { value: LAST_DAY, label: 'Last day' },
];

/** "25th", or "Last day" for a day past the 28th. */
export const dueDayLabel = (day: number) => (day > 28 ? 'Last day' : ordinal(day));

/** The goal page's Monthly row: "Monthly on the 25th", and under it "Kept in Bank Kirana USD". */
export function keptInRow(accountName: string, day: number): { title: string; subtitle: string } {
  return { title: `Monthly ${day > 28 ? 'on the last day' : `on the ${ordinal(day)}`}`, subtitle: `Kept in ${accountName}` };
}

/** The Monthly sheet's note under Kept in: what happens on the day, or — None — that nothing does. */
export function keptInFooter(accountName: string | null, day: number): string {
  if (!accountName) return 'None: the figure is a plan only. Nothing is reserved by itself.';
  return `Reserved in ${accountName} by itself ${day > 28 ? 'on the last day' : `on the ${ordinal(day)}`} of every month. Money there beyond it stays free.`;
}

/** Under a purchase's Paid with, when the buy goes to the goal whose money waits there: "For Hajj fund". */
export const forGoal = (goalName: string) => `For ${goalName}`;

/** The hero key's red line: "Not in Bank Kirana USD yet". */
export const notInYet = (accountName: string) => `Not in ${accountName} yet`;

/**
 * The goal a buy's Goal row starts on, for the account that pays (owner, 28 Nov 2026): the one goal with money reserved
 * there; else, with none reserved there, the one goal whose Kept in it is. Two goals, or none: no goal.
 */
export function keptGoalFor(
  accountId: string,
  earmarks: readonly { goalId: string; accountId: string; amountMinor: number }[],
  keptIn: readonly { goalId: string; accountId: string }[],
  goalIds: readonly string[],
): string | null {
  if (!accountId) return null;
  const known = new Set(goalIds);
  const reserved = [...new Set(earmarks.filter((row) => row.accountId === accountId && row.amountMinor > 0 && known.has(row.goalId)).map((row) => row.goalId))];
  if (reserved.length === 1) return reserved[0]!;
  if (reserved.length > 1) return null;
  const kept = [...new Set(keptIn.filter((row) => row.accountId === accountId && known.has(row.goalId)).map((row) => row.goalId))];
  return kept.length === 1 ? kept[0]! : null;
}

import type { ExpenseTemplateRow } from '@expanses/db';

/*
 * A bill's Every list (owner, 5 Dec 2026, P4): two headed groups. "every N months" (m-N) is the Monthly budget's, "N
 * times a year" (t-N, "yearly" for once) the Yearly budget's; "months" keeps any other gap (2 to 11), on the Yearly
 * budget as every such bill was before. Pure, so the mapping is tested apart from the form.
 */

/** The row of the Every list a stored bill reads as: every bill set before P4 is "N times a year" where 12 ÷ N is whole. */
export function billEveryChoice(bill: Pick<ExpenseTemplateRow, 'repeat' | 'repeatEvery' | 'repeatSide'>): string {
  if (bill.repeat !== 'months') return bill.repeat;
  const every = bill.repeatEvery ?? 0;
  if (bill.repeatSide === 'monthly' && [2, 3, 6].includes(every)) return `m-${every}`;
  if (bill.repeatSide !== 'monthly' && [3, 4, 6].includes(every)) return `t-${12 / every}`;
  return 'months';
}

/** What a row of the Every list sets: the bill's repeat and, for every few months, its gap (null keeps the one typed). */
export function everyChoiceRepeat(choice: string): { repeat: 'monthly' | 'weeks' | 'months' | 'yearly'; every: number | null } {
  const monthly = /^m-(\d+)$/.exec(choice);
  if (monthly) return { repeat: 'months', every: Number(monthly[1]) };
  const times = /^t-(\d+)$/.exec(choice);
  if (times) return { repeat: 'months', every: 12 / Number(times[1]) };
  if (choice === 'yearly' || choice === 'weeks' || choice === 'months') return { repeat: choice, every: null };
  return { repeat: 'monthly', every: null };
}

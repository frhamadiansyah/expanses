import { takeHomeMinor } from '@expanses/core';

/**
 * The ring's total over its top-level categories (and set groups). Income is take-home (owner, 1 Dec 2026): each
 * top-level income category at nought at least — a loss on a sale is not negative pay, a child below nought nets inside
 * its parent — by the split's own rule (`takeHomeMinor`). Spending is the plain sum: a refund still lowers the month.
 */
export function ringTotalMinor(side: 'expense' | 'income', topLevelMinor: readonly number[]): number {
  return side === 'income' ? takeHomeMinor(topLevelMinor) : topLevelMinor.reduce((sum, minor) => sum + minor, 0);
}

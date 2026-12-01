import type { BudgetLine } from '@expanses/core';
import type { BudgetGroup, BudgetSums } from './budget-tree';

/*
 * The Spending tab's parent boxes (owner, 28 Nov 2026, C6e in docs/mockups/2026-11-28-budget-spending-tiles.html): one
 * box per parent, two to a row. Pure, so what a box reads is tested apart from the page.
 */

/**
 * The short budget lines a box lists under its figure: every budget under the parent in the tree's order, flat. A
 * parent's own budget is the box's figure, so it is not a line of its own.
 */
export function boxLines(group: BudgetGroup): BudgetLine[] {
  return group.own ? group.lines.slice(1) : group.lines;
}

/** What a box's figure row reads beside its ring. */
export interface BoxFigure {
  over: boolean;
  /** How far round the ring is filled, 0 to 1. */
  fraction: number;
  /**
   * Once over, where round the ring the budget ended, 0 to 1 (budget ÷ spent): the ring is the category's colour up to
   * there and the part over darker (owner, 1 Dec 2026, O1). 0 with a budget of nothing; null when not over.
   */
  limit: number | null;
  /** Inside the ring when not over: "28%". */
  percent: string;
  /** The grey line under what is left: "of 7.650.000", or "103% of 1.900.000" once over (the ring shows a triangle then). */
  ofLine: string;
}

export function boxFigure(sums: BudgetSums, format: (minor: number) => string): BoxFigure {
  const over = sums.leftMinor < 0;
  const fraction = sums.capMinor > 0 ? Math.min(1, Math.max(0, sums.spentMinor / sums.capMinor)) : 0;
  const percent = Math.max(0, sums.percent);
  return {
    over,
    fraction,
    // A budget of nothing with spending: the budget ends at the very start, all of the ring is over.
    limit: !over ? null : sums.capMinor > 0 && sums.spentMinor > 0 ? sums.capMinor / sums.spentMinor : sums.capMinor <= 0 ? 0 : null,
    percent: `${percent}%`,
    ofLine: over && sums.capMinor > 0 ? `${percent}% of ${format(sums.capMinor)}` : `of ${format(sums.capMinor)}`,
  };
}

/** A ring's filled arc as an SVG dash: the arc's length, then the rest of the circle. */
export function ringDash(fraction: number, radius: number): string {
  const round = 2 * Math.PI * radius;
  return `${Math.min(1, Math.max(0, fraction)) * round} ${round}`;
}

/** A folded box's line: "1 budget", "3 budgets". */
export function budgetCount(count: number): string {
  return count === 1 ? '1 budget' : `${count} budgets`;
}

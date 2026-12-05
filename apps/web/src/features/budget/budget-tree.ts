import type { BudgetLine } from '@expanses/core';

/*
 * Budget tree B (owner, 27 Nov 2026; docs/mockups/2026-11-27-budget-tree-order-b.html): the budgets on both tabs of
 * the Budget page are one list in the category tree's order, each parent a small heading over its budgeted
 * sub-categories. Nothing moves when money is spent. Pure, so the order and the folded sums are tested apart from the page.
 */

/**
 * Where each category stands in the category list: its index in the accounts as `listAccounts` returns them — the
 * category editor's sort order, then A–Z — which is the order the Categories page draws its tree in.
 */
export function categoryRank(accounts: readonly { id: string }[]): ReadonlyMap<string, number> {
  return new Map(accounts.map((account, index) => [account.id, index]));
}

/** Siblings in the category list's order; one the list does not hold goes after, A–Z. */
export function bySpot(rank: ReadonlyMap<string, number>) {
  return (a: BudgetLine, b: BudgetLine) => {
    const ra = rank.get(a.id) ?? Number.POSITIVE_INFINITY;
    const rb = rank.get(b.id) ?? Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra < rb ? -1 : 1;
    return a.name.localeCompare(b.name);
  };
}

/** Every line of the tree in the category list's order, each parent before its children, with the line above it. */
export function inTreeOrder(lines: readonly BudgetLine[], rank: ReadonlyMap<string, number>): { line: BudgetLine; parent: BudgetLine | null }[] {
  const order = bySpot(rank);
  const out: { line: BudgetLine; parent: BudgetLine | null }[] = [];
  const walk = (rows: readonly BudgetLine[], parent: BudgetLine | null) => {
    for (const row of [...rows].sort(order)) {
      out.push({ line: row, parent });
      walk(row.children, row);
    }
  };
  walk(lines, null);
  return out;
}

/** One parent of the list and the budgets under it. */
export interface BudgetGroup {
  root: BudgetLine;
  /**
   * The root's own budget with nothing budgeted under it: drawn as one budget row with the parent's icon, no heading
   * and nothing to fold.
   */
  single: boolean;
  /**
   * The root has a budget of its own: its row is the group's head, with a fold column when budgets sit under it (3b,
   * owner 27 Nov 2026). Without one the group is headed by the plain grey heading.
   */
  own: boolean;
  /** Every budgeted line under the root, in the tree's order — the root's own budget first, when it has one. */
  lines: BudgetLine[];
  /**
   * The outermost budgets of the group: the root's own when it has one, else each budget no budget above it covers.
   * A budget under another is part of it, so only these are added up — a purchase is counted once.
   */
  outer: BudgetLine[];
}

/** The budgeted categories, grouped under their top-level parents, both in the category list's order. */
export function budgetGroups(lines: readonly BudgetLine[], budgeted: (line: BudgetLine) => boolean, rank: ReadonlyMap<string, number>): BudgetGroup[] {
  const order = bySpot(rank);
  return [...lines].sort(order).flatMap((root) => {
    const inside: BudgetLine[] = [];
    const outer: BudgetLine[] = [];
    const walk = (line: BudgetLine, covered: boolean) => {
      const own = budgeted(line);
      if (own) {
        inside.push(line);
        if (!covered) outer.push(line);
      }
      for (const child of [...line.children].sort(order)) walk(child, covered || own);
    };
    walk(root, false);
    if (inside.length === 0) return [];
    const own = inside[0]!.id === root.id;
    return [{ root, single: own && inside.length === 1, own, lines: inside, outer }];
  });
}

/** What a budget, or a folded group of them, reads as: spent, budgeted, what is left (below nought when over) and the whole share used. */
export interface BudgetSums {
  spentMinor: number;
  capMinor: number;
  leftMinor: number;
  /** Spent of the budget, rounded to a whole percent; 0 against a budget of nothing, as Cashflow's rows read. */
  percent: number;
}

export function sumsOf(lines: readonly BudgetLine[]): BudgetSums {
  const spentMinor = lines.reduce((total, line) => total + line.totalMinor, 0);
  const capMinor = lines.reduce((total, line) => total + (line.capMinor ?? 0), 0);
  return { spentMinor, capMinor, leftMinor: capMinor - spentMinor, percent: capMinor > 0 ? Math.round((spentMinor / capMinor) * 100) : 0 };
}

/** The minus a figure over its budget leads with: U+2212, as the mockup draws it, not a hyphen. */
export const MINUS = '−';

/** The figure alone (mark 1b): what is left, or how far over with a leading "−". No word, no currency. */
export function leftFigure(leftMinor: number, format: (minor: number) => string): string {
  return leftMinor < 0 ? `${MINUS}${format(-leftMinor)}` : format(leftMinor);
}

/** One parent of the "No budget yet" list (owner, 27 Nov 2026, mockup section 6). */
export interface NoBudgetGroup {
  root: BudgetLine;
  /** What the parent's categories with no budget spent this month, its own spending in it: the heading's figure. */
  spentMinor: number;
  /**
   * Its sub-categories with no budget that spent something, in the category list's order, each with what it and those
   * under it spent outside any budget. Empty for a parent whose only such spending is its own: one plain row then.
   * Spending booked on the parent itself has no row of its own; it is counted in the heading, never twice.
   */
  rows: { line: BudgetLine; spentMinor: number }[];
}

/**
 * What no budget covers in a line and everything under it, stopping at each budget (a budget's spending is its own), less
 * what bills with lines of their own paid there (`less`, owner 5 Dec 2026: a paid bill with no budget is its own line).
 */
function uncovered(line: BudgetLine, less?: ReadonlyMap<string, number>): number {
  if (line.capMinor !== null) return 0;
  return line.children.reduce((total, child) => total + uncovered(child, less), line.ownMinor - (less?.get(line.id) ?? 0));
}

/**
 * The "No budget yet" list in the budgeted list's tree: each top-level category with no budget that spent something
 * outside every budget, in the category list's order, with its spending sub-categories under it in the same order.
 */
export function noBudgetGroups(lines: readonly BudgetLine[], rank: ReadonlyMap<string, number>, billSpent?: ReadonlyMap<string, number>): NoBudgetGroup[] {
  const order = bySpot(rank);
  return [...lines].sort(order).flatMap((root) => {
    if (root.capMinor !== null) return [];
    const spentMinor = uncovered(root, billSpent);
    if (spentMinor <= 0) return [];
    const rows = [...root.children]
      .sort(order)
      .map((line) => ({ line, spentMinor: uncovered(line, billSpent) }))
      .filter((row) => row.spentMinor > 0);
    return [{ root, spentMinor, rows }];
  });
}

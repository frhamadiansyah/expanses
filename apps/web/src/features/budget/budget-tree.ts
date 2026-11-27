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
function bySpot(rank: ReadonlyMap<string, number>) {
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

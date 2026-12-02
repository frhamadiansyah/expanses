import type { BudgetLine } from '@expanses/core';

export interface BudgetProgress {
  /** Everything budgeted this month, counting only the outermost cap in each branch. */
  capsMinor: number;
  /** What was spent inside those branches. Spending with no cap over it is not measured here. */
  spentMinor: number;
  /** Budgets this month's spending has passed, at any depth. */
  overCount: number;
  /** Whether there is a budget to measure at all. */
  any: boolean;
  /**
   * The month's bills not paid yet that a budget covers, at their planned amount (`leftToSpend`, J2, 2 Dec 2026): taken
   * off what is left and drawn striped on the gauge. Absent: none (an event's plan has no bills).
   */
  billsToPayMinor?: number;
}

/**
 * The month against its budgets: what was set aside, what of it is gone, and how many caps were passed.
 *
 * A budget inside a budgeted branch is a tighter cap rather than another pocket of money, so only the
 * outermost one counts towards the totals — otherwise a child's spending would be counted twice.
 */
export function budgetProgress(lines: readonly BudgetLine[]): BudgetProgress {
  let capsMinor = 0;
  let spentMinor = 0;
  let overCount = 0;

  const walk = (rows: readonly BudgetLine[], insideBudget: boolean) => {
    for (const row of rows) {
      if (row.overMinor > 0) overCount += 1;
      const cap = row.capMinor;
      const budgeted = cap !== null;
      if (cap !== null && !insideBudget) {
        capsMinor += cap;
        spentMinor += row.totalMinor;
      }
      walk(row.children, insideBudget || budgeted);
    }
  };
  walk(lines, false);

  return { capsMinor, spentMinor, overCount, any: capsMinor > 0 };
}

/** A row on Against budget: what its budgets set aside, and what of the month's spending those budgets cover. */
export interface CapReading {
  capMinor: number;
  spentMinor: number;
}

/**
 * Each category's budget as Against budget reads it, by category id: its own cap, or what the budgets under it were set
 * between them. Either way it is measured by exactly the spending those budgets cover, as the Budget page counts it — a
 * budgeted line covers everything under it; a sub-category with no budget, under a parent with none, is covered by
 * nothing and counted on no row (owner, 27 Nov 2026: Household read 1.550.000 of Groceries' 5.000.000, Supplies and all).
 */
export function capReadings(lines: readonly BudgetLine[]): Record<string, CapReading> {
  const readings: Record<string, CapReading> = {};
  const read = (line: BudgetLine): CapReading => {
    const under = line.children.map(read);
    const reading =
      line.capMinor !== null
        ? { capMinor: line.capMinor, spentMinor: line.totalMinor }
        : under.reduce((sum, child) => ({ capMinor: sum.capMinor + child.capMinor, spentMinor: sum.spentMinor + child.spentMinor }), { capMinor: 0, spentMinor: 0 });
    if (reading.capMinor > 0) readings[line.id] = reading;
    return reading;
  };
  for (const line of lines) read(line);
  return readings;
}

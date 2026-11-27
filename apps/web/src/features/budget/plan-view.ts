import { type BudgetLine, formatBp, readsAsAverage } from '@expanses/core';
import type { BudgetRow } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';
import { inTreeOrder } from './budget-tree';
import type { SpendHistory } from './budget-view';
import { FREQUENCY_WORDS } from './frequency-form';

/*
 * The Budget page's Plan tab (owner, 26 Nov 2026), worked out apart from the page: the take-home box and its four rows,
 * the budget rows, the goal rows, and the ＋ Add a budget tree. Pure, so the figures are tested on their own.
 */

/** "November", for "November only". */
export const monthName = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long' });

/** "Dec 2031", for a goal's "by" date. */
export const shortMonth = (date: string) => new Date(`${date.slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });

export type PlanPartKey = 'debt' | 'goals' | 'budgets' | 'unplanned';

export interface PlanBox {
  takeHomeMinor: number;
  rows: { key: PlanPartKey; label: string; minor: number; warn: boolean }[];
  /** The stacked bar's parts, each a share 0–1 of the take-home (or of what is planned, when that is more). */
  bar: { key: Exclude<PlanPartKey, 'unplanned'>; share: number }[];
}

/**
 * The take-home box: Debt payments, Goals, Budgets and Unplanned — the take-home less the three. Below nought, Unplanned
 * reads "Over by …" in the warn colour.
 */
export function planBox(input: { takeHomeMinor: number; debtMinor: number; goalsMinor: number; budgetsMinor: number }): PlanBox {
  const { takeHomeMinor, debtMinor, goalsMinor, budgetsMinor } = input;
  const unplanned = takeHomeMinor - debtMinor - goalsMinor - budgetsMinor;
  const scale = Math.max(takeHomeMinor, debtMinor + goalsMinor + budgetsMinor);
  const share = (minor: number) => (scale > 0 ? Math.max(0, minor) / scale : 0);
  return {
    takeHomeMinor,
    rows: [
      { key: 'debt', label: 'Debt payments', minor: debtMinor, warn: false },
      { key: 'goals', label: 'Goals', minor: goalsMinor, warn: false },
      { key: 'budgets', label: 'Budgets', minor: budgetsMinor, warn: false },
      unplanned < 0 ? { key: 'unplanned', label: 'Over by', minor: -unplanned, warn: true } : { key: 'unplanned', label: 'Unplanned', minor: unplanned, warn: false },
    ],
    bar: [
      { key: 'debt', share: share(debtMinor) },
      { key: 'goals', share: share(goalsMinor) },
      { key: 'budgets', share: share(budgetsMinor) },
    ],
  };
}

/** One row of the Plan tab's Budgets group. */
export interface PlanBudgetRow {
  id: string;
  name: string;
  /** The grey line: "<Month> only", "Covers everything under it", "Last month 4.800.000", or nothing. */
  line: string | null;
  /** The figure on the right: an amount as typed, or a %. */
  figure: string;
  /** Under the figure: "a month", "every 3 weeks", "this month", "of take-home". */
  unit: string;
}

/** Every line of the tree, roots by name and each one's children by name under it. */
function treeOrder(lines: readonly BudgetLine[]): { line: BudgetLine; depth: number; parent: BudgetLine | null }[] {
  const byName = (a: BudgetLine, b: BudgetLine) => a.name.localeCompare(b.name);
  const out: { line: BudgetLine; depth: number; parent: BudgetLine | null }[] = [];
  const walk = (rows: readonly BudgetLine[], depth: number, parent: BudgetLine | null) => {
    for (const row of [...rows].sort(byName)) {
      out.push({ line: row, depth, parent });
      walk(row.children, depth + 1, row);
    }
  };
  walk(lines, 0, null);
  return out;
}

/** "a month", "a week", "every 3 weeks": how a stored plan repeats. */
export function unitPhrase(row: Pick<BudgetRow, 'frequency' | 'everyWeeks'>): string {
  if (row.frequency === 'weekly' && row.everyWeeks !== null && row.everyWeeks > 1) return `every ${row.everyWeeks} weeks`;
  return FREQUENCY_WORDS[row.frequency].per;
}

/**
 * The Budgets group: only the categories with a budget, in the tree's order — the category list's (`categoryRank`),
 * A–Z where it says nothing. A month's own figure reads "<Month> only" with "this month" under it; a % reads as its
 * share and what it is of; every other plan as typed, in its unit.
 */
export function planBudgetRows(
  lines: readonly BudgetLine[],
  budgets: readonly BudgetRow[],
  history: ReadonlyMap<string, SpendHistory> | null,
  month: string,
  currency: string,
  rank: ReadonlyMap<string, number> = new Map(),
): PlanBudgetRow[] {
  const byCategory = new Map(budgets.map((row) => [row.categoryAccountId, row]));
  return inTreeOrder(lines, rank).flatMap(({ line, parent }) => {
    const row = byCategory.get(line.id);
    if (!row) return [];
    const last = history?.get(line.id)?.lastMinor ?? 0;
    const grey = row.overridden
      ? `${monthName(month)} only`
      : line.children.length > 0
        ? 'Covers everything under it'
        : last > 0
          ? `Last month ${bareFigure(last, currency)}`
          : null;
    if (row.overridden) return [{ id: line.id, name: line.name, line: grey, figure: bareFigure(row.amountMinor, currency), unit: 'this month' }];
    // Several amounts, or one due only in some months (owner, 27 Nov 2026): the average month the plan counts.
    if (readsAsAverage(row.amounts)) return [{ id: line.id, name: line.name, line: grey, figure: bareFigure(row.averageMinor, currency), unit: 'a month on average' }];
    if (row.share) {
      const of = row.share.basis === 'parent' && parent ? `of ${parent.name}` : 'of take-home';
      return [{ id: line.id, name: line.name, line: grey, figure: `${formatBp(row.share.bp)}%`, unit: of }];
    }
    return [{ id: line.id, name: line.name, line: grey, figure: bareFigure(row.amountAsSetMinor, currency), unit: unitPhrase(row) }];
  });
}

/**
 * A budget's figure on the Plan tab, what its Budgets total adds: a month's own figure when it has one; the average month
 * for a budget of several amounts or one due only in some months; else this month's, as it always was.
 */
export function planFigureMinor(row: Pick<BudgetRow, 'overridden' | 'amountMinor' | 'averageMinor' | 'amounts'>): number {
  if (row.overridden) return row.amountMinor;
  return readsAsAverage(row.amounts) ? row.averageMinor : row.amountMinor;
}

/** The Plan tab's Budgets total: each outermost budget's plan figure (`planFigureMinor`), what is under it already in it. */
export function planBudgetsMinor(lines: readonly BudgetLine[], budgets: readonly BudgetRow[]): number {
  const byCategory = new Map(budgets.map((row) => [row.categoryAccountId, row]));
  let total = 0;
  const walk = (rows: readonly BudgetLine[]) => {
    for (const row of rows) {
      const budget = byCategory.get(row.id);
      if (budget) total += planFigureMinor(budget);
      else walk(row.children);
    }
  };
  walk(lines);
  return total;
}

/** What the ＋ Add a budget sheet says on a row's right (style "i", owner 26 Nov 2026). */
export type AddRowValue = { kind: 'budget'; figure: string } | { kind: 'last'; figure: string } | { kind: 'none' };

export interface AddRow {
  id: string;
  name: string;
  value: AddRowValue;
}

export interface AddGroup {
  root: AddRow;
  /** Everything under the root, in the tree's order, one step in. */
  children: AddRow[];
}

/**
 * The ＋ Add a budget sheet: every spending category, the whole tree open — a card per root with what hangs off it.
 * A budgeted one shows its budget (as typed, or its %); one without shows last month's spending, lighter, after the
 * history mark; neither, a dash. `search` narrows by name: a root that matches keeps its whole card, else only the
 * children that match stay under it.
 */
export function addBudgetGroups(
  lines: readonly BudgetLine[],
  budgets: readonly BudgetRow[],
  history: ReadonlyMap<string, SpendHistory> | null,
  currency: string,
  search = '',
): AddGroup[] {
  const byCategory = new Map(budgets.map((row) => [row.categoryAccountId, row]));
  const valueOf = (line: BudgetLine): AddRowValue => {
    const row = byCategory.get(line.id);
    if (row) return { kind: 'budget', figure: row.share ? `${formatBp(row.share.bp)}%` : bareFigure(row.overridden ? row.amountMinor : row.amountAsSetMinor, currency) };
    const last = history?.get(line.id)?.lastMinor ?? 0;
    return last > 0 ? { kind: 'last', figure: bareFigure(last, currency) } : { kind: 'none' };
  };
  const rowOf = (line: BudgetLine): AddRow => ({ id: line.id, name: line.name, value: valueOf(line) });
  const wanted = search.trim().toLowerCase();
  const matches = (line: BudgetLine) => line.name.toLowerCase().includes(wanted);
  return [...lines]
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((root) => {
      const under = treeOrder(root.children).map(({ line }) => line);
      if (!wanted || matches(root)) return [{ root: rowOf(root), children: under.map(rowOf) }];
      const found = under.filter(matches);
      return found.length > 0 ? [{ root: rowOf(root), children: found.map(rowOf) }] : [];
    });
}

/** One goal on the Plan tab: what it asks a month, and how far it is. */
export interface PlanGoalRow {
  goalId: string;
  name: string;
  monthlyMinor: number;
  /** "38.500.000 of 150.000.000 · by Dec 2031", or less when a part is not known. */
  line: string | null;
}

/**
 * The Goals group: each goal the plan counts a monthly amount for, with what it has saved of its target and the date
 * it is due by, when its plan is read.
 */
export function planGoalRows(
  savings: readonly { goalId: string; name: string; planMinor: number }[],
  plans: readonly { goalId: string; currentMinor: number; allTargetMinor: number; currency: string; stages: readonly { dueOn: string }[] }[],
): PlanGoalRow[] {
  const planOf = new Map(plans.map((plan) => [plan.goalId, plan]));
  return savings
    .filter((row) => row.planMinor > 0)
    .map((row) => {
      const plan = planOf.get(row.goalId);
      if (!plan) return { goalId: row.goalId, name: row.name, monthlyMinor: row.planMinor, line: null };
      const due = plan.stages.map((stage) => stage.dueOn).sort().at(-1);
      const saved = plan.allTargetMinor > 0 ? `${bareFigure(plan.currentMinor, plan.currency)} of ${bareFigure(plan.allTargetMinor, plan.currency)}` : null;
      const line = [saved, due ? `by ${shortMonth(due)}` : null].filter(Boolean).join(' · ');
      return { goalId: row.goalId, name: row.name, monthlyMinor: row.planMinor, line: line || null };
    });
}

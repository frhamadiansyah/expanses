import { type BudgetAmount, type BudgetLine, currencyInfo, formatBp } from '@expanses/core';
import type { BudgetRow } from '@expanses/db';
import { bareFigure, dayMonth } from '../networth/debt-rows';
import { inTreeOrder } from './budget-tree';
import type { SpendHistory } from './budget-view';
import { FREQUENCY_WORDS } from './frequency-form';
import { FIXED_BUDGET_LABEL, FLEXIBLE_BUDGET_LABEL, GOALS_ROW_LABEL } from './plan-names';

/*
 * The Budget page's Plan tab (owner, 26 Nov 2026), worked out apart from the page: the take-home box and its five rows,
 * the budget rows, the goal rows, and the ＋ Add a budget tree. Pure, so the figures are tested on their own.
 */

/** "November", for "November only". */
export const monthName = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long' });

/** "Dec 2031", for a goal's "by" date. */
export const shortMonth = (date: string) => new Date(`${date.slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });

export type PlanPartKey = 'debt' | 'goals' | 'fixed' | 'budgets' | 'unplanned';

export interface PlanBox {
  takeHomeMinor: number;
  rows: { key: PlanPartKey; label: string; minor: number; warn: boolean }[];
  /** The stacked bar's parts, each a share 0–1 of the take-home (or of what is planned, when that is more). */
  bar: { key: Exclude<PlanPartKey, 'unplanned'>; share: number }[];
}

/**
 * The take-home box (owner, 28 Nov 2026): Debt payments, the goals, Fixed budget (the month's bills), Flexible budget (the
 * budgets less what those bills take of them) and Unplanned — the take-home less the four. Below nought, Unplanned keeps
 * its name and colour and reads with a "−", as every over figure on the Budget page does.
 */
export function planBox(input: { takeHomeMinor: number; debtMinor: number; goalsMinor: number; fixedMinor: number; budgetsMinor: number }): PlanBox {
  const { takeHomeMinor, debtMinor, goalsMinor, fixedMinor, budgetsMinor } = input;
  const unplanned = takeHomeMinor - debtMinor - goalsMinor - fixedMinor - budgetsMinor;
  const scale = Math.max(takeHomeMinor, debtMinor + goalsMinor + fixedMinor + budgetsMinor);
  const share = (minor: number) => (scale > 0 ? Math.max(0, minor) / scale : 0);
  return {
    takeHomeMinor,
    rows: [
      { key: 'debt', label: 'Debt payments', minor: debtMinor, warn: false },
      { key: 'goals', label: GOALS_ROW_LABEL, minor: goalsMinor, warn: false },
      { key: 'fixed', label: FIXED_BUDGET_LABEL, minor: fixedMinor, warn: false },
      { key: 'budgets', label: FLEXIBLE_BUDGET_LABEL, minor: budgetsMinor, warn: false },
      // Over the take-home: the same row, colour and name, its figure below nought with a "−" (owner, 28 Nov 2026).
      { key: 'unplanned', label: 'Unplanned', minor: unplanned, warn: false },
    ],
    bar: [
      { key: 'debt', share: share(debtMinor) },
      { key: 'goals', share: share(goalsMinor) },
      { key: 'fixed', share: share(fixedMinor) },
      { key: 'budgets', share: share(budgetsMinor) },
    ],
  };
}

/** One row of the Plan tab's Budgets group: one line (owner, 27 Nov 2026, 5.2iii). */
export interface PlanBudgetRow {
  id: string;
  name: string;
  /** The figure shown (`shownPlanMinor`): a plain monthly budget exactly, any other's average month rounded. */
  minor: number;
  figure: string;
  /** Not a plain monthly budget: a small grey ≈ goes before the figure. */
  approx: boolean;
  /** What a screen reader hears: the real setting, and about how much a month when it is not monthly. */
  label: string;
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

/**
 * Whether a budget is one amount each month (a % of take-home or of the parent is one): no ≈ on the Plan tab. A budget
 * with a sinking fund is monthly too (owner, 27 Nov 2026): its figure is the month's mark, exact, with any amounts a
 * month beside it.
 */
export const isPlainMonthly = (row: Pick<BudgetRow, 'amounts'>): boolean => {
  if (row.amounts.length === 1 && row.amounts[0]!.frequency === 'monthly') return true;
  const funded = row.amounts.some((amount) => amount.fundRead);
  return funded && row.amounts.every((amount) => amount.fundRead || amount.frequency === 'monthly');
};

/**
 * A budget's figure as the Plan tab shows it (owner, 27 Nov 2026): a plain monthly one exactly as it was typed —
 * 450.016 stays 450.016 — and only one with ≈ (a week, a year, every few weeks or months, several amounts) its
 * average month rounded (`roundPlanMinor`). Headings and totals add these, so the screen adds up.
 */
export function shownPlanMinor(row: Pick<BudgetRow, 'amounts' | 'averageMinor'>, currency: string): number {
  return isPlainMonthly(row) ? row.averageMinor : roundPlanMinor(row.averageMinor, currency);
}

/** "350.000 a week", "1.500.000 every 6 months", "30% of take-home": one amount as it was set. */
function amountWords(amount: BudgetAmount, currency: string, parentName: string | null): string {
  if (amount.share) return `${formatBp(amount.share.bp)}% of ${amount.share.basis === 'parent' && parentName ? parentName : 'take-home'}`;
  const figure = bareFigure(amount.amountMinor, currency);
  if (amount.frequency === 'daily') return `${figure} a day`;
  if (amount.frequency === 'weekly') return amount.every && amount.every > 1 ? `${figure} every ${amount.every} weeks` : `${figure} a week`;
  if (amount.frequency === 'monthly') return `${figure} a month`;
  return amount.every === 12 ? `${figure} a year` : `${figure} every ${amount.every} months`;
}

/** "350.000 a week" or "250.000 a month and 1.500.000 every 6 months": a budget as it was set, for a screen reader. */
export function settingWords(row: Pick<BudgetRow, 'amounts'>, currency: string, parentName: string | null = null): string {
  const parts = row.amounts.map((amount) => amountWords(amount, currency, parentName));
  return parts.length <= 2 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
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
 * The Budgets group (owner, 27 Nov 2026, 5.2iii): only the categories with a budget, in the tree's order — the category
 * list's (`categoryRank`), A–Z where it says nothing. Every row is one line: the name, then its figure (`shownPlanMinor`:
 * a plain monthly budget exactly, any other's average month rounded with ≈ before it). A month's own figure is the
 * Spending tab's business: the Plan plans every month.
 */
export function planBudgetRows(
  lines: readonly BudgetLine[],
  budgets: readonly BudgetRow[],
  _history: ReadonlyMap<string, SpendHistory> | null,
  _month: string,
  currency: string,
  rank: ReadonlyMap<string, number> = new Map(),
): PlanBudgetRow[] {
  const byCategory = new Map(budgets.map((row) => [row.categoryAccountId, row]));
  return inTreeOrder(lines, rank).flatMap(({ line, parent }) => {
    const row = byCategory.get(line.id);
    if (!row) return [];
    const minor = shownPlanMinor(row, currency);
    const figure = bareFigure(minor, currency);
    const approx = !isPlainMonthly(row);
    const setting = settingWords(row, currency, parent?.name ?? null);
    const share = row.amounts.length === 1 && row.amounts[0]!.share !== null;
    const label = approx ? `${line.name}, ${setting}, about ${figure} a month` : share ? `${line.name}, ${setting}, ${figure} a month` : `${line.name}, ${setting}`;
    return [{ id: line.id, name: line.name, minor, figure, approx, label }];
  });
}

/** A budget's figure on the Plan tab, exact: its average month. */
export function planFigureMinor(row: Pick<BudgetRow, 'averageMinor'>): number {
  return row.averageMinor;
}

/**
 * What a group of budgets comes to on the Plan tab: the figures shown (`shownPlanMinor`) added — so the screen adds up. A
 * budget that covers the ones under it stands for them; they are never added again (`outer`).
 */
export function planSumMinor(outer: readonly BudgetLine[], budgets: readonly BudgetRow[], currency: string): number {
  const byCategory = new Map(budgets.map((row) => [row.categoryAccountId, row]));
  return outer.reduce((total, line) => {
    const row = byCategory.get(line.id);
    return total + (row ? shownPlanMinor(row, currency) : 0);
  }, 0);
}

/**
 * The Plan tab's Budgets total: each outermost budget's figure as the rows show it (`shownPlanMinor`), so the take-home box, the
 * headings and the rows add up on one screen.
 */
export function planBudgetsMinor(lines: readonly BudgetLine[], budgets: readonly BudgetRow[], currency: string): number {
  return flexibleBudgetMinor(lines, budgets, currency, []);
}

/**
 * The Plan tab's Flexible budget (owner, 28 Nov 2026): each outermost budget's figure (`shownPlanMinor`, a budget that
 * covers the ones under it standing for them) less the bills in Fixed budget whose category is its own or under it —
 * never below nought. A bill with no budget anywhere above it is in Fixed budget only.
 */
export function flexibleBudgetMinor(
  lines: readonly BudgetLine[],
  budgets: readonly BudgetRow[],
  currency: string,
  bills: readonly { categoryId?: string; minor: number }[],
): number {
  const byCategory = new Map(budgets.map((row) => [row.categoryAccountId, row]));
  const billsOn = new Map<string, number>();
  for (const bill of bills) if (bill.categoryId) billsOn.set(bill.categoryId, (billsOn.get(bill.categoryId) ?? 0) + bill.minor);
  const under = (line: BudgetLine): number => (billsOn.get(line.id) ?? 0) + line.children.reduce((sum, child) => sum + under(child), 0);
  let total = 0;
  const walk = (rows: readonly BudgetLine[]) => {
    for (const row of rows) {
      const budget = byCategory.get(row.id);
      if (budget) total += Math.max(0, shownPlanMinor(budget, currency) - under(row));
      else walk(row.children);
    }
  };
  walk(lines);
  return total;
}

/** "PLN · 20 Nov", or a fund's "Car tax · reserved" as it is: a Fixed budget row's name. */
export const fixedBillTitle = (bill: { name: string; dueOn: string }) => (bill.name.includes(' · ') ? bill.name : `${bill.name} · ${dayMonth(bill.dueOn)}`);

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

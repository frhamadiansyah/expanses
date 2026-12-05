import { type BudgetAmount, type BudgetLine, formatBp, formatMinor, roundPlanMinor } from '@expanses/core';
import type { BudgetRow, PlanBillSetting, PlanMonthlyBill } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';
import { type BudgetGroup, budgetGroups, bySpot, inTreeOrder } from './budget-tree';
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

export type PlanPartKey = 'debt' | 'goals' | 'fixed' | 'budgets' | 'setaside' | 'unplanned';

export interface PlanBox {
  takeHomeMinor: number;
  rows: { key: PlanPartKey; label: string; minor: number; warn: boolean }[];
  /** The stacked bar's parts, each a share 0–1 of the take-home (or of what is planned, when that is more). */
  bar: { key: Exclude<PlanPartKey, 'unplanned'>; share: number }[];
}

/**
 * The take-home box's row for the sinking funds' monthly amounts (the Yearly budget, owner 3 Dec 2026), named "Sinking
 * funds" (owner, 5 Dec 2026, Plan order c); "Reserved" stays the word for the amounts themselves.
 */
export const SET_ASIDE_LABEL = 'Sinking funds';

/**
 * The take-home box (owner, 28 Nov 2026): Debt payments, the goals, Fixed budget (the month's bills), Flexible budget (the
 * budgets less what those bills take of them), Set aside (the sinking funds' monthly amounts, owner 3 Dec 2026 — a row
 * only when there is one) and Unplanned — the take-home less the rest. Below nought, Unplanned keeps its name and colour
 * and reads with a "−", as every over figure on the Budget page does.
 */
export function planBox(input: { takeHomeMinor: number; debtMinor: number; goalsMinor: number; fixedMinor: number; budgetsMinor: number; setAsideMinor?: number }): PlanBox {
  const { takeHomeMinor, debtMinor, goalsMinor, fixedMinor, budgetsMinor } = input;
  const setAsideMinor = input.setAsideMinor ?? 0;
  const planned = debtMinor + goalsMinor + fixedMinor + budgetsMinor + setAsideMinor;
  const unplanned = takeHomeMinor - planned;
  const scale = Math.max(takeHomeMinor, planned);
  const share = (minor: number) => (scale > 0 ? Math.max(0, minor) / scale : 0);
  const aside = setAsideMinor !== 0;
  return {
    takeHomeMinor,
    // Plan order c (owner, 5 Dec 2026): what is put away together — goals, then sinking funds — then the two budgets.
    rows: [
      { key: 'debt', label: 'Debt payments', minor: debtMinor, warn: false },
      { key: 'goals', label: GOALS_ROW_LABEL, minor: goalsMinor, warn: false },
      ...(aside ? [{ key: 'setaside' as const, label: SET_ASIDE_LABEL, minor: setAsideMinor, warn: false }] : []),
      { key: 'fixed', label: FIXED_BUDGET_LABEL, minor: fixedMinor, warn: false },
      { key: 'budgets', label: FLEXIBLE_BUDGET_LABEL, minor: budgetsMinor, warn: false },
      // Over the take-home: the same row, colour and name, its figure below nought with a "−" (owner, 28 Nov 2026).
      { key: 'unplanned', label: 'Unplanned', minor: unplanned, warn: false },
    ],
    bar: [
      { key: 'debt', share: share(debtMinor) },
      { key: 'goals', share: share(goalsMinor) },
      ...(aside ? [{ key: 'setaside' as const, share: share(setAsideMinor) }] : []),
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

/** A figure as the Plan tab shows it (core's `roundPlanMinor`, which the Fixed budget's bills are rounded by too). */
export { roundPlanMinor };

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
export function amountWords(amount: BudgetAmount, currency: string, parentName: string | null): string {
  if (amount.share) return `${formatBp(amount.share.bp)}% of ${amount.share.basis === 'parent' && parentName ? parentName : 'take-home'}`;
  const figure = bareFigure(amount.amountMinor, currency);
  if (amount.frequency === 'daily') return `${figure} a day`;
  if (amount.frequency === 'weekly') return amount.every && amount.every > 1 ? `${figure} every ${amount.every} weeks` : `${figure} a week`;
  if (amount.frequency === 'monthly') return `${figure} a month`;
  // P4: "every N months" is the Monthly budget's; the Yearly side reads "N times a year" where it fits.
  const every = amount.every ?? 12;
  if (amount.side === 'monthly' || 12 % every !== 0) return `${figure} every ${every} months`;
  const times = 12 / every;
  return times === 1 ? `${figure} a year` : times === 2 ? `${figure} twice a year` : `${figure} ${times} times a year`;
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
 * Spending tab's business: the Plan plans every month. The Plan tab lists `flexiblePlan`'s rows: these, less the bills.
 */
export function planBudgetRows(
  lines: readonly BudgetLine[],
  budgets: readonly BudgetRow[],
  _history: ReadonlyMap<string, SpendHistory> | null,
  _month: string,
  currency: string,
  rank: ReadonlyMap<string, number> = new Map(),
): PlanBudgetRow[] {
  return flexiblePlan(lines, budgets, currency, [], rank).rows;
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

/** A bill as Flexible budget reads it: what it comes to, and the category it is in. */
type BillOn = { categoryId?: string; minor: number };

/** The Flexible budget list and its figure, worked out together so the two can never disagree. */
export interface FlexiblePlan {
  /** The budgets listed, in the tree's order, each figure what is left of it after the bills inside it. */
  rows: PlanBudgetRow[];
  /** The listed budgets under their parents (`budgetGroups`), as the tree draws them. */
  groups: BudgetGroup[];
  /** The header's figure: the outermost rows added. */
  minor: number;
  /** A parent heading's figure: the outermost rows under it added. */
  groupMinor: (group: BudgetGroup) => number;
}

/**
 * Flexible budget (owner, 1 Dec 2026, 1a): each budget shows only what is left after this month's bills in its category
 * or under it (`shownPlanMinor` less them), never below nought. A budget whose whole amount the bills take is not
 * listed, and nor is anything inside it. Headings and the header add the outermost rows — a budget that covers the ones
 * under it stands for them — so the rows, the headings and the take-home box add up on one screen. A bill with no
 * budget anywhere above it is in Fixed budget only.
 */
export function flexiblePlan(
  lines: readonly BudgetLine[],
  budgets: readonly BudgetRow[],
  currency: string,
  bills: readonly BillOn[],
  rank: ReadonlyMap<string, number> = new Map(),
): FlexiblePlan {
  const byCategory = new Map(budgets.map((row) => [row.categoryAccountId, row]));
  const billsOn = new Map<string, number>();
  for (const bill of bills) if (bill.categoryId) billsOn.set(bill.categoryId, (billsOn.get(bill.categoryId) ?? 0) + bill.minor);
  const under = (line: BudgetLine): number => (billsOn.get(line.id) ?? 0) + line.children.reduce((sum, child) => sum + under(child), 0);
  // What is left of each listed budget, and what bills took of it.
  const left = new Map<string, { minor: number; billsMinor: number }>();
  const walk = (rows: readonly BudgetLine[]) => {
    for (const row of rows) {
      const budget = byCategory.get(row.id);
      if (!budget) {
        walk(row.children);
        continue;
      }
      const billsMinor = under(row);
      const minor = Math.max(0, shownPlanMinor(budget, currency) - billsMinor);
      // All of it in bills: off the list, with everything inside it.
      if (billsMinor > 0 && minor === 0) continue;
      left.set(row.id, { minor, billsMinor });
      walk(row.children);
    }
  };
  walk(lines);
  const rows = inTreeOrder(lines, rank).flatMap(({ line, parent }) => {
    const row = byCategory.get(line.id);
    const after = left.get(line.id);
    if (!row || !after) return [];
    const figure = bareFigure(after.minor, currency);
    const approx = !isPlainMonthly(row);
    const setting = settingWords(row, currency, parent?.name ?? null);
    const share = row.amounts.length === 1 && row.amounts[0]!.share !== null;
    if (after.billsMinor > 0) {
      const month = bareFigure(shownPlanMinor(row, currency), currency);
      const label = `${line.name}, ${setting}${approx ? `, about ${month} a month` : ''}, ${figure} after bills`;
      return [{ id: line.id, name: line.name, minor: after.minor, figure, approx, label }];
    }
    const label = approx ? `${line.name}, ${setting}, about ${figure} a month` : share ? `${line.name}, ${setting}, ${figure} a month` : `${line.name}, ${setting}`;
    return [{ id: line.id, name: line.name, minor: after.minor, figure, approx, label }];
  });
  const groups = budgetGroups(lines, (line) => left.has(line.id), rank);
  const groupMinor = (group: BudgetGroup) => group.outer.reduce((total, line) => total + (left.get(line.id)?.minor ?? 0), 0);
  return { rows, groups, minor: groups.reduce((total, group) => total + groupMinor(group), 0), groupMinor };
}

/** The Plan tab's Flexible budget figure (`flexiblePlan`'s): the budgets less the bills in Fixed budget. */
export function flexibleBudgetMinor(lines: readonly BudgetLine[], budgets: readonly BudgetRow[], currency: string, bills: readonly BillOn[]): number {
  return flexiblePlan(lines, budgets, currency, bills).minor;
}

/** One parent of the Fixed budget list: a top-level category and its bills this month, or "Other" for those with none. */
export interface FixedBillGroup<T> {
  /** The top-level category, or `OTHER_GROUP` for the bills with no category the tree holds. */
  id: string;
  name: string;
  /** The heading's figure: its bills added. */
  minor: number;
  bills: T[];
}

/** The Fixed budget group of the bills with no category: last, under this id and name. */
export const OTHER_GROUP = { id: 'fixed-other', name: 'Other' } as const;

/**
 * The Fixed budget list (owner, 1 Dec 2026, 2a), grouped like the Spending tab's "No budget yet": each bill under its
 * top-level category, the headings in the category list's order (`rank`), the bills in the order given (soonest first);
 * a bill with no category, or one the tree does not hold, under "Other", last.
 */
export function fixedBillGroups<T extends { categoryId?: string | null; minor: number }>(
  bills: readonly T[],
  lines: readonly BudgetLine[],
  rank: ReadonlyMap<string, number> = new Map(),
): FixedBillGroup<T>[] {
  const rootOf = new Map<string, BudgetLine>();
  const mark = (line: BudgetLine, root: BudgetLine) => {
    rootOf.set(line.id, root);
    for (const child of line.children) mark(child, root);
  };
  for (const root of lines) mark(root, root);
  const groups = new Map<string, FixedBillGroup<T>>();
  const other: FixedBillGroup<T> = { ...OTHER_GROUP, minor: 0, bills: [] };
  for (const bill of bills) {
    const root = bill.categoryId ? rootOf.get(bill.categoryId) : undefined;
    let group = root ? groups.get(root.id) : other;
    if (!group) {
      group = { id: root!.id, name: root!.name, minor: 0, bills: [] };
      groups.set(root!.id, group);
    }
    group.bills.push(bill);
    group.minor += bill.minor;
  }
  const order = inTreeOrder(lines, rank).map(({ line }) => line.id);
  const spot = new Map(order.map((id, index) => [id, index]));
  const sorted = [...groups.values()].sort((a, b) => spot.get(a.id)! - spot.get(b.id)!);
  return other.bills.length > 0 ? [...sorted, other] : sorted;
}

/** A Fixed budget bill as the Plan tab reads it (`planBillsMonthly`): its usual month, and how it is set. */
type FixedBill = Pick<PlanMonthlyBill, 'id' | 'name' | 'minor' | 'categoryId' | 'setting' | 'approx'>;

/**
 * "900.000 every 3 weeks", "2.400.000 a year", "1.500.000 every 6 months", "350.000 a week": how a bill that is not
 * monthly is set, in the budgets' words (`amountWords`), its own money named when it is not the workspace's. Null for a
 * monthly bill, which says nothing more (owner, 3 Dec 2026, N1).
 */
export function billSettingWords(setting: PlanBillSetting, currency: string): string | null {
  if (setting.repeat === 'monthly') return null;
  const amount: BudgetAmount =
    setting.repeat === 'weeks'
      ? { amountMinor: setting.amountMinor, share: null, frequency: 'weekly', every: setting.every, startsOn: null, startsIn: null }
      : { amountMinor: setting.amountMinor, share: null, frequency: 'months', every: setting.every, startsOn: null, startsIn: null, side: setting.side ?? null };
  const words = amountWords(amount, setting.currency, null);
  return setting.currency === currency ? words : `${setting.currency} ${words}`;
}

/** A bill above its budget (owner, 3 Dec 2026, Qb): how much over, and the budget's name. */
export interface FixedBillOver {
  minor: number;
  budgetName: string;
  /** "50.000 above Tuition fees budget". */
  text: string;
}

/**
 * Which Fixed budget bills are above their budget (owner, 3 Dec 2026, Qb), by bill id. Each bill is measured against the
 * nearest budget at or above its category; when the bills under one budget add up to more than its Plan figure
 * (`shownPlanMinor`), the last of them in `bills`' order — the list's — carries the whole amount over. A bill with no
 * budget above it is never over.
 */
export function fixedBillOver(
  bills: readonly Pick<FixedBill, 'id' | 'minor' | 'categoryId'>[],
  lines: readonly BudgetLine[],
  budgets: readonly BudgetRow[],
  currency: string,
): Map<string, FixedBillOver> {
  const byCategory = new Map(budgets.map((row) => [row.categoryAccountId, row]));
  const parentOf = new Map<string, BudgetLine | null>();
  const lineOf = new Map<string, BudgetLine>();
  const walk = (rows: readonly BudgetLine[], parent: BudgetLine | null) => {
    for (const row of rows) {
      parentOf.set(row.id, parent);
      lineOf.set(row.id, row);
      walk(row.children, row);
    }
  };
  walk(lines, null);
  const nearest = (categoryId: string): BudgetLine | null => {
    for (let at: BudgetLine | null | undefined = lineOf.get(categoryId); at; at = parentOf.get(at.id)) if (byCategory.has(at.id)) return at;
    return null;
  };
  const under = new Map<string, { line: BudgetLine; minor: number; last: string }>();
  for (const bill of bills) {
    const line = bill.categoryId ? nearest(bill.categoryId) : null;
    if (!line) continue;
    const held = under.get(line.id);
    under.set(line.id, { line, minor: (held?.minor ?? 0) + bill.minor, last: bill.id });
  }
  const out = new Map<string, FixedBillOver>();
  for (const { line, minor, last } of under.values()) {
    const over = minor - shownPlanMinor(byCategory.get(line.id)!, currency);
    if (over > 0) out.set(last, { minor: over, budgetName: line.name, text: `${bareFigure(over, currency)} above ${line.name} budget` });
  }
  return out;
}

/** What a Fixed budget row says: the bill's name alone, its figure, and its grey and red lines. */
export interface FixedBillText {
  title: string;
  figure: string;
  approx: boolean;
  /** Under the name: how a bill that is not monthly is set (grey), then its budget's over line (red). */
  notes: { text: string; over: boolean }[];
  label: string;
}

/**
 * A Fixed budget row (owner, 3 Dec 2026, N1): the bill's name with no date, its usual month's figure (≈ before one
 * rounded), a grey line saying how a bill that is not monthly is set, and the red line of a bill above its budget (Qb).
 */
export function fixedBillText(bill: FixedBill, currency: string, over: FixedBillOver | null, noRate = false): FixedBillText {
  const setting = billSettingWords(bill.setting, currency);
  // A bill in another money (owner, 5 Dec 2026): "≈" before the figure in the workspace's money, its own figure on the
  // grey line; with no rate, its own figure alone, added to nothing.
  const foreign = bill.setting.currency !== currency;
  const own = foreign && !setting ? formatMinor(bill.setting.amountMinor, bill.setting.currency) : null;
  const notes = [...(setting ? [{ text: setting, over: false }] : []), ...(own && !noRate ? [{ text: own, over: false }] : []), ...(over ? [{ text: over.text, over: true }] : [])];
  if (noRate) {
    const figure = formatMinor(bill.setting.amountMinor, bill.setting.currency);
    return { title: bill.name, figure, approx: false, notes, label: `${bill.name}, ${setting ?? figure}, no rate to ${currency}, not counted` };
  }
  const figure = bareFigure(bill.minor, currency);
  const approx = bill.approx || foreign;
  const month = setting ? `${setting}, ${approx ? 'about ' : ''}${figure} a month` : `${own ? `${own}, about ` : ''}${figure}`;
  return { title: bill.name, figure, approx, notes, label: [`${bill.name}, ${month}`, ...(over ? [over.text] : [])].join(', ') };
}

/**
 * A Set aside row (owner, 4 Dec 2026, 2A, mockup frame 3): the bill's name, what its fund puts aside this month (exact),
 * and a grey line saying how the bill is set and where the fund keeps the money: "1.200.000 a year · City Savings".
 */
export function setAsideBillText(bill: FixedBill & { accountName: string }, currency: string): FixedBillText {
  const figure = bareFigure(bill.minor, currency);
  const setting = billSettingWords(bill.setting, currency);
  const note = [setting, bill.accountName].filter(Boolean).join(' · ');
  return {
    title: bill.name,
    figure,
    approx: false,
    notes: [{ text: note, over: false }],
    label: `${bill.name}, ${setting ? `${setting}, ` : ''}${figure} a month set aside in ${bill.accountName}`,
  };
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
  /** Where each category stands in the category list (`categoryRank`): roots and children in that order. Without it, A–Z. */
  rank?: ReadonlyMap<string, number>,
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
  const byName = (a: BudgetLine, b: BudgetLine) => a.name.localeCompare(b.name);
  return [...lines]
    .sort(rank ? bySpot(rank) : byName)
    .flatMap((root) => {
      const under = rank ? inTreeOrder(root.children, rank).map(({ line }) => line) : treeOrder(root.children).map(({ line }) => line);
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

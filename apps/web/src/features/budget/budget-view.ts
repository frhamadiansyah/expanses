import { type BudgetLine, type BudgetSheet, daysFrom, monthPeriod, roundUpToMajor } from '@expanses/core';

/*
 * What the Budget page draws, worked out from the sheet: which lines are over, which are capped and how they fold,
 * what no cap covers, and how the take-home divides. Pure, so the arithmetic is tested apart from the page.
 */

/**
 * Days left in the month, today counted; null for a month already past. A month still to come has all of its days.
 * The month is the workspace's ("Month starts on"): from the 25th, November's days run out on 24 Nov.
 */
export function daysLeft(month: string, today: string, monthStart = 1): number | null {
  const { from, to } = monthPeriod(month, monthStart);
  if (to < today) return null;
  if (from > today) return daysFrom(from, to) + 1;
  return daysFrom(today, to) + 1;
}

/** Every line of the tree, parents before their children. */
export function flatten(lines: readonly BudgetLine[]): BudgetLine[] {
  return lines.flatMap((line) => [line, ...flatten(line.children)]);
}

export function findLine(lines: readonly BudgetLine[], id: string): BudgetLine | undefined {
  return flatten(lines).find((line) => line.id === id);
}

/** How much of its cap a line has used, 0 upwards. A cap of nothing with anything spent is fully used. */
export function usedShare(line: BudgetLine): number {
  if (line.capMinor === null) return 0;
  if (line.capMinor <= 0) return line.totalMinor > 0 ? 1 : 0;
  return line.totalMinor / line.capMinor;
}

/** What a line spent that no cap on it or above it covers: nothing at all once the line itself is capped. */
export function uncoveredMinor(line: BudgetLine): number {
  if (line.capMinor !== null) return 0;
  return line.children.reduce((total, child) => total + uncoveredMinor(child), line.ownMinor);
}

/** A row of the Budgeted group: one capped line, or a parent folding the capped lines under it. */
export type BudgetedEntry =
  | { kind: 'line'; line: BudgetLine }
  | {
      kind: 'drawer';
      parent: BudgetLine;
      /** The capped lines inside, the parent's own cap first when it has one. */
      lines: BudgetLine[];
      leftMinor: number;
    };

export interface NoBudgetEntry {
  line: BudgetLine;
  spentMinor: number;
  /** The uncapped lines under it, one step in. */
  children: { line: BudgetLine; spentMinor: number }[];
}

export interface SpendingView {
  /** Only the outermost caps, so a purchase is counted once. */
  budgetedMinor: number;
  /** What those outermost caps saw spent. */
  spentMinor: number;
  over: BudgetLine[];
  budgeted: BudgetedEntry[];
  noBudget: NoBudgetEntry[];
  /** What the categories in `noBudget` spent between them. */
  noBudgetMinor: number;
}

const leftOf = (line: BudgetLine) => (line.capMinor ?? 0) - line.totalMinor;
const capped = (line: BudgetLine) => line.capMinor !== null;
const byUse = (a: BudgetLine, b: BudgetLine) => usedShare(b) - usedShare(a) || a.name.localeCompare(b.name);

export function spendingView(lines: readonly BudgetLine[]): SpendingView {
  let budgetedMinor = 0;
  let spentMinor = 0;
  const outermost = (rows: readonly BudgetLine[]) => {
    for (const row of rows) {
      if (capped(row)) {
        budgetedMinor += row.capMinor!;
        spentMinor += row.totalMinor;
      } else outermost(row.children);
    }
  };
  outermost(lines);

  const all = flatten(lines);
  const over = all.filter((line) => line.overMinor > 0).sort((a, b) => b.overMinor - a.overMinor || a.name.localeCompare(b.name));

  // A line over its cap is read in the Over group, so it is not listed a second time here.
  const budgeted: BudgetedEntry[] = [];
  for (const root of lines) {
    const below = flatten(root.children).filter(capped);
    const inside = [root, ...below].filter((line) => capped(line) && line.overMinor === 0);
    if (inside.length === 0) continue;
    // A parent whose capped children are all over reads as the plain line it is.
    if (inside.length === 1 && inside[0]!.id === root.id) {
      budgeted.push({ kind: 'line', line: root });
      continue;
    }
    const own = inside.filter((line) => line.id === root.id);
    const rest = inside.filter((line) => line.id !== root.id).sort(byUse);
    budgeted.push({
      kind: 'drawer',
      parent: root,
      lines: [...own, ...rest],
      leftMinor: capped(root) ? leftOf(root) : rest.reduce((total, line) => total + leftOf(line), 0),
    });
  }
  const share = (entry: BudgetedEntry) => (entry.kind === 'line' ? usedShare(entry.line) : Math.max(...entry.lines.map(usedShare)));
  const nameOf = (entry: BudgetedEntry) => (entry.kind === 'line' ? entry.line.name : entry.parent.name);
  budgeted.sort((a, b) => share(b) - share(a) || nameOf(a).localeCompare(nameOf(b)));

  const noBudget: NoBudgetEntry[] = lines
    .filter((root) => !capped(root))
    .map((root) => ({
      line: root,
      spentMinor: uncoveredMinor(root),
      children: flatten(root.children)
        .filter((child) => !capped(child) && !hasCappedAncestor(root, child.id))
        .map((child) => ({ line: child, spentMinor: uncoveredMinor(child) }))
        .sort((a, b) => b.spentMinor - a.spentMinor || a.line.name.localeCompare(b.line.name)),
    }))
    .sort((a, b) => b.spentMinor - a.spentMinor || a.line.name.localeCompare(b.line.name));

  return {
    budgetedMinor,
    spentMinor,
    over,
    budgeted,
    noBudget,
    noBudgetMinor: noBudget.reduce((total, entry) => total + entry.spentMinor, 0),
  };
}

/**
 * The Spending tab's Budgeted rows (owner, 26 Nov 2026): every category with a budget, each on its own row whatever
 * its depth, the most used first — so one over its budget leads.
 */
export function budgetedLines(lines: readonly BudgetLine[]): BudgetLine[] {
  return flatten(lines).filter(capped).sort(byUse);
}

/** Whether a capped line sits between `root` and the line with this id — its spending is then that cap's. */
function hasCappedAncestor(root: BudgetLine, id: string): boolean {
  const walk = (line: BudgetLine, above: boolean): boolean | null => {
    if (line.id === id) return above;
    for (const child of line.children) {
      const found = walk(child, above || (line.id !== root.id && capped(line)));
      if (found !== null) return found;
    }
    return null;
  };
  return walk(root, false) ?? false;
}

export type PlanPart = 'debt' | 'goals' | 'budgeted' | 'unplanned';

export interface PlanSplit {
  parts: { key: PlanPart; label: string; minor: number; percent: number | null }[];
  /** What the bar is drawn against: the take-home, or what is planned when that is more. */
  scaleMinor: number;
}

/** How the take-home divides: debt first, then goals and caps, and what nothing is planned for. */
export function planSplit(input: { incomeMinor: number; debtMinor: number; goalsMinor: number; budgetedMinor: number }): PlanSplit {
  const planned = input.debtMinor + input.goalsMinor + input.budgetedMinor;
  const unplanned = Math.max(0, input.incomeMinor - planned);
  const percent = (minor: number) => (input.incomeMinor > 0 ? Math.round((minor / input.incomeMinor) * 100) : null);
  return {
    parts: [
      { key: 'debt', label: 'Debt', minor: input.debtMinor, percent: percent(input.debtMinor) },
      { key: 'goals', label: 'Goals', minor: input.goalsMinor, percent: percent(input.goalsMinor) },
      { key: 'budgeted', label: 'Budgeted', minor: input.budgetedMinor, percent: percent(input.budgetedMinor) },
      { key: 'unplanned', label: 'Unplanned', minor: unplanned, percent: percent(unplanned) },
    ],
    scaleMinor: Math.max(input.incomeMinor, planned),
  };
}

/** One row of the page's No budget yet group: a root, or one of its sub-categories one step in. */
export interface NoBudgetRow {
  line: BudgetLine;
  spentMinor: number;
  depth: 0 | 1;
}

/** What no cap covers and that spent something, roots by spend with their spending sub-categories under them. */
export function noBudgetRows(entries: readonly NoBudgetEntry[]): NoBudgetRow[] {
  return entries
    .filter((entry) => entry.spentMinor > 0)
    .flatMap((entry) => [
      { line: entry.line, spentMinor: entry.spentMinor, depth: 0 as const },
      ...entry.children.filter((child) => child.spentMinor > 0).map((child) => ({ line: child.line, spentMinor: child.spentMinor, depth: 1 as const })),
    ]);
}

/** What a category spent the month before, and on average over the months read. */
export interface SpendHistory {
  lastMinor: number;
  averageMinor: number;
}

/**
 * Each category's history from earlier months' lines, newest first; a month it is missing from counts as nothing. A
 * month marked not `recorded` (nothing at all was kept in it — before the app was used) is left out of the average, so
 * one month of records is not spread over three (owner, 26 Nov 2026).
 */
export function historyOf(months: readonly (readonly BudgetLine[])[], currency: string, recorded?: readonly boolean[]): Map<string, SpendHistory> {
  const totals = new Map<string, number[]>();
  months.forEach((lines, index) => {
    const walk = (rows: readonly BudgetLine[]) => {
      for (const row of rows) {
        const list = totals.get(row.id) ?? months.map(() => 0);
        list[index] = row.totalMinor;
        totals.set(row.id, list);
        walk(row.children);
      }
    };
    walk(lines);
  });
  const counted = months.map((_, index) => recorded?.[index] ?? true);
  const count = counted.filter(Boolean).length;
  return new Map(
    [...totals].map(([id, list]) => [
      id,
      {
        lastMinor: Math.max(0, list[0] ?? 0),
        averageMinor: count > 0 ? roundUpToMajor(Math.ceil(list.reduce((sum, minor, index) => sum + (counted[index] ? minor : 0), 0) / count), currency) : 0,
      },
    ]),
  );
}

/**
 * What came in the month before, and on average (newest first, rounded up to a whole unit) over the months that had
 * income — a month with none, before the first salary was kept, is not counted as a month of nothing.
 */
export function incomeHistoryOf(months: readonly number[], currency: string): SpendHistory {
  const paid = months.filter((minor) => minor > 0);
  const total = paid.reduce((sum, minor) => sum + minor, 0);
  return {
    lastMinor: Math.max(0, months[0] ?? 0),
    averageMinor: paid.length > 0 ? roundUpToMajor(Math.ceil(total / paid.length), currency) : 0,
  };
}

export type SplitSheetKey = 'essential' | 'lifestyle' | 'debtsSavings';

/** The budget sheet's month as the Essential and lifestyle sheet reads it. */
export type SplitSheetInput = Pick<
  BudgetSheet,
  'spendingActualMinor' | 'essentialActualMinor' | 'lifestyleActualMinor' | 'debtsSavingsActualMinor' | 'cashbackActualMinor'
>;

export interface SplitSheetView {
  /** What was bought: what was spent before card cashback. The three rows add back to it. */
  boughtMinor: number;
  /** Essential, Lifestyle and Debts & savings, each a share of what was bought ("62%", or "—" with nothing bought). */
  rows: { key: SplitSheetKey; percent: string; amountMinor: number }[];
  /** The bar's three widths, 0 to 100, from the parts above nought; null when none is. */
  bar: Record<SplitSheetKey, number> | null;
  /** Card cashback, signed (below nought when money came back), or null in a month with none. */
  cashbackMinor: number | null;
  /** What was spent: what was bought less the cashback. */
  spentMinor: number;
}

/** Whole percents that add up to `total`, each as close to its exact share as the total allows. */
function wholePercents(values: readonly number[], total: number): number[] {
  const floors = values.map(Math.floor);
  let short = total - floors.reduce((sum, value) => sum + value, 0);
  const order = values.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (short <= 0) break;
    floors[index] = floors[index]! + 1;
    short -= 1;
  }
  return floors;
}

/**
 * Budget › ⋯ › Essential and lifestyle (owner, 17 Nov 2026): shares of what was BOUGHT, so card cashback can neither
 * push Essential and Lifestyle past 100% nor turn Debts & savings negative. The cashback is a line of its own under the
 * three, and Spent stays what was bought less it.
 */
export function splitSheetView(sheet: SplitSheetInput): SplitSheetView {
  const cashback = sheet.cashbackActualMinor;
  const boughtMinor = sheet.spendingActualMinor - cashback;
  const amounts: Record<SplitSheetKey, number> = {
    essential: sheet.essentialActualMinor,
    lifestyle: sheet.lifestyleActualMinor,
    // The budget sheet counts the cashback with Debts & savings; what was bought there is the rest.
    debtsSavings: sheet.debtsSavingsActualMinor - cashback,
  };
  const keys: SplitSheetKey[] = ['essential', 'lifestyle', 'debtsSavings'];
  const parts = keys.map((key) => amounts[key]);
  const exact = parts.map((part) => (boughtMinor > 0 ? (part / boughtMinor) * 100 : 0));
  // Rounded to add up to 100 when every part is a share; a part refunded below nought keeps its own sign instead.
  const percents = parts.every((part) => part >= 0) ? wholePercents(exact, 100) : exact.map(Math.round);
  const above = parts.map((part) => Math.max(0, part));
  const whole = above.reduce((sum, part) => sum + part, 0);
  return {
    boughtMinor,
    rows: keys.map((key, index) => ({ key, percent: boughtMinor > 0 ? `${percents[index]}%` : '—', amountMinor: amounts[key] })),
    bar:
      boughtMinor > 0 && whole > 0
        ? { essential: (above[0]! / whole) * 100, lifestyle: (above[1]! / whole) * 100, debtsSavings: (above[2]! / whole) * 100 }
        : null,
    cashbackMinor: cashback === 0 ? null : cashback,
    spentMinor: sheet.spendingActualMinor,
  };
}

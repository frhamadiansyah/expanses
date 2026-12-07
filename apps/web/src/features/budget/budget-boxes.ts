import type { BudgetLine } from '@expanses/core';
import { type BudgetGroup, type BudgetSums, bySpot, inTreeOrder, sumsOf } from './budget-tree';
import type { LineFigures, OwnLine } from './spending-bills';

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

/*
 * Nothing budgeted this month (owner, 7 Dec 2026, option 3 in docs/mockups/2026-12-07-open-questions.html section B): a
 * budget typed by repeat is watched monthly as its amount × the times it falls in the month, so a budget by weeks none of
 * whose weeks fall in the month ("After-school club", "Pocket money") has a month of 0. With nothing spent it read
 * "0 left" on an all-grey bar — the very words a budget used up exactly reads on a full bar in its colour: the same words,
 * the opposite look. Such a line now reads "–" in plain ink on a FULL bar in its own category's colour (nothing more to
 * spend, as a used-up line's bar says), and a screen reader hears "…, no budget this month". Anything spent or reserved in
 * a month of 0 is over, exactly as before; a budget above 0 is as before.
 */

/** The figure of a budget with nothing budgeted and nothing spent this month: an en dash (U+2013), as the mockup draws it. */
export const NONE_FIGURE = '–';

/**
 * A budget, or a box of them, with a month of exactly 0 and nothing spent or reserved in it (`lineSums`, `boxSums`). A
 * refund that nets the month to 0 against something reserved is not "none": something moved.
 */
export function noBudgetThisMonth(sums: BudgetSums & { reservedMinor?: number; realSpentMinor?: number }): boolean {
  return sums.capMinor === 0 && sums.spentMinor === 0 && (sums.reservedMinor ?? 0) === 0 && (sums.realSpentMinor ?? 0) === 0;
}

/** The words a screen reader hears for such a line or box: impersonal, no figure to read. */
export function noBudgetLabel(name: string): string {
  return `${name}, no budget this month`;
}

/** What a box's figure row reads beside its ring. */
export interface BoxFigure {
  over: boolean;
  /**
   * Nothing budgeted and nothing spent this month (`noBudgetThisMonth`, owner 7 Dec 2026, option 3): the ring is whole in
   * the category's colour, as a full line bar is, with no share inside it.
   */
  none: boolean;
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
    none: noBudgetThisMonth(sums),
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

/*
 * Bills and set-asides in the boxes (owner, 5 Dec 2026, Option 1, D5, P2): a budget line holding them reads its
 * adjusted figures (`spendingBills`' `LineFigures`); a bill or set-aside with no budget is a line of its own in its
 * category's box, and a box exists for it alone when nothing in that category is budgeted.
 */

/** One box of Spending: a parent's budgets (when it has any) and its bills and set-asides with no budget. */
export interface SpendingBox {
  root: BudgetLine;
  group: BudgetGroup | null;
  own: OwnLine[];
}

/** The top-level category a category sits under. */
function rootOf(lines: readonly BudgetLine[], id: string): BudgetLine | null {
  const holds = (line: BudgetLine): boolean => line.id === id || line.children.some(holds);
  return lines.find(holds) ?? null;
}

/**
 * The box of the bills with no category, or one no tree holds: "Other", last, as the Plan's Fixed budget lists them
 * (`OTHER_GROUP`). Its id is no category's.
 */
export const OTHER_BOX: BudgetLine = { id: 'spending-other', name: 'Other', ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children: [] };

/**
 * The boxes in the category list's order: every budget group, and a box for each parent with only lines of its own.
 * `allLines` is every category's tree, the Yearly budget's too (the sheet's `allLines`): a line whose category the month's
 * tree leaves out (a Yearly budget's category) still sits in its parent's box (fix, 5 Dec 2026). A line with no category,
 * or one neither tree holds, is in the Other box, last.
 */
export function spendingBoxes(
  groups: readonly BudgetGroup[],
  own: readonly OwnLine[],
  lines: readonly BudgetLine[],
  rank: ReadonlyMap<string, number>,
  allLines: readonly BudgetLine[] = lines,
): SpendingBox[] {
  const boxes = new Map<string, SpendingBox>(groups.map((group) => [group.root.id, { root: group.root, group, own: [] }]));
  const spot = new Map(inTreeOrder(allLines, rank).map(({ line }, index) => [line.id, index]));
  const other: SpendingBox = { root: OTHER_BOX, group: null, own: [] };
  for (const row of own) {
    const root = row.categoryId ? (rootOf(lines, row.categoryId) ?? rootOf(allLines, row.categoryId)) : null;
    if (!root) {
      other.own.push(row);
      continue;
    }
    const box = boxes.get(root.id) ?? { root, group: null, own: [] };
    box.own.push(row);
    boxes.set(root.id, box);
  }
  const spotOf = (row: OwnLine) => (row.categoryId ? (spot.get(row.categoryId) ?? 0) : 0);
  for (const box of [...boxes.values(), other]) box.own.sort((a, b) => spotOf(a) - spotOf(b) || a.name.localeCompare(b.name));
  const order = bySpot(rank);
  const sorted = [...boxes.values()].sort((a, b) => order(a.root, b.root));
  return other.own.length > 0 ? [...sorted, other] : sorted;
}

/** A budget line as Spending reads it: its own figures, or with what is inside it (`LineFigures`). */
export function lineSums(line: BudgetLine, inside?: LineFigures): BudgetSums & { reservedMinor: number; realSpentMinor: number } {
  if (!inside) return { ...sumsOf([line]), reservedMinor: 0, realSpentMinor: line.totalMinor };
  const used = inside.spentMinor + inside.reservedMinor;
  return {
    spentMinor: used,
    capMinor: inside.capMinor,
    leftMinor: inside.leftMinor,
    percent: inside.capMinor > 0 ? Math.round((used / inside.capMinor) * 100) : 0,
    reservedMinor: inside.reservedMinor,
    realSpentMinor: inside.spentMinor,
  };
}

/** A box's figures: its outermost budgets (as Spending reads them) and its own lines, added. */
export function boxSums(box: SpendingBox, inside: ReadonlyMap<string, LineFigures>): BudgetSums {
  const outer = box.group?.outer ?? [];
  let spent = 0;
  let cap = 0;
  let left = 0;
  for (const line of outer) {
    const sums = lineSums(line, inside.get(line.id));
    spent += sums.spentMinor;
    cap += sums.capMinor;
    left += sums.leftMinor;
  }
  for (const row of box.own) {
    spent += row.usedMinor;
    cap += row.monthMinor;
    left += row.leftMinor;
  }
  return { spentMinor: spent, capMinor: cap, leftMinor: left, percent: cap > 0 ? Math.round((spent / cap) * 100) : 0 };
}

/**
 * The grey line under a box's figure: "of 1.200.000", with " · bill due 20 Dec" while a bill inside its budgets is unpaid
 * (case 1); a box of lines of its own alone says what its figure is: "to pay · due 22 Dec", "to reserve", or both.
 */
export function boxOfLine(box: SpendingBox, figure: BoxFigure, inside: ReadonlyMap<string, LineFigures>, dayMonth: (date: string) => string): string {
  const budgets = box.group?.outer ?? [];
  if (budgets.length === 0) {
    const pay = box.own.filter((row) => row.kind === 'bill' && row.leftMinor > 0);
    const reserve = box.own.some((row) => row.kind === 'aside' && row.leftMinor > 0);
    const due = pay.map((row) => row.dueOn).filter((day): day is string => Boolean(day)).sort()[0];
    if (pay.length > 0 && reserve) return 'to pay and reserve';
    if (pay.length > 0) return due ? `to pay · due ${dayMonth(due)}` : 'to pay';
    if (reserve) return 'to reserve';
    return figure.ofLine;
  }
  const due = budgets
    .map((line) => inside.get(line.id)?.dueOn)
    .filter((day): day is string => Boolean(day))
    .sort()[0];
  return due ? `${figure.ofLine} · bill due ${dayMonth(due)}` : figure.ofLine;
}

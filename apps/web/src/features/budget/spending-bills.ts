import { amountSideRead, type BudgetLine } from '@expanses/core';
import type { BudgetRow, MonthBillItem } from '@expanses/db';

/*
 * Bills and set-asides in Budget › Spending (owner, 5 Dec 2026, Option 1; docs/superpowers/notes/2026-12-05-set-aside-
 * spending.md). Every bill of the month on the Monthly budget shows by itself:
 *
 * - One rule: a bill whose category is covered by a budget (that category or one above it, the walk `leftToSpend` and the
 *   Plan's `flexiblePlan` use) goes inside that budget's line; a bill in a category with no budget gets its own line in
 *   its category's box.
 * - A monthly-side bill ("bill"): its own line's figure is what is left to pay this month, its bar what is paid.
 * - A not-monthly bill saving up in its own sinking fund ("aside", D5): its own line's figure is what is left to reserve
 *   this month, its bar striped; inside a budget (P2) the line's one figure is left to spend + left to reserve, and when
 *   the spending part goes over, the spending overspend (Q1 i).
 *
 * Nothing counts twice: a bill's payment is in a budget's Spent (the sheet's) or in its own line's, never both, and a line
 * of its own leaves Left to spend as it was — its month's amount goes into Budgeted and comes off it again (paid in Spent,
 * still to pay or to reserve in the striped piece). Pure, so every figure is tested on its own.
 */

/** One bill of the month as the Spending tab reads it (`monthBillItems`): one per bill, its occurrences added up. */
export type { MonthBillItem };

/** A budget line with the bills and set-asides inside it. */
export interface LineFigures {
  /** The budget's figure for the month, its followed set-asides added (P2: "of 300.000"). */
  capMinor: number;
  /** What the sheet counted as spent in it. */
  spentMinor: number;
  /** What its set-asides have reserved this month (each never above its month's amount): the striped part. */
  reservedMinor: number;
  /** What its set-asides put aside this month in all. */
  asideMinor: number;
  /** The one figure (P2, Q1 i): what is left, below nought when over. */
  leftMinor: number;
  /** Still to pay (bills) and to reserve (set-asides) inside it this month. */
  pendingMinor: number;
  /** "Bill 400.000 · 100.000 above budget" (case 4), when its unpaid bills are more than is left; null otherwise. */
  above: { minor: number; words: string } | null;
  /** The soonest day an unpaid bill inside it is due; null for none. */
  dueOn: string | null;
}

/** A bill or a set-aside with no budget: its own line in its category's box. */
export interface OwnLine {
  key: string;
  /** The bill it is; '' for a budget's own old fund (`budgetCategoryId`). */
  billId: string;
  /** A budget's own old fund with no budget line over it: its budget's category, whose sheet a tap opens. */
  budgetCategoryId?: string;
  kind: 'bill' | 'aside';
  name: string;
  /** Its category; null for a bill with none (its line is under Other). */
  categoryId: string | null;
  /** Budgeted for it this month: the bill's amount (what it cost once paid), the fund's month. */
  monthMinor: number;
  /** Paid (a bill) or reserved (a set-aside) of it. */
  usedMinor: number;
  /** The figure: still to pay, or to reserve. 0 when done. */
  leftMinor: number;
  /** How full its bar is, 0 to 1: a bill paid is full whatever it cost. */
  share: number;
  /** A bill: the day it is due. */
  dueOn: string | null;
  /** A bill in another money: its own figure for the month (the line reads ≈ in the workspace's money). */
  original?: { minor: number; currency: string } | null;
}

export interface GaugeExtra {
  capsMinor: number;
  spentMinor: number;
  toPayMinor: number;
}

export interface SpendingBills {
  /** Each budget line with something inside it, by category id (every budget above a bill holds it). */
  lines: ReadonlyMap<string, LineFigures>;
  /** The bills and set-asides of their own, in the order given. */
  own: OwnLine[];
  /** What they add to the gauge: own lines, and set-asides inside budgets. Bills inside budgets are J2's already. */
  gauge: GaugeExtra;
  /** What own bill lines paid, by category: no longer "No budget yet" spending. */
  billSpent: ReadonlyMap<string, number>;
}

/**
 * A budget's own old sinking fund (0140, never moved onto a bill) in a month it marks nothing yet — the month it was set
 * up in, its first mark the next (fix, 5 Dec 2026): the Plan's Sinking funds counts it at its figure (`fundRead.planMinor`),
 * but the sheet has nothing of it (its budget's month and mark are 0). Spending reads it as the Plan does: a set-aside
 * of that figure, nothing reserved yet.
 */
export interface BudgetFundToReserve {
  /** `budget-fund|<amount id>`. */
  key: string;
  /** Its budget's category. */
  categoryId: string;
  name: string;
  minor: number;
  /** A1 (owner, 5 Dec 2026): the fund already holds its whole round — its amount; `minor` is 0 then. */
  fullySavedMinor?: number;
}

/**
 * Each running budget fund marking nothing in the month `budgets` were read for, at the Plan's figure for it; and each
 * fund marking nothing because it already holds its whole round (A1): its mark, or its first one before it begins, is 0
 * and what it holds (with what it paid this month, in the month it is due) is the amount. Any month, one over too: the
 * fund's month is read for that month.
 */
export function budgetFundsToReserve(budgets: readonly BudgetRow[], nameOf: (categoryId: string) => string = () => ''): BudgetFundToReserve[] {
  return budgets.flatMap((row) =>
    row.amounts.flatMap((amount) => {
      // The Plan's own filter (`setAsideRows`): an amount following a bill's fund is the bill's set-aside, never a second.
      if (amountSideRead(amount) !== 'set-aside' || amount.billFund || !amount.fund) return [];
      const read = amount.fundRead;
      if (!read) return [];
      const base = { key: `budget-fund|${amount.id}`, categoryId: row.categoryAccountId, name: nameOf(row.categoryAccountId) };
      const mark = read.month ? read.month.markMinor : read.planMinor;
      const holds = read.heldMinor + (read.month?.paidMinor ?? 0);
      if (mark <= 0 && amount.amountMinor > 0 && holds >= amount.amountMinor) return [{ ...base, minor: 0, fullySavedMinor: amount.amountMinor }];
      if (read.month || read.planMinor <= 0) return [];
      return [{ ...base, minor: read.planMinor }];
    }),
  );
}

/** Every budget above a category and the category's own, outermost first; null when the tree does not hold it. */
function pathOf(lines: readonly BudgetLine[], id: string): BudgetLine[] | null {
  for (const line of lines) {
    if (line.id === id) return [line];
    const below = pathOf(line.children, id);
    if (below) return [line, ...below];
  }
  return null;
}

/**
 * The month's bills placed in Spending: inside each budget above them, or as lines of their own. `followed`: bills a budget
 * amount follows (copied from a bill saving up, `fundBillId`) — that amount is off the budget's monthly figure, so the
 * set-aside adds its month to the budget's "of" and to Budgeted. `past`: a month already over counts nothing still to pay
 * or to reserve (J2's rule): only what was paid or reserved shows.
 */
export function spendingBills(
  lines: readonly BudgetLine[],
  items: readonly MonthBillItem[],
  options: { followed?: ReadonlySet<string>; past?: boolean; funds?: readonly BudgetFundToReserve[]; format?: (minor: number) => string } = {},
): SpendingBills {
  const followed = options.followed ?? new Set<string>();
  const past = options.past ?? false;
  const format = options.format ?? ((minor: number) => String(minor));
  type Acc = { line: BudgetLine; capAdd: number; reserved: number; aside: number; mark: number; pending: number; billsMinor: number; bills: number; dueOn: string | null };
  const inside = new Map<string, Acc>();
  const own: OwnLine[] = [];
  const gauge: GaugeExtra = { capsMinor: 0, spentMinor: 0, toPayMinor: 0 };
  const billSpent = new Map<string, number>();
  // Every category no budget covers: a bill's payment there is its own line's, not a budget's.
  const uncovered = new Set<string>();
  const walk = (rows: readonly BudgetLine[], covered: boolean) => {
    for (const row of rows) {
      const here = covered || row.capMinor !== null;
      if (!here) uncovered.add(row.id);
      walk(row.children, here);
    }
  };
  walk(lines, false);
  const accOf = (line: BudgetLine): Acc => {
    const held = inside.get(line.id) ?? { line, capAdd: 0, reserved: 0, aside: 0, mark: 0, pending: 0, billsMinor: 0, bills: 0, dueOn: null };
    inside.set(line.id, held);
    return held;
  };

  // A budget's own old sinking fund (0140, an amount with a fund that never moved onto a bill): the sheet counts its
  // month's mark as used in the line (`setAsideMinor`). R1 (owner, 5 Dec 2026): no Sinking funds box under the gauge, so
  // it reads as a set-aside inside its budget's line — and every budget above it — Reserved and striped, never Spent.
  // Its whole month is reserved by the mark; the figure, the cap and the gauge are as the sheet read them.
  const marks = (rows: readonly BudgetLine[], above: readonly BudgetLine[]) => {
    for (const row of rows) {
      const path = [...above, row];
      const mark = row.setAsideMinor ?? 0;
      if (mark > 0) {
        for (const line of path) {
          if (line.capMinor === null) continue;
          const acc = accOf(line);
          acc.mark += mark;
          acc.reserved += mark;
          acc.aside += mark;
        }
      }
      marks(row.children, path);
    }
  };
  marks(lines, []);

  // A1 (owner, 5 Dec 2026, mockup 2026-12-05-fund-fully-saved-3.html): a fund already holding its whole round reads as
  // what it holds — the round's target, all of it reserved, nothing left: "0 of 1.200.000" and a full striped bar, its
  // own line or inside each budget above it (the target in the "of" and in Reserved, so what is left is as it was). The
  // gauge stays this month's: it was saved in earlier months, so nothing of it is in Budgeted, Spent or still to reserve.
  const fullySaved = (budgets: readonly BudgetLine[], row: Pick<OwnLine, 'key' | 'billId' | 'budgetCategoryId' | 'name' | 'categoryId'>, target: number) => {
    if (budgets.length === 0) {
      own.push({ ...row, kind: 'aside', monthMinor: target, usedMinor: target, leftMinor: 0, share: 1, dueOn: null });
      return;
    }
    for (const line of budgets) {
      const acc = accOf(line);
      acc.capAdd += target;
      acc.reserved += target;
      acc.aside += target;
    }
  };

  // The same fund in a month it marks nothing yet (`budgetFundsToReserve`): the Plan's figure is the month's set-aside,
  // nothing of it reserved. Its budget's month leaves it out (it is 0 there), so — as a set-aside a budget amount follows
  // — it adds its month to its budget's "of" (and each budget's above) and to Budgeted once, and all of it is still to
  // reserve: Left to spend is as it was. With no budget line over it, a striped line of its own, opening its budget.
  for (const fund of options.funds ?? []) {
    const budgets = (pathOf(lines, fund.categoryId) ?? []).filter((line) => line.capMinor !== null);
    if (fund.fullySavedMinor) {
      fullySaved(budgets, { key: fund.key, billId: '', budgetCategoryId: fund.categoryId, name: fund.name, categoryId: fund.categoryId }, fund.fullySavedMinor);
      continue;
    }
    // A month already over counts none of what was still to reserve.
    if (past) continue;
    if (budgets.length === 0) {
      own.push({ key: fund.key, billId: '', budgetCategoryId: fund.categoryId, kind: 'aside', name: fund.name, categoryId: fund.categoryId, monthMinor: fund.minor, usedMinor: 0, leftMinor: fund.minor, share: 0, dueOn: null });
    } else {
      for (const line of budgets) {
        const acc = accOf(line);
        acc.capAdd += fund.minor;
        acc.aside += fund.minor;
        acc.pending += fund.minor;
      }
    }
    gauge.capsMinor += fund.minor;
    gauge.toPayMinor += fund.minor;
  }

  for (const item of items) {
    // Every bill and set-aside of the month shows (fix, 5 Dec 2026): one in a category the month's tree does not hold — a
    // Yearly budget's category (its bill saving up in its own fund is the Monthly budget's, 5A), one no longer listed, or
    // none — has no monthly budget over it, so it is a line of its own (`spendingBoxes` puts it in its parent's box from
    // the whole tree, or under Other). A Yearly budget never holds it: the Yearly page is paid from yearly income.
    const path = item.categoryId ? (pathOf(lines, item.categoryId) ?? []) : [];
    const budgets = path.filter((line) => line.capMinor !== null);
    if (item.kind === 'aside') {
      if (item.fullySavedMinor) {
        fullySaved(budgets, { key: item.key, billId: item.billId, name: item.name, categoryId: item.categoryId }, item.fullySavedMinor);
        continue;
      }
      const reserved = Math.max(0, Math.min(item.reservedMinor, item.minor));
      // A month already over: only what was reserved.
      const month = past ? reserved : Math.max(0, item.minor);
      if (month <= 0) continue;
      if (budgets.length === 0) {
        own.push({ key: item.key, billId: item.billId, kind: 'aside', name: item.name, categoryId: item.categoryId, monthMinor: month, usedMinor: reserved, leftMinor: month - reserved, share: reserved / month, dueOn: null });
        gauge.capsMinor += month;
        gauge.spentMinor += reserved;
        gauge.toPayMinor += month - reserved;
        continue;
      }
      const isFollowed = followed.has(item.billId);
      for (const line of budgets) {
        const acc = accOf(line);
        if (isFollowed) acc.capAdd += month;
        acc.reserved += reserved;
        acc.aside += month;
        acc.pending += month - reserved;
      }
      if (isFollowed) gauge.capsMinor += month;
      gauge.spentMinor += reserved;
      gauge.toPayMinor += month - reserved;
      continue;
    }
    // A bill.
    if (budgets.length > 0) {
      // Inside a budget: its payment is the budget's Spent and its still-to-pay J2's; only the words are here.
      if (past || item.paid || item.minor <= 0) continue;
      for (const line of budgets) {
        const acc = accOf(line);
        acc.pending += item.minor;
        acc.billsMinor += item.minor;
        acc.bills += 1;
        if (item.dueOn && (!acc.dueOn || item.dueOn < acc.dueOn)) acc.dueOn = item.dueOn;
      }
      continue;
    }
    // Its own line: what it paid where no budget covers it.
    let paid = 0;
    for (const [categoryId, minor] of Object.entries(item.paidMinor)) {
      if (!uncovered.has(categoryId) || minor === 0) continue;
      paid += minor;
      billSpent.set(categoryId, (billSpent.get(categoryId) ?? 0) + minor);
    }
    paid = Math.max(0, paid);
    if (past && paid <= 0) continue;
    const left = past || item.paid ? 0 : Math.max(0, item.minor - paid);
    const month = paid + left;
    if (month <= 0 && !item.paid) continue;
    own.push({
      key: item.key,
      billId: item.billId,
      kind: 'bill',
      name: item.name,
      categoryId: item.categoryId,
      monthMinor: month,
      usedMinor: paid,
      leftMinor: left,
      share: item.paid || past ? 1 : month > 0 ? paid / month : 0,
      dueOn: item.dueOn,
      ...(item.original ? { original: item.original } : {}),
    });
    gauge.capsMinor += month;
    gauge.spentMinor += paid;
    gauge.toPayMinor += left;
  }

  const out = new Map<string, LineFigures>();
  for (const acc of inside.values()) {
    const cap = (acc.line.capMinor ?? 0) + acc.capAdd;
    // An old fund's mark is in the sheet's total: it is Reserved here, not Spent.
    const spent = acc.line.totalMinor - acc.mark;
    const spendCap = Math.max(0, cap - acc.aside);
    const plain = cap - spent - acc.reserved;
    // Q1 i: the spending part over its own share is the true shortfall — what is still to reserve cannot cover it.
    const left = spent > spendCap ? Math.min(plain, spendCap - spent) : plain;
    // Room for the bills still to pay: what is left once what is still to reserve is kept for the funds.
    const room = Math.max(0, left - (acc.pending - acc.billsMinor));
    out.set(acc.line.id, {
      capMinor: cap,
      spentMinor: spent,
      reservedMinor: acc.reserved,
      asideMinor: acc.aside,
      leftMinor: left,
      pendingMinor: acc.pending,
      // Case 4: a bill bigger than what is left says so in grey. A set-aside never has a grey line (P2).
      above: acc.billsMinor > room ? { minor: acc.billsMinor - room, words: `${acc.bills > 1 ? 'Bills' : 'Bill'} ${format(acc.billsMinor)} · ${format(acc.billsMinor - room)} above budget` } : null,
      dueOn: acc.dueOn,
    });
  }
  return { lines: out, own, gauge, billSpent };
}

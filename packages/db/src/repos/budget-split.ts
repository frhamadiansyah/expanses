import { billFundsInMoney } from './sinking-views';
import { amountSide, amountSideRead, billSide, type BudgetSide, budgetSide, nearestBudgeted } from '@expanses/core';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import type { BudgetRow } from './budgets';
import { billsWithPayments, listExpenseTemplates } from './expense-templates';
import { fundPaidRounds } from './sinking-funds';

/*
 * The Yearly budget (owner, 3 Dec 2026): which of the open workspace's categories and bills belong to the monthly page,
 * and which to the yearly one, by core's one rule (`amountSide`): every N months or a year without a sinking fund is
 * yearly. The monthly sheet leaves the yearly ones out; the yearly page reads only them.
 */

/** How the open workspace's budgets fall between the monthly page and the yearly one. */
export interface BudgetSplit {
  /** Each budgeted category's side, by category id. */
  sides: Map<string, BudgetSide>;
  /** The categories whose nearest budget is a Yearly budget: everything in them is the Yearly budget's. */
  yearlyCategoryIds: Set<string>;
  /** The categories whose nearest budget is split: their payments of bills that are not monthly are its yearly part's. */
  splitCategoryIds: Set<string>;
  /**
   * Bills that belong to the Yearly budget — a Yearly budget's, a split budget's yearly part's, or one every few months or
   * a year with no sinking fund of its own whatever budget is above it (5A): never on the monthly page.
   */
  yearlyBillIds: string[];
  /** Bills a budget's sinking fund pays: the Plan counts them once, as Set aside, not again in Fixed budget. */
  setAsideBillIds: string[];
}

/** An amount as the month read sees it (`amountSideRead`): a month its fund marked stays the fund's (Way 2). */
const asRead = <T extends Pick<BudgetRow['amounts'][number], 'fund' | 'fundRead' | 'frequency' | 'share'>>(amount: T): T =>
  amountSideRead(amount) === 'set-aside' && !amount.fund && amount.fundRead?.month ? { ...amount, fund: amount.fundRead.month } : amount;

const notMonthlyRepeat = (bill: { repeat: string; repeatEvery: number | null }) => bill.repeat === 'yearly' || (bill.repeat === 'months' && (bill.repeatEvery ?? 1) >= 2);

/** How `budgets` fall between the two pages, over `categories` (the sheet's tree). */
export async function budgetSplitOf(
  database: Database,
  ws: WorkspaceContext,
  categories: readonly { id: string; parentId: string | null }[],
  budgets: readonly Pick<BudgetRow, 'categoryAccountId' | 'amounts'>[],
): Promise<BudgetSplit> {
  const byCategory = new Map(budgets.map((row) => [row.categoryAccountId, { amounts: row.amounts.map(asRead) }]));
  const sides = new Map([...byCategory].map(([id, row]) => [id, budgetSide(row.amounts)] as const));
  const nearest = nearestBudgeted(categories, new Set(byCategory.keys()));
  const yearlyCategoryIds = new Set<string>();
  const splitCategoryIds = new Set<string>();
  for (const [categoryId, budgetId] of nearest) {
    const side = sides.get(budgetId);
    if (side === 'yearly') yearlyCategoryIds.add(categoryId);
    else if (side === 'split') splitCategoryIds.add(categoryId);
  }
  const yearlyBillIds: string[] = [];
  const setAsideBillIds: string[] = [];
  // Only worth reading the bills when a budget has something every few months.
  // Every bill is read (5A, owner 4 Dec 2026): one not monthly goes by its own sinking fund, budget or not.
  {
    // A fund in another money than the workspace's is no fund here (review 3): its bill goes by the rule without one.
    const ownFunds = await billFundsInMoney(database, ws);
    // A bill deleted or switched off keeps the side its payments had (review 1, 4 Dec 2026): a month already paid is never
    // rewritten by a later change. One that saved up in its own fund until a round was paid stays the fund's.
    const [paid, rounds] = await Promise.all([billsWithPayments(database.db, ws), fundPaidRounds(database.db, ws)]);
    const savedUp = new Set([...rounds.keys()].map((round) => round.split('|')[0]!));
    for (const bill of await listExpenseTemplates(database, ws, { withArchived: true })) {
      const current = bill.active && !bill.archived;
      if (!current && !paid.has(bill.id)) continue;
      const budgetId = nearest.get(bill.categoryAccountId);
      const ownFund = ownFunds.has(bill.id) || (!current && savedUp.has(bill.id));
      // P4: a bill picked as "every N months" is the Monthly budget's (a fund still wins).
      const side = billSide({ id: bill.id, notMonthly: notMonthlyRepeat(bill), ownFund, side: bill.repeatSide ?? null }, budgetId ? (byCategory.get(budgetId) ?? null) : null);
      if (side === 'yearly') yearlyBillIds.push(bill.id);
      else if (side === 'set-aside') setAsideBillIds.push(bill.id);
    }
  }
  return { sides, yearlyCategoryIds, splitCategoryIds, yearlyBillIds, setAsideBillIds };
}

/**
 * A budget's figure on the monthly page: this month's own figure when one was typed, else its plan less what its
 * yearly amounts come to this month, and less what an amount following a bill's own fund comes to (that bill's Set
 * aside: its fund pays the bill, so neither the amount nor the fund's payment is the month's — ruling A, 4 Dec 2026).
 * A Yearly budget has none.
 */
export function monthlyCapOf(row: Pick<BudgetRow, 'amounts' | 'amountMinor' | 'overridden'>): number | null {
  const amounts = row.amounts.map(asRead);
  const side = budgetSide(amounts);
  if (side === 'yearly') return null;
  const away = amounts.filter((amount) => amountSide(amount) === 'yearly' || amount.billFund).reduce((sum, amount) => sum + amount.monthMinor, 0);
  if (row.overridden || away === 0) return row.amountMinor;
  return Math.max(0, row.amountMinor - away);
}


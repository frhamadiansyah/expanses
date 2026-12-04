import { type AccountSetAside, type BorrowMark, type FundClaim, fundingOrder, isoDate, movedAmount, type SetAsideClaim, setAsideOn } from '@expanses/core';
import { and, eq, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { accounts, entries, transactions } from '../schema';
import { goalDraws } from '../schema-goals';
import { listEarmarks, listGoals } from './goals';
import { sinkingFundViews } from './sinking-views';
import { budgetFundClaims } from './budget-funds';
import { nativeBalances } from './ledger';
import { type SetAsideChoice, setAsideChoiceOfTx, type SetAsideIntent, setAsideTablesExist } from './set-aside-tx';

export interface AccountSetAsideRow extends AccountSetAside {
  accountId: string;
  name: string;
  currency: string;
}

export interface SetAsideViewOptions {
  /** Balances and borrows up to this day; everything recorded when absent. */
  date?: string;
  /** Show the accounts as if this transaction had not been recorded — how an edit asks about itself. */
  excludeTransactionId?: string | null;
}

export interface DrawRow {
  id: string;
  transactionId: string;
  goalId: string;
  accountId: string;
  intent: SetAsideIntent;
  amountMinor: number;
  toAccountId: string | null;
  toAmountMinor: number | null;
  stageId: string | null;
  wasWhole: boolean;
  wholeSince: string | null;
  occurredOn: string;
  createdAt: string;
  /** The transaction's own description, for the goal's history. */
  description: string;
}

/** Every answer on a posted transaction. Voided ones are gone already (`undoSetAsideTx`); the join is belt and braces. */
export async function listDraws(database: Database, ws: WorkspaceContext, upTo?: string): Promise<DrawRow[]> {
  if (!(await setAsideTablesExist(database.db))) return [];
  const conds: SQL[] = [eq(goalDraws.workspaceId, ws.workspaceId), eq(transactions.status, 'posted')];
  if (upTo) conds.push(lte(goalDraws.occurredOn, upTo));
  const rows = await database.db
    .select({ draw: goalDraws, description: transactions.description })
    .from(goalDraws)
    .innerJoin(transactions, eq(transactions.id, goalDraws.transactionId))
    .where(and(...conds));
  return rows.map(({ draw, description }) => ({
    id: draw.id,
    transactionId: draw.transactionId,
    goalId: draw.goalId,
    accountId: draw.accountId,
    intent: draw.intent,
    amountMinor: draw.amountMinor,
    toAccountId: draw.toAccountId,
    toAmountMinor: draw.toAmountMinor,
    stageId: draw.stageId,
    wasWhole: draw.wasWhole === 1,
    wholeSince: draw.wholeSince,
    occurredOn: draw.occurredOn,
    createdAt: draw.createdAt,
    description,
  }));
}

/**
 * Every sinking fund holding money on `date`, bills' and budgets' alike, each with the account it is in, soonest paid
 * first: a bill's what it has saved, a budget's what it holds.
 */
export async function fundClaimsOn(database: Database, ws: WorkspaceContext, date: string, excludeTransactionId: string | null = null): Promise<(FundClaim & { accountId: string })[]> {
  const claims: (FundClaim & { accountId: string; order: string })[] = [];
  for (const fund of await sinkingFundViews(database, ws, date)) {
    claims.push({ key: fund.billId, billId: fund.billId, categoryId: fund.categoryAccountId, name: fund.name, promisedMinor: fund.savedMinor, targetMinor: fund.targetMinor, dueMonth: fund.dueMonth, accountId: fund.accountId, order: fund.dueMonth });
  }
  // A budget's fund that owns a bill's (copied from it) answers for that bill: its payment uses the fund's money.
  for (const fund of await budgetFundClaims(database, ws, date, excludeTransactionId)) {
    claims.push({
      key: fund.amountId,
      billId: fund.billId,
      categoryId: fund.categoryId,
      name: fund.name,
      promisedMinor: fund.heldMinor,
      targetMinor: fund.targetMinor,
      dueMonth: fund.paidInMonth,
      monthlyMinor: fund.monthlyMinor,
      startsOn: fund.startsOn,
      accountId: fund.accountId,
      order: fund.paidInMonth,
    });
  }
  // One fund per cost: a bill whose budget holds its fund is listed once, as the budget's.
  const owned = new Set(claims.filter((claim) => claim.key !== claim.billId && claim.billId).map((claim) => claim.billId!));
  return claims
    .filter((claim) => !(claim.key === claim.billId && owned.has(claim.billId)))
    .sort((a, b) => a.order.localeCompare(b.order) || a.name.localeCompare(b.name))
    .map(({ order: _order, ...claim }) => claim);
}

/** Every account something is promised on, shared out (`setAsideOn`). Archived goals promise nothing. */
export async function setAsideViews(database: Database, ws: WorkspaceContext, opts: SetAsideViewOptions = {}): Promise<Record<string, AccountSetAsideRow>> {
  const goals = await listGoals(database, ws);
  // Yearly bills saving up (0101) promise money on an account exactly as a goal does, worked out from the day.
  const fundClaims = new Map<string, FundClaim[]>();
  // A budget's (0140) the same way, from what it holds that day. Both are listed together on the account, soonest first;
  // one holding nothing yet (or nothing any more, just after it paid) is listed too, and promises nothing.
  for (const claim of await fundClaimsOn(database, ws, opts.date ?? isoDate(), opts.excludeTransactionId ?? null)) {
    fundClaims.set(claim.accountId, [...(fundClaims.get(claim.accountId) ?? []), claim]);
  }
  if (goals.length === 0 && fundClaims.size === 0) return {};
  const active = new Map(goals.map((goal) => [goal.id, goal]));
  // A shortage lands on the goals funded last: the compulsory ones (emergency, retirement) are funded first, whatever
  // rank an older goal list left them at (health-ratios' fundingOrder, ruling at the merge).
  const priority = new Map(fundingOrder(goals).map((goal, index) => [goal.id, index]));
  const promised = new Map<string, Map<string, number>>();
  const add = (accountId: string, goalId: string, minor: number) => {
    const byGoal = promised.get(accountId) ?? new Map<string, number>();
    byGoal.set(goalId, (byGoal.get(goalId) ?? 0) + minor);
    promised.set(accountId, byGoal);
  };
  for (const earmark of await listEarmarks(database, ws)) if (active.has(earmark.goalId)) add(earmark.accountId, earmark.goalId, earmark.amountMinor);

  const excluded = opts.excludeTransactionId ?? null;
  // Every answer, whatever its date: a promise is not dated, so a future-dated spend lowered it today and leaving that
  // spend out has to give it back today. Only the borrows that order the share-out stop at `date`.
  const allDraws = await listDraws(database, ws);
  const draws = opts.date ? allDraws.filter((draw) => draw.occurredOn <= opts.date!) : allDraws;
  for (const draw of allDraws) {
    if (draw.transactionId !== excluded || !active.has(draw.goalId)) continue;
    // What the excluded transaction did to promises, undone — the same arithmetic undoSetAsideTx performs.
    if (draw.intent === 'spend') add(draw.accountId, draw.goalId, draw.amountMinor);
    if (draw.intent === 'move') {
      // Only what is still on the destination comes back off it, and the source gets the same share (ruling I1).
      let giveBack = draw.amountMinor;
      if (draw.toAccountId && draw.toAmountMinor) {
        const taken = Math.min(draw.toAmountMinor, Math.max(0, promised.get(draw.toAccountId)?.get(draw.goalId) ?? 0));
        add(draw.toAccountId, draw.goalId, -taken);
        if (taken < draw.toAmountMinor) giveBack = movedAmount(draw.amountMinor, draw.toAmountMinor, taken);
      }
      add(draw.accountId, draw.goalId, giveBack);
    }
  }
  if (promised.size === 0 && fundClaims.size === 0) return {};

  const balances = await nativeBalances(database, ws, opts.date);
  if (excluded) {
    // Only what `nativeBalances` counted can be taken back off it: a transaction dated after `date` is not in the
    // balance, and subtracting it anyway would count it twice in the other direction.
    const conds: SQL[] = [eq(entries.workspaceId, ws.workspaceId), eq(entries.transactionId, excluded), eq(transactions.status, 'posted')];
    if (opts.date) conds.push(lte(transactions.occurredOn, opts.date));
    const lines = await database.db
      .select({ accountId: entries.accountId, amountMinor: entries.amountMinor })
      .from(entries)
      .innerJoin(transactions, eq(transactions.id, entries.transactionId))
      .where(and(...conds));
    for (const line of lines) balances[line.accountId] = (balances[line.accountId] ?? 0) - line.amountMinor;
  }

  const rows = await database.db
    .select({ id: accounts.id, name: accounts.name, currency: accounts.currency })
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ws.workspaceId), inArray(accounts.id, [...new Set([...promised.keys(), ...fundClaims.keys()])])));
  const views: Record<string, AccountSetAsideRow> = {};
  for (const account of rows) {
    const claims: SetAsideClaim[] = [...(promised.get(account.id) ?? [])].map(([goalId, minor]) => ({
      goalId,
      name: active.get(goalId)!.name,
      rank: priority.get(goalId)!,
      promisedMinor: Math.max(0, minor),
    }));
    const borrows: BorrowMark[] = draws
      .filter((draw) => draw.intent === 'borrow' && draw.accountId === account.id && draw.transactionId !== excluded)
      .map((draw) => ({ goalId: draw.goalId, amountMinor: draw.amountMinor, occurredOn: draw.occurredOn, createdAt: draw.createdAt }));
    views[account.id] = {
      accountId: account.id,
      name: account.name,
      currency: account.currency ?? ws.baseCurrency,
      ...setAsideOn(balances[account.id] ?? 0, claims, borrows, fundClaims.get(account.id) ?? []),
    };
  }
  return views;
}

/**
 * What `setAsideViews` gives each account as `setAsideMinor` on `date`, and nothing else: the earmarks of the goals not
 * archived, and what each sinking fund has saved. A promise is not dated and the total is never capped at the balance,
 * so neither balances, borrows nor the share-out are read. Only accounts with something set aside are in it. For a
 * joint account's net-worth summary, worked out on every send.
 */
export async function setAsideTotals(database: Database, ws: WorkspaceContext, date: string = isoDate()): Promise<Record<string, number>> {
  const totals: Record<string, number> = {};
  const add = (accountId: string, minor: number) => {
    if (minor > 0) totals[accountId] = (totals[accountId] ?? 0) + minor;
  };
  const earmarks = await database.db.values<[string, number]>(sql`
    SELECT e.account_id, e.amount_minor FROM goal_earmarks e
    JOIN goals g ON g.id = e.goal_id AND g.workspace_id = ${ws.workspaceId}
    JOIN accounts a ON a.id = e.account_id AND a.workspace_id = ${ws.workspaceId}
    WHERE e.workspace_id = ${ws.workspaceId} AND g.status <> 'archived'`);
  for (const [accountId, minor] of earmarks) add(accountId, Number(minor));
  for (const claim of await fundClaimsOn(database, ws, date)) add(claim.accountId, claim.promisedMinor);
  return totals;
}

export async function setAsideView(database: Database, ws: WorkspaceContext, accountId: string, opts: SetAsideViewOptions = {}): Promise<AccountSetAsideRow | null> {
  return (await setAsideViews(database, ws, opts))[accountId] ?? null;
}

/** The answer a transaction was saved with, for an edit form to open on. */
export async function setAsideChoiceOf(database: Database, ws: WorkspaceContext, transactionId: string): Promise<SetAsideChoice | null> {
  return (await setAsideTablesExist(database.db)) ? setAsideChoiceOfTx(database.db, ws, transactionId) : null;
}

import { goalShares, isoDate, monthPeriod, movedAmount, UNTAGGED, uuidv7 } from '@expanses/core';
import { and, eq, gte, inArray, isNotNull, isNull, lte, type SQL, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts, entries, transactions } from '../schema';
import { investmentTrades } from '../schema-assets';
import { goalContributions } from '../schema-budget';
import { goalDraws } from '../schema-goals';
import { monthStartFor } from './month-start';
import { setAsideTablesExist } from './set-aside-tx';
import { goalPartsByTradeTx } from './goal-parts';

/* Where money that reaches a goal can sit without being fresh saving when it moves on. Narrower than the
   ledger's spendable list on purpose: a buy paid from a broker's cash was already counted when the money
   was parked there, while a buy paid from a wallet or a current account is fresh money. */
const PARKED = ['savings', 'investment', 'fund'];

/** Records a change to a set-aside, dated today (the local day). Nothing is written when the amount did not move. */
export async function recordContributionTx(tx: Db, ws: WorkspaceContext, goalId: string, accountId: string, deltaMinor: number, id?: string): Promise<void> {
  if (deltaMinor === 0) return;
  const now = new Date();
  // `id`: one the app makes by itself, the same on every linked device that makes it (a moved budget fund's, 0148).
  await tx.insert(goalContributions).values({
    id: id ?? uuidv7(),
    workspaceId: ws.workspaceId,
    goalId,
    accountId,
    deltaMinor,
    // The phone's own day, as every date the owner sees: just after midnight on the 1st is the new month, not UTC's.
    occurredOn: isoDate(now),
    source: 'earmark',
    createdAt: now.toISOString(),
  }).onConflictDoNothing();
}

export interface ContributionEvent {
  goalId: string;
  kind: 'earmark' | 'transfer' | 'buy';
  occurredOn: string;
  /** Exactly the figure the monthly total adds for this event. */
  amountMinor: number;
  accountId: string | null;
  /** The local record behind the event (contribution, transaction, draw or trade id): the same on every read, so a synced line can be told apart. */
  sourceId: string;
}

/** Every dated event that reached a goal: a set-aside change, a tagged transfer's arrival, a tagged buy from everyday money. */
export async function goalContributionEvents(database: Database, ws: WorkspaceContext, range: { from?: string; to?: string } = {}): Promise<ContributionEvent[]> {
  const within = (column: typeof goalContributions.occurredOn | typeof transactions.occurredOn | typeof investmentTrades.occurredOn | typeof goalDraws.occurredOn): SQL[] => [
    ...(range.from ? [gte(column, range.from)] : []),
    ...(range.to ? [lte(column, range.to)] : []),
  ];
  const events: ContributionEvent[] = [];

  const changes = await database.db
    .select({ id: goalContributions.id, goalId: goalContributions.goalId, accountId: goalContributions.accountId, deltaMinor: goalContributions.deltaMinor, occurredOn: goalContributions.occurredOn })
    .from(goalContributions)
    .where(and(eq(goalContributions.workspaceId, ws.workspaceId), ...within(goalContributions.occurredOn)));
  for (const row of changes) events.push({ goalId: row.goalId, kind: 'earmark', occurredOn: row.occurredOn, amountMinor: row.deltaMinor, accountId: row.accountId, sourceId: row.id });

  // A tagged transfer is the only thing that writes a goal onto a transaction. What arrived is the line on one of your
  // own accounts: a cross-currency transfer also credits the exchange account, which is the same money counted again,
  // and a fee beside the move is spending under a category — never money that reached the goal.
  const arrivals = await database.db
    .select({ transactionId: transactions.id, goalId: transactions.goalId, accountId: entries.accountId, occurredOn: transactions.occurredOn, amountBaseMinor: entries.amountBaseMinor })
    .from(entries)
    .innerJoin(transactions, eq(entries.transactionId, transactions.id))
    .innerJoin(accounts, eq(entries.accountId, accounts.id))
    .where(
      and(
        eq(entries.workspaceId, ws.workspaceId),
        eq(transactions.status, 'posted'),
        ...within(transactions.occurredOn),
        sql`${transactions.goalId} is not null`,
        sql`${entries.amountBaseMinor} > 0`,
        isNull(accounts.systemKey),
        inArray(accounts.kind, ['asset', 'liability']),
      ),
    );
  for (const row of arrivals) if (row.goalId) events.push({ goalId: row.goalId, kind: 'transfer', occurredOn: row.occurredOn, amountMinor: row.amountBaseMinor, accountId: row.accountId, sourceId: row.transactionId });

  // The goal's own promise a tagged transfer moved off its source (a move with no destination) is not fresh money: it is
  // taken back in base, as the arrival is counted, so moving money already set aside nets to nought whatever currency
  // it left in. The share of the source line's base figure, floored in BigInt, never a cent figure beside a rupiah one.
  if (await setAsideTablesExist(database.db)) {
    const moves = await database.db
      .select({ id: goalDraws.id, goalId: goalDraws.goalId, accountId: goalDraws.accountId, transactionId: goalDraws.transactionId, amountMinor: goalDraws.amountMinor, occurredOn: goalDraws.occurredOn })
      .from(goalDraws)
      .innerJoin(transactions, eq(goalDraws.transactionId, transactions.id))
      // Only a tagged transfer's: a buy's lowering is the same shape but its transaction carries no goal, and the buy is
      // counted as a buy below (ruling I3).
      .where(
        and(
          eq(goalDraws.workspaceId, ws.workspaceId),
          eq(goalDraws.intent, 'move'),
          isNull(goalDraws.toAccountId),
          eq(transactions.status, 'posted'),
          isNotNull(transactions.goalId),
          ...within(goalDraws.occurredOn),
        ),
      );
    const lines = moves.length
      ? await database.db
          .select({ transactionId: entries.transactionId, accountId: entries.accountId, amountMinor: entries.amountMinor, amountBaseMinor: entries.amountBaseMinor })
          .from(entries)
          .where(and(eq(entries.workspaceId, ws.workspaceId), inArray(entries.transactionId, [...new Set(moves.map((move) => move.transactionId))])))
      : [];
    for (const move of moves) {
      const source = lines.filter((line) => line.transactionId === move.transactionId && line.accountId === move.accountId);
      const left = -source.reduce((total, line) => total + line.amountMinor, 0);
      const leftBase = -source.reduce((total, line) => total + line.amountBaseMinor, 0);
      const base = movedAmount(move.amountMinor, left, leftBase);
      if (base > 0) events.push({ goalId: move.goalId, kind: 'transfer', occurredOn: move.occurredOn, amountMinor: -base, accountId: move.accountId, sourceId: move.id });
    }
  }

  const parked = new Set(
    (await database.db.select({ id: accounts.id, subtype: accounts.subtype }).from(accounts).where(eq(accounts.workspaceId, ws.workspaceId)))
      .filter((account) => PARKED.includes(account.subtype))
      .map((account) => account.id),
  );
  const buys = await database.db
    .select({
      id: investmentTrades.id,
      accountId: investmentTrades.accountId,
      goalId: investmentTrades.goalId,
      cashAccountId: investmentTrades.cashAccountId,
      occurredOn: investmentTrades.occurredOn,
      createdAt: investmentTrades.createdAt,
      unitsMicro: investmentTrades.unitsMicro,
      grossMinor: investmentTrades.grossMinor,
      feeMinor: investmentTrades.feeMinor,
      taxMinor: investmentTrades.taxMinor,
    })
    .from(investmentTrades)
    .where(and(eq(investmentTrades.workspaceId, ws.workspaceId), eq(investmentTrades.kind, 'buy'), eq(investmentTrades.status, 'active'), ...within(investmentTrades.occurredOn)));
  // A buy split between goals (0083) reaches each of them by its part's share of what it cost.
  const parts = await goalPartsByTradeTx(database.db, ws);
  for (const buy of buys) {
    if (buy.cashAccountId === null || parked.has(buy.cashAccountId)) continue;
    const split = parts.get(buy.id);
    if (!buy.goalId && !split) continue;
    const cost = buy.grossMinor + buy.feeMinor + buy.taxMinor;
    for (const [goalId, share] of goalShares({ ...buy, kind: 'buy', goalParts: split ?? null }, cost)) {
      if (goalId === UNTAGGED || share <= 0) continue;
      events.push({ goalId, kind: 'buy', occurredOn: buy.occurredOn, amountMinor: share, accountId: buy.cashAccountId, sourceId: buy.id });
    }
  }
  return events;
}

/**
 * What actually reached each goal in a month, by goal id.
 *
 * Three things count, once each: a change to a set-aside, which only this table remembers; a tagged
 * transfer, which is a dated transaction carrying the goal; and a tagged buy paid from everyday
 * money. A buy paid from a savings pot or from broker cash is not counted, because parking the money
 * there was the saving — the same rule the put-away figure follows.
 */
export async function goalContributionsFor(database: Database, ws: WorkspaceContext, month: string): Promise<Record<string, number>> {
  // The workspace's month, as the budget sheet it is part of reads it ("Month starts on", 0118).
  const { from, to } = monthPeriod(month, await monthStartFor(database, ws));
  const total: Record<string, number> = {};
  for (const event of await goalContributionEvents(database, ws, { from, to })) total[event.goalId] = (total[event.goalId] ?? 0) + event.amountMinor;
  return total;
}

import { and, eq, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { draftTransactions } from '../schema-drafts';
import { captureSpreadingTx } from '../sync/capture';
import { recordActivityTx } from './activity-log';
import { AssetError } from './assets';
import { RAW_RETENTION_DAYS } from './drafts';
import { countModeColumnExists, planCategoryColumnExists } from './installments';
import { ledgerSourceOf } from './ledger';
import { rederiveCardCycles } from './point-ledger';
import { type RecordTradeInput, type TradeFrom, type TradeResult, writeTradeTx } from './trades';

/*
 * Buy in Review (owner, 28 Nov 2026): a card or bank charge that was a bond, a stock or a fund bought — "TOKOPEDIA
 * 12.000.000" — is recorded as the buy itself, once. Never an expense beside it: a captured draft becomes the trade, and
 * an expense already recorded from it is replaced by the trade. The capture's ref, and the draft pointing at what it
 * became, move to the trade, so the same message is never offered again.
 */

/** The charge a buy is recorded from: a captured draft still to review, or an expense already recorded. */
export type ChargeRef = { draftId: string } | { transactionId: string };

function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

function assertBuy(input: RecordTradeInput): void {
  if (input.kind !== 'buy') throw new AssetError('A charge is recorded as a buy');
  if (!input.cashAccountId) throw new AssetError('Choose the payment method the charge was on');
}

async function pendingExpenseDraftTx(tx: Db, ws: WorkspaceContext, draftId: string) {
  const [draft] = await tx
    .select()
    .from(draftTransactions)
    .where(and(eq(draftTransactions.workspaceId, ws.workspaceId), eq(draftTransactions.id, draftId)));
  if (!draft) throw new AssetError('That draft is not in this workspace');
  if (draft.status !== 'pending') throw new AssetError('That draft has already been dealt with');
  if (draft.kind !== 'expense') throw new AssetError('Only money out is recorded as a buy');
  return draft;
}

/** The draft, and the sightings folded into it, confirmed to the buy's transaction — as a confirm deals with them. */
async function confirmToTx(tx: Db, draftId: string, transactionId: string | null): Promise<void> {
  const now = new Date().toISOString();
  const purgeAfter = addDays(now.slice(0, 10), RAW_RETENTION_DAYS);
  await tx
    .update(draftTransactions)
    .set({ status: 'confirmed', transactionId, resolvedAt: now, rawPurgeAfter: purgeAfter })
    .where(eq(draftTransactions.id, draftId));
  await tx
    .update(draftTransactions)
    .set({ status: 'confirmed', resolvedAt: now, rawPurgeAfter: purgeAfter })
    .where(and(eq(draftTransactions.mergedInto, draftId), eq(draftTransactions.status, 'pending')));
}

/** An expense that may become a buy: posted here, spending, not a trade already. Its plans, with their cards. */
async function expenseForBuyTx(tx: Db, ws: WorkspaceContext, transactionId: string, cashAccountId: string): Promise<{ plans: string[] }> {
  const [row] = await tx.values(sql`SELECT 1 FROM transactions WHERE id = ${transactionId} AND workspace_id = ${ws.workspaceId} AND status = 'posted'`);
  if (!row) throw new AssetError('That purchase was changed or removed');
  const [trade] = await tx.values(sql`SELECT 1 FROM investment_trades WHERE transaction_id = ${transactionId} AND status = 'active' LIMIT 1`);
  if (trade) throw new AssetError('This is a trade already: change it on its holding');
  const [spent] = await tx.values(sql`
    SELECT 1 FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.transaction_id = ${transactionId} AND a.kind = 'expense' LIMIT 1`);
  if (!spent) throw new AssetError('Only a purchase is recorded as a buy');
  const plans = await tx.values<[string, string]>(sql`
    SELECT id, card_account_id FROM card_installments WHERE workspace_id = ${ws.workspaceId} AND transaction_id = ${transactionId}`);
  if (plans.some(([, card]) => card !== cashAccountId)) throw new AssetError('Its instalments are on its card: keep that card as the payment method');
  return { plans: plans.map(([id]) => id) };
}

/** One buy, one plan: a plan the expense had now pays back the card — At purchase, no category of its own. */
async function plansToBuyTx(tx: Db, ws: WorkspaceContext, buyTransactionId: string): Promise<void> {
  if (await countModeColumnExists(tx)) await tx.run(sql`UPDATE card_installments SET count_mode = 'at_purchase' WHERE transaction_id = ${buyTransactionId} AND workspace_id = ${ws.workspaceId}`);
  if (await planCategoryColumnExists(tx)) await tx.run(sql`UPDATE card_installments SET category_account_id = NULL WHERE transaction_id = ${buyTransactionId} AND workspace_id = ${ws.workspaceId}`);
  // A shared purchase it spread goes out again, counting nothing each month.
  await captureSpreadingTx(tx, buyTransactionId);
}

/**
 * A buy written for a charge, inside the caller's database transaction: every refusal is asked first, before anything
 * is written; `from` says how the buy's transaction is written (a draft's ref carried, an expense replaced through
 * `replaceTransactionTx`, so its ref, card postings, settlements, part payments, points, pictures, bills, event and plan
 * all follow); `finish` confirms the draft, or moves the capture and the plan, once the buy is written.
 */
export interface ChargeBuy {
  from: TradeFrom;
  finish: (buyTransactionId: string | null) => Promise<void>;
  /** The expense replaced, for the card cycles read again after the transaction. */
  replaces: string | null;
}

export async function prepareChargeBuyTx(tx: Db, ws: WorkspaceContext, charge: ChargeRef, cashAccountId: string): Promise<ChargeBuy> {
  if ('draftId' in charge) {
    const draft = await pendingExpenseDraftTx(tx, ws, charge.draftId);
    return {
      from: { externalRef: draft.externalRef, source: ledgerSourceOf(draft.source) },
      finish: (buyTransactionId) => confirmToTx(tx, charge.draftId, buyTransactionId),
      replaces: null,
    };
  }
  const expenseId = charge.transactionId;
  const { plans } = await expenseForBuyTx(tx, ws, expenseId, cashAccountId);
  return {
    from: { replacesTransactionId: expenseId },
    finish: async (replacement) => {
      if (!replacement) return;
      if (plans.length > 0) await plansToBuyTx(tx, ws, replacement);
      // The capture it was recorded from now points at the buy.
      await tx.update(draftTransactions).set({ transactionId: replacement }).where(and(eq(draftTransactions.workspaceId, ws.workspaceId), eq(draftTransactions.transactionId, expenseId)));
      await recordActivityTx(tx, ws, 'edit', replacement, { replaces: expenseId });
    },
    replaces: expenseId,
  };
}

/** The charge's own day and accounts, read before it is replaced: the card cycles are worked out again after. */
export async function chargeFactsOf(database: Database, charge: ChargeRef): Promise<{ on: string | null; accountIds: string[] }> {
  if ('draftId' in charge) return { on: null, accountIds: [] };
  const [row] = await database.db.values<[string]>(sql`SELECT occurred_on FROM transactions WHERE id = ${charge.transactionId}`);
  const accountIds = (await database.db.values<[string]>(sql`SELECT DISTINCT account_id FROM entries WHERE transaction_id = ${charge.transactionId}`)).map(([id]) => id);
  return { on: row?.[0] ?? null, accountIds };
}

/** After a charge's buy: the card cycles of the replaced expense and of the buy, read again (as `replaceTransaction` does). */
export async function afterChargeBuy(database: Database, ws: WorkspaceContext, facts: { on: string | null; accountIds: string[] }, buy: { occurredOn: string; accountIds: string[] }): Promise<void> {
  await rederiveCardCycles(database, ws, [...facts.accountIds, ...buy.accountIds], [...(facts.on ? [facts.on] : []), buy.occurredOn]);
}

/**
 * Which of a new holding's buys a charge is (Add asset / Add a holding from Review's New investment): the first paid from
 * the account the charge was on. None is refused before anything is written — the charge would stay beside the buy.
 */
export function chargedBuyIndex(trades: readonly { cashAccountId: string | null }[], cashAccountId: string): number {
  const index = trades.findIndex((trade) => trade.cashAccountId === cashAccountId);
  if (index < 0) throw new AssetError('Paid with stays the account the charge was on');
  return index;
}

/** A pending captured draft recorded as a buy: the trade is written with the capture's ref, and the draft confirmed to it. */
export async function recordBuyFromDraft(database: Database, ws: WorkspaceContext, draftId: string, input: RecordTradeInput): Promise<TradeResult> {
  assertBuy(input);
  return database.transaction(async (tx) => {
    const charge = await prepareChargeBuyTx(tx, ws, { draftId }, input.cashAccountId!);
    const result = await writeTradeTx(tx, ws, input, null, null, [], charge.from);
    await charge.finish(result.transactionId);
    return result;
  });
}

/**
 * An expense already recorded turned into the buy: its transaction is replaced by the trade's, so everything about the
 * same money follows. An instalment plan on it stays one plan, now paying back the card: its card must stay the payment
 * method.
 */
export async function replaceExpenseWithBuy(database: Database, ws: WorkspaceContext, transactionId: string, input: RecordTradeInput): Promise<TradeResult> {
  assertBuy(input);
  const facts = await chargeFactsOf(database, { transactionId });
  const result = await database.transaction(async (tx) => {
    const charge = await prepareChargeBuyTx(tx, ws, { transactionId }, input.cashAccountId!);
    const written = await writeTradeTx(tx, ws, input, null, null, [], charge.from);
    await charge.finish(written.transactionId);
    return written;
  });
  await afterChargeBuy(database, ws, facts, { occurredOn: input.occurredOn, accountIds: [input.accountId, input.cashAccountId!] });
  return result;
}

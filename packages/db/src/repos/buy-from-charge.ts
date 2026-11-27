import { and, eq, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { transactions } from '../schema';
import { cardPostings } from '../schema-cards';
import { draftTransactions } from '../schema-drafts';
import { captureSpreadingTx } from '../sync/capture';
import { recordActivityTx } from './activity-log';
import { AssetError } from './assets';
import { RAW_RETENTION_DAYS } from './drafts';
import { countModeColumnExists, planCategoryColumnExists } from './installments';
import { ledgerSourceOf, voidTransactionTx } from './ledger';
import { rederiveCardCycles } from './point-ledger';
import { refreshPlanOwedTx } from './plan-owed';
import { extrasTablesExist, movePhotosTx } from './transaction-extras';
import { type RecordTradeInput, type TradeResult, writeTradeTx } from './trades';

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

/** A pending captured draft recorded as a buy: the trade is written with the capture's ref, and the draft confirmed to it. */
export async function recordBuyFromDraft(database: Database, ws: WorkspaceContext, draftId: string, input: RecordTradeInput): Promise<TradeResult> {
  assertBuy(input);
  return database.transaction(async (tx) => {
    const draft = await pendingExpenseDraftTx(tx, ws, draftId);
    const result = await writeTradeTx(tx, ws, input, null, null, [], { externalRef: draft.externalRef, source: ledgerSourceOf(draft.source) });
    await confirmToTx(tx, draftId, result.transactionId);
    return result;
  });
}

/**
 * An expense already recorded turned into the buy: its transaction is replaced by the trade's, so its ref, card postings,
 * pictures and the draft it came from follow. An instalment plan on it stays one plan, now paying back the card: its
 * card must stay the payment method.
 */
export async function replaceExpenseWithBuy(database: Database, ws: WorkspaceContext, transactionId: string, input: RecordTradeInput): Promise<TradeResult> {
  assertBuy(input);
  const [before] = await database.db
    .select({ occurredOn: transactions.occurredOn })
    .from(transactions)
    .where(and(eq(transactions.id, transactionId), eq(transactions.workspaceId, ws.workspaceId)));
  const oldAccounts = (await database.db.values<[string]>(sql`SELECT DISTINCT account_id FROM entries WHERE transaction_id = ${transactionId}`)).map(([id]) => id);
  const result = await database.transaction(async (tx) => {
    const { plans } = await expenseForBuyTx(tx, ws, transactionId, input.cashAccountId!);
    const written = await writeTradeTx(tx, ws, input, null, null, [], { replacesTransactionId: transactionId });
    const replacement = written.transactionId;
    if (replacement) {
      if (plans.length > 0) await plansToBuyTx(tx, ws, replacement);
      // The capture it was recorded from now points at the buy.
      await tx.update(draftTransactions).set({ transactionId: replacement }).where(and(eq(draftTransactions.workspaceId, ws.workspaceId), eq(draftTransactions.transactionId, transactionId)));
      await recordActivityTx(tx, ws, 'edit', replacement, { replaces: transactionId });
    }
    return written;
  });
  await rederiveCardCycles(database, ws, [...oldAccounts, input.accountId, input.cashAccountId!], [...(before ? [before.occurredOn] : []), input.occurredOn]);
  return result;
}

/**
 * The buy Add asset just recorded for a new holding, from Review's New investment: the charge it came from takes it as
 * its record. A draft is confirmed to it; an expense is taken off — voided, never deleted — its ref, card postings,
 * pictures, capture and plan following the buy. Refused, nothing changes: the charge is still there to deal with.
 */
export async function adoptBuyForCharge(database: Database, ws: WorkspaceContext, charge: ChargeRef, buyTransactionId: string): Promise<void> {
  const [buy] = await database.db.values<[string]>(sql`
    SELECT cash_account_id FROM investment_trades
    WHERE transaction_id = ${buyTransactionId} AND workspace_id = ${ws.workspaceId} AND status = 'active' AND kind = 'buy' AND cash_account_id IS NOT NULL`);
  if (!buy) throw new AssetError('That buy was changed or removed');
  const cashAccountId = buy[0];
  if ('draftId' in charge) {
    await database.transaction(async (tx) => {
      const draft = await pendingExpenseDraftTx(tx, ws, charge.draftId);
      if (draft.externalRef) await tx.run(sql`UPDATE transactions SET external_ref = ${draft.externalRef} WHERE id = ${buyTransactionId} AND external_ref IS NULL`);
      await confirmToTx(tx, charge.draftId, buyTransactionId);
    });
    return;
  }
  const expenseId = charge.transactionId;
  const oldAccounts = (await database.db.values<[string]>(sql`SELECT DISTINCT account_id FROM entries WHERE transaction_id = ${expenseId}`)).map(([id]) => id);
  const [on] = await database.db.values<[string]>(sql`SELECT occurred_on FROM transactions WHERE id = ${expenseId}`);
  await database.transaction(async (tx) => {
    const { plans } = await expenseForBuyTx(tx, ws, expenseId, cashAccountId);
    const [ref] = await tx.values<[string | null]>(sql`SELECT external_ref FROM transactions WHERE id = ${expenseId}`);
    await voidTransactionTx(tx, ws, expenseId);
    if (ref?.[0]) await tx.run(sql`UPDATE transactions SET external_ref = ${ref[0]} WHERE id = ${buyTransactionId} AND external_ref IS NULL`);
    await tx.update(cardPostings).set({ transactionId: buyTransactionId }).where(and(eq(cardPostings.transactionId, expenseId), eq(cardPostings.workspaceId, ws.workspaceId)));
    if (await extrasTablesExist(tx)) await movePhotosTx(tx, ws, expenseId, buyTransactionId);
    await tx.update(draftTransactions).set({ transactionId: buyTransactionId }).where(and(eq(draftTransactions.workspaceId, ws.workspaceId), eq(draftTransactions.transactionId, expenseId)));
    if (plans.length > 0) {
      await tx.run(sql`UPDATE card_installments SET transaction_id = ${buyTransactionId} WHERE transaction_id = ${expenseId} AND workspace_id = ${ws.workspaceId}`);
      await plansToBuyTx(tx, ws, buyTransactionId);
      for (const planId of plans) await refreshPlanOwedTx(tx, ws, planId);
    }
    await recordActivityTx(tx, ws, 'edit', buyTransactionId, { replaces: expenseId });
  });
  await rederiveCardCycles(database, ws, [...oldAccounts, cashAccountId], on ? [on[0]] : []);
}

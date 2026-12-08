import {
  assetValueAt,
  holdingPositionAfter,
  byMoneyInputs,
  goalUnitsOf,
  type GoalPart,
  goalShares,
  splitFits,
  unitsByGoal,
  UNTAGGED,
  moneyPositionAfter,
  moneySellBasis,
  moneySells,
  moneyWalkFits,
  goalMoneyOf,
  GoalError,
  inflowTo,
  outflowFrom,
  type Position,
  positionAfter,
  sellBasisMinor,
  type TradeAccounts,
  type TradeInput,
  type TradeKind,
  type TradeRecord,
  tradeDescription,
  tradePostings,
  uuidv7,
} from '@expanses/core';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { inBook, type WorkspaceContext } from '../context';
import type { Database, Db, Tx } from '../database';
import { personalFallbackTx, putAwayTablesExist } from '../sync/put-away';
import { accounts, entries, transactions } from '../schema';
import { investmentTrades } from '../schema-assets';
import { goalDraws, goals } from '../schema-goals';
import { AssetError, assertAccountInWorkspace } from './assets';
import { adjustSetAsideTx, carryable, lowerSetAsideTx, type SetAsideChoice, setAsideChoiceOfTx, setAsideTablesExist, stillPromisedTx, withSavedStage } from './set-aside-tx';
import { categoryIdsByKeyTx } from './categories';
import { systemAccountId } from './accounts';
import { pastSidesTx, postTransactionTx, replaceTransactionTx, type TransactionSource, voidTransactionTx } from './ledger';
import { byMoneyHistoryTx, isByMoneyTx, setTradeBasisTx, tradeBasesTx } from './by-money';
import { goalPartsByTradeTx, markTradeGoalsDirtyTx, writeGoalPartsTx } from './goal-parts';

export interface TradeRow extends TradeRecord {
  workspaceId: string;
  transactionId: string | null;
  cashAccountId: string | null;
  templateId: string | null;
  status: 'active' | 'replaced' | 'deleted';
  replacesTradeId: string | null;
  /** One side of a switch (`recordSwitch`): the other side's trade and the fund it is in. Present only on a switch. */
  switchedWith?: { tradeId: string; accountId: string };
  /** The workspace the trade was recorded in (0145); absent on a database before it, null read as Personal. */
  bookId?: string | null;
}

export interface RecordTradeInput {
  accountId: string;
  kind: TradeKind;
  occurredOn: string;
  unitsMicro: number;
  grossMinor: number;
  feeMinor: number;
  taxMinor: number;
  /** Null pays from Opening Balances: a holding owned before the app. */
  cashAccountId: string | null;
  /** Goal this buy funds, or the goal a sell takes its units from. */
  goalId?: string | null;
  /**
   * The trade split between goals instead (0083): each goal's units, or — a fund tracked by money — its amount of the
   * gross. Given, it wins over `goalId`; one part that takes the whole trade is saved as that one goal.
   */
  goalParts?: readonly GoalPart[] | null;
  /** Category of the purchase when a credit card pays for it, so the points engine sees card spend. */
  spendCategoryId?: string | null;
  /** Merchant category code of that card purchase: gold and jewellery shops are 5944. */
  mcc?: string | null;
  /**
   * Which of the paying credit card account's cards made a buy, as a purchase names one (owner, 1 Dec 2026). Left out on
   * an account with one card in use, which names it by itself; left out on an edit, the buy keeps the card it had.
   * Never on a sell, which cannot be paid onto a card.
   */
  cardId?: string | null;
  /** Money that left the cash account, when it is in another currency. */
  cashMinor?: number;
  templateId?: string | null;
  ratesToBase?: Record<string, number>;
  /** Leaves the chart, the budgets and the category totals; balances, statements, points and net worth keep it. */
  excludedFromReport?: boolean;
  /** Photo rows written before the trade had a transaction — the contract note for this purchase. */
  photoIds?: string[];
  /** Which goal the money came out of, when it took more than was free (spec §4.4). */
  setAside?: SetAsideChoice | null;
  /**
   * The workspace the trade is recorded in (0145, the Buy form's Workspace row): its put-away counts in that workspace's
   * charts alone. Left out: an edit keeps the trade's own, a new trade takes the open workspace, else Personal.
   */
  bookId?: string | null;
}

export interface RecalculatedSell {
  tradeId: string;
  oldBasisMinor: number;
  newBasisMinor: number;
}

export interface TradeResult {
  tradeId: string;
  transactionId: string | null;
  /** Later sells whose cost basis moved because of this change. */
  recalculatedSells: RecalculatedSell[];
}

type TradeDbRow = typeof investmentTrades.$inferSelect;

const toRow = (row: TradeDbRow): TradeRow => ({
  id: row.id,
  workspaceId: row.workspaceId,
  accountId: row.accountId,
  transactionId: row.transactionId,
  kind: row.kind,
  occurredOn: row.occurredOn,
  createdAt: row.createdAt,
  unitsMicro: row.unitsMicro,
  grossMinor: row.grossMinor,
  feeMinor: row.feeMinor,
  taxMinor: row.taxMinor,
  cashAccountId: row.cashAccountId,
  goalId: row.goalId,
  reinvestedMinor: row.reinvestedMinor,
  reinvestedIntoAccountId: row.reinvestedIntoAccountId,
  templateId: row.templateId,
  status: row.status,
  replacesTradeId: row.replacesTradeId,
});

/** A holding's (or every holding's) active trades, inside a transaction when given one. */
export async function activeTrades(tx: Db, ws: WorkspaceContext, accountId?: string): Promise<TradeRow[]> {
  const where = [eq(investmentTrades.workspaceId, ws.workspaceId), eq(investmentTrades.status, 'active')];
  if (accountId) where.push(eq(investmentTrades.accountId, accountId));
  const rows = await tx
    .select()
    .from(investmentTrades)
    .where(and(...where))
    .orderBy(asc(investmentTrades.occurredOn), asc(investmentTrades.createdAt));
  const bases = rows.length > 0 ? await tradeBasesTx(tx, ws) : new Map<string, number>();
  const parts = rows.length > 0 ? await goalPartsByTradeTx(tx, ws) : new Map<string, GoalPart[]>();
  const switches = rows.length > 0 ? await switchLinksTx(tx, ws) : new Map<string, SwitchLink>();
  const books = rows.length > 0 && (await putAwayTablesExist(tx)) ? await tradeBooksTx(tx, ws) : null;
  return rows.map((row) => {
    let trade: TradeRow = bases.has(row.id) ? { ...toRow(row), basisMinor: bases.get(row.id)! } : toRow(row);
    if (books) trade = { ...trade, bookId: books.get(row.id) ?? null };
    if (parts.has(row.id)) trade = { ...trade, goalParts: parts.get(row.id)! };
    const link = switches.get(row.id);
    return link ? { ...trade, switchId: link.switchId, switchedWith: { tradeId: link.tradeId, accountId: link.accountId } } : trade;
  });
}

/** Every active trade's workspace (0145), by trade id. */
async function tradeBooksTx(tx: Db, ws: WorkspaceContext): Promise<Map<string, string | null>> {
  const rows = await tx.values<[string, string | null]>(sql`SELECT id, book_id FROM investment_trades WHERE workspace_id = ${ws.workspaceId} AND status = 'active'`);
  return new Map(rows);
}

/**
 * The workspace a trade being written is recorded in (0145): the one given (a workspace of this owner's), else the one
 * of the trade it replaces (while it exists), else the open one, else Personal unless it is shared (review I1). Null on
 * a database before 0145, or with nowhere of one's own to put it: read owner-wide then.
 */
export async function tradeBookForTx(tx: Db, ws: WorkspaceContext, given: string | null | undefined, replacesTradeId: string | null): Promise<string | null> {
  if (!(await putAwayTablesExist(tx))) return null;
  if (given) {
    const [found] = await tx.values<[string]>(sql`SELECT id FROM books WHERE id = ${given} AND workspace_id = ${ws.workspaceId}`);
    if (!found) throw new AssetError('That workspace is not here');
    return given;
  }
  if (replacesTradeId) {
    // The trade's own, while that workspace is still here (a deleted one's trades were moved on, review I3).
    const [kept] = await tx.values<[string]>(sql`
      SELECT t.book_id FROM investment_trades t JOIN books b ON b.id = t.book_id WHERE t.id = ${replacesTradeId}`);
    if (kept?.[0]) return kept[0];
  }
  // The open workspace, chosen in view on the form; else Personal — never a shared one by default (review I1).
  return ws.bookId ?? (await personalFallbackTx(tx, ws.workspaceId));
}

/** Says which workspace trades were recorded in (0145); nothing on a database before it. */
export async function setTradeBookTx(tx: Db, tradeIds: readonly string[], bookId: string | null): Promise<void> {
  if (tradeIds.length === 0 || !bookId || !(await putAwayTablesExist(tx))) return;
  await tx.run(sql`UPDATE investment_trades SET book_id = ${bookId} WHERE id IN ${tradeIds}`);
}

/** The other side of a switch, seen from one side: the switch (its shared transaction), the other trade and its fund. */
interface SwitchLink {
  switchId: string;
  tradeId: string;
  accountId: string;
}

/**
 * A switch between two funds tracked by money is two active trades — the sell out of one, the buy into the other —
 * posted as one ledger transaction: that shared transaction is what ties them, and no other trade shares one. Read for
 * the whole workspace, each side keyed by its own id.
 */
async function switchLinksTx(tx: Db, ws: WorkspaceContext): Promise<Map<string, SwitchLink>> {
  const rows = await tx.values<[string, string, string, string]>(sql`
    SELECT a.id, a.transaction_id, b.id, b.account_id
    FROM investment_trades a
    JOIN investment_trades b ON b.transaction_id = a.transaction_id AND b.id <> a.id AND b.workspace_id = a.workspace_id AND b.status = 'active'
    JOIN transactions t ON t.id = a.transaction_id AND t.status = 'posted'
    WHERE a.workspace_id = ${ws.workspaceId} AND a.status = 'active' AND a.transaction_id IS NOT NULL`);
  return new Map(rows.map(([id, switchId, tradeId, accountId]) => [id, { switchId, tradeId, accountId }]));
}

/** Both sides of the switch a trade is one side of, the side that left first; null when it is no switch. */
export async function switchPairTx(tx: Db, ws: WorkspaceContext, tradeId: string): Promise<{ out: TradeRow; into: TradeRow } | null> {
  const [row] = await tx
    .select({ transactionId: investmentTrades.transactionId })
    .from(investmentTrades)
    .where(and(eq(investmentTrades.id, tradeId), eq(investmentTrades.workspaceId, ws.workspaceId), eq(investmentTrades.status, 'active')));
  if (!row?.transactionId) return null;
  // A switch stands while its transaction does: one voided under it is no switch to change.
  const [posted] = await tx.select({ status: transactions.status }).from(transactions).where(eq(transactions.id, row.transactionId));
  if (posted?.status !== 'posted') return null;
  const sides = await tx
    .select()
    .from(investmentTrades)
    .where(and(eq(investmentTrades.transactionId, row.transactionId), eq(investmentTrades.workspaceId, ws.workspaceId), eq(investmentTrades.status, 'active')));
  const out = sides.find((side) => side.kind === 'sell');
  const into = sides.find((side) => side.kind === 'buy');
  if (sides.length !== 2 || !out || !into) return null;
  const bases = await tradeBasesTx(tx, ws);
  const withBasis = (side: TradeDbRow, other: TradeDbRow): TradeRow => ({
    ...toRow(side),
    basisMinor: bases.get(side.id) ?? null,
    switchId: row.transactionId,
    switchedWith: { tradeId: other.id, accountId: other.accountId },
  });
  return { out: withBasis(out, into), into: withBasis(into, out) };
}

/** The words a switch is refused with when the fund it went into has since sold the money it brought. */
export const SWITCH_SOLD_SINCE = 'Money from this switch was sold since. Delete those sells first.';

/**
 * Refuses, with `message`, when a fund a switch touched no longer adds up after the change: a sell saved with its cost
 * finds less put in before it than it took out, or a goal is left with less in than it sold. Run after the change is
 * written, inside its transaction, so a refusal takes the whole change back.
 */
export async function assertFundWalksTx(tx: Db, ws: WorkspaceContext, accountId: string, message: string): Promise<void> {
  const trades = await activeTrades(tx, ws, accountId);
  if (!moneyWalkFits(trades)) throw new AssetError(message);
  try {
    goalMoneyOf(trades);
  } catch (e) {
    if (e instanceof GoalError) throw new AssetError(message);
    throw e;
  }
}

/** Takes a switch back, both sides at once: its one transaction voided, and both trades marked replaced or deleted. */
export async function retireSwitchTx(tx: Db, ws: WorkspaceContext, pair: { out: TradeRow; into: TradeRow }, status: 'replaced' | 'deleted'): Promise<void> {
  if (pair.out.transactionId) await voidTransactionTx(tx, ws, pair.out.transactionId, {}, undefined, { fundSwitch: true });
  await tx.update(investmentTrades).set({ status }).where(inArray(investmentTrades.id, [pair.out.id, pair.into.id]));
}

/** The accounts a trade posts to: the holding, the cash side, and the income and tax categories. */
export async function tradeAccountsFor(tx: Db, ws: WorkspaceContext, accountId: string, cashAccountId: string | null): Promise<{ accounts: TradeAccounts; holdingName: string }> {
  const ids = cashAccountId ? [accountId, cashAccountId] : [accountId];
  const rows = await tx
    .select({ id: accounts.id, name: accounts.name, currency: accounts.currency, workspaceId: accounts.workspaceId })
    .from(accounts)
    .where(and(inArray(accounts.id, ids), eq(accounts.workspaceId, ws.workspaceId)));
  const holding = rows.find((row) => row.id === accountId);
  if (!holding) throw new AssetError('Asset not found in this workspace');
  const cash = cashAccountId ? rows.find((row) => row.id === cashAccountId) : undefined;
  if (cashAccountId && !cash) throw new AssetError('Cash account not found in this workspace');
  // Gains, investment income and the tax on them: the open workspace's copies, since the trade records there.
  const byKey = await categoryIdsByKeyTx(tx, ws);
  const need = (key: string) => {
    const id = byKey[key];
    if (!id) throw new AssetError(`The "${key}" category is missing. Reopen the app so default categories are restored.`);
    return id;
  };
  const holdingCurrency = holding.currency ?? ws.baseCurrency;
  return {
    holdingName: holding.name,
    accounts: {
      holdingAccountId: accountId,
      holdingCurrency,
      cashAccountId: cash?.id ?? (await systemAccountId(tx, ws, 'opening_balance')),
      cashCurrency: cash?.currency ?? holdingCurrency,
      realizedGainsCategoryId: need('income.realized_gains'),
      investmentIncomeCategoryId: need('income.investment'),
      finalTaxCategoryId: need('government_taxes.estimated_tax'),
      currencyExchangeAccountId: await systemAccountId(tx, ws, 'currency_exchange'),
    },
  };
}

const toInput = (input: RecordTradeInput): TradeInput => ({
  kind: input.kind,
  occurredOn: input.occurredOn,
  unitsMicro: input.unitsMicro,
  grossMinor: input.grossMinor,
  feeMinor: input.feeMinor,
  taxMinor: input.taxMinor,
  cashMinor: input.cashMinor,
});

const positionAt = (trades: TradeRecord[], onDate: string, exclude?: string): Position =>
  positionAfter(trades.filter((trade) => trade.id !== exclude), onDate);

/** What the ledger currently says a sell gave up, read back from its holding line. */
async function postedBasis(tx: Db, transactionId: string, holdingAccountId: string): Promise<number> {
  const rows = await tx
    .select({ amountMinor: entries.amountMinor })
    .from(entries)
    .where(and(eq(entries.transactionId, transactionId), eq(entries.accountId, holdingAccountId)));
  return -rows.reduce((total, row) => total + row.amountMinor, 0);
}

/** What a posted trade moved through its cash account, when that is in another currency, and the rates it posted at. */
export interface PostedTradeMoney {
  cashMinor?: number;
  ratesToBase: Record<string, number>;
  /** A buy paid by credit card: the purchase category on the card's line and the transaction's MCC, so an edit keeps them. */
  spendCategoryId?: string | null;
  mcc?: string | null;
  /** …and which of the account's cards it was made on. */
  cardId?: string | null;
}

/**
 * What a posted trade moved through a cash account in another currency, and the rates it posted at — read back from
 * its own lines before it is voided, so a sell reworked by an edit keeps its own day. The trade row has no column for
 * either, and none is added: the ledger already holds both. A buy's figure is what left the account; anything else's,
 * what reached it.
 */
async function postedMoneyTx(tx: Db, transactionId: string, accounts: TradeAccounts, kind: TradeKind): Promise<PostedTradeMoney> {
  const lines = await tx
    .select({ accountId: entries.accountId, amountMinor: entries.amountMinor, currency: entries.currency, fxRateToBase: entries.fxRateToBase })
    .from(entries)
    .where(eq(entries.transactionId, transactionId));
  const ratesToBase = Object.fromEntries(lines.map((line) => [line.currency, line.fxRateToBase]));
  if (accounts.cashCurrency === accounts.holdingCurrency) return { ratesToBase };
  // The cash line's signed lines summed, then clamped: what left for a buy (`outflowFrom`); otherwise what reached it —
  // or, for a sell whose fees passed its proceeds, the shortfall that left it (one of the two is always zero). Nothing
  // moved (the fees ate the proceeds exactly) is no charged figure at all.
  const moved = kind === 'buy' ? outflowFrom(lines, accounts.cashAccountId) : inflowTo(lines, accounts.cashAccountId) + outflowFrom(lines, accounts.cashAccountId);
  return { cashMinor: moved === 0 ? undefined : moved, ratesToBase };
}

/**
 * The same read for an edit: a holding's page opens a trade that crossed a currency with "Charged in" filled from what its
 * own transaction posted, never empty. Reads only; the trade must be an active one of this workspace.
 */
export async function postedTradeMoney(database: Database, ws: WorkspaceContext, tradeId: string): Promise<PostedTradeMoney> {
  const [row] = await database.db
    .select()
    .from(investmentTrades)
    .where(and(eq(investmentTrades.id, tradeId), eq(investmentTrades.workspaceId, ws.workspaceId), eq(investmentTrades.status, 'active')));
  if (!row) throw new AssetError('Trade not found in this workspace');
  if (!row.transactionId) return { ratesToBase: {} };
  const { accounts: tradeAccounts } = await tradeAccountsFor(database.db, ws, row.accountId, row.cashAccountId);
  const money = await postedMoneyTx(database.db, row.transactionId, tradeAccounts, row.kind);
  if (row.kind !== 'buy' || !row.cashAccountId) return money;
  const [card] = await database.db
    .select({ spendCategoryId: entries.spendCategoryId, mcc: transactions.mcc, cardId: transactions.cardId })
    .from(entries)
    .innerJoin(transactions, eq(transactions.id, entries.transactionId))
    .where(and(eq(entries.transactionId, row.transactionId), eq(entries.accountId, row.cashAccountId)));
  return card ? { ...money, spendCategoryId: card.spendCategoryId ?? null, mcc: card.mcc ?? null, cardId: card.cardId ?? null } : money;
}

/**
 * Reposts sells on or after `fromDate` whose average cost moved. The ledger stays immutable:
 * each changed sell is voided and posted again in the same database transaction.
 */
export async function recalculateSells(
  tx: Db,
  ws: WorkspaceContext,
  accountId: string,
  fromDate: string,
  ratesToBase: Record<string, number> | undefined,
): Promise<RecalculatedSell[]> {
  const byMoney = await isByMoneyTx(tx, ws, accountId);
  const trades = await activeTrades(tx, ws, accountId);
  /* A holding tracked by money keeps each sell's cost as it was saved: nothing earlier rewrites a profit booked. A sell
     from its units days was saved with none, and still follows the average cost of the units it sold. */
  const later = trades.filter(
    (trade) => trade.kind === 'sell' && trade.occurredOn >= fromDate && trade.transactionId && (!byMoney || trade.basisMinor == null),
  );
  if (later.length === 0) return [];
  const moneyBases = byMoney ? moneySells(trades) : null;
  const { accounts: tradeAccounts, holdingName } = await tradeAccountsFor(tx, ws, accountId, later[0]!.cashAccountId);
  const changed: RecalculatedSell[] = [];
  for (const sell of later) {
    const position = moneyBases ? moneyPositionAfter(trades.filter((trade) => trade.id !== sell.id), sell.occurredOn) : positionAt(trades, sell.occurredOn, sell.id);
    const newBasisMinor = moneyBases ? (moneyBases.get(sell.id)?.basisMinor ?? 0) : sellBasisMinor(position, sell.unitsMicro);
    const oldBasisMinor = await postedBasis(tx, sell.transactionId!, accountId);
    if (oldBasisMinor === newBasisMinor) continue;
    const withCash = sell.cashAccountId === later[0]!.cashAccountId ? tradeAccounts : (await tradeAccountsFor(tx, ws, accountId, sell.cashAccountId)).accounts;
    const posted = await postedMoneyTx(tx, sell.transactionId!, withCash, sell.kind);
    const plain = toInput({ ...sell, cashAccountId: sell.cashAccountId, cashMinor: posted.cashMinor });
    const input: TradeInput = moneyBases ? { ...plain, byMoney: { basisMinor: newBasisMinor } } : plain;
    const lines = tradePostings(input, position, withCash);
    await voidTransactionTx(tx, ws, sell.transactionId!);
    const replacement = await postTransactionTx(tx, ws, {
      occurredOn: sell.occurredOn,
      description: tradeDescription(input, holdingName),
      lines,
      // The sell's own day. The edited trade's rates are only a fallback for a currency the sell never posted.
      ratesToBase: { ...ratesToBase, ...posted.ratesToBase },
      replacesTransactionId: sell.transactionId,
    });
    await tx.update(investmentTrades).set({ transactionId: replacement }).where(eq(investmentTrades.id, sell.id));
    changed.push({ tradeId: sell.id, oldBasisMinor, newBasisMinor });
  }
  return changed;
}

/** Where a trade's ledger transaction comes from, when it is not written afresh: see `writeTradeTx`. */
export interface TradeFrom {
  /** A captured draft's ref and channel, carried onto the trade's transaction. */
  externalRef?: string | null;
  source?: TransactionSource;
  /** An expense the buy takes the place of: replaced, never posted beside it. */
  replacesTransactionId?: string;
}

/**
 * The card a buy names: one of the paying account's cards in use, or nothing said (undefined), which leaves an account
 * with one card to name it by itself. A card on another account, or a card named for a buy not paid by a card, is refused.
 */
async function tradeCardTx(tx: Db, ws: WorkspaceContext, input: RecordTradeInput): Promise<string | null | undefined> {
  if (input.cardId == null) return input.cardId;
  const rows = input.cashAccountId
    ? await tx.values(sql`SELECT 1 FROM cards WHERE id = ${input.cardId} AND workspace_id = ${ws.workspaceId} AND account_id = ${input.cashAccountId} AND archived_at IS NULL`)
    : [];
  if (rows.length === 0) throw new AssetError('That card is not on the account that paid');
  return input.cardId;
}

/** Writes a trade and its ledger transaction inside an open database transaction. */
/**
 * `saved` is an edit's original answer (replaceTrade): kept when `input.setAside` is undefined and it still pays from the
 * same account, as replaceTransaction carries one; and its stage kept when the same spend is given again.
 */
export async function writeTradeTx(
  tx: Db,
  ws: WorkspaceContext,
  input: RecordTradeInput,
  replacesTradeId: string | null,
  saved: SetAsideChoice | null = null,
  savedLowerings: readonly SavedLowering[] = [],
  from: TradeFrom = {},
): Promise<TradeResult> {
  await assertAccountInWorkspace(tx, ws, input.accountId, 'Asset');
  if (input.cashAccountId) await assertAccountInWorkspace(tx, ws, input.cashAccountId, 'Cash account');
  // Recorded in its own workspace (0145): its gains, income and tax lines are that workspace's categories, so a sale's
  // gain is filed where the sale was recorded, and its put-away counts there alone.
  const bookId = await tradeBookForTx(tx, ws, input.bookId, replacesTradeId);
  if (bookId && bookId !== ws.bookId) ws = inBook(ws, bookId);
  const { accounts: tradeAccounts, holdingName } = await tradeAccountsFor(tx, ws, input.accountId, input.cashAccountId);
  const trades = await activeTrades(tx, ws, input.accountId);
  const byMoney = await isByMoneyTx(tx, ws, input.accountId);
  const split = await splitOfTx(tx, ws, input, byMoney);
  input = { ...input, goalId: split.goalId, goalParts: split.parts.length > 0 ? split.parts : null };
  const position = byMoney ? moneyPositionAfter(trades, input.occurredOn) : positionAt(trades, input.occurredOn);
  /* Tracked by money: a sell takes out the same share of the money still in as it takes of the value just before it —
     the last typed value moved by every buy and sell up to that day — and keeps that cost from then on. */
  let basisMinor: number | null = null;
  if (byMoney && input.kind === 'sell') {
    const history = await byMoneyHistoryTx(tx, ws, input.accountId);
    const before = assetValueAt(
      { accountId: input.accountId, mode: 'amount', currency: tradeAccounts.holdingCurrency, ledgerBalanceMinor: 0, ...byMoneyInputs(trades, history.prices, history.valuations, input.occurredOn) },
      input.occurredOn,
    );
    basisMinor = moneySellBasis(position.costMinor, before.valueMinor, input.grossMinor);
  }
  if (input.kind === 'sell') {
    if (!byMoney) await checkGoalUnits(tx, ws, trades, input);
    else await checkGoalMoney(tx, ws, trades, { ...input, basisMinor });
    if (input.cashAccountId) {
      const [cash] = await tx
        .select({ subtype: accounts.subtype })
        .from(accounts)
        .where(and(eq(accounts.id, input.cashAccountId), eq(accounts.workspaceId, ws.workspaceId)));
      if (cash?.subtype === 'credit_card') throw new AssetError('Choose a bank or cash account for the proceeds');
    }
  }
  const cardId = input.kind === 'buy' ? await tradeCardTx(tx, ws, input) : undefined;
  const tradeInput: TradeInput = byMoney ? { ...toInput(input), byMoney: basisMinor === null ? {} : { basisMinor } } : toInput(input);
  const lines = tradePostings(tradeInput, position, tradeAccounts).map((line) =>
    // The card line carries the purchase category, so points are computed without it being spending.
    input.kind === 'buy' && input.spendCategoryId && input.cashAccountId && line.accountId === input.cashAccountId
      ? { ...line, spendCategoryId: input.spendCategoryId }
      : line,
  );
  const posting = {
    occurredOn: input.occurredOn,
    description: tradeDescription(tradeInput, holdingName),
    lines,
    ratesToBase: input.ratesToBase,
    mcc: input.mcc ?? null,
    ...(cardId !== undefined ? { cardId } : {}),
    // A trade carries the two facts §4 scopes to "always", the same way every other way in does.
    excludedFromReport: input.excludedFromReport,
    photoIds: input.photoIds,
    setAside: withSavedStage(input.setAside !== undefined ? input.setAside : saved && carryable(saved, lines) ? saved : null, saved),
    /*
     * A coupon or a dividend paid into a money account (a bank, a wallet, cash) dated before that account's start day
     * leaves its balance as it is (owner, 8 Dec 2026): the opening balance already holds it. The start day rule moves
     * follow (`pastSidesTx`), posted as a past income's balancing pair; it still counts as income everywhere. Decided
     * again by every write, so an edit across the start day adds or takes away the pair, and a card never takes one.
     */
    ...(input.kind === 'income' && input.cashAccountId ? { pastPurchase: (await pastSidesTx(tx, ws, [input.cashAccountId], input.occurredOn)).length > 0 } : {}),
  };
  /*
   * A charge recorded as this buy (owner, 28 Nov 2026): a captured draft's posting keeps the capture's ref, so the same
   * message is never offered again; an expense turned into the buy is replaced by it, so everything about the same money
   * (its ref, card postings, pictures, its instalment plan) follows, as any edit carries it.
   */
  const transactionId = !lines.length
    ? null
    : from.replacesTransactionId
      ? await replaceTransactionTx(tx as Tx, ws, from.replacesTransactionId, posting)
      : await postTransactionTx(tx, ws, { ...posting, ...(from.externalRef ? { externalRef: from.externalRef } : {}), ...(from.source ? { source: from.source } : {}) });
  const id = uuidv7();
  await tx.insert(investmentTrades).values({
    id,
    workspaceId: ws.workspaceId,
    accountId: input.accountId,
    transactionId,
    kind: input.kind,
    occurredOn: input.occurredOn,
    unitsMicro: input.unitsMicro,
    grossMinor: input.grossMinor,
    feeMinor: input.feeMinor,
    taxMinor: input.taxMinor,
    cashAccountId: input.cashAccountId,
    goalId: input.goalId ?? null,
    templateId: input.templateId ?? null,
    status: 'active',
    replacesTradeId,
    createdAt: new Date().toISOString(),
  });
  await setTradeBookTx(tx, [id], bookId);
  if (basisMinor !== null) await setTradeBasisTx(tx, id, basisMinor);
  if (split.parts.length > 0) await writeGoalPartsTx(tx, id, split.parts);
  await markTradeGoalsDirtyTx(tx, id);
  /*
   * Money parked for a goal in the account that paid is now units: each goal of the buy is lowered by its share of
   * what left that account, in its currency — the whole of it for a buy with one goal, its part's share for a split.
   */
  if (input.kind === 'buy' && input.cashAccountId && (input.goalId || split.parts.length > 0)) {
    const outflow = outflowFrom(lines, input.cashAccountId);
    const shares = goalShares(recordOf(input, id), outflow).filter(([goalId, share]) => goalId !== UNTAGGED && share > 0);
    for (const [goalId, share] of shares) {
      if (transactionId && (await setAsideTablesExist(tx))) {
        // Recorded as a move with no destination, so a void gives it back through the sink every door uses (ruling I3). An
        // edit of the same buy keeps what it took and takes only what its share grew by, never more because the promise grew.
        const before = savedLowerings.find((lowering) => lowering.goalId === goalId && lowering.accountId === input.cashAccountId);
        const wanted = before ? Math.min(share, before.amountMinor + Math.max(0, share - before.outflowMinor)) : share;
        const taken = await lowerSetAsideTx(tx, ws, goalId, input.cashAccountId, wanted);
        if (taken > 0) {
          await tx.insert(goalDraws).values({
            id: uuidv7(),
            workspaceId: ws.workspaceId,
            transactionId,
            goalId,
            accountId: input.cashAccountId,
            intent: 'move',
            amountMinor: taken,
            toAccountId: null,
            toAmountMinor: null,
            stageId: null,
            wasWhole: 0,
            wholeSince: null,
            occurredOn: input.occurredOn,
            createdAt: new Date().toISOString(),
          });
        }
      } else {
        // A database stopped at 49 lowers it as it always did, with nothing to give it back.
        await adjustSetAsideTx(tx, ws, goalId, input.cashAccountId, -share);
      }
    }
  }
  const recalculatedSells = await recalculateSells(tx, ws, input.accountId, input.occurredOn, input.ratesToBase);
  return { tradeId: id, transactionId, recalculatedSells };
}

/** The trade as the goal walks read it, before it has a row of its own. */
function recordOf(input: RecordTradeInput, id: string, basisMinor: number | null = null): TradeRecord {
  return {
    id,
    accountId: input.accountId,
    kind: input.kind,
    occurredOn: input.occurredOn,
    createdAt: '\uffff',
    unitsMicro: input.unitsMicro,
    grossMinor: input.grossMinor,
    feeMinor: input.feeMinor,
    taxMinor: input.taxMinor,
    goalId: input.goalId ?? null,
    goalParts: input.goalParts ?? null,
    basisMinor,
  };
}

/**
 * The goals a trade is saved with: its one goal, or its parts. Parts that take nothing are dropped; parts that name a goal
 * outside the workspace, name one twice, or take more than the trade are refused; one part taking the whole trade is
 * that one goal.
 */
async function splitOfTx(tx: Db, ws: WorkspaceContext, input: RecordTradeInput, byMoney: boolean): Promise<{ goalId: string | null; parts: GoalPart[] }> {
  const parts = (input.goalParts ?? []).filter((part) => (byMoney ? part.moneyMinor : part.unitsMicro) > 0);
  if (parts.length === 0) return { goalId: input.goalId ?? null, parts: [] };
  if (input.kind !== 'buy' && input.kind !== 'sell') throw new AssetError('Only a buy or a sell is split between goals');
  if (!splitFits(input, parts, byMoney)) throw new AssetError('The goals take more than this trade; enter up to its own amount');
  const ids = [...new Set(parts.map((part) => part.goalId))];
  const found = await tx.select({ id: goals.id }).from(goals).where(and(inArray(goals.id, ids), eq(goals.workspaceId, ws.workspaceId)));
  if (found.length !== ids.length) throw new AssetError('Goal not found in this workspace');
  const whole = byMoney ? input.grossMinor : input.unitsMicro;
  if (parts.length === 1 && (byMoney ? parts[0]!.moneyMinor : parts[0]!.unitsMicro) === whole) return { goalId: parts[0]!.goalId, parts: [] };
  return { goalId: null, parts };
}

/** A sell can only take units each goal it names holds, so goals never borrow from each other. */
async function checkGoalUnits(tx: Db, ws: WorkspaceContext, trades: TradeRow[], input: RecordTradeInput): Promise<void> {
  const held = goalUnitsOf(trades, input.occurredOn).byGoal;
  for (const [key, units] of unitsByGoal(recordOf(input, '\u0000probe'))) {
    const has = held[key] ?? 0;
    if (units <= has) continue;
    let whose = 'Units with no goal';
    if (key) {
      const [goal] = await tx.select({ name: goals.name }).from(goals).where(and(eq(goals.id, key), eq(goals.workspaceId, ws.workspaceId)));
      whose = goal ? goal.name : 'That goal';
    }
    throw new AssetError(`${whose} holds ${has / 1_000_000}; enter up to that`);
  }
}

/**
 * A sell from a fund tracked by money can only take out money the named goal put in, so goals never borrow from each
 * other: walked with the sell in place, its cost has to fit the goal's money.
 */
async function checkGoalMoney(tx: Db, ws: WorkspaceContext, trades: TradeRow[], input: RecordTradeInput & { basisMinor: number | null }): Promise<void> {
  const probe = recordOf({ ...input, kind: 'sell' }, '\u0000probe', input.basisMinor);
  try {
    goalMoneyOf([...trades, probe]);
  } catch (e) {
    if (!(e instanceof GoalError)) throw e;
    let whose = (input.goalParts?.length ?? 0) > 0 ? 'One of these goals' : 'Money with no goal';
    if (input.goalId) {
      const [goal] = await tx.select({ name: goals.name }).from(goals).where(and(eq(goals.id, input.goalId), eq(goals.workspaceId, ws.workspaceId)));
      whose = goal ? goal.name : 'That goal';
    }
    throw new AssetError(`${whose} has less in this fund than that sell takes out; sell up to its share`);
  }
}

/** What a tagged buy took off its goal's cash promise: the goal, the cash account, what it took and what left then. */
export interface SavedLowering {
  goalId: string;
  accountId: string;
  amountMinor: number;
  outflowMinor: number;
}

/** What the buy took off its goal's promise on the cash account — nought when the goal had nothing there then. */
async function loweringOfTx(tx: Db, ws: WorkspaceContext, transactionId: string, goalId: string, accountId: string, shareOf: (outflow: number) => number): Promise<SavedLowering> {
  const [draw] = await tx
    .select({ amountMinor: goalDraws.amountMinor })
    .from(goalDraws)
    .where(
      and(
        eq(goalDraws.transactionId, transactionId),
        eq(goalDraws.workspaceId, ws.workspaceId),
        eq(goalDraws.goalId, goalId),
        eq(goalDraws.accountId, accountId),
        eq(goalDraws.intent, 'move'),
        isNull(goalDraws.toAccountId),
      ),
    );
  const lines = await tx
    .select({ accountId: entries.accountId, amountMinor: entries.amountMinor })
    .from(entries)
    .where(and(eq(entries.transactionId, transactionId), eq(entries.workspaceId, ws.workspaceId)));
  return { goalId, accountId, amountMinor: draw?.amountMinor ?? 0, outflowMinor: shareOf(outflowFrom(lines, accountId)) };
}

async function retire(tx: Db, ws: WorkspaceContext, tradeId: string, status: 'replaced' | 'deleted'): Promise<TradeRow> {
  const [row] = await tx
    .select()
    .from(investmentTrades)
    .where(and(eq(investmentTrades.id, tradeId), eq(investmentTrades.workspaceId, ws.workspaceId), eq(investmentTrades.status, 'active')));
  if (!row) throw new AssetError('That trade was already changed or removed');
  await markTradeGoalsDirtyTx(tx, tradeId);
  if (row.transactionId) await voidTransactionTx(tx, ws, row.transactionId);
  await tx.update(investmentTrades).set({ status }).where(eq(investmentTrades.id, tradeId));
  return toRow(row);
}

/** The card a posted transaction names, if any. */
async function cardOfTx(tx: Db, ws: WorkspaceContext, transactionId: string): Promise<string | null> {
  const [row] = await tx.select({ cardId: transactions.cardId }).from(transactions).where(and(eq(transactions.id, transactionId), eq(transactions.workspaceId, ws.workspaceId)));
  return row?.cardId ?? null;
}

/** Records a buy, sell, income or unit change with its ledger transaction, in one database transaction. */
export function recordTrade(database: Database, ws: WorkspaceContext, input: RecordTradeInput): Promise<TradeResult> {
  return database.transaction((tx) => writeTradeTx(tx, ws, input, null));
}

/** Edits a trade: the old one and its transaction are retired and a fresh pair is written. */
export function replaceTrade(database: Database, ws: WorkspaceContext, tradeId: string, input: RecordTradeInput): Promise<TradeResult> {
  return database.transaction(async (tx) => {
    // A switch is two trades that are one: changed as one by `replaceSwitch`, never one side alone.
    if (await switchPairTx(tx, ws, tradeId)) throw new AssetError('A switch is changed as a whole, with Switch on its fund’s page');
    // The answer the old trade was saved with, read before the void reverses it, carried as an edit carries one.
    const prior = (await activeTrades(tx, ws)).find((trade) => trade.id === tradeId);
    const saved = prior?.transactionId && (await setAsideTablesExist(tx)) ? await setAsideChoiceOfTx(tx, ws, prior.transactionId) : null;
    // What the old buy took off each of its goals' promises, each read against that goal's share of what left the account.
    const savedLowerings: SavedLowering[] = [];
    if (prior?.transactionId && prior.kind === 'buy' && prior.cashAccountId && (await setAsideTablesExist(tx))) {
      for (const [goalId] of goalShares(prior, 0)) {
        if (goalId === UNTAGGED) continue;
        const shareOf = (outflow: number) => goalShares(prior, outflow).find(([key]) => key === goalId)?.[1] ?? 0;
        savedLowerings.push(await loweringOfTx(tx, ws, prior.transactionId, goalId, prior.cashAccountId, shareOf));
      }
    }
    // A buy still charged to the same card account keeps the card it named, unless the edit names one.
    const keptCard =
      input.cardId === undefined && input.kind === 'buy' && prior?.transactionId && prior.cashAccountId && prior.cashAccountId === input.cashAccountId
        ? await cardOfTx(tx, ws, prior.transactionId)
        : null;
    if (keptCard) input = { ...input, cardId: keptCard };
    const old = await retire(tx, ws, tradeId, 'replaced');
    // A borrow from a goal the buy is now for is its own money, and a goal archived or no longer set aside there
    // is dropped rather than refused — the rules convertToPurchase and replaceTransaction follow.
    const goalsNow = new Set([...(input.goalParts ?? []).map((part) => part.goalId), ...(input.goalId ? [input.goalId] : [])]);
    const kept = saved && !goalsNow.has(saved.goalId) && (await stillPromisedTx(tx, ws, saved)) ? saved : null;
    const result = await writeTradeTx(tx, ws, input, tradeId, input.setAside === undefined ? kept : saved, savedLowerings);
    const from = old.occurredOn < input.occurredOn ? old.occurredOn : input.occurredOn;
    const alreadyDone = new Set(result.recalculatedSells.map((sell) => sell.tradeId));
    const more = (await recalculateSells(tx, ws, input.accountId, from, input.ratesToBase)).filter((sell) => !alreadyDone.has(sell.tradeId));
    return { ...result, recalculatedSells: [...result.recalculatedSells, ...more] };
  });
}

export function deleteTrade(database: Database, ws: WorkspaceContext, tradeId: string): Promise<TradeResult> {
  return database.transaction(async (tx) => {
    // Either side of a switch takes the switch with it: the money goes back to the fund it left.
    const pair = await switchPairTx(tx, ws, tradeId);
    if (pair) {
      await retireSwitchTx(tx, ws, pair, 'deleted');
      await assertFundWalksTx(tx, ws, pair.into.accountId, SWITCH_SOLD_SINCE);
      const recalculatedSells = [
        ...(await recalculateSells(tx, ws, pair.out.accountId, pair.out.occurredOn, undefined)),
        ...(await recalculateSells(tx, ws, pair.into.accountId, pair.into.occurredOn, undefined)),
      ];
      return { tradeId, transactionId: null, recalculatedSells };
    }
    const old = await retire(tx, ws, tradeId, 'deleted');
    const recalculatedSells = await recalculateSells(tx, ws, old.accountId, old.occurredOn, undefined);
    return { tradeId, transactionId: null, recalculatedSells };
  });
}

export async function listTrades(database: Database, ws: WorkspaceContext, opts: { accountId?: string } = {}): Promise<TradeRow[]> {
  return activeTrades(database.db, ws, opts.accountId);
}

/** Units and cost held per asset account, on a date or today. */
export async function positionsFor(database: Database, ws: WorkspaceContext, upTo?: string): Promise<Record<string, Position>> {
  const trades = await activeTrades(database.db, ws);
  const byAccount = new Map<string, TradeRow[]>();
  for (const trade of trades) {
    const list = byAccount.get(trade.accountId) ?? [];
    list.push(trade);
    byAccount.set(trade.accountId, list);
  }
  return Object.fromEntries([...byAccount].map(([accountId, list]) => [accountId, holdingPositionAfter(list, upTo)]));
}

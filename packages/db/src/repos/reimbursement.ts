import { isReimbursementKey, reimbursementKey } from '@expanses/core';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { inBook, type WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts } from '../schema';
import { books } from '../schema-books';
import { stableId } from '../self/stable-id';
import { archiveAccountTx, MONEY_SUBTYPES } from './accounts';
import { recordActivityTx } from './activity-log';
import { assertReimbursementDevicesTx, devicesBehindReimbursement } from './category-counts';
import { postTransactionTx, replaceTransactionTx } from './ledger';
import { bookIsSharedTx, fileTransferTx } from './move-group';
import { categoryTotalsIn } from './reports';

/*
 * Reimbursement (0.5.16): a Business or Work workspace's spending was paid with the owner's own card or bank, and the
 * business — whose bank is not in the app — pays the owner back. That arrives as a transfer from the workspace's own
 * Reimbursement equity account (`reimbursement:<bookId>`) into one of the owner's money accounts: never income, never
 * spending, off every Cashflow, and filed in the workspace that paid it back, so that workspace's chart and its Paid
 * back card see it. Equity is no asset or debt, so net worth moves by the money account alone.
 */

export interface ReimbursementSource {
  bookId: string;
  bookName: string;
  kind: 'business' | 'work';
  /** Its Reimbursement account, once the first reimbursement made it; null before that. */
  accountId: string | null;
}

export class ReimbursementError extends Error {
  constructor(
    readonly code: 'NOT_A_SOURCE' | 'SHARED' | 'OTHER_CURRENCY' | 'NOT_MONEY' | 'NOT_BASE_CURRENCY' | 'BAD_AMOUNT' | 'NOT_A_REIMBURSEMENT' | 'PAYS_PURCHASES',
    message: string,
  ) {
    super(message);
    this.name = 'ReimbursementError';
  }
}

export interface RecordReimbursementInput {
  /** The workspace that pays back: open, Business or Work, not shared with a household. */
  bookId: string;
  /** The owner's money account it lands in, or a credit card it pays: in the base currency. */
  intoAccountId: string;
  /** Positive, in the base currency's minor units. */
  amountMinor: number;
  /** YYYY-MM-DD. */
  date: string;
  note?: string;
  /** An edit: the reimbursement this replaces. */
  transactionId?: string;
}

const SOURCE_KINDS = ['business', 'work'] as const;

/*
 * A workspace that reads in another currency than the owner's base pays nothing back (final review I1): a reimbursement
 * is in the base currency and the workspace's spending in its own, and nothing converts one into the other yet. So it is
 * no source, `recordReimbursement` refuses it, and its Paid back and chart read no reimbursement at all.
 */
const paysBackIn = (bookCurrency: string, ws: WorkspaceContext) => bookCurrency === ws.baseCurrency;

async function reimbursementAccountIdTx(tx: Db, ws: WorkspaceContext, bookId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ws.workspaceId), eq(accounts.systemKey, reimbursementKey(bookId)), eq(accounts.kind, 'equity')));
  return row?.id ?? null;
}

/**
 * The workspace's Reimbursement account, made the first time it is needed. Its id is the same on every linked device
 * (`stableId`), so two devices that each record the workspace's first reimbursement make one account, not a clash.
 */
async function ensureReimbursementAccountTx(tx: Db, ws: WorkspaceContext, bookId: string): Promise<string> {
  const found = await reimbursementAccountIdTx(tx, ws, bookId);
  if (found) return found;
  const id = await stableId(`${ws.workspaceId}:${bookId}`, 'reimbursement-account');
  await tx.insert(accounts).values({
    id,
    workspaceId: ws.workspaceId,
    parentId: null,
    kind: 'equity',
    subtype: 'equity',
    name: 'Reimbursement',
    icon: null,
    currency: null,
    valuationMode: 'derived',
    systemKey: reimbursementKey(bookId),
    sortOrder: 0,
    archivedAt: null,
    createdAt: new Date().toISOString(),
  });
  return id;
}

/**
 * The open Business and Work workspaces not shared with a household and reading in the base currency, in the
 * workspaces' own order. None while a linked device of the owner is behind REIMBURSEMENT_MIN_APP_VERSION: nothing is
 * offered that `recordReimbursement` would then refuse (final review M1).
 */
export async function reimbursementSources(database: Database, ws: WorkspaceContext): Promise<ReimbursementSource[]> {
  if ((await devicesBehindReimbursement(database.db)).length > 0) return [];
  const rows = await database.db
    .select({ id: books.id, name: books.name, kind: books.kind, baseCurrency: books.baseCurrency })
    .from(books)
    .where(and(eq(books.workspaceId, ws.workspaceId), isNull(books.archivedAt), inArray(books.kind, [...SOURCE_KINDS])))
    .orderBy(asc(books.sortOrder), asc(books.createdAt));
  const sources: ReimbursementSource[] = [];
  for (const row of rows) {
    if (!paysBackIn(row.baseCurrency, ws) || (await bookIsSharedTx(database.db, row.id))) continue;
    sources.push({ bookId: row.id, bookName: row.name, kind: row.kind as ReimbursementSource['kind'], accountId: await reimbursementAccountIdTx(database.db, ws, row.id) });
  }
  return sources;
}

/**
 * The card a payment paid chosen purchases on — the account it paid into, when a settlement or a part payment (0130)
 * names it as the payment — or null when it marks no purchase paid.
 */
async function paidPurchasesCardTx(tx: Db, ws: WorkspaceContext, transactionId: string): Promise<string | null> {
  const settles = await tx.values(sql`SELECT 1 FROM card_settlements WHERE payment_transaction_id = ${transactionId} AND workspace_id = ${ws.workspaceId} LIMIT 1`);
  const parts = (await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'card_part_payments'`)).length > 0
    ? await tx.values(sql`SELECT 1 FROM card_part_payments WHERE payment_transaction_id = ${transactionId} AND workspace_id = ${ws.workspaceId} LIMIT 1`)
    : [];
  // Or parts of several (0152).
  if (parts.length === 0 && (await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'card_payment_parts'`)).length > 0) {
    parts.push(...(await tx.values(sql`SELECT 1 FROM card_payment_parts WHERE payment_transaction_id = ${transactionId} AND workspace_id = ${ws.workspaceId} LIMIT 1`)));
  }
  if (settles.length === 0 && parts.length === 0) return null;
  const [card] = await tx.values<[string]>(sql`SELECT account_id FROM entries WHERE transaction_id = ${transactionId} AND amount_minor > 0 LIMIT 1`);
  return card?.[0] ?? null;
}

/**
 * The workspace `bookId` checked as one that pays back — open, Business or Work, not shared with a household, in the
 * base currency — while every linked device can read a reimbursement; its Reimbursement account's id, made on first
 * use. Throws, with nothing written, otherwise. Every save of a reimbursement starts here: `recordReimbursement`, and
 * the statement's Pay for chosen purchases (`payCardPurchases`) paid back by a workspace.
 */
export async function reimbursementSourceTx(tx: Db, ws: WorkspaceContext, bookId: string): Promise<string> {
  await assertReimbursementDevicesTx(tx);
  const [book] = await tx
    .select({ id: books.id, kind: books.kind, baseCurrency: books.baseCurrency })
    .from(books)
    .where(and(eq(books.workspaceId, ws.workspaceId), eq(books.id, bookId), isNull(books.archivedAt)));
  if (!book || !(SOURCE_KINDS as readonly string[]).includes(book.kind)) {
    throw new ReimbursementError('NOT_A_SOURCE', 'Only a Business or Work workspace pays back.');
  }
  if (await bookIsSharedTx(tx, book.id)) throw new ReimbursementError('SHARED', 'A workspace shared with a household does not pay back here.');
  if (!paysBackIn(book.baseCurrency, ws)) {
    throw new ReimbursementError('OTHER_CURRENCY', `A workspace that reads in ${book.baseCurrency} does not pay back here: only one in ${ws.baseCurrency} does.`);
  }
  return ensureReimbursementAccountTx(tx, ws, book.id);
}

/**
 * Records money a Business or Work workspace paid back: its Reimbursement account −amount, the money account +amount,
 * in the base currency, filed in that workspace. With `transactionId` it replaces that reimbursement (an edit). Returns
 * the transaction's id. Refused, with nothing written, while a linked device is behind
 * (`ReimbursementDevicesBehindError`), and for a workspace that is no source, is shared or reads in another currency
 * than the base (no conversion yet), an account that is not money
 * a transfer can name or not in the base currency, and an amount that is not positive.
 */
export async function recordReimbursement(database: Database, ws: WorkspaceContext, input: RecordReimbursementInput): Promise<string> {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) throw new ReimbursementError('BAD_AMOUNT', 'Enter an amount more than zero.');
  return database.transaction(async (tx) => {
    const from = await reimbursementSourceTx(tx, ws, input.bookId);
    const [into] = await tx
      .select({ id: accounts.id, kind: accounts.kind, subtype: accounts.subtype, currency: accounts.currency })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ws.workspaceId), eq(accounts.id, input.intoAccountId)));
    // Money the owner holds, or a credit card the business pays itself (card › Pay › From › Reimbursement).
    const money = !!into && into.kind === 'asset' && MONEY_SUBTYPES.includes(into.subtype);
    const card = !!into && into.kind === 'liability' && into.subtype === 'credit_card';
    if (!into || !(money || card)) {
      throw new ReimbursementError('NOT_MONEY', 'Choose a money account or a credit card for it to land in.');
    }
    if (into.currency !== ws.baseCurrency) throw new ReimbursementError('NOT_BASE_CURRENCY', `Choose an account in ${ws.baseCurrency}.`);
    if (input.transactionId) {
      const keys = await tx.values<[string | null, string]>(sql`
        SELECT a.system_key, t.status FROM entries e JOIN accounts a ON a.id = e.account_id JOIN transactions t ON t.id = e.transaction_id
         WHERE e.transaction_id = ${input.transactionId} AND t.workspace_id = ${ws.workspaceId}`);
      if (!keys.some(([key, status]) => status === 'posted' && isReimbursementKey(key))) {
        throw new ReimbursementError('NOT_A_REIMBURSEMENT', 'That is not a reimbursement.');
      }
      /*
       * One that paid chosen purchases on a card (the statement's Pay, `payCardPurchases`) keeps that card as its To: the
       * purchases it marked paid follow the edit (`replaceTransactionTx`), so the money must still land on their card.
       * Its figure and day may change, as a statement payment's do.
       */
      const paidCard = await paidPurchasesCardTx(tx, ws, input.transactionId);
      if (paidCard !== null && paidCard !== into.id) {
        throw new ReimbursementError('PAYS_PURCHASES', 'This payment paid purchases on its card: it stays paid into that card.');
      }
    }

    const post = {
      occurredOn: input.date,
      description: input.note?.trim() || 'Reimbursement',
      lines: [
        { accountId: from, amountMinor: -input.amountMinor, currency: ws.baseCurrency },
        { accountId: into.id, amountMinor: input.amountMinor, currency: ws.baseCurrency },
      ],
    };
    const inThere = inBook(ws, input.bookId);
    const id = input.transactionId ? await replaceTransactionTx(tx, inThere, input.transactionId, post) : await postTransactionTx(tx, inThere, post);
    // Filed in the workspace that paid it back, an edit that names another workspace moving it there.
    await fileTransferTx(tx, ws, id, input.bookId);
    if (input.transactionId) await recordActivityTx(tx, ws, 'edit', id, { replaces: input.transactionId });
    else await recordActivityTx(tx, ws, 'create', id);
    return id;
  });
}

/**
 * What a Business or Work workspace spent (its expense lines, refunds netted, as its own chart reads them) against what
 * it paid back (its reimbursements), both in minor units. With no range, every month. A workspace that reads in another
 * currency than the base is not `reimbursable`, and reads nothing paid back (no conversion yet).
 */
export async function paidBack(
  database: Database,
  ws: WorkspaceContext,
  bookId: string,
  range?: { from: string; to: string },
): Promise<{ paidBackMinor: number; spentMinor: number; reimbursable: boolean }> {
  const from = range?.from ?? '0000-01-01';
  const to = range?.to ?? '9999-12-31';
  const spent = await categoryTotalsIn(database, inBook(ws, bookId), 'expense', from, to);
  const spentMinor = spent.rows.reduce((sum, line) => sum + line.amountBaseMinor, 0);
  const [book] = await database.db.select({ baseCurrency: books.baseCurrency }).from(books).where(and(eq(books.workspaceId, ws.workspaceId), eq(books.id, bookId)));
  if (book && !paysBackIn(book.baseCurrency, ws)) return { paidBackMinor: 0, spentMinor, reimbursable: false };
  const [row] = await database.db.values<[number | null]>(sql`
    SELECT SUM(e.amount_base_minor) FROM entries e
      JOIN accounts a ON a.id = e.account_id
      JOIN transactions t ON t.id = e.transaction_id
     WHERE a.workspace_id = ${ws.workspaceId} AND a.system_key = ${reimbursementKey(bookId)}
       AND t.status = 'posted' AND t.occurred_on >= ${from} AND t.occurred_on <= ${to}`);
  return {
    paidBackMinor: -Number(row?.[0] ?? 0) || 0,
    spentMinor,
    reimbursable: true,
  };
}

/** A workspace deleted or erased: its Reimbursement account is archived with it (its lines are voided or gone). */
export async function archiveReimbursementAccountTx(tx: Db, ws: WorkspaceContext, bookId: string): Promise<void> {
  const id = await reimbursementAccountIdTx(tx, ws, bookId);
  if (!id) return;
  const [row] = await tx.select({ archivedAt: accounts.archivedAt }).from(accounts).where(eq(accounts.id, id));
  if (row?.archivedAt === null) await archiveAccountTx(tx, ws, id);
}

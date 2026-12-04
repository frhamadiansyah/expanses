import { expenseLines, incomeLines, type Reading, transferLines, uuidv7 } from '@expanses/core';
import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import { ownerScope, type WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts, transactions } from '../schema';
import { draftTransactions } from '../schema-drafts';
import { draftExactExists, exactForLinesTx, isExactFigure } from './exact-column';
import { existingExternalRefs } from './imports';
import { ledgerSourceOf, pastMarkDefault, type PostTransactionInput, postTransactionTx, startDayOfTx, type TransactionSource, voidTransaction } from './ledger';
import type { SetAsideChoice } from './set-aside-tx';
import { moveIntoSharedEvent } from './shared-event-moves';
import { sharedEventOf } from './shared-event-writes';
import { sharedRowTx, tagDroppedText } from './shared-workspace-rows';

export class DraftError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DraftError';
  }
}

export interface DraftRow {
  id: string;
  source: TransactionSource;
  /** What confirming it will post. */
  kind: DraftKind;
  status: 'pending' | 'confirmed' | 'dismissed';
  rawPayload: string | null;
  occurredOn: string;
  description: string;
  /** Positive is money out, matching the import convention. */
  amountMinor: number;
  /**
   * The figure as read with cents, in a currency with no minor unit (0068): 12.500,30 is 1250030, always positive, and
   * `amountMinor` is it rounded (up for money out, down for money in). Null for a whole figure. Confirming posts it.
   * Optional so a row built by hand need not name it; every row `listDrafts` reads carries it.
   */
  exactHundredths?: number | null;
  currency: string;
  accountId: string | null;
  /** Where a transfer's money went. Null for anything else. */
  toAccountId: string | null;
  categoryAccountId: string | null;
  cardId: string | null;
  /** The source this capture was recognised as, once there is one. */
  sourceId: string | null;
  /** The captures it was read out of. */
  captureIds: string[];
  /** The picture it came from, when it came from one. */
  imageFile: string | null;
  /** What the reader made of it, as it made it. */
  reading: Reading | null;
  /** The draft this one was found to be a duplicate of. Hidden from the queue while it is set. */
  mergedInto: string | null;
  confidence: number | null;
  externalRef: string | null;
  transactionId: string | null;
  /**
   * When the row was written — for a capture, when the phone noticed it, which is the moment the plain view says it
   * arrived. Optional so a row built by hand need not name it; every row `listDrafts` reads carries it.
   */
  createdAt?: string;
  /**
   * The event it arrived tagged with (event mode, 0112), recorded with it on confirm. Optional so a row built by hand
   * need not name it; every row `listDrafts` reads carries it (null on a database before 0112).
   */
  eventId?: string | null;
}

/** What a draft turns out to be: money out, money in, or money moved between two of the owner's own accounts. */
export type DraftKind = 'expense' | 'income' | 'transfer';

export interface NewDraft {
  source: TransactionSource;
  occurredOn: string;
  description: string;
  amountMinor: number;
  /** The figure as read with cents, in hundredths (see `DraftRow.exactHundredths`). */
  exactHundredths?: number | null;
  currency: string;
  /** Defaults by the sign: money in (negative) is income, money out an expense, as an imported row always meant. */
  kind?: DraftKind;
  accountId?: string | null;
  toAccountId?: string | null;
  categoryAccountId?: string | null;
  cardId?: string | null;
  sourceId?: string | null;
  captureIds?: readonly string[];
  imageFile?: string | null;
  reading?: Reading | null;
  mergedInto?: string | null;
  confidence?: number | null;
  externalRef?: string | null;
  rawPayload?: string | null;
  /** The event it is tagged with as it arrives (event mode). Written only where 0112 is. */
  eventId?: string | null;
}

/** How long a captured payload is kept after the draft is resolved. */
export const RAW_RETENTION_DAYS = 90;

const addDays = (isoDate: string, days: number) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const toRow = (row: typeof draftTransactions.$inferSelect & { exactHundredths: number | null; eventId?: string | null }): DraftRow => ({
  id: row.id,
  source: row.source,
  kind: row.kind,
  status: row.status,
  rawPayload: row.rawPayload,
  occurredOn: row.occurredOn,
  description: row.description,
  amountMinor: row.amountMinor,
  exactHundredths: row.exactHundredths === null ? null : Number(row.exactHundredths),
  currency: row.currency,
  accountId: row.accountId,
  toAccountId: row.toAccountId,
  categoryAccountId: row.categoryAccountId,
  cardId: row.cardId,
  sourceId: row.sourceId,
  captureIds: captureIdsOf(row.captureIds),
  imageFile: row.imageFile,
  reading: readingOf(row.readingJson),
  mergedInto: row.mergedInto,
  confidence: row.confidence,
  externalRef: row.externalRef,
  transactionId: row.transactionId,
  createdAt: row.createdAt,
  eventId: row.eventId ?? null,
});

/** The captures a draft was read out of, as they were written. A row written by hand may carry none. */
export function captureIdsOf(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** What the reader made of it. A draft typed by a person, or read before this column existed, carries none. */
export function readingOf(json: string | null): Reading | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as Reading;
  } catch {
    return null;
  }
}

/** Every column a new draft fills, in one place: two doors in, one shape. */
function insertValues(ws: WorkspaceContext, draft: NewDraft, now: string) {
  return {
    id: uuidv7(),
    workspaceId: ws.workspaceId,
    source: draft.source,
    // A row that names no kind says what it is by its sign: negative is money in (the import convention).
    kind: draft.kind ?? (draft.amountMinor < 0 ? 'income' : 'expense'),
    status: 'pending' as const,
    rawPayload: draft.rawPayload ?? null,
    rawPurgeAfter: null,
    occurredOn: draft.occurredOn,
    description: draft.description,
    amountMinor: draft.amountMinor,
    currency: draft.currency,
    accountId: draft.accountId ?? null,
    toAccountId: draft.toAccountId ?? null,
    categoryAccountId: draft.categoryAccountId ?? null,
    cardId: draft.cardId ?? null,
    sourceId: draft.sourceId ?? null,
    captureIds: draft.captureIds && draft.captureIds.length > 0 ? JSON.stringify(draft.captureIds) : null,
    imageFile: draft.imageFile ?? null,
    readingJson: draft.reading ? JSON.stringify(draft.reading) : null,
    mergedInto: draft.mergedInto ?? null,
    confidence: draft.confidence ?? null,
    externalRef: draft.externalRef ?? null,
    transactionId: null,
    createdAt: now,
    resolvedAt: null,
  };
}

/**
 * One draft typed into the transactions table, returning its id so the row can keep being filled in.
 *
 * Unlike a capture there is nothing to deduplicate: a person typing a row means it, even if it looks
 * like one already there.
 */
export async function createDraft(database: Database, ws: WorkspaceContext, draft: NewDraft): Promise<string> {
  const values = insertValues(ws, draft, new Date().toISOString());
  await database.db.insert(draftTransactions).values(values);
  await writeDraftExact(database.db, values.id, draft.exactHundredths);
  await writeDraftEvent(database.db, values.id, draft.eventId);
  return values.id;
}

/**
 * A draft's figure with cents, written by name beside the row (see exact-column.ts): only a positive figure with cents
 * is kept, and only where 0068 is.
 */
async function writeDraftExact(tx: Db, id: string, exact: number | null | undefined): Promise<void> {
  if (!isExactFigure(exact) || exact % 100 === 0 || !(await draftExactExists(tx))) return;
  await tx.run(sql`UPDATE draft_transactions SET exact_hundredths = ${exact} WHERE id = ${id}`);
}

/*
 * `draft_transactions.event_id` (0112): the event a capture arrived tagged with in event mode. Read and written by name,
 * as `exact_hundredths` is, so a database stopped before 0112 still queues and confirms; there it is simply never set.
 */
const draftEventColumn = new WeakMap<object, boolean>();
export async function draftEventExists(db: Db): Promise<boolean> {
  if (draftEventColumn.get(db)) return true;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM pragma_table_info('draft_transactions') WHERE name = 'event_id'`);
  if (rows.length > 0) draftEventColumn.set(db, true);
  return rows.length > 0;
}

async function writeDraftEvent(tx: Db, id: string, eventId: string | null | undefined): Promise<void> {
  if (eventId === undefined || !(await draftEventExists(tx))) return;
  await tx.run(sql`UPDATE draft_transactions SET event_id = ${eventId || null} WHERE id = ${id}`);
}

/** Whether an event is shared on this phone (it has an event book): such an event is moved into, never tagged. */
async function sharedEventTagTx(tx: Db, eventId: string): Promise<boolean> {
  const [books] = await tx.values<[number]>(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'event_books'`);
  return !!books && (await tx.values(sql`SELECT 1 FROM event_books WHERE event_id = ${eventId} LIMIT 1`)).length > 0;
}

async function draftEventOf(tx: Db, id: string): Promise<string | null> {
  if (!(await draftEventExists(tx))) return null;
  // An event deleted since the capture arrived is no answer any more: the purchase is recorded in no event.
  const [row] = await tx.values<[string | null]>(
    sql`SELECT d.event_id FROM draft_transactions d JOIN events e ON e.id = d.event_id WHERE d.id = ${id} AND e.archived_at IS NULL`,
  );
  const eventId = row?.[0] ?? null;
  if (!eventId) return null;
  /*
   * A shared event is never tagged here: going into one is a move into its records (shared events §6), which the
   * Review form does where it is seen, after this confirm. A door that confirms without the form (a statement check)
   * records the purchase in no event rather than half into a shared one.
   */
  return (await sharedEventTagTx(tx, eventId)) ? null : eventId;
}

/** The figure with cents a draft keeps, or null; null on a database before 0068. */
async function draftExactOf(tx: Db, id: string): Promise<number | null> {
  if (!(await draftExactExists(tx))) return null;
  const [row] = await tx.values<[number | null]>(sql`SELECT exact_hundredths FROM draft_transactions WHERE id = ${id}`);
  return row?.[0] === null || row?.[0] === undefined ? null : Number(row[0]);
}

/**
 * Writes one draft row for a caller that is deciding what an arriving capture becomes, inside its own transaction.
 *
 * Asking "have I seen this payment already?" and writing the answer have to be one step: two captures of the same
 * payment arriving together would otherwise both look like the first one and the second would be queued as a
 * separate thing to do.
 */
export async function insertDraftRow(tx: Db, ws: WorkspaceContext, draft: NewDraft, now: string): Promise<string> {
  const values = insertValues(ws, draft, now);
  await tx.insert(draftTransactions).values(values);
  await writeDraftExact(tx, values.id, draft.exactHundredths);
  await writeDraftEvent(tx, values.id, draft.eventId);
  return values.id;
}

/**
 * Takes captured rows into the queue, skipping any already posted or already queued.
 *
 * Dedupe happens on the way in rather than on the way out: a source re-read — the same CSV imported
 * twice, the same statement opened again — should not make the owner dismiss the same rows a second
 * time.
 */
export async function captureDrafts(
  database: Database,
  ws: WorkspaceContext,
  drafts: readonly NewDraft[],
): Promise<{ captured: number; skipped: number }> {
  const refs = drafts.flatMap((draft) => (draft.externalRef ? [draft.externalRef] : []));
  const posted = await existingExternalRefs(database, ws, refs);
  const queuedRows = refs.length
    ? await database.db
        .select({ externalRef: draftTransactions.externalRef })
        .from(draftTransactions)
        .where(and(eq(draftTransactions.workspaceId, ws.workspaceId), inArray(draftTransactions.externalRef, refs)))
    : [];
  const seen = new Set([...posted, ...queuedRows.flatMap((row) => (row.externalRef ? [row.externalRef] : []))]);

  const now = new Date().toISOString();
  let captured = 0;
  let skipped = 0;
  for (const draft of drafts) {
    if (draft.externalRef && seen.has(draft.externalRef)) {
      skipped++;
      continue;
    }
    const values = insertValues(ws, draft, now);
    await database.db.insert(draftTransactions).values(values);
    await writeDraftExact(database.db, values.id, draft.exactHundredths);
    await writeDraftEvent(database.db, values.id, draft.eventId);
    if (draft.externalRef) seen.add(draft.externalRef);
    captured++;
  }
  return { captured, skipped };
}

/**
 * The queue: what is waiting to be dealt with.
 *
 * A draft that was merged into another is not waiting — it *is* that other row — so it is left out here and found
 * again only by Unmerge, which reads its pointer.
 */
export async function listDrafts(database: Database, ws: WorkspaceContext, status: DraftRow['status'] = 'pending'): Promise<DraftRow[]> {
  const typed = await draftExactExists(database.db);
  const tagged = await draftEventExists(database.db);
  const rows = await database.db
    .select({
      ...getTableColumns(draftTransactions),
      exactHundredths: typed ? sql<number | null>`exact_hundredths` : sql<null>`NULL`,
      // Only an event still here: a draft whose event was deleted or archived since it arrived names none (fix round 1, M2).
      eventId: tagged
        ? sql<string | null>`(SELECT e.id FROM events e WHERE e.id = ${draftTransactions}.event_id AND e.archived_at IS NULL)`
        : sql<null>`NULL`,
    })
    .from(draftTransactions)
    .where(and(eq(draftTransactions.workspaceId, ws.workspaceId), eq(draftTransactions.status, status), isNull(draftTransactions.mergedInto)))
    .orderBy(asc(draftTransactions.occurredOn), asc(draftTransactions.createdAt));
  return rows.map(toRow);
}

/**
 * Whether a draft was typed or pasted into Cashflow's table to finish later (`manual`), rather than captured (an SMS, a
 * notification, an email, a screenshot or a photo, a receipt, a voice note) or imported. On a phone Review lists and
 * counts every draft waiting, whatever door it came in by (owner 2026-11-20). On the Mac (owner 2026-12-04, the table
 * like Sheets) Review is only the inbox for what came in by itself: a row typed or pasted into the table waits in the
 * table alone, with its blue dot. No new mark: the draft's own source already says which door it came in by.
 */
export const typedInCashflow = (draft: Pick<DraftRow, 'source'>): boolean => draft.source === 'manual';

/**
 * How many drafts are waiting to be recorded: Review's queue, and the badge that says there is anything to do. Every
 * door by default — captures, imports, and the rows typed or pasted into Cashflow's table (the phone's queue); with
 * `capturedOnly`, the rows typed or pasted into the table are left out (the Mac's Review, which is the inbox alone).
 */
export async function countPendingDrafts(database: Database, ws: WorkspaceContext, opts: { capturedOnly?: boolean } = {}): Promise<number> {
  const [row] = await database.db
    .select({ count: sql<number>`count(*)` })
    .from(draftTransactions)
    // A draft that was merged into another is not something to deal with: it is the row it was merged into.
    .where(
      and(
        eq(draftTransactions.workspaceId, ws.workspaceId),
        eq(draftTransactions.status, 'pending'),
        isNull(draftTransactions.mergedInto),
        opts.capturedOnly ? ne(draftTransactions.source, 'manual') : undefined,
      ),
    );
  return Number(row?.count ?? 0);
}

/**
 * Corrects what was read out of a capture, before it is confirmed.
 *
 * The figure read with cents goes with the figure: a patch that changes the amount, its currency or which way it went
 * and says nothing of `exactHundredths` clears it, as a new whole figure has no cents. One that names it sets it.
 */
export async function editDraft(
  database: Database,
  ws: WorkspaceContext,
  id: string,
  patch: DraftEdit,
): Promise<void> {
  await database.transaction((tx) => editDraftTx(tx, ws, id, patch));
}

/** What `editDraft` can change about a draft. */
export type DraftEdit = Partial<Pick<NewDraft, 'occurredOn' | 'description' | 'amountMinor' | 'exactHundredths' | 'currency' | 'kind' | 'accountId' | 'toAccountId' | 'categoryAccountId' | 'cardId' | 'eventId'>>;

/** `editDraft` inside a transaction already running: a draft read again is corrected beside the rest of what that writes. */
export async function editDraftTx(tx: Db, ws: WorkspaceContext, id: string, patch: DraftEdit): Promise<void> {
  const { exactHundredths, eventId, ...fields } = patch;
  const where = and(eq(draftTransactions.workspaceId, ws.workspaceId), eq(draftTransactions.id, id), eq(draftTransactions.status, 'pending'));
  const [before] = await tx
    .select({ amountMinor: draftTransactions.amountMinor, currency: draftTransactions.currency, kind: draftTransactions.kind })
    .from(draftTransactions)
    .where(where);
  if (!before) return;
  if (Object.keys(fields).length > 0) await tx.update(draftTransactions).set(fields).where(where);
  await writeDraftEvent(tx, id, eventId);
  if (!(await draftExactExists(tx))) return;
  const moved =
    (fields.amountMinor !== undefined && fields.amountMinor !== before.amountMinor) ||
    (fields.currency !== undefined && fields.currency !== before.currency) ||
    (fields.kind !== undefined && fields.kind !== before.kind);
  if (exactHundredths !== undefined) {
    const kept = isExactFigure(exactHundredths) && exactHundredths % 100 !== 0 ? exactHundredths : null;
    await tx.run(sql`UPDATE draft_transactions SET exact_hundredths = ${kept} WHERE id = ${id}`);
  } else if (moved) {
    await tx.run(sql`UPDATE draft_transactions SET exact_hundredths = NULL WHERE id = ${id}`);
  }
}

/**
 * Turns a reviewed draft into a transaction, through the same posting engine everything else uses.
 *
 * What it posts is what the draft turned out to be. An expense moves money out of an account into a spending category;
 * money received moves it the other way, into an income category; a transfer moves it between two of the owner's own
 * accounts and asks for no category at all, because nothing was earned or spent.
 *
 * The draft is kept, marked confirmed and pointing at what it became, so a queue that was worked through can still be
 * read back afterwards. A capture that was photographed hands its picture back to the caller, which is what writes it
 * into the owner's own photo storage; the reading here never touches those bytes.
 */
export async function confirmDraft(
  database: Database,
  ws: WorkspaceContext,
  id: string,
  opts: ConfirmDraftOptions = {},
): Promise<{ transactionId: string; keptImage: string | null; notMoved: string | null }> {
  const confirmed = await database.transaction((tx) => confirmDraftTx(tx, ws, id, opts));
  /*
   * Sync gaps fix round 1 (#5): a shared workspace's spending takes no event tag, so the posting dropped it. Into a
   * shared event it now moves; refused, or a private event, it stays saved in the workspace, and the screen says why.
   */
  const wanted = opts.extras?.eventId ?? null;
  if (!wanted) return { ...confirmed, notMoved: null };
  const shared = await sharedRowTx(database.db, confirmed.transactionId);
  if (!shared) return { ...confirmed, notMoved: null };
  const event = await sharedEventOf(database, ownerScope(ws), wanted);
  if (!event) return { ...confirmed, notMoved: tagDroppedText(shared.bookName) };
  let why: string;
  try {
    const { moved, kept } = await moveIntoSharedEvent(database, ownerScope(ws), wanted, [confirmed.transactionId]);
    if (moved[0]) {
      const [live] = await database.db.values<[string | null]>(sql`SELECT transaction_id FROM event_postings WHERE record_id = ${moved[0].expenseId}`);
      return { ...confirmed, transactionId: live?.[0] ?? confirmed.transactionId, notMoved: null };
    }
    why = kept[0]?.why ?? 'It could not be moved';
  } catch (error) {
    why = error instanceof Error ? error.message : 'It could not be moved';
  }
  return { ...confirmed, notMoved: `Saved in ${shared.bookName}. Not moved into ${event.name}: ${why}` };
}

export interface ConfirmDraftOptions {
  /** Which goal the money came out of, when it took more than was free (spec §4.4). */
  setAside?: SetAsideChoice | null;
  /** Keep the capture's picture with the transaction. The caller copies the bytes; this only says which file. */
  keepPhoto?: boolean;
  /**
   * What the Add form's extra rows say, when the draft was finished on it: the posting carries them as a
   * transaction added by hand would. The figure, accounts and category are the draft's own, written first.
   */
  extras?: Pick<PostTransactionInput, 'eventId' | 'channel' | 'excludedFromReport' | 'mcc' | 'photoIds'>;
  /**
   * What the paying account was charged, in its own currency, for a draft read in another one (a purchase abroad, in
   * the merchant's figure). It is the figure that posts; the draft's own is kept beside it as the original, the way
   * the Add form's "Charged in …" row is. Its cents, when typed with any, are its own. Unread for a draft already in
   * its account's currency.
   */
  charged?: { amountMinor: number; exactHundredths?: number | null } | null;
  /**
   * The start day mark it posts with, when the caller decides it: the Add form's own answer on a draft finished there
   * (its card's Paid off, its money account's past purchase), or a statement check's. Left out, the date rule decides,
   * as the Add form starts a new one (`draftStartMarkTx`).
   */
  mark?: DraftStartMark;
}

/** The start day mark a confirmed draft posts with: the same fields `postTransaction` reads. */
export type DraftStartMark = Pick<PostTransactionInput, 'settledBeforeApp' | 'pastPurchase' | 'beforeStart'>;

/**
 * The mark the Add form gives a new one of these, from its date alone (owner, 22 Nov 2026): an expense or money
 * received dated before the day its account is counted from is paid off on a card, a past purchase on a money account
 * (`pastMarkDefault`); a transfer or a card's payment follows the start day rule (`beforeStart`), as the form's always
 * does. Nothing on or after that day.
 */
async function draftStartMarkTx(tx: Db, ws: WorkspaceContext, kind: string, accountId: string, occurredOn: string): Promise<DraftStartMark> {
  if (kind === 'transfer') return { beforeStart: true };
  const [account] = await tx.select({ kind: accounts.kind, subtype: accounts.subtype }).from(accounts).where(and(eq(accounts.id, accountId), eq(accounts.workspaceId, ws.workspaceId)));
  if (!account) return {};
  return pastMarkDefault(account, await startDayOfTx(tx, ws, accountId), occurredOn);
}

/** `confirmDraft` inside a transaction already running: a statement check confirms the drafts it matched in its own. */
export async function confirmDraftTx(
  tx: Db,
  ws: WorkspaceContext,
  id: string,
  opts: ConfirmDraftOptions = {},
): Promise<{ transactionId: string; keptImage: string | null }> {
  const [draft] = await tx
    .select()
    .from(draftTransactions)
    .where(and(eq(draftTransactions.workspaceId, ws.workspaceId), eq(draftTransactions.id, id)));
  if (!draft) throw new DraftError('NOT_FOUND', 'That draft is not in this workspace');
  if (draft.status !== 'pending') throw new DraftError('ALREADY_RESOLVED', 'That draft has already been dealt with');
  if (!draft.accountId) throw new DraftError('NO_ACCOUNT', 'Say which account paid before confirming');
  if (draft.kind === 'transfer') {
    if (!draft.toAccountId) throw new DraftError('NO_TO_ACCOUNT', 'Say which account the money went to');
  } else if (!draft.categoryAccountId) {
    throw new DraftError('NO_CATEGORY', 'Choose a category before confirming');
  }

  /*
   * A figure read in a currency the paying account does not hold cannot post as it stands: the account's lines are in
   * its own currency. An expense or money received posts what the account was charged, which only the caller knows,
   * and keeps the read figure as the original. A transfer has no such pair: its figure is the From account's own.
   */
  const [paying] = await tx.select({ currency: accounts.currency }).from(accounts).where(eq(accounts.id, draft.accountId));
  const settled = paying?.currency ?? draft.currency;
  const foreign = settled !== draft.currency;
  if (foreign && draft.kind === 'transfer') throw new DraftError('TRANSFER_CURRENCY', `Enter the transfer amount in ${settled}`);
  const charged = foreign ? (opts.charged ?? null) : null;
  if (foreign && (charged === null || !Number.isSafeInteger(charged.amountMinor) || charged.amountMinor <= 0)) {
    throw new DraftError('NO_CHARGED_AMOUNT', `Enter the amount charged in ${settled}`);
  }
  if (foreign && draft.amountMinor === 0) throw new DraftError('NO_AMOUNT', 'Enter the amount before confirming');

  // The magnitude: the draft's own sign is the reader's convention, and the lines decide the direction.
  const amountMinor = charged ? charged.amountMinor : Math.abs(draft.amountMinor);
  const currency = settled;
  const lines =
    draft.kind === 'income'
      ? incomeLines({ incomeAccountId: draft.categoryAccountId!, depositAccountId: draft.accountId, amountMinor, currency })
      : draft.kind === 'transfer'
        ? transferLines({ fromAccountId: draft.accountId, toAccountId: draft.toAccountId!, amountMinor, currency })
        : expenseLines({ categoryAccountId: draft.categoryAccountId!, paymentAccountId: draft.accountId, amountMinor, currency });

  // The figure read with cents, on a single amount only: a transfer stays whole. A figure the amount no longer rounds
  // from (a merge or a pairing changed it) is not posted: a capture's cents are best read, never refused over. The
  // cents read on a foreign figure are that figure's, not the charge's: what posts then is the charge's own.
  const cents = charged ? (charged.exactHundredths ?? null) : await draftExactOf(tx, id);
  const exactHundredths = draft.kind === 'transfer' ? null : await exactForLinesTx(tx, cents, lines);

  const keptImage = opts.keepPhoto === true ? draft.imageFile : null;
  // The event it arrived tagged with (event mode), unless the form said otherwise — a form's own Event row, even empty, wins.
  const arrivedFor = opts.extras?.eventId === undefined ? await draftEventOf(tx, id) : undefined;
  // A form's event that was deleted or archived meanwhile is no answer either: never recorded into it (fix round 1, M2).
  // Nor is a shared event ever posted as a plain tag (fix round 2): going into one is a move into its records, which the
  // caller makes after this confirm. Posted untagged, a move refused or never made leaves an ordinary purchase.
  const extras =
    opts.extras?.eventId &&
    ((await tx.values(sql`SELECT 1 FROM events WHERE id = ${opts.extras.eventId} AND archived_at IS NULL`)).length === 0 ||
      (await sharedEventTagTx(tx, opts.extras.eventId)))
      ? { ...opts.extras, eventId: null }
      : opts.extras;
  // Dated before its account was added, it starts out as the Add form's would (the sideways table, Review, a capture).
  const mark = opts.mark ?? (await draftStartMarkTx(tx, ws, draft.kind, draft.accountId, draft.occurredOn));
  const now = new Date().toISOString();
  const transactionId = await postTransactionTx(tx, ws, {
    fileTransfer: draft.kind === 'transfer',
    occurredOn: draft.occurredOn,
    description: draft.description,
    source: ledgerSourceOf(draft.source),
    externalRef: draft.externalRef,
    cardId: draft.cardId,
    lines,
    exactHundredths,
    ...(charged ? { originalCurrency: draft.currency, originalAmountMinor: Math.abs(draft.amountMinor) } : {}),
    ...(arrivedFor ? { eventId: arrivedFor } : {}),
    ...extras,
    // A shared workspace's spending drops the tag rather than refuse the confirm (`confirmDraft` then moves it). So does
    // one event mode picked as it arrived: a capture filed in a shared workspace is recorded there, in no event (D1).
    ...(extras?.eventId || (arrivedFor && extras?.eventId === undefined) ? { eventIdCarried: true } : {}),
    setAside: opts.setAside ?? null,
    ...mark,
  });
  const purgeAfter = addDays(now.slice(0, 10), RAW_RETENTION_DAYS);
  await tx
    .update(draftTransactions)
    .set({ status: 'confirmed', transactionId, resolvedAt: now, rawPurgeAfter: purgeAfter })
    .where(eq(draftTransactions.id, id));
  // The sightings folded into it are dealt with too, so what they were read from is swept with it.
  await tx
    .update(draftTransactions)
    .set({ status: 'confirmed', resolvedAt: now, rawPurgeAfter: purgeAfter })
    .where(and(eq(draftTransactions.mergedInto, id), eq(draftTransactions.status, 'pending')));
  return { transactionId, keptImage };
}

/** Says a draft is not something to record. It stays, so the same capture is not offered again. */
export async function dismissDraft(database: Database, ws: WorkspaceContext, id: string): Promise<void> {
  const now = new Date().toISOString();
  const resolution = { status: 'dismissed' as const, resolvedAt: now, rawPurgeAfter: addDays(now.slice(0, 10), RAW_RETENTION_DAYS) };
  await database.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: draftTransactions.id })
      .from(draftTransactions)
      .where(and(eq(draftTransactions.workspaceId, ws.workspaceId), eq(draftTransactions.id, id), eq(draftTransactions.status, 'pending')));
    if (!row) return;
    await tx.update(draftTransactions).set(resolution).where(eq(draftTransactions.id, id));
    // The sightings folded into it go with it.
    await tx
      .update(draftTransactions)
      .set(resolution)
      .where(and(eq(draftTransactions.mergedInto, id), eq(draftTransactions.status, 'pending')));
  });
}

/**
 * Puts a resolved draft back in the queue — the same way back from Record and from Discard.
 *
 * It is what the toast's Undo calls. The transaction a confirm posted is not this function's business: the ledger
 * takes it back through `voidTransaction`, and the draft returns with no transaction of its own, ready to be read
 * again. The keeping date goes with the resolution, so a reopened draft's payload is not purged under it.
 */
export async function reopenDraft(database: Database, ws: WorkspaceContext, id: string): Promise<void> {
  await database.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: draftTransactions.id })
      .from(draftTransactions)
      .where(
        and(
          eq(draftTransactions.workspaceId, ws.workspaceId),
          eq(draftTransactions.id, id),
          // Only what was resolved: a pending draft has nothing to take back, and this must not touch its dates.
          ne(draftTransactions.status, 'pending'),
        ),
      );
    if (!row) return;
    const reopened = { status: 'pending' as const, transactionId: null, resolvedAt: null, rawPurgeAfter: null };
    await tx.update(draftTransactions).set(reopened).where(eq(draftTransactions.id, id));
    // The sightings folded into it come back with it, still folded in.
    await tx
      .update(draftTransactions)
      .set(reopened)
      .where(and(eq(draftTransactions.mergedInto, id), ne(draftTransactions.status, 'pending')));
  });
}

/**
 * The version of a transaction that stands now: an edit replaces a transaction with a new one (`replaces_transaction_id`),
 * so a row recorded and then edited is the last of that line. Null when the id is not in this workspace.
 */
export async function currentVersionOf(database: Database, ws: WorkspaceContext, id: string): Promise<{ id: string; status: string } | null> {
  let at = id;
  for (let step = 0; step < 100; step++) {
    const [next] = await database.db
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(eq(transactions.workspaceId, ws.workspaceId), eq(transactions.replacesTransactionId, at)));
    if (!next) break;
    at = next.id;
  }
  const [row] = await database.db
    .select({ id: transactions.id, status: transactions.status })
    .from(transactions)
    .where(and(eq(transactions.workspaceId, ws.workspaceId), eq(transactions.id, at)));
  return row ?? null;
}

/** What a take-back could not take back: the row, and why, in the words the screen says. */
export interface NotTakenBack {
  draftId: string;
  description: string;
  why: string;
}

/**
 * Takes back rows made together (the Mac table's paste, owner 2026-12-04) whole: each one recorded since — at the paste or
 * afterwards, edited since or not — has the transaction that stands for it now voided (one already deleted is left as
 * it is), and every row is then let go. A row that cannot be taken back is said, never left half done: the others still
 * go, and every row the paste made is let go whatever happened before it.
 */
export async function takeBackDrafts(database: Database, ws: WorkspaceContext, draftIds: readonly string[]): Promise<{ notTaken: NotTakenBack[]; voided: string[] }> {
  const notTaken: NotTakenBack[] = [];
  // The transactions voided here: what stood for each row recorded (its latest version).
  const voided: string[] = [];
  if (draftIds.length === 0) return { notTaken, voided };
  const rows = await database.db
    .select({ id: draftTransactions.id, status: draftTransactions.status, transactionId: draftTransactions.transactionId, description: draftTransactions.description })
    .from(draftTransactions)
    .where(and(eq(draftTransactions.workspaceId, ws.workspaceId), inArray(draftTransactions.id, [...draftIds])));
  try {
    for (const row of [...rows].reverse()) {
      if (row.status !== 'confirmed' || !row.transactionId) continue;
      try {
        const now = await currentVersionOf(database, ws, row.transactionId);
        if (now && now.status !== 'void') {
          await voidTransaction(database, ws, now.id);
          voided.push(now.id);
        }
        await reopenDraft(database, ws, row.id);
      } catch (error) {
        notTaken.push({ draftId: row.id, description: row.description, why: error instanceof Error ? error.message : String(error) });
      }
    }
  } finally {
    for (const row of rows) {
      if (notTaken.some((one) => one.draftId === row.id)) continue;
      await dismissDraft(database, ws, row.id);
    }
  }
  return { notTaken, voided };
}

/** Where a draft stands now — waiting, recorded or discarded — or null when it is not in this workspace. */
export async function draftStatusOf(database: Database, ws: WorkspaceContext, id: string): Promise<DraftRow['status'] | null> {
  const [row] = await database.db
    .select({ status: draftTransactions.status })
    .from(draftTransactions)
    .where(and(eq(draftTransactions.workspaceId, ws.workspaceId), eq(draftTransactions.id, id)));
  return row?.status ?? null;
}

/**
 * Deletes captured payloads whose keeping date has passed.
 *
 * A bank email or statement line kept for ever is a liability, not an asset. The draft itself stays;
 * only what the source said verbatim goes.
 */
export async function purgeExpiredPayloads(database: Database, ws: WorkspaceContext, today: string): Promise<number> {
  const stale = await database.db
    .select({ id: draftTransactions.id })
    .from(draftTransactions)
    .where(
      and(
        eq(draftTransactions.workspaceId, ws.workspaceId),
        isNotNull(draftTransactions.rawPayload),
        isNotNull(draftTransactions.rawPurgeAfter),
        lte(draftTransactions.rawPurgeAfter, today),
      ),
    );
  if (stale.length === 0) return 0;
  await database.db
    .update(draftTransactions)
    .set({ rawPayload: null })
    .where(inArray(draftTransactions.id, stale.map((row) => row.id)));
  return stale.length;
}

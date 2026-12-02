import { sql } from 'drizzle-orm';
import type { Database, Db, Tx } from '../database';
import { BookReadOnlyError, captureConfigOf, lineageOfTransaction, rowUpsertsTx, seatIsElsewhere, type SharedBook, withCapture, writeChangeSetsTx } from './capture';
import type { Op } from './types';
import { uuidv5 } from './uuidv5';

/*
 * What a workspace put away, by where it was recorded (0145, owner 2 Dec 2026: "each workspace's chart shows only what
 * was recorded in that workspace").
 *
 * In the owner's own workspaces every phone reads its own ledger: a transaction counts in the workspace it is filed in,
 * a trade in the workspace it was recorded in (`investment_trades.book_id`). In a shared workspace the money moved
 * through accounts the partner's phone does not have, so each buy, sale and move into or out of savings recorded there
 * travels as a `put_away` row — a date, a kind, a signed amount in its own currency and who recorded it, never an
 * account — and every phone, the recorder's own included, reads the workspace's Savings and Investments from those rows
 * alone. The two phones therefore always add up the same numbers.
 *
 * The rows are kept in step at the end of every db transaction that wrote a transaction (`refreshPutAwayTx`, called by
 * the capture session's flush), and once on opening the app (`refreshAllPutAway`), for a phone that missed one.
 */

const ENTITY = 'put_away';

/** A savings pot: still cash, but put away. A broker's cash and a holding are not: money there is counted when bought. */
export const SAVINGS_SUBTYPES: readonly string[] = ['savings', 'time_deposit'];
/** Everyday money: where a reserve (a goal's set-aside, a sinking fund's mark) is the only sign the money was put away. */
export const EVERYDAY_SUBTYPES: readonly string[] = ['cash', 'bank', 'ewallet', 'emoney', 'other_cash'];

const known = new WeakMap<Db, boolean>();

/** Whether migration 0145 has run here (the trade's workspace, the Net worth switch, book_accounts, shared_put_away). */
export async function putAwayTablesExist(db: Db): Promise<boolean> {
  if (known.get(db)) return true;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shared_put_away'`);
  const exists = rows.length > 0;
  if (exists) known.set(db, true);
  return exists;
}

/** One row of what a shared workspace put away. Signed: a buy or money into savings above nought, a sale or money out below. */
export interface PutAwayItem {
  itemId: string;
  occurredOn: string;
  kind: 'savings' | 'investment';
  amountMinor: number;
  currency: string;
}

/**
 * The workspace a posted transaction counts in for put-away: its trade's (a buy or a sale says where it was recorded),
 * else the one it is filed in, else the shared workspace it was recorded in as a redacted transfer, else — filed nowhere —
 * the owner's Personal workspace. Null only with no workspace at all.
 */
export async function putAwayBookOfTx(tx: Db, transactionId: string): Promise<string | null> {
  if (await putAwayTablesExist(tx)) {
    const [trade] = await tx.values<[string | null]>(sql`SELECT book_id FROM investment_trades WHERE transaction_id = ${transactionId} AND status = 'active' AND book_id IS NOT NULL LIMIT 1`);
    if (trade?.[0]) return trade[0];
  }
  const [filed] = await tx.values<[string]>(sql`SELECT book_id FROM book_transactions WHERE transaction_id = ${transactionId}`).catch(() => [] as [string][]);
  if (filed) return filed[0];
  const [shared] = await tx
    .values<[string]>(sql`SELECT book_id FROM shared_transfers WHERE transaction_id = ${transactionId} AND void = 0 ORDER BY book_id LIMIT 1`)
    .catch(() => [] as [string][]);
  if (shared) return shared[0];
  // Filed nowhere: moving the owner's own money, counted in the Personal workspace (personalBookIdTx's choice).
  const [personal] = await tx.values<[string]>(sql`
    SELECT b.id FROM books b JOIN transactions t ON t.workspace_id = b.workspace_id
    WHERE t.id = ${transactionId} AND b.archived_at IS NULL
    ORDER BY CASE WHEN b.kind = 'personal' THEN 0 ELSE 1 END, b.sort_order, b.created_at LIMIT 1`);
  return personal?.[0] ?? null;
}

/**
 * A row's id: one-way from the recorder's own transaction lineage, so the partner learns no local id (joint net worth
 * §10), and the same for every version of the transaction, so an edit changes the same row.
 */
function itemIdOf(lineageId: string, part: string): Promise<string> {
  return uuidv5(lineageId, `put-away:${part}`);
}

/**
 * One posted transaction's put-away, read from this phone's own accounts, under its lineage's ids (so an edit changes
 * the same rows): what came into savings accounts and time deposits less what left them, by currency, and — for a buy
 * or a sale — what was bought (with its fee and tax) or what the sale brought back. The same rules as
 * `savedAndInvestedIn`: an opening balance, a correction or money borrowed moves nothing into savings; a fund switch (two
 * trades on one transaction) stayed invested; a sale whose cash landed in savings stayed put away (neither half counts).
 * A partner's placeholder account is not this phone's, and a savings account planned as an investment is a holding.
 */
export async function itemsOfTransactionTx(tx: Db, lineageId: string, transactionId: string): Promise<PutAwayItem[]> {
  const [head] = await tx.values<[string, string]>(sql`SELECT occurred_on, status FROM transactions WHERE id = ${transactionId}`);
  if (!head || head[1] !== 'posted') return [];
  const occurredOn = head[0];
  const lines = await tx.values<[string, number, string, number, string, string, number, number]>(sql`
    SELECT e.account_id, e.amount_minor, e.currency, e.amount_base_minor, a.kind, a.subtype,
      EXISTS (SELECT 1 FROM asset_profiles p WHERE p.account_id = a.id AND p.plan_group = 'invest'),
      EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'book_member_accounts')
    FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.transaction_id = ${transactionId}`);
  const placeholders = lines.some((line) => Number(line[7]) === 1)
    ? new Set((await tx.values<[string]>(sql`SELECT account_id FROM book_member_accounts`)).map(([id]) => id))
    : new Set<string>();
  const savings = (accountId: string, kind: string, subtype: string, invest: number) =>
    kind === 'asset' && SAVINGS_SUBTYPES.includes(subtype) && Number(invest) === 0 && !placeholders.has(accountId);
  const savingsIds = new Set(lines.filter(([id, , , , kind, subtype, invest]) => savings(id, kind, subtype, invest)).map(([id]) => id));
  const trades = await tx.values<[string, string, string | null, number, number, number]>(sql`
    SELECT kind, account_id, cash_account_id, gross_minor, fee_minor, tax_minor FROM investment_trades WHERE transaction_id = ${transactionId} AND status = 'active'`);
  // A sale whose cash landed in savings: money moving from investments into savings, not new money put away.
  if (trades.some(([kind, , cash]) => kind === 'sell' && cash !== null && savingsIds.has(cash))) return [];
  const out: PutAwayItem[] = [];
  const leftOut = lines.some(([, , , base, kind, subtype]) => kind === 'equity' || (kind === 'liability' && (subtype === 'loan' || subtype === 'payable') && Number(base) < 0));
  if (!leftOut) {
    const byCurrency = new Map<string, number>();
    for (const [id, amount, currency] of lines) if (savingsIds.has(id)) byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + Number(amount));
    for (const [currency, amountMinor] of [...byCurrency].sort(([a], [b]) => a.localeCompare(b))) {
      if (amountMinor !== 0) out.push({ itemId: await itemIdOf(lineageId, `savings:${currency}`), occurredOn, kind: 'savings', amountMinor, currency });
    }
  }
  if (trades.length === 1) {
    const [kind, holdingId, , gross, fee, tax] = trades[0]!;
    const [holding] = await tx.values<[string | null]>(sql`SELECT currency FROM accounts WHERE id = ${holdingId}`);
    const [ws] = await tx.values<[string]>(sql`SELECT w.base_currency FROM workspaces w JOIN transactions t ON t.workspace_id = w.id WHERE t.id = ${transactionId}`);
    const currency = holding?.[0] ?? ws?.[0] ?? 'IDR';
    const amountMinor = kind === 'buy' ? Number(gross) + Number(fee) + Number(tax) : kind === 'sell' ? -(Number(gross) - Number(fee) - Number(tax)) : 0;
    if (amountMinor !== 0) out.push({ itemId: await itemIdOf(lineageId, 'investment'), occurredOn, kind: 'investment', amountMinor, currency });
  }
  return out;
}

interface Row {
  bookId: string;
  itemId: string;
  occurredOn: string;
  kind: string;
  amountMinor: number;
  currency: string;
  recordedBy: string;
  void: boolean;
}

async function rowsOfSourceTx(tx: Db, lineageId: string): Promise<Row[]> {
  const rows = await tx.values<[string, string, string, string, number, string, string, number]>(sql`
    SELECT book_id, item_id, occurred_on, kind, amount_minor, currency, recorded_by, void FROM shared_put_away WHERE source_id = ${lineageId}`);
  return rows.map(([bookId, itemId, occurredOn, kind, amountMinor, currency, recordedBy, isVoid]) => ({
    bookId,
    itemId,
    occurredOn,
    kind,
    amountMinor: Number(amountMinor),
    currency,
    recordedBy,
    void: Number(isVoid) === 1,
  }));
}

/** Writes (or voids) one row, captured for its shared workspace. A workspace no longer shared keeps its rows as they were. */
async function writeRowTx(tx: Db, bookId: string, memberId: string, lineageId: string, item: PutAwayItem | null, itemId: string): Promise<void> {
  try {
    await withCapture(tx, { entity: ENTITY, id: itemId, bookId }, () =>
      item
        ? tx.run(sql`
            INSERT INTO shared_put_away (book_id, item_id, occurred_on, kind, amount_minor, currency, recorded_by, void, source_id)
            VALUES (${bookId}, ${itemId}, ${item.occurredOn}, ${item.kind}, ${item.amountMinor}, ${item.currency}, ${memberId}, 0, ${lineageId})
            ON CONFLICT (book_id, item_id) DO UPDATE SET occurred_on = excluded.occurred_on, kind = excluded.kind, amount_minor = excluded.amount_minor,
              currency = excluded.currency, void = 0, source_id = excluded.source_id`)
        : tx.run(sql`UPDATE shared_put_away SET void = 1 WHERE book_id = ${bookId} AND item_id = ${itemId}`),
    );
  } catch (error) {
    if (!(error instanceof BookReadOnlyError)) throw error;
  }
}

/**
 * Keeps this phone's put_away rows in step with the transactions just written: for each touched lineage, the rows its
 * live transaction should have in the shared workspace it counts in (none when it counts in no shared workspace, or
 * was voided), and every other row it had — another workspace's, a currency gone — voided. `books`: the active shared
 * books this device writes to, with its member in each.
 */
export async function refreshPutAwayTx(tx: Db, books: readonly Pick<SharedBook, 'bookId' | 'memberId'>[], transactionIds: Iterable<string>): Promise<void> {
  if (books.length === 0 || !(await putAwayTablesExist(tx))) return;
  const memberOf = new Map(books.map((book) => [book.bookId, book.memberId]));
  const members = new Set(books.map((book) => book.memberId));
  // Only a transaction that touches a savings account or a time deposit, or carries a trade, can put anything away —
  // or ever have: a void or an edit still has its lines. Everything else (most writes) costs these queries alone.
  const ids = [...new Set(transactionIds)];
  const relevant = new Set<string>();
  for (let at = 0; at < ids.length; at += 400) {
    const slice = ids.slice(at, at + 400);
    const rows = await tx.values<[string]>(sql`
      SELECT DISTINCT e.transaction_id FROM entries e JOIN accounts a ON a.id = e.account_id
      WHERE e.transaction_id IN ${slice} AND a.kind = 'asset' AND a.subtype IN ${SAVINGS_SUBTYPES}
      UNION SELECT transaction_id FROM investment_trades WHERE transaction_id IN ${slice}`);
    for (const [id] of rows) relevant.add(id);
  }
  const heads = new Map<string, string | null>();
  for (const transactionId of ids) {
    if (!relevant.has(transactionId)) continue;
    const lineageId = await lineageOfTransaction(tx, transactionId);
    const [row] = await tx.values<[string]>(sql`SELECT status FROM transactions WHERE id = ${transactionId}`);
    if (row?.[0] === 'posted') heads.set(lineageId, transactionId);
    else if (!heads.has(lineageId)) heads.set(lineageId, null);
  }
  for (const [lineageId, head] of heads) {
    const bookId = head ? await putAwayBookOfTx(tx, head) : null;
    const memberId = bookId ? memberOf.get(bookId) : undefined;
    const wanted = head && bookId && memberId ? await itemsOfTransactionTx(tx, lineageId, head) : [];
    const had = (await rowsOfSourceTx(tx, lineageId)).filter((row) => members.has(row.recordedBy) && memberOf.get(row.bookId) === row.recordedBy);
    for (const row of had) {
      if (row.void || (row.bookId === bookId && wanted.some((item) => item.itemId === row.itemId))) continue;
      await writeRowTx(tx, row.bookId, row.recordedBy, lineageId, null, row.itemId);
    }
    if (!bookId || !memberId) continue;
    for (const item of wanted) {
      const same = had.find((row) => row.bookId === bookId && row.itemId === item.itemId);
      if (same && !same.void && same.occurredOn === item.occurredOn && same.kind === item.kind && same.amountMinor === item.amountMinor && same.currency === item.currency) continue;
      await writeRowTx(tx, bookId, memberId, lineageId, item, item.itemId);
    }
  }
}

/**
 * Every live transaction of this phone's that counts in an active shared workspace, kept in step: what opening the app
 * does, for a write a phone made while another device kept the workspace in step, or one from before 0145.
 */
export async function refreshAllPutAway(database: Database): Promise<void> {
  if (!(await putAwayTablesExist(database.db))) return;
  const books = await database.db
    .values<[string, string]>(sql`SELECT book_id, member_id FROM shared_books WHERE state = 'active'`)
    .catch(() => [] as [string, string][]);
  if (books.length === 0) return;
  // Another of the owner's devices keeps the workspace in step (Link my devices): its own open does this, so a row is
  // written where it is captured for the household, never only copied to that device unsent.
  if (await seatIsElsewhere(database.db)) return;
  const ids = new Set<string>();
  for (const [bookId] of books) {
    const rows = await database.db.values<[string]>(sql`
      SELECT transaction_id FROM investment_trades WHERE book_id = ${bookId} AND status = 'active' AND transaction_id IS NOT NULL
      UNION SELECT bt.transaction_id FROM book_transactions bt
        WHERE bt.book_id = ${bookId} AND EXISTS (SELECT 1 FROM entries e JOIN accounts a ON a.id = e.account_id
          WHERE e.transaction_id = bt.transaction_id AND a.kind = 'asset' AND a.subtype IN ${SAVINGS_SUBTYPES})
      UNION SELECT transaction_id FROM shared_transfers WHERE book_id = ${bookId} AND void = 0 AND transaction_id IS NOT NULL
      UNION SELECT source_id FROM shared_put_away WHERE book_id = ${bookId} AND void = 0 AND source_id IS NOT NULL`);
    for (const [id] of rows) ids.add(id);
  }
  // A row's source is its lineage's root: its live transaction is the one that took its place.
  const live = new Set<string>();
  for (const id of ids) {
    const [posted] = await database.db.values<[string]>(sql`
      WITH RECURSIVE later(id) AS (SELECT ${id} UNION ALL SELECT t.id FROM transactions t JOIN later l ON t.replaces_transaction_id = l.id)
      SELECT t.id FROM later l JOIN transactions t ON t.id = l.id WHERE t.status = 'posted' LIMIT 1`);
    live.add(posted?.[0] ?? id);
  }
  if (live.size === 0) return;
  await database.transaction((tx) => refreshPutAwayTx(tx, books.map(([bookId, memberId]) => ({ bookId, memberId })), live));
}

/** A shared workspace's put_away rows over a period, every member's, as every phone reads them. */
export async function sharedPutAwayIn(db: Db, bookId: string, range: { from: string; to: string }): Promise<PutAwayItem[]> {
  if (!(await putAwayTablesExist(db))) return [];
  const rows = await db.values<[string, string, string, number, string]>(sql`
    SELECT item_id, occurred_on, kind, amount_minor, currency FROM shared_put_away
    WHERE book_id = ${bookId} AND void = 0 AND occurred_on >= ${range.from} AND occurred_on <= ${range.to}`);
  return rows.map(([itemId, occurredOn, kind, amountMinor, currency]) => ({ itemId, occurredOn, kind: kind as PutAwayItem['kind'], amountMinor: Number(amountMinor), currency }));
}

/** Where repair R15 keeps the devices it has sent the book's put_away rows to; cleared whenever one is held. */
export const putAwayCrossedKey = (bookId: string) => `repair.put-away-crossed.v1.${bookId}`;

/** A put_away op (0145): an entity a build before `PUT_AWAY_MIN_APP_VERSION` does not know. */
export const isPutAwayOp = (op: Op): boolean => op.entity === ENTITY;

/** R15's sending: this phone's own put_away rows in the book, at the clocks each field is held at. */
export async function resendPutAwayTx(tx: Tx, database: Database, book: SharedBook): Promise<number> {
  const rows = (await rowUpsertsTx(tx, book, ENTITY)).filter((op) => op.op === 'upsert' && op.fields.recordedBy === book.memberId);
  const ops: Op[] = [];
  for (const row of rows) {
    if (row.op !== 'upsert') continue;
    const clocks: Record<string, string> = {};
    for (const field of Object.keys(row.fields)) {
      const [clock] = await tx.values<[string]>(sql`
        SELECT hlc FROM sync_field_clocks WHERE book_id = ${book.bookId} AND entity = ${ENTITY} AND id = ${row.id} AND field = ${field}`);
      if (clock) clocks[field] = clock[0];
    }
    ops.push(Object.keys(clocks).length === Object.keys(row.fields).length ? { ...row, changed: [], clocks } : row);
  }
  await writeChangeSetsTx(tx, captureConfigOf(database), book, ops);
  return ops.length;
}

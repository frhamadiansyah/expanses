import { sql } from 'drizzle-orm';
import type { Database, Db, Tx } from '../database';
import { asResentTx, BookReadOnlyError, captureConfigOf, lineageOfTransaction, rowResendTx, rowUpsertsTx, type SharedBook, withCapture, writeChangeSetsTx } from './capture';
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
 * the capture session's flush), and once on opening the app (`refreshAllPutAway`), for a phone that missed one. A
 * member's reserves — goals shared with the workspace, its budgets' and bills' sinking funds, a fund's share of its
 * savings account — travel as month rows of their own (put-away-reserves.ts), so no phone reads them from its own ledger.
 *
 * Only what was filed in a shared workspace is ever sent (review I1): a transaction filed there (`book_transactions`, or
 * a redacted transfer recorded there), a trade put there. What was filed nowhere counts in the owner's Personal
 * workspace — never in a shared one, even when Personal itself is shared: there it counts owner-wide alone.
 */

const ENTITY = 'put_away';

/**
 * A savings pot: still cash, but put away — a broker's cash (an RDN, 'fund') too (owner, 7 Dec 2026, mockup
 * 2026-12-07-shares-earlier-money.html, option 1): money moved there is put away the month it moves, and a buy paid from
 * it was counted then (`BROKER_CASH_SUBTYPES`). A holding is not: money there is counted when bought.
 */
export const SAVINGS_SUBTYPES: readonly string[] = ['savings', 'time_deposit', 'fund'];
/** A broker's cash: a buy paid from it is money that stayed put away, neither out of savings nor bought (owner, 7 Dec 2026). */
export const BROKER_CASH_SUBTYPES: readonly string[] = ['fund'];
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
  kind: PutAwayKind;
  amountMinor: number;
  currency: string;
}

/**
 * What a row is: money into or out of savings, a buy or a sale, or — a month's row, dated on the month's last day, in
 * the workspace's money — a member's reserves for goals shared there, for its budgets' and bills' sinking funds, and a
 * budget fund's share of what moved into its savings account (which the Debts & savings split leaves out of put away).
 */
export type PutAwayKind = 'savings' | 'investment' | ReserveKind;
export type ReserveKind = 'goal_reserve' | 'fund_reserve' | 'bill_fund_reserve' | 'fund_share';
export const RESERVE_KINDS: readonly ReserveKind[] = ['goal_reserve', 'fund_reserve', 'bill_fund_reserve', 'fund_share'];

/**
 * Where what was filed nowhere counts: the owner's Personal workspace (as `personalBookIdTx` picks it) — but never a
 * workspace shared with a household (review I1), whatever its kind: null then, and it counts owner-wide alone.
 */
export async function personalFallbackTx(tx: Db, workspaceId: string): Promise<string | null> {
  const [row] = await tx.values<[string]>(sql`
    SELECT b.id FROM books b WHERE b.workspace_id = ${workspaceId} AND b.archived_at IS NULL
    ORDER BY CASE WHEN b.kind = 'personal' THEN 0 ELSE 1 END, b.sort_order, b.created_at LIMIT 1`);
  if (!row) return null;
  const shared = await tx.values(sql`SELECT 1 FROM shared_books WHERE book_id = ${row[0]} LIMIT 1`).catch(() => [] as unknown[]);
  return shared.length > 0 ? null : row[0];
}

/** What the put-away of a batch of transactions is read from, each read once for the whole batch. */
interface Facts {
  tx: Map<string, { occurredOn: string; status: string; workspaceId: string }>;
  lines: Map<string, { accountId: string; amountMinor: number; currency: string; baseMinor: number; kind: string; subtype: string; invest: boolean }[]>;
  trades: Map<string, { kind: string; accountId: string; cashAccountId: string | null; grossMinor: number; feeMinor: number; taxMinor: number; bookId: string | null }[]>;
  filed: Map<string, string>;
  sharedFiled: Map<string, string>;
  placeholders: Set<string>;
  holdingCurrency: Map<string, string | null>;
  baseCurrency: Map<string, string>;
  personal: Map<string, string | null>;
}

async function factsOfTx(tx: Db, ids: readonly string[]): Promise<Facts> {
  const facts: Facts = {
    tx: new Map(),
    lines: new Map(),
    trades: new Map(),
    filed: new Map(),
    sharedFiled: new Map(),
    placeholders: new Set(),
    holdingCurrency: new Map(),
    baseCurrency: new Map(),
    personal: new Map(),
  };
  const withBook = await putAwayTablesExist(tx);
  for (let at = 0; at < ids.length; at += 400) {
    const slice = ids.slice(at, at + 400);
    for (const [id, occurredOn, status, workspaceId] of await tx.values<[string, string, string, string]>(sql`SELECT id, occurred_on, status, workspace_id FROM transactions WHERE id IN ${slice}`)) {
      facts.tx.set(id, { occurredOn, status, workspaceId });
    }
    for (const [transactionId, accountId, amountMinor, currency, baseMinor, kind, subtype, invest] of await tx.values<[string, string, number, string, number, string, string, number]>(sql`
      SELECT e.transaction_id, e.account_id, e.amount_minor, e.currency, e.amount_base_minor, a.kind, a.subtype,
        EXISTS (SELECT 1 FROM asset_profiles p WHERE p.account_id = a.id AND p.plan_group = 'invest')
      FROM entries e JOIN accounts a ON a.id = e.account_id WHERE e.transaction_id IN ${slice}`)) {
      const list = facts.lines.get(transactionId) ?? [];
      list.push({ accountId, amountMinor: Number(amountMinor), currency, baseMinor: Number(baseMinor), kind, subtype, invest: Number(invest) === 1 });
      facts.lines.set(transactionId, list);
    }
    const trades = await tx.values<[string, string, string, string | null, number, number, number, string | null]>(
      withBook
        ? sql`SELECT transaction_id, kind, account_id, cash_account_id, gross_minor, fee_minor, tax_minor, book_id FROM investment_trades WHERE transaction_id IN ${slice} AND status = 'active'`
        : sql`SELECT transaction_id, kind, account_id, cash_account_id, gross_minor, fee_minor, tax_minor, NULL FROM investment_trades WHERE transaction_id IN ${slice} AND status = 'active'`,
    );
    for (const [transactionId, kind, accountId, cashAccountId, grossMinor, feeMinor, taxMinor, bookId] of trades) {
      const list = facts.trades.get(transactionId) ?? [];
      list.push({ kind, accountId, cashAccountId, grossMinor: Number(grossMinor), feeMinor: Number(feeMinor), taxMinor: Number(taxMinor), bookId });
      facts.trades.set(transactionId, list);
      facts.holdingCurrency.set(accountId, null);
    }
    for (const [id, bookId] of await tx.values<[string, string]>(sql`SELECT transaction_id, book_id FROM book_transactions WHERE transaction_id IN ${slice}`).catch(() => [] as [string, string][])) facts.filed.set(id, bookId);
    for (const [id, bookId] of await tx
      .values<[string, string]>(sql`SELECT transaction_id, book_id FROM shared_transfers WHERE transaction_id IN ${slice} AND void = 0 ORDER BY book_id DESC`)
      .catch(() => [] as [string, string][])) {
      facts.sharedFiled.set(id, bookId);
    }
  }
  const holdings = [...facts.holdingCurrency.keys()];
  for (let at = 0; at < holdings.length; at += 400) {
    for (const [id, currency] of await tx.values<[string, string | null]>(sql`SELECT id, currency FROM accounts WHERE id IN ${holdings.slice(at, at + 400)}`)) facts.holdingCurrency.set(id, currency);
  }
  for (const [id] of await tx.values<[string]>(sql`SELECT account_id FROM book_member_accounts`).catch(() => [] as [string][])) facts.placeholders.add(id);
  for (const workspaceId of new Set([...facts.tx.values()].map((row) => row.workspaceId))) {
    const [base] = await tx.values<[string]>(sql`SELECT base_currency FROM workspaces WHERE id = ${workspaceId}`);
    facts.baseCurrency.set(workspaceId, base?.[0] ?? 'IDR');
    facts.personal.set(workspaceId, await personalFallbackTx(tx, workspaceId));
  }
  return facts;
}

/**
 * The workspace a posted transaction counts in for put-away: its trade's (a buy or a sale says where it was recorded),
 * else the one it is filed in, else the shared workspace it was recorded in as a redacted transfer, else — filed nowhere —
 * the owner's Personal workspace when it is not shared (`personalFallbackTx`). Null: no workspace of one's own.
 */
function bookOf(facts: Facts, transactionId: string): string | null {
  const trade = (facts.trades.get(transactionId) ?? []).find((row) => row.bookId);
  if (trade) return trade.bookId;
  const filed = facts.filed.get(transactionId) ?? facts.sharedFiled.get(transactionId);
  if (filed) return filed;
  const owner = facts.tx.get(transactionId)?.workspaceId;
  return owner ? (facts.personal.get(owner) ?? null) : null;
}

/** `bookOf`, for one transaction. */
export async function putAwayBookOfTx(tx: Db, transactionId: string): Promise<string | null> {
  return bookOf(await factsOfTx(tx, [transactionId]), transactionId);
}

/**
 * A row's id: one-way from the recorder's own transaction lineage, so the partner learns no local id (joint net worth
 * §10), and the same for every version of the transaction, so an edit changes the same row.
 */
function itemIdOf(lineageId: string, part: string): Promise<string> {
  // Under a fixed namespace, so any lineage id — a held one included — names its row.
  return uuidv5(ITEM_NAMESPACE, `${lineageId}:${part}`);
}

/** The put_away rows' own namespace (a fixed, invented uuid). */
const ITEM_NAMESPACE = '6f1d2c3a-0145-5a5e-9c1e-7075742d6177';

/**
 * One posted transaction's put-away, read from this phone's own accounts, under its lineage's ids (so an edit changes
 * the same rows): what came into savings accounts and time deposits less what left them, by currency, and — for a buy
 * or a sale — what was bought (with its fee and tax) or what the sale brought back. The same rules as
 * `savedAndInvestedIn`: an opening balance, a correction or money borrowed moves nothing into savings; a fund switch (two
 * trades on one transaction) stayed invested; a sale whose cash landed in savings, and a buy paid from a broker's cash,
 * stayed put away (neither half counts).
 * A partner's placeholder account is not this phone's, and a savings account planned as an investment is a holding.
 */
async function itemsOf(facts: Facts, lineageId: string, transactionId: string): Promise<PutAwayItem[]> {
  const head = facts.tx.get(transactionId);
  if (!head || head.status !== 'posted') return [];
  const occurredOn = head.occurredOn;
  const lines = facts.lines.get(transactionId) ?? [];
  const savingsIds = new Set(
    lines.filter((line) => line.kind === 'asset' && SAVINGS_SUBTYPES.includes(line.subtype) && !line.invest && !facts.placeholders.has(line.accountId)).map((line) => line.accountId),
  );
  const trades = facts.trades.get(transactionId) ?? [];
  // A sale whose cash landed in savings: money moving from investments into savings, not new money put away.
  if (trades.some((trade) => trade.kind === 'sell' && trade.cashAccountId !== null && savingsIds.has(trade.cashAccountId))) return [];
  // A buy paid from a broker's cash: put away when the money moved there, so neither out of savings nor bought.
  const brokerCash = new Set(lines.filter((line) => savingsIds.has(line.accountId) && BROKER_CASH_SUBTYPES.includes(line.subtype)).map((line) => line.accountId));
  if (trades.some((trade) => trade.kind === 'buy' && trade.cashAccountId !== null && brokerCash.has(trade.cashAccountId))) return [];
  const out: PutAwayItem[] = [];
  const leftOut = lines.some((line) => line.kind === 'equity' || (line.kind === 'liability' && (line.subtype === 'loan' || line.subtype === 'payable') && line.baseMinor < 0));
  if (!leftOut) {
    const byCurrency = new Map<string, number>();
    for (const line of lines) if (savingsIds.has(line.accountId)) byCurrency.set(line.currency, (byCurrency.get(line.currency) ?? 0) + line.amountMinor);
    for (const [currency, amountMinor] of [...byCurrency].sort(([a], [b]) => a.localeCompare(b))) {
      if (amountMinor !== 0) out.push({ itemId: await itemIdOf(lineageId, `savings:${currency}`), occurredOn, kind: 'savings', amountMinor, currency });
    }
  }
  if (trades.length === 1) {
    const trade = trades[0]!;
    const currency = facts.holdingCurrency.get(trade.accountId) ?? facts.baseCurrency.get(head.workspaceId) ?? 'IDR';
    const amountMinor = trade.kind === 'buy' ? trade.grossMinor + trade.feeMinor + trade.taxMinor : trade.kind === 'sell' ? -(trade.grossMinor - trade.feeMinor - trade.taxMinor) : 0;
    if (amountMinor !== 0) out.push({ itemId: await itemIdOf(lineageId, 'investment'), occurredOn, kind: 'investment', amountMinor, currency });
  }
  return out;
}

/** `itemsOf`, for one transaction. */
export async function itemsOfTransactionTx(tx: Db, lineageId: string, transactionId: string): Promise<PutAwayItem[]> {
  return itemsOf(await factsOfTx(tx, [transactionId]), lineageId, transactionId);
}

export interface Row {
  bookId: string;
  itemId: string;
  occurredOn: string;
  kind: string;
  amountMinor: number;
  currency: string;
  recordedBy: string;
  void: boolean;
}

/** Every row standing for one of these lineages, by lineage. */
async function rowsOfSourcesTx(tx: Db, lineageIds: readonly string[]): Promise<Map<string, Row[]>> {
  const out = new Map<string, Row[]>();
  for (let at = 0; at < lineageIds.length; at += 400) {
    const slice = lineageIds.slice(at, at + 400);
    const rows = await tx.values<[string, string, string, string, number, string, string, number, string]>(sql`
      SELECT book_id, item_id, occurred_on, kind, amount_minor, currency, recorded_by, void, source_id FROM shared_put_away WHERE source_id IN ${slice}`);
    for (const row of rows) out.set(row[8], [...(out.get(row[8]) ?? []), rowOf(row)]);
  }
  return out;
}

function rowOf([bookId, itemId, occurredOn, kind, amountMinor, currency, recordedBy, isVoid]: [string, string, string, string, number, string, string, number, ...unknown[]]): Row {
  return {
    bookId,
    itemId,
    occurredOn,
    kind,
    amountMinor: Number(amountMinor),
    currency,
    recordedBy,
    void: Number(isVoid) === 1,
  };
}

/** A member's own rows of one shared workspace, of the kinds given, dated within the window. */
export async function ownRowsTx(tx: Db, bookId: string, memberId: string, kinds: readonly PutAwayKind[], window: { from: string; to: string }): Promise<Row[]> {
  const rows = await tx.values<[string, string, string, string, number, string, string, number]>(sql`
    SELECT book_id, item_id, occurred_on, kind, amount_minor, currency, recorded_by, void FROM shared_put_away
    WHERE book_id = ${bookId} AND recorded_by = ${memberId} AND kind IN ${kinds} AND occurred_on >= ${window.from} AND occurred_on <= ${window.to}`);
  return rows.map(rowOf);
}

/** Whether a row already says what an item says. */
export const sameRow = (row: Row, item: PutAwayItem) =>
  !row.void && row.occurredOn === item.occurredOn && row.kind === item.kind && row.amountMinor === item.amountMinor && row.currency === item.currency;

/**
 * Writes (or voids) one row, captured for its shared workspace. A workspace no longer shared keeps its rows as they
 * were. `source`: the recorder's own transaction lineage; null for a month's reserve row.
 */
export async function writeRowTx(tx: Db, bookId: string, memberId: string, source: string | null, item: PutAwayItem | null, itemId: string): Promise<void> {
  try {
    await withCapture(tx, { entity: ENTITY, id: itemId, bookId }, () =>
      item
        ? tx.run(sql`
            INSERT INTO shared_put_away (book_id, item_id, occurred_on, kind, amount_minor, currency, recorded_by, void, source_id)
            VALUES (${bookId}, ${itemId}, ${item.occurredOn}, ${item.kind}, ${item.amountMinor}, ${item.currency}, ${memberId}, 0, ${source})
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
export async function refreshPutAwayTx(
  tx: Db,
  books: readonly Pick<SharedBook, 'bookId' | 'memberId'>[],
  transactionIds: Iterable<string>,
  /** Each transaction's lineage, when the caller already knows it (the app's open): not looked up again. */
  lineages?: ReadonlyMap<string, string>,
): Promise<void> {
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
  const statuses = new Map<string, string>();
  const chosen = ids.filter((id) => relevant.has(id));
  for (let at = 0; at < chosen.length; at += 400) {
    for (const [id, status] of await tx.values<[string, string]>(sql`SELECT id, status FROM transactions WHERE id IN ${chosen.slice(at, at + 400)}`)) statuses.set(id, status);
  }
  const heads = new Map<string, string | null>();
  for (const transactionId of chosen) {
    const lineageId = lineages?.get(transactionId) ?? (await lineageOfTransaction(tx, transactionId));
    if (statuses.get(transactionId) === 'posted') heads.set(lineageId, transactionId);
    else if (!heads.has(lineageId)) heads.set(lineageId, null);
  }
  const existing = await rowsOfSourcesTx(tx, [...heads.keys()]);
  const facts = await factsOfTx(tx, [...heads.values()].filter((head): head is string => head !== null));
  for (const [lineageId, head] of heads) {
    const bookId = head ? bookOf(facts, head) : null;
    const memberId = bookId ? memberOf.get(bookId) : undefined;
    const wanted = head && bookId && memberId ? await itemsOf(facts, lineageId, head) : [];
    const had = (existing.get(lineageId) ?? []).filter((row) => members.has(row.recordedBy) && memberOf.get(row.bookId) === row.recordedBy);
    for (const row of had) {
      if (row.void || (row.bookId === bookId && wanted.some((item) => item.itemId === row.itemId))) continue;
      await writeRowTx(tx, row.bookId, row.recordedBy, lineageId, null, row.itemId);
    }
    if (!bookId || !memberId) continue;
    for (const item of wanted) {
      const same = had.find((row) => row.bookId === bookId && row.itemId === item.itemId);
      if (same && sameRow(same, item)) continue;
      await writeRowTx(tx, bookId, memberId, lineageId, item, item.itemId);
    }
  }
}

/**
 * A workspace going away (deleted or erased, review I3): its trades are Personal's from now on — or nobody's (read
 * owner-wide) when Personal is shared, as a trade filed nowhere is — the accounts it held are the owner's again, and
 * its put_away rows go with it.
 */
export async function forgetBookPutAwayTx(tx: Db, workspaceId: string, bookId: string): Promise<void> {
  if (!(await putAwayTablesExist(tx))) return;
  const fallback = await personalFallbackTx(tx, workspaceId);
  await tx.run(sql`UPDATE investment_trades SET book_id = ${fallback === bookId ? null : fallback} WHERE book_id = ${bookId}`);
  await tx.run(sql`DELETE FROM book_accounts WHERE book_id = ${bookId}`);
  await tx.run(sql`DELETE FROM shared_put_away WHERE book_id = ${bookId}`);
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
  // Each as a resend sends a row (`asResentTx`): it exists from its own clock, never the resend's (fix/resend-row-clock).
  const resend = await rowResendTx(tx, book);
  const ops: Op[] = [];
  for (const row of rows) {
    if (row.op !== 'upsert') continue;
    const clocks: Record<string, string> = {};
    for (const field of Object.keys(row.fields)) {
      const [clock] = await tx.values<[string]>(sql`
        SELECT hlc FROM sync_field_clocks WHERE book_id = ${book.bookId} AND entity = ${ENTITY} AND id = ${row.id} AND field = ${field}`);
      if (clock) clocks[field] = clock[0];
    }
    const resent = await asResentTx(tx, resend, Object.keys(clocks).length === Object.keys(row.fields).length ? { ...row, changed: [], clocks } : row);
    if (resent) ops.push(resent);
  }
  await writeChangeSetsTx(tx, captureConfigOf(database), book, ops);
  return ops.length;
}

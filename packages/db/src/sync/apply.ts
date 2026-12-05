import { settleTwicePaidBillsTx } from '../repos/bill-settle';
import { BILL_KEY } from '../repos/bill-months';
import { currencyInfo, type PostingLine, uuidv7 } from '@expanses/core';
import { sql, type SQL } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db, Tx } from '../database';
import { postTransactionTx, replaceTransactionTx, voidTransactionTx, type PostTransactionInput } from '../repos/ledger';
import { categoryInUseMessage, categoryUsesTx, removeCategorySettingsTx } from '../repos/category-delete';
import { activeNetWorthGroup } from '../repos/net-worth-sharing';
import { dayOrderExists } from '../repos/day-order-column';
import { exactExists, exactForLinesTx, exactForTransactionTx } from '../repos/exact-column';
import { markForeignDirtyTx } from '../repos/fx-pending';
import { bookSplitsExist, excludedLinesTx } from '../repos/book-splits';
import { ensureUncategorisedRowTx } from '../repos/uncategorised';
import { budgetAmountsExist, budgetSharesExist } from '../repos/share-tables';
import { authorReadsAmountsTx, reconcileBudgetAmountsTx } from './budget-amounts';
import { purchaseSpreadsExist, readPurchaseSpread } from '../repos/instalment-spending';
import { addPendingSummaryGoalsTx, isRevivable, paidFromOf, projectPurchase, rememberLastHeadTx, ROW_CLOCK, withCapturePaused, type PaidFrom, type PurchaseFields, type PurchaseMoney } from './capture';
import { decodeHlc, driftBlocks, receiveHlc } from './hlc';
import {
  AuthorityError,
  authorMemberOf,
  decideOpsTx,
  eventBookWorkspaceOf,
  groupLogWorkspaceOf,
  NO_REVIVE,
  viewMember,
  introductionRefusal,
  recordRemovalTx,
  removalRefusal,
  removedInView,
  viewDevice,
  wasRefused,
} from './authority';
import { openSealedKey } from './crypto';
import { deviceIdOf } from './relay-signing';
import { MissingEpochKeyError, verifyEntry, type ChangeLogEntry, type Sealer } from './seal';
import { entityOf, NEVER_SYNCED_COLUMNS, parseOpId, type RowEntity } from './shared-entities';
import { adoptRowTx, freeTransactionIdTx, HeldElsewhere, rowPlaceTx } from './held';
import { ownPlaceForLabelTx } from './own-account';
import type { ChangeSet, Op, SequencedEntry, SyncTransport } from './types';
import { keepClocksTx, type SeenLog } from './seed';
import { postTransferSideTx } from './net-worth/transfers';
import { EVENT_ENTITIES } from './events/authority';
import { goalLinkOfTx, goalOfRowTx, goalOpDroppedTx, goalOpRefusalTx, noteGoalLinkTx } from './goals/scope';
import { dropOthersLinesTx, followGoalLeaveTx, followGoalShareTx, followMemberGoneTx, memberInBookTx } from './goals/follow';
import { restoreRefusedOwnEventOpTx } from './events/log-rows';
import { type EventPostingKind, followEventOpTx, followSharedEventTx, recordsReadingTx } from '../repos/shared-event-postings';
import { fundAccountIn, isPrivateFundAccount } from './private-fund';
import { type BillFundAccount, billFundAccountIn, billFundClashTx, endedRoundOfTx, heldFundAccountOfBillTx, noteRefiledEntriesTx } from './bill-funds';

/*
 * Apply and merge (household-sharing spec §7). The pull loop reads the relay's log from this device's cursor, and
 * applies each change-set in one db transaction with the cursor's advance, capture switched off (§7.2): what it writes
 * was emitted by the device that made the change, so it never re-emits.
 *
 * The merge (§7.3): per field, the later hlc wins (`sync_field_clocks`); money is one atom (`purchase.money`); void
 * wins; a tombstone ends an entity keyed by its own id for ever, while one keyed by anything else (`isRevivable`)
 * comes back when it is made again with a later hlc (controller ruling); structure never destroys money
 * (Uncategorised); a change-set applied again wins no field.
 */

/** Everything apply needs to know about the book on this device. */
export interface BookContext {
  bookId: string;
  /** The local workspace, whose id apply stamps on every row it inserts (§4.1). */
  ws: WorkspaceContext;
  /** This device's member in the book. */
  memberId: string;
  /** The book's currency, which is every member's workspace currency (ruled O3). */
  currency: string;
}

export async function bookContextTx(tx: Db, bookId: string): Promise<BookContext> {
  let [row] = await tx.values<[string, string, string, string]>(sql`
    SELECT b.workspace_id, w.base_currency, b.base_currency, s.member_id
    FROM books b JOIN workspaces w ON w.id = b.workspace_id JOIN shared_books s ON s.book_id = b.id
    WHERE b.id = ${bookId}`);
  if (!row) {
    // A net-worth group log (joint-net-worth §4, task 4) has no `books` row: its workspace and currency are those of
    // the workspace it belongs to on this device (`nw_group_books`), and its member is this device's in the group log.
    [row] = await tx.values<[string, string, string, string]>(sql`
      SELECT b.workspace_id, w.base_currency, b.base_currency, s.member_id
      FROM nw_group_books g JOIN books b ON b.id = g.book_id JOIN workspaces w ON w.id = b.workspace_id JOIN shared_books s ON s.book_id = g.group_book_id
      WHERE g.group_book_id = ${bookId}`);
  }
  if (!row) {
    // A shared event's relay book (shared events §3) has no `books` row either: it is held in the workspace this phone
    // recorded when it shared or joined the event (`event_books`), in that workspace's currency.
    try {
      [row] = await tx.values<[string, string, string, string]>(sql`
        SELECT e.workspace_id, w.base_currency, w.base_currency, s.member_id
        FROM event_books e JOIN workspaces w ON w.id = e.workspace_id JOIN shared_books s ON s.book_id = e.book_id
        WHERE e.book_id = ${bookId}`);
    } catch {
      // a database from before migration 0069
    }
  }
  if (!row) throw new Error(`Book ${bookId} is not shared on this device`);
  const [workspaceId, baseCurrency, currency, memberId] = row;
  return { bookId, ws: { workspaceId, baseCurrency }, memberId, currency };
}

/* ------------------------------------------------------------------ clocks */

async function clockOf(tx: Db, ctx: BookContext, entity: string, id: string, field: string): Promise<string | null> {
  const rows = await tx.values<[string]>(
    sql`SELECT hlc FROM sync_field_clocks WHERE book_id = ${ctx.bookId} AND entity = ${entity} AND id = ${id} AND field = ${field}`,
  );
  return rows[0]?.[0] ?? null;
}

async function setClock(tx: Db, ctx: BookContext, entity: string, id: string, field: string, hlc: string): Promise<void> {
  await tx.run(
    sql`INSERT INTO sync_field_clocks (book_id, entity, id, field, hlc) VALUES (${ctx.bookId}, ${entity}, ${id}, ${field}, ${hlc}) ON CONFLICT (book_id, entity, id, field) DO UPDATE SET hlc = excluded.hlc`,
  );
}

async function tombstoneOf(tx: Db, ctx: BookContext, entity: string, id: string): Promise<string | null> {
  const rows = await tx.values<[string]>(sql`SELECT hlc FROM sync_tombstones WHERE book_id = ${ctx.bookId} AND entity = ${entity} AND id = ${id}`);
  return rows[0]?.[0] ?? null;
}

async function setTombstone(tx: Db, ctx: BookContext, entity: string, id: string, hlc: string, last: Record<string, unknown> | null = null): Promise<void> {
  await tx.run(
    sql`INSERT INTO sync_tombstones (book_id, entity, id, hlc, last_json) VALUES (${ctx.bookId}, ${entity}, ${id}, ${hlc}, ${last ? JSON.stringify(last) : null}) ON CONFLICT (book_id, entity, id) DO UPDATE SET hlc = max(hlc, excluded.hlc), last_json = coalesce(excluded.last_json, last_json)`,
  );
}

/** The values a revivable row had when it was deleted here, kept beside its tombstone (§7.2). */
async function retainedOf(tx: Db, ctx: BookContext, entity: string, id: string): Promise<Record<string, unknown>> {
  const rows = await tx.values<[string | null]>(sql`SELECT last_json FROM sync_tombstones WHERE book_id = ${ctx.bookId} AND entity = ${entity} AND id = ${id}`);
  return rows[0]?.[0] ? (JSON.parse(rows[0][0]) as Record<string, unknown>) : {};
}

/** A row's synced field values, by field name (a revivable entity's fields are all plain columns). */
async function rowValuesOf(tx: Db, entity: RowEntity, where: SQL): Promise<Record<string, unknown>> {
  const fields = Object.entries(entity.fields);
  if (fields.length === 0) return {};
  const [row] = await tx.values<unknown[]>(sql`SELECT ${sql.raw(fields.map(([, c]) => c).join(', '))} FROM ${sql.raw(entity.table)} WHERE ${where}`);
  return row ? Object.fromEntries(fields.map(([f], i) => [f, row[i]])) : {};
}

/**
 * The clock a carried field is sent at (`op.clocks`), never later than its change-set (re-review, NEW-1): an honest
 * sender's clocks come from its own `sync_field_clocks` and are never ahead of the hlc it seals them under, so one that
 * is — a modified client pinning a field with a far-future clock — is taken at the change-set's hlc, alike on every device.
 */
export function carriedAt(at: string | undefined, hlc: string): string | undefined {
  return at !== undefined && at > hlc ? hlc : at;
}

/**
 * A purchase op's fields that beat their clocks (rule 1): no clock yet, or an older one, each field at the change-set's
 * hlc when the op names it as changed, else at the clock `clocks` gives it (a seed or a rejoin sending what it kept at
 * its own clock, recovery review N2). A field with neither does not compete.
 */
async function purchaseWinnersOf(
  tx: Db,
  ctx: BookContext,
  op: Extract<Op, { op: 'upsert' }>,
  hlc: string,
  authorDevice?: string,
): Promise<Map<string, { value: unknown; hlc: string }>> {
  const winners = new Map<string, { value: unknown; hlc: string }>();
  const named = op.changed ?? Object.keys(op.fields);
  for (const [field, value] of Object.entries(op.fields)) {
    const at = named.includes(field) ? hlc : carriedAt(op.clocks?.[field], hlc);
    if (at === undefined) continue;
    const clock = await clockOf(tx, ctx, op.entity, op.id, field);
    if (clock === null || at > clock) winners.set(field, { value, hlc: at });
    // A bill link resent at the clock it went at (the repair) ties with it here. The clock's author — the member, on any
    // of their devices, a restored phone's new one included (fix round 5) — wins the tie: their own word, resent, is
    // written over what this phone holds under that clock, so a phone whose build took the clock without writing the
    // link (117) writes it now. A tie from anyone else, or a device not known here, changes nothing: what is here may be
    // this phone's own old link, and it is no one else's to overturn. The same value again changes nothing.
    else if (field === 'billLink' && at === clock && authorDevice !== undefined && (await sameMemberTx(tx, ctx.bookId, decodeHlc(clock).deviceId, authorDevice))) {
      winners.set(field, { value, hlc: at });
    }
  }
  return winners;
}

/** The member a device of this book is (or was: a removed device is still known), or null for one not known here. */
export async function memberOfDeviceTx(tx: Db, bookId: string, deviceId: string): Promise<string | null> {
  const [row] = await tx.values<[string]>(sql`SELECT member_id FROM book_devices WHERE book_id = ${bookId} AND device_id = ${deviceId}`).catch(() => []);
  return row?.[0] ?? null;
}

/** Whether two devices are both known here as the same member of the book. */
async function sameMemberTx(tx: Db, bookId: string, one: string, other: string): Promise<boolean> {
  const a = await memberOfDeviceTx(tx, bookId, one);
  return a !== null && a === (await memberOfDeviceTx(tx, bookId, other));
}

/**
 * A row op's winning fields, each with the hlc it wins at (rule 1). A revivable row's op carries every field, each at
 * its own hlc: the named (`changed`) ones at the change-set's, the rest at the clock the sender's `clocks` gives them
 * (state-based per-field last-writer-wins, task 4 fix round 2). A field whose clock the sender did not know competes
 * only against no clock at all.
 */
async function rowWinnersOf(tx: Db, ctx: BookContext, op: Extract<Op, { op: 'upsert' }>, hlc: string): Promise<Map<string, { value: unknown; hlc: string }>> {
  const winners = new Map<string, { value: unknown; hlc: string }>();
  const changed = op.changed ?? Object.keys(op.fields);
  for (const [field, value] of Object.entries(op.fields)) {
    const at = changed.includes(field) ? hlc : carriedAt(op.clocks?.[field], hlc);
    const clock = await clockOf(tx, ctx, op.entity, op.id, field);
    if (at === undefined) {
      if (clock === null && !op.changed) winners.set(field, { value, hlc });
      continue;
    }
    if (clock === null || at > clock) winners.set(field, { value, hlc: at });
  }
  return winners;
}

/* ------------------------------------------------------------ placeholders */

/**
 * The hidden account a member's money side is posted against on this device (spec §4.4): one per member, per book and
 * per currency (ruled O2), made on first need, named after the member. A device's own member gets one too, on a
 * device that did not pay (a second device of the same person, or a purchase whose payer device kept no own account).
 */
export async function placeholderAccountTx(tx: Db, ctx: BookContext, memberId: string, currency: string): Promise<string> {
  const [found] = await tx.values<[string]>(
    sql`SELECT account_id FROM book_member_accounts WHERE book_id = ${ctx.bookId} AND member_id = ${memberId} AND currency = ${currency}`,
  );
  if (found) return found[0];
  const [member] = await tx.values<[string]>(sql`SELECT name FROM book_members WHERE book_id = ${ctx.bookId} AND member_id = ${memberId}`);
  const id = uuidv7();
  await tx.run(sql`
    INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, icon, currency, system_key, sort_order, archived_at, created_at)
    VALUES (${id}, ${ctx.ws.workspaceId}, NULL, 'asset', 'cash', ${member?.[0] || 'Household member'}, NULL, ${currency}, NULL, 0, NULL, ${new Date().toISOString()})`);
  await tx.run(sql`INSERT INTO book_member_accounts (account_id, book_id, member_id, currency) VALUES (${id}, ${ctx.bookId}, ${memberId}, ${currency})`);
  return id;
}

async function isPlaceholder(tx: Db, accountId: string): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM book_member_accounts WHERE account_id = ${accountId}`)).length > 0;
}

/**
 * The book's Uncategorised expense category (rule 4): the same id on every device, made on demand — the very row
 * "Choose later" files into (`ensureUncategorisedRowTx`), so the two can never make two.
 */
export function uncategorisedTx(tx: Db, ctx: BookContext): Promise<string> {
  return ensureUncategorisedRowTx(tx, ctx.ws.workspaceId, ctx.bookId, 'expense');
}

/* -------------------------------------------------------------- row entities */

/** Rows whose uniqueness is wider than their id: two devices can make one each, offline (two budgets on one category). */
const UNIQUE_SIBLINGS: Record<string, readonly string[]> = {
  budget: ['categoryAccountId'],
  budget_override: ['budgetId', 'month'],
};

/** What a row cannot be inserted without: the table and column its parent lives in, and the field or key naming it. */
const PARENTS: Record<string, { table: string; from: 'field' | 'key'; name: string; column?: string }> = {
  category_need: { table: 'accounts', from: 'key', name: 'category_account_id' },
  category_colour: { table: 'accounts', from: 'key', name: 'category_account_id' },
  budget: { table: 'accounts', from: 'field', name: 'categoryAccountId' },
  budget_override: { table: 'budgets', from: 'field', name: 'budgetId' },
  budget_frequency: { table: 'budgets', from: 'key', name: 'budget_id' },
  budget_share: { table: 'budgets', from: 'key', name: 'budget_id' },
  budget_amount: { table: 'budgets', from: 'field', name: 'budgetId' },
  bill: { table: 'accounts', from: 'field', name: 'categoryAccountId' },
  bill_window: { table: 'expense_templates', from: 'key', name: 'template_id' },
  bill_skip: { table: 'expense_templates', from: 'key', name: 'template_id' },
  bill_pause: { table: 'expense_templates', from: 'key', name: 'template_id' },
  // Shared goals §8.1: a goal's rows need the goal. Its own link is no parent here (goal_shares is keyed by goal_id, not
  // id): an op for a goal whose link is not 'on' is dropped before this (`goalOpDroppedTx`).
  goal_stage: { table: 'goals', from: 'field', name: 'goalId' },
  goal_stage_term: { table: 'goals', from: 'field', name: 'goalId' },
  goal_member_move: { table: 'goals', from: 'field', name: 'goalId' },
  goal_calculator: { table: 'goals', from: 'key', name: 'goal_id' },
  goal_member_funding: { table: 'goals', from: 'key', name: 'goal_id' },
  // A bill fund's entry needs its fund (0150): one whose fund is gone for good is dropped, as the fund's own were.
  bill_fund_entry: { table: 'sinking_funds', from: 'field', name: 'billId', column: 'bill_id' },
};

function keyWhere(entity: RowEntity, key: Record<string, string>, ctx: BookContext): SQL {
  const parts = entity.keyColumns.map((column) => sql`${sql.raw(column)} = ${key[column]}`);
  if (entity.localOnInsert.includes('book_id') && !entity.keyColumns.includes('book_id')) parts.push(sql`book_id = ${ctx.bookId}`);
  if (entity.table === 'bill_skips' || entity.table === 'bill_pauses') parts.push(sql`workspace_id = ${ctx.ws.workspaceId}`);
  return sql.join(parts, sql` AND `);
}

async function rowExists(tx: Db, entity: RowEntity, where: SQL): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM ${sql.raw(entity.table)} WHERE ${where}`)).length > 0;
}

/** Deletes a row and what only made sense against it (a budget's frequency and overrides, a category's settings). */
async function deleteRow(tx: Db, entity: RowEntity, where: SQL, key: Record<string, string>, bookId?: string): Promise<void> {
  if (entity.entity === 'budget') {
    await tx.run(sql`DELETE FROM budget_frequencies WHERE budget_id = ${key.id}`);
    if (await budgetSharesExist(tx)) await tx.run(sql`DELETE FROM budget_shares WHERE budget_id = ${key.id}`);
    if (await budgetAmountsExist(tx)) await tx.run(sql`DELETE FROM budget_amounts WHERE budget_id = ${key.id}`);
    await tx.run(sql`DELETE FROM budget_overrides WHERE budget_id = ${key.id}`);
  }
  if (entity.entity === 'category') await removeCategorySettingsTx(tx, key.id!);
  // A bill's fund goes with its entries (0150): an entry another phone added meanwhile never outlives it here either —
  // unless the fund was put aside as ended (its round arrived first): then an entry still under the bill's key, made
  // here and not yet sent, goes aside with it, as the phone that ended it files that entry when it arrives.
  if (entity.entity === 'bill_fund') {
    const [row] = await tx.values<[string]>(sql`SELECT created_at FROM sinking_funds WHERE ${where}`);
    const aside = row ? await endedRoundOfTx(tx, key.bill_id!, row[0]) : null;
    if (aside) {
      // Re-filed here, not captured: sent again at the next repairs pass at a fresh clock, so a phone that filed it under
      // a fund made again under the bill's key since takes it to the round too (bill-funds.ts).
      const ids = (await tx.values<[string]>(sql`SELECT id FROM sinking_fund_entries WHERE bill_id = ${key.bill_id}`)).map(([id]) => id);
      await tx.run(sql`UPDATE sinking_fund_entries SET bill_id = ${aside} WHERE bill_id = ${key.bill_id}`);
      if (bookId && ids.length > 0) await noteRefiledEntriesTx(tx, bookId, ids);
    } else await tx.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${key.bill_id}`);
  }
  await tx.run(sql`DELETE FROM ${sql.raw(entity.table)} WHERE ${where}`);
}

/** A bill's `payer` as a local account (spec §4.4, corrected): an own account only while it already is one. */
async function payerAccountTx(tx: Db, ctx: BookContext, where: SQL, exists: boolean, payer: { memberId: string }): Promise<string> {
  if (payer.memberId === ctx.memberId && exists) {
    const [row] = await tx.values<[string]>(sql`SELECT money_account_id FROM expense_templates WHERE ${where}`);
    if (row && !(await isPlaceholder(tx, row[0]))) return row[0];
  }
  return placeholderAccountTx(tx, ctx, payer.memberId, ctx.currency);
}

/** The column values an op's fields write, the derived `payer` resolved to a local account. */
async function columnValues(tx: Db, ctx: BookContext, entity: RowEntity, fields: Record<string, unknown>, where: SQL, exists: boolean): Promise<[string, unknown][]> {
  const out: [string, unknown][] = [];
  for (const [field, value] of Object.entries(fields)) {
    const column = entity.fields[field];
    if (column) out.push([column, value]);
    else if (entity.entity === 'bill' && field === 'payer') out.push(['money_account_id', await payerAccountTx(tx, ctx, where, exists, value as { memberId: string })]);
    // A budget amount's sinking fund (0140): all four columns from the one field, so they always come from one word.
    else if (entity.entity === 'budget_amount' && field === 'fund') {
      const fund = value as { accountId: string | null; startedMonth: string | null; openingMinor: number; marks: string | null } | null;
      // Kept in this phone's own account (Q2 option a): the account the row holds here stays, whatever else changed;
      // its own marker is never stored (no account here: none, and the owner picks it again).
      const [stored] = exists ? await tx.values<[string | null]>(sql`SELECT fund_account_id FROM budget_amounts WHERE ${where}`) : [];
      const accountId = await fundAccountIn(tx, fund?.accountId ?? null, stored?.[0] ?? null);
      out.push(['fund_account_id', accountId], ['fund_started_month', fund?.startedMonth ?? null], ['fund_opening_minor', fund?.openingMinor ?? 0], ['fund_marks', fund?.marks ?? null]);
    }
    // A bill fund's account (0150): whose it is, its name and money; this phone's own account stays where it holds one.
    else if (entity.entity === 'bill_fund' && field === 'account') {
      const [stored] = exists ? await tx.values<[string | null]>(sql`SELECT account_id FROM sinking_funds WHERE ${where}`) : [];
      // A round put aside on the other phone arrives under a key new here: its account is the one this phone's fund of
      // the same bill is kept in, so this phone's money figures read it as they would had the round been put aside here.
      const held = stored?.[0] && !isPrivateFundAccount(stored[0]) ? stored[0] : await heldFundAccountOfBillTx(tx, fields.archivedBillId);
      out.push(...(await billFundAccountIn(tx, value as BillFundAccount | null, held ?? stored?.[0] ?? null)));
    }
  }
  return out;
}

async function insertRow(tx: Db, ctx: BookContext, entity: RowEntity, key: Record<string, string>, fields: Record<string, unknown>, where: SQL): Promise<void> {
  const values = new Map<string, unknown>(Object.entries(key));
  for (const [column, value] of await columnValues(tx, ctx, entity, fields, where, false)) values.set(column, value);
  // Apply stamps the local workspace id on every row it inserts (§4.1); member and device rows have none.
  if (NEVER_SYNCED_COLUMNS[entity.table]?.includes('workspace_id')) values.set('workspace_id', ctx.ws.workspaceId);
  const now = new Date().toISOString();
  for (const column of entity.localOnInsert) {
    if (values.has(column)) continue;
    values.set(column, column === 'kind' ? 'shared' : column === 'book_id' ? ctx.bookId : now);
  }
  // C29: a goal's place in the list is each person's own; one arriving here goes to the end.
  if (entity.entity === 'goal') {
    const [next] = await tx.values<[number]>(sql`SELECT coalesce(max(rank) + 1, 0) FROM goals WHERE workspace_id = ${ctx.ws.workspaceId}`);
    values.set('rank', Number(next?.[0] ?? 0));
  }
  const columns = [...values.keys()];
  await tx.run(
    sql`INSERT INTO ${sql.raw(entity.table)} (${sql.raw(columns.join(', '))}) VALUES (${sql.join(
      columns.map((c) => sql`${values.get(c) as string | number | null}`),
      sql`, `,
    )})`,
  );
  // A category is in the book by its tag row (§4.1): apply writes it; the ledger tags a purchase itself.
  if (entity.entity === 'category') {
    await tx.run(sql`INSERT OR IGNORE INTO book_categories (category_account_id, workspace_id, book_id) VALUES (${key.id}, ${ctx.ws.workspaceId}, ${ctx.bookId})`);
  }
}

/** The entity a parent table's rows are, for reading its tombstone. */
const PARENT_ENTITY: Record<string, string> = { accounts: 'category', budgets: 'budget', expense_templates: 'bill', goals: 'goal', sinking_funds: 'bill_fund' };

/**
 * Whether a row's parent is absent here: `'ended'` when the parent's own tombstone says it is gone for good (a deleted
 * budget, or one that lost to a sibling) — every device drops the child alike, as rule 3 drops ops for an ended row —
 * and `'unknown'` when nothing here explains it, which is recorded as a skip.
 */
async function parentMissing(tx: Db, ctx: BookContext, entity: RowEntity, key: Record<string, string>, fields: Record<string, unknown>): Promise<'ended' | 'unknown' | null> {
  const parent = PARENTS[entity.entity];
  const id = parent ? (parent.from === 'key' ? key[parent.name] : fields[parent.name]) : entity.entity === 'category' ? fields.parentId : null;
  if (id === null || id === undefined) return null;
  const table = parent?.table ?? 'accounts';
  if ((await tx.values(sql`SELECT 1 FROM ${sql.raw(table)} WHERE ${sql.raw(parent?.column ?? 'id')} = ${id as string}`)).length > 0) return null;
  return (await tombstoneOf(tx, ctx, PARENT_ENTITY[table]!, id as string)) !== null ? 'ended' : 'unknown';
}

/**
 * A row two devices made under different ids where the schema allows one (a budget per category, an override per
 * budget and month): the lower id wins on every device, and the other is tombstoned here, so neither comes back.
 * Returns whether the incoming row lost.
 */
async function settleSiblings(tx: Db, ctx: BookContext, entity: RowEntity, op: Extract<Op, { op: 'upsert' }>, hlc: string): Promise<boolean> {
  const unique = UNIQUE_SIBLINGS[entity.entity];
  if (!unique) return false;
  const match = sql.join(
    unique.map((field) => sql`${sql.raw(entity.fields[field]!)} = ${op.fields[field] as string}`),
    sql` AND `,
  );
  const [sibling] = await tx.values<[string]>(sql`SELECT id FROM ${sql.raw(entity.table)} WHERE ${match} AND workspace_id = ${ctx.ws.workspaceId} AND id <> ${op.id}`);
  if (!sibling) return false;
  if (sibling[0] < op.id) {
    await setTombstone(tx, ctx, entity.entity, op.id, hlc);
    return true;
  }
  await deleteRow(tx, entity, sql`id = ${sibling[0]}`, { id: sibling[0] });
  await setTombstone(tx, ctx, entity.entity, sibling[0], hlc);
  return false;
}

async function applyRowOp(tx: Db, ctx: BookContext, entity: RowEntity, op: Op, hlc: string, arriving: readonly Op[] = []): Promise<void> {
  const key = parseOpId(entity, op.id);
  const where = keyWhere(entity, key, ctx);
  const revivable = isRevivable(entity);
  const tomb = await tombstoneOf(tx, ctx, entity.entity, op.id);
  const exists = await rowExists(tx, entity, where);

  if (op.op === 'delete') {
    if (!revivable) {
      // Rule 3: an entity keyed by its own id never comes back; the first delete ends it.
      await setTombstone(tx, ctx, entity.entity, op.id, hlc);
      if (exists) await deleteRow(tx, entity, where, key, ctx.bookId);
      return;
    }
    // A removal sent again in a change-set of its own carries the clock it was made at (fix/resend-row-clock): it is at
    // that clock, never the fresh one it travels under, so a re-make after it, anywhere, still stands.
    const at = carriedAt(op.clocks?.[ROW_CLOCK], hlc) ?? hlc;
    if (tomb !== null && tomb >= at) return;
    const alive = await clockOf(tx, ctx, entity.entity, op.id, ROW_CLOCK);
    if (alive !== null && alive > at) return; // made again after this delete: the delete lost
    // Its last values and field clocks stay, so a later revive merges with them field by field.
    await setTombstone(tx, ctx, entity.entity, op.id, at, exists ? await rowValuesOf(tx, entity, where) : null);
    if (exists) await deleteRow(tx, entity, where, key, ctx.bookId);
    return;
  }

  // Two funds made for one bill on two phones before either saw the other's (0150): the first made stays the bill's.
  if (entity.entity === 'bill_fund' && exists && tomb === null) {
    const author = await memberOfDeviceTx(tx, ctx.bookId, decodeHlc(hlc).deviceId);
    if ((await billFundClashTx(tx, ctx, op.id, op.fields, author, arriving, decodeHlc(hlc).deviceId)) === 'skip') return;
    if (!(await rowExists(tx, entity, where))) return applyRowOp(tx, ctx, entity, op, hlc, arriving);
  }
  const winners = await rowWinnersOf(tx, ctx, op, hlc);
  // Joint net worth §7.2: a transfer between partners once void stays void — a later op never brings it back.
  if (entity.entity === 'member_transfer' && exists && winners.has('void') && !Number(winners.get('void')!.value)) {
    const [stored] = await tx.values<[number]>(sql`SELECT void FROM member_transfers WHERE ${where}`);
    if (stored && Number(stored[0]) === 1) winners.delete('void');
  }
  const record = async () => {
    for (const [field, { hlc: at }] of winners) await setClock(tx, ctx, entity.entity, op.id, field, at);
  };
  // A non-owner's member edit never brings a deleted row back nor moves its existence clock (fix round 2, N1).
  const noRevive = NO_REVIVE.has(op);
  if (noRevive && !exists && tomb === null) return;
  // A row sent again as it stands (a repair's resend, fix/resend-row-clock) carries the clock it was made at: it exists
  // from then, never from the resend's clock — so a removal made after it, anywhere, still wins. Never later than the
  // change-set (as every carried clock, NEW-1).
  const rowAt = revivable ? (carriedAt(op.clocks?.[ROW_CLOCK], hlc) ?? hlc) : hlc;
  if (tomb !== null) {
    if (!revivable) return;
    if (rowAt <= tomb || noRevive) {
      // Still dead here, but its fields merge into what the tombstone kept, so a later revive reads them.
      if (winners.size === 0) return;
      const retained = await retainedOf(tx, ctx, entity.entity, op.id);
      for (const [field, { value }] of winners) retained[field] = value;
      await tx.run(sql`UPDATE sync_tombstones SET last_json = ${JSON.stringify(retained)} WHERE book_id = ${ctx.bookId} AND entity = ${entity.entity} AND id = ${op.id}`);
      await record();
      return;
    }
  }
  if (revivable && !noRevive) {
    const alive = await clockOf(tx, ctx, entity.entity, op.id, ROW_CLOCK);
    if (alive === null || rowAt > alive) await setClock(tx, ctx, entity.entity, op.id, ROW_CLOCK, rowAt);
  }
  if (exists) {
    // Sharing resilience D-A3, D-A4: a row under this id that is not this book's is either another copy's here — set
    // aside, never edited in this book's name — or a dead leftover no book reaches, which this book adopts.
    const place = await rowPlaceTx(tx, entity, op.id, ctx.bookId);
    if (place.place === 'elsewhere') throw new HeldElsewhere(place.bookId);
    if (place.place === 'dead') await adoptRowTx(tx, ctx, entity, op.id);
    if (winners.size === 0) return;
    const sets = await columnValues(tx, ctx, entity, Object.fromEntries([...winners].map(([f, { value }]) => [f, value])), where, true);
    if (sets.length) {
      await tx.run(
        sql`UPDATE ${sql.raw(entity.table)} SET ${sql.join(
          sets.map(([column, value]) => sql`${sql.raw(column)} = ${value as string | number | null}`),
          sql`, `,
        )} WHERE ${where}`,
      );
    }
    await record();
    return;
  }
  const orphan = await parentMissing(tx, ctx, entity, key, op.fields);
  // An entry for a bill's fund this phone put aside as ended (made on the other phone before the end reached it): kept,
  // with the round the fund became, as that phone kept it (`deleteRow`).
  const endedRound =
    orphan === 'ended' && entity.entity === 'bill_fund_entry'
      ? await endedRoundOfTx(tx, String(op.fields.billId), (await retainedOf(tx, ctx, 'bill_fund', String(op.fields.billId))).createdAt)
      : null;
  if (orphan === 'ended' && endedRound === null) return;
  if (orphan === 'unknown') throw new SkipOp('its parent is gone here');
  if (await settleSiblings(tx, ctx, entity, op, hlc)) return;
  // Made again (a revive), or new here: each field is the winner's value, else what the tombstone kept, else the op's.
  const retained = tomb !== null ? await retainedOf(tx, ctx, entity.entity, op.id) : {};
  const values: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(op.fields)) {
    values[field] = winners.has(field) ? winners.get(field)!.value : field in retained ? retained[field] : value;
  }
  if (endedRound !== null) values.billId = endedRound;
  if (tomb !== null) await tx.run(sql`DELETE FROM sync_tombstones WHERE book_id = ${ctx.bookId} AND entity = ${entity.entity} AND id = ${op.id}`);
  await insertRow(tx, ctx, entity, key, values, where);
  await record();
}

/* ------------------------------------------------------------------ purchases */

interface LineageRow {
  head: string | null;
  paidBy: string;
  paidLabel: string;
  paidFrom: PaidFrom | null;
}

/**
 * The book's lineage row, or null when none is here (D-A5). A lineage id names one lineage on a phone
 * (`sync_lineage.lineage_id` is its key): one another book holds is never edited in this book's name (D-A3).
 */
async function lineageOf(tx: Db, lineageId: string, bookId: string): Promise<LineageRow | null> {
  const rows = await tx.values<[string | null, string, string, string | null, string | null, string]>(
    sql`SELECT head_transaction_id, paid_by, paid_label, paid_from_owner, paid_from_item, book_id FROM sync_lineage WHERE lineage_id = ${lineageId}`,
  );
  const row = rows[0];
  if (row && row[5] !== bookId) throw new HeldElsewhere(row[5]);
  return row ? { head: row[0], paidBy: row[1], paidLabel: row[2], paidFrom: paidFromOf(row[3], row[4]) } : null;
}

/** The payer a carried `money` names, or null when it names none. */
function carriedPayer(money: unknown): string | null {
  const paidBy = money && typeof money === 'object' ? (money as Record<string, unknown>).paidBy : null;
  return typeof paidBy === 'string' ? paidBy : null;
}

/** A carried `paidFrom` as this device reads it: absent, or anything but two non-empty strings, is null (§5.3). */
function carriedPaidFrom(value: unknown): PaidFrom | null {
  if (!value || typeof value !== 'object') return null;
  const { owner, itemId } = value as Record<string, unknown>;
  return typeof owner === 'string' && typeof itemId === 'string' ? paidFromOf(owner, itemId) : null;
}

/** Who may land a purchase on this device's own item (task 7 review round 1): the op's author and what the lineage had. */
interface PaidFromTrust {
  /** The member the signing device writes as, per the authority view (`authorMemberOf`) — never `changeSet.member`. */
  authorMember: string | null;
  /** The `paidFrom` the lineage already carried here, and the head it is posted as. */
  known: PaidFrom | null;
  head: string | null;
}

/**
 * The local account a `paidFrom` names on its owner's phone (§5.3): the account `nw_item_map` maps the item to, or null —
 * and the money side goes on the paying member's placeholder. Only while this person's net-worth group is active, is
 * this workspace's, and the map is that group's; only in the line's currency; and only when the op's author is a
 * member of the group. A purchase that already sits on one of this device's own accounts with the same `paidFrom`
 * stays there, group or no group (an ordinary edit keeps it; §7.1 "already recorded stay", final review item 2). So
 * nobody outside the group, and no former partner once it has ended, can put a new purchase on the owner's real card
 * (task 7 review round 1). The card is the one the head already names on that account (a supplementary
 * card), else the account's primary.
 */
async function paidFromAccountHere(
  tx: Db,
  ctx: BookContext,
  paidFrom: PaidFrom,
  currency: string,
  trust: PaidFromTrust,
): Promise<{ accountId: string; cardId: string | null } | null> {
  const unchangedFrom = trust.known !== null && trust.known.owner === paidFrom.owner && trust.known.itemId === paidFrom.itemId && trust.head !== null;
  if (unchangedFrom) {
    // Final review item 2: a purchase already recorded on this member's own item stays there (§7.1) — whether the group
    // is still active, has ended (its map forgotten), or its log is waiting on an invite after a restore. Same
    // `paidFrom` as the lineage knows, and the head already has its money side, in this currency, on one of this
    // device's own accounts: keep that account (and card).
    const [held] = await tx.values<[string]>(sql`
      SELECT e.account_id FROM entries e JOIN accounts a ON a.id = e.account_id
      WHERE e.transaction_id = ${trust.head} AND e.currency = ${currency} AND a.kind IN ('asset', 'liability')
        AND e.account_id NOT IN (SELECT account_id FROM book_member_accounts)
      ORDER BY e.rowid LIMIT 1`);
    if (held) return cardHere(tx, held[0], trust.head);
  }
  if ((await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'nw_item_map'`)).length === 0) return null;
  const group = await activeNetWorthGroup(tx);
  if (!group || group.workspaceBookId !== ctx.bookId || group.me !== paidFrom.owner) return null;
  const [row] = await tx.values<[string]>(sql`
    SELECT m.account_id FROM nw_item_map m JOIN accounts a ON a.id = m.account_id
    WHERE m.item_id = ${paidFrom.itemId} AND m.group_book_id = ${group.groupBookId} AND a.currency = ${currency}
      AND a.kind IN ('asset', 'liability') AND a.id NOT IN (SELECT account_id FROM book_member_accounts)`);
  if (!row) return null;
  const accountId = row[0];
  // Only a group member lands a purchase here; one already on this account with the same `paidFrom` was kept above.
  if (trust.authorMember === null || !group.members.includes(trust.authorMember)) return null;
  return cardHere(tx, accountId, trust.head);
}

/**
 * The card a purchase on `accountId` names: the one the head already names on it (a supplementary card), else its primary.
 * A wallet names none: its row holds its phone number's digits, which are no card's.
 */
async function cardHere(tx: Db, accountId: string, head: string | null): Promise<{ accountId: string; cardId: string | null }> {
  const [kept] = head
    ? await tx.values<[string]>(sql`SELECT c.id FROM transactions t JOIN cards c ON c.id = t.card_id WHERE t.id = ${head} AND c.account_id = ${accountId}`)
    : [];
  if (kept) return { accountId, cardId: kept[0] };
  const [card] = await tx.values<[string]>(
    sql`SELECT id FROM cards WHERE account_id = ${accountId} AND archived_at IS NULL
          AND account_id NOT IN (SELECT id FROM accounts WHERE subtype = 'ewallet')
        ORDER BY is_primary DESC, created_at, id LIMIT 1`,
  );
  return { accountId, cardId: card?.[0] ?? null };
}

/** A line's category on this device, or the book's Uncategorised when it is unknown or gone (rule 4). */
async function localCategory(tx: Db, ctx: BookContext, categoryId: string): Promise<string> {
  const [row] = await tx.values<[string]>(sql`SELECT kind FROM accounts WHERE id = ${categoryId} AND workspace_id = ${ctx.ws.workspaceId}`);
  const gone = await tombstoneOf(tx, ctx, 'category', categoryId);
  if (row && (row[0] === 'income' || row[0] === 'expense') && gone === null) return categoryId;
  return uncategorisedTx(tx, ctx);
}

/**
 * Where this member's own purchases with no head here may land on own accounts (sharing resilience §6.5, D-B6; A6 fix
 * round 3). Only a whole-log pull (Place them now, a rejoin reset) sets `land`; the ordinary sync never does, so a
 * partner's op that says "paid by" this member never reaches a real account there (task 7 review round 1).
 * - `recorded`: what `deleteBook` wrote down, by lineage, for this phone's own purchases it erased because this share
 *   brings them back (`sharing.arriving.<book>`): the account and card each was paid from. Local truth, used first.
 * - else the label (`ownPlaceForLabelTx`), only for an op this member's own device wrote.
 * `needsAccount` collects, by lineage, own purchases that went on this member's placeholder all the same.
 */
export interface OwnLanding {
  land: boolean;
  recorded: ReadonlyMap<string, readonly ArrivingSide[]>;
  needsAccount: Set<string>;
}

/** One money side of an own purchase as this phone had it before its copy was erased: the account, its currency, the card. */
export interface ArrivingSide {
  accountId: string;
  currency: string;
  cardId: string | null;
}

/** The settings key of the own purchases a delete wrote down for the share that brings them back (no migration). */
export const ARRIVING_KEY = (bookId: string) => `sharing.arriving.${bookId}`;

/** What `deleteBook` wrote down for this share, by lineage (`ARRIVING_KEY`); empty when nothing, or unreadable. */
export async function arrivingSidesTx(tx: Db, bookId: string): Promise<Map<string, ArrivingSide[]>> {
  const [row] = await tx.values<[string]>(sql`SELECT value FROM settings WHERE key = ${ARRIVING_KEY(bookId)}`);
  if (!row) return new Map();
  try {
    return new Map(Object.entries(JSON.parse(row[0]) as Record<string, ArrivingSide[]>));
  } catch {
    return new Map();
  }
}

/** The recorded side for a currency, while its account is still an open own money account here in that currency. */
async function recordedSideTx(tx: Db, ctx: BookContext, sides: readonly ArrivingSide[] | undefined, currency: string): Promise<ArrivingSide | null> {
  const side = sides?.find((s) => s.currency === currency);
  if (!side) return null;
  const [ok] = await tx.values(sql`
    SELECT 1 FROM accounts a WHERE a.id = ${side.accountId} AND a.workspace_id = ${ctx.ws.workspaceId} AND a.archived_at IS NULL
      AND a.kind IN ('asset', 'liability') AND a.currency = ${currency} AND a.id NOT IN (SELECT account_id FROM book_member_accounts)`);
  if (!ok) return null;
  const card = side.cardId ? await tx.values(sql`SELECT 1 FROM cards WHERE id = ${side.cardId} AND account_id = ${side.accountId}`) : [];
  return { ...side, cardId: card.length > 0 ? side.cardId : null };
}

/** units of the base currency per one major unit of `currency`, from a line's carried pair (spec §4.3, corrected). */
function rateFromPair(currency: string, base: string, amountMinor: number, amountBaseMinor: number): number | null {
  if (amountMinor === 0) return null;
  const rate = Math.abs(amountBaseMinor / amountMinor) * 10 ** (currencyInfo(currency).exponent - currencyInfo(base).exponent);
  return rate > 0 && Number.isFinite(rate) ? rate : null;
}

/** A posting line that carries its book-currency figure. */
type BasedLine = PostingLine & { amountBaseMinor: number };

/**
 * A purchase split across workspaces on this device (0084), whose part in this shared book is what travels: its category
 * lines filed in its other workspaces — never sent, never received — as they stand, in the order they are posted around
 * its first line in this book.
 */
interface PrivateParts {
  before: BasedLine[];
  after: BasedLine[];
}

/** The head's other parts, when it is a split here with parts outside this book; null for any other head. */
async function privatePartsTx(tx: Db, ctx: BookContext, head: string): Promise<PrivateParts | null> {
  if (!(await bookSplitsExist(tx))) return null;
  if ((await tx.values(sql`SELECT 1 FROM book_transaction_splits WHERE transaction_id = ${head} LIMIT 1`)).length === 0) return null;
  const rows = await tx.values<[string, number, string, number, string | null, number]>(sql`
    SELECT e.account_id, e.amount_minor, e.currency, e.amount_base_minor, e.memo,
           e.account_id IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ctx.bookId})
    FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE e.transaction_id = ${head} AND a.kind IN ('income', 'expense')
    ORDER BY e.rowid`);
  const parts: PrivateParts = { before: [], after: [] };
  let here = false;
  for (const [accountId, amountMinor, currency, amountBaseMinor, memo, inBook] of rows) {
    if (Number(inBook)) {
      here = true;
      continue;
    }
    (here ? parts.after : parts.before).push({ accountId, amountMinor: Number(amountMinor), currency, amountBaseMinor: Number(amountBaseMinor), memo });
  }
  return parts.before.length + parts.after.length > 0 ? parts : null;
}

/** The posting lines' categories among these: how a purchase's excluded lines are named again (0090, 0096). */
function linesAmong(lines: readonly PostingLine[], among: ReadonlySet<string>): string[] {
  return [...new Set(lines.map((line) => line.accountId))].filter((accountId) => among.has(accountId));
}

/** The posting lines' categories filed in one of these workspaces: how a split's excluded parts are named (0090). */
async function categoriesInBooksTx(tx: Db, lines: readonly PostingLine[], bookIds: ReadonlySet<string>): Promise<string[]> {
  if (bookIds.size === 0) return [];
  const ids = [...new Set(lines.map((line) => line.accountId))];
  if (ids.length === 0) return [];
  const rows = await tx.values<[string, string]>(sql`SELECT category_account_id, book_id FROM book_categories WHERE category_account_id IN ${ids}`);
  return rows.filter(([, bookId]) => bookIds.has(bookId)).map(([categoryId]) => categoryId);
}

/**
 * The head's other parts as a purchase of their own (0084): those category lines, and this device's own money lines of
 * the head charged for them alone, a changed total on the largest line of each currency — as a partner's edit is
 * carried. Rates as the head was posted at.
 */
async function remainderOfTx(tx: Db, head: string, parts: PrivateParts): Promise<{ lines: PostingLine[]; ratesToBase: Record<string, number> }> {
  const category = [...parts.before, ...parts.after];
  const own = (
    await tx.values<[string, number, string, string | null, string | null]>(sql`
      SELECT e.account_id, e.amount_minor, e.currency, e.memo, e.spend_category_id
      FROM entries e JOIN accounts a ON a.id = e.account_id
      WHERE e.transaction_id = ${head} AND a.kind NOT IN ('income', 'expense')
        AND e.account_id NOT IN (SELECT account_id FROM book_member_accounts)
      ORDER BY e.rowid`)
  ).map(([accountId, amountMinor, currency, memo, spendCategoryId]) => ({ accountId, amountMinor: Number(amountMinor), currency, memo, spendCategoryId }));
  const lines: PostingLine[] = [...category];
  for (const currency of new Set(category.map((line) => line.currency))) {
    const target = -category.filter((line) => line.currency === currency).reduce((sum, line) => sum + line.amountMinor, 0);
    const mine = own.filter((entry) => entry.currency === currency);
    // Never reached: a split is refused unless its money is this member's own (`splitRefusalTx`), in its lines' currency.
    if (mine.length === 0) throw new Error(`apply: the split ${head} has no money of this device's own in ${currency} to keep its other parts on`);
    const diff = target - mine.reduce((sum, entry) => sum + entry.amountMinor, 0);
    const largest = mine.reduce((a, b) => (Math.abs(b.amountMinor) > Math.abs(a.amountMinor) ? b : a));
    largest.amountMinor += diff;
    for (const entry of mine) if (entry.amountMinor !== 0) lines.push(entry);
  }
  const rates = await tx.values<[string, number]>(sql`SELECT currency, fx_rate_to_base FROM entries WHERE transaction_id = ${head} ORDER BY rowid`);
  const ratesToBase: Record<string, number> = {};
  for (const [currency, rate] of rates) if (ratesToBase[currency] === undefined && rate !== null) ratesToBase[currency] = Number(rate);
  return { lines, ratesToBase };
}

/**
 * The head's other parts kept as a purchase of their own, apart from the lineage (0084): the part in this book is no
 * longer this device's own spending — another member says they paid it — so it leaves the split, and the money spent
 * here stays charged for the other parts alone. Dated, described and charged as the head; it takes the head's import
 * identity (the caller clears it on the head), since the money side it keeps is the one the bank printed.
 */
async function postRemainderTx(tx: Tx, ctx: BookContext, head: string, parts: PrivateParts, author: string): Promise<string> {
  const { lines, ratesToBase } = await remainderOfTx(tx, head, parts);
  const [row] = await tx.values<[string, string, string, string | null, string | null, string | null]>(
    sql`SELECT occurred_on, description, source, external_ref, card_id, mcc FROM transactions WHERE id = ${head}`,
  );
  const [occurredOn, description, source, externalRef, cardId, mcc] = row!;
  const [flags] = await tx.values<[string | null, number]>(sql`SELECT channel, excluded FROM transaction_flags WHERE transaction_id = ${head}`).catch(() => []);
  return postTransactionTx(tx, ctx.ws, {
    occurredOn,
    description,
    lines,
    ratesToBase,
    source: source as PostTransactionInput['source'],
    externalRef,
    cardId,
    mcc,
    ...(flags ? { channel: flags[0] as PostTransactionInput['channel'], excludedFromReport: Number(flags[1]) === 1 } : {}),
    // Each line left out of its workspace's reports stays so (0090, 0096).
    excludedParts: linesAmong(lines, await excludedLinesTx(tx, head)),
    acrossBooks: true,
    syncAuthor: author,
  });
}

/**
 * The posting lines a purchase's money reads as on this device (spec §7.4, corrected). The category lines post with
 * the figure the payer's device carried in the book's currency, never re-derived, so every device holds the same
 * number. The money side: on the payer's own device, while the purchase is still theirs, their own accounts, with a
 * changed total on the largest entry of each currency; anywhere else, one entry per currency on the payer's
 * placeholder.
 *
 * Joint net worth §5.3: the money side is the **account owner's** — `paidFrom?.owner ?? paidBy`. On the owner's phone a
 * purchase paid from their item posts on the item's own account (and card), so its statement, cycle and points see it;
 * everywhere else on the owner's placeholder. On the owner's phone a purchase that may not land there (see
 * `paidFromAccountHere`) goes on the paying member's placeholder, never this member's own: it is not this member's
 * spending. `cardId` is the card the row should now name: undefined keeps the head's.
 */
async function postingLines(
  tx: Db,
  ctx: BookContext,
  head: string | null,
  money: PurchaseMoney,
  trust: PaidFromTrust,
  kept: PrivateParts | null = null,
  landing: { lineageId: string; own?: OwnLanding } | null = null,
): Promise<{ lines: PostingLine[]; ratesToBase: Record<string, number>; cardId: string | null | undefined; refused: boolean; needsAccount: boolean }> {
  const lines: PostingLine[] = [];
  let refused = false;
  let needsAccount = false;
  const perCurrency = new Map<string, { amount: number; base: number }>();
  const ratesToBase: Record<string, number> = {};
  const carried: BasedLine[] = [];
  for (const line of money.lines) {
    carried.push({
      accountId: await localCategory(tx, ctx, line.categoryId),
      amountMinor: line.amountMinor,
      currency: line.currency,
      amountBaseMinor: line.amountBaseMinor,
      memo: line.memo,
    });
  }
  // A purchase split across workspaces here (0084): its other parts, which never travel, stay as they are, around the
  // part that came, and the money side is charged for every part — the card keeps the whole charge.
  const category = kept ? [...kept.before, ...carried, ...kept.after] : carried;
  for (const line of category) {
    lines.push(line);
    const sum = perCurrency.get(line.currency) ?? { amount: 0, base: 0 };
    sum.amount += line.amountMinor;
    sum.base += line.amountBaseMinor;
    perCurrency.set(line.currency, sum);
    if (line.currency !== ctx.ws.baseCurrency && ratesToBase[line.currency] === undefined) {
      const rate = rateFromPair(line.currency, ctx.ws.baseCurrency, line.amountMinor, line.amountBaseMinor);
      if (rate !== null) ratesToBase[line.currency] = rate;
    }
  }

  const accountOwner = money.paidFrom?.owner ?? money.paidBy;
  let cardId: string | null | undefined;
  const headBase = new Map<object, number>();
  const own =
    money.paidBy === ctx.memberId && accountOwner === ctx.memberId && head
      ? (
          await tx.values<[string, number, string, string | null, string | null, number]>(sql`
            SELECT e.account_id, e.amount_minor, e.currency, e.memo, e.spend_category_id, e.amount_base_minor
            FROM entries e JOIN accounts a ON a.id = e.account_id
            WHERE e.transaction_id = ${head} AND a.kind NOT IN ('income', 'expense')
              AND e.account_id NOT IN (SELECT account_id FROM book_member_accounts)
            ORDER BY e.rowid`)
        ).map(([accountId, amountMinor, currency, memo, spendCategoryId, amountBaseMinor]) => {
          const entry = { accountId, amountMinor: Number(amountMinor), currency, memo, spendCategoryId };
          headBase.set(entry, Number(amountBaseMinor));
          return entry;
        })
      : [];

  for (const [currency, sum] of perCurrency) {
    const target = -sum.amount;
    if (target === 0) continue;
    const mine = own.filter((entry) => entry.currency === currency);
    if (mine.length === 0) {
      const item = money.paidFrom && accountOwner === ctx.memberId ? await paidFromAccountHere(tx, ctx, money.paidFrom, currency, trust) : null;
      // D-B6 (sharing resilience §6.5): in a whole-log pull only, this member's own purchase with no head here (its rows
      // came back through the share) goes on the account this phone recorded for it when it erased its copy, else — for
      // an op this member's own device wrote — the one own account its label names. The money side of an own purchase
      // never travels, so the choice is this phone's alone.
      const ownLanding = landing?.own;
      const ownNoHead = !item && !head && !money.paidFrom && money.paidBy === ctx.memberId;
      const recorded = ownLanding?.land && ownNoHead ? await recordedSideTx(tx, ctx, ownLanding.recorded.get(landing!.lineageId), currency) : null;
      const named = recorded
        ? recorded
        : ownLanding?.land && ownNoHead && trust.authorMember === ctx.memberId
          ? await ownPlaceForLabelTx(tx, ctx, money.paidLabel, currency)
          : null;
      if (item) {
        lines.push({ accountId: item.accountId, amountMinor: target, currency });
        cardId = item.cardId;
      } else if (named) {
        lines.push({ accountId: named.accountId, amountMinor: target, currency });
        if (cardId === undefined || cardId === null) cardId = named.cardId;
      } else {
        // An own purchase on this member's own placeholder in a whole-log pull: listed under Needs an account (D-B6).
        // Only this member's own: one this phone recorded when it erased its copy, or one this member's device wrote,
        // never a partner's entry that says it was paid by this member (A6 fix round 4).
        if (
          ownLanding?.land &&
          ownNoHead &&
          (ownLanding.recorded.has(landing!.lineageId) || trust.authorMember === ctx.memberId)
        )
          needsAccount = true;
        // Not landed on the owner's item here: the payer's placeholder (task 7 review round 1), as for any other purchase.
        if (money.paidFrom && accountOwner === ctx.memberId) refused = true;
        const holder = accountOwner === ctx.memberId ? money.paidBy : accountOwner;
        lines.push({ accountId: await placeholderAccountTx(tx, ctx, holder, currency), amountMinor: target, currency });
        if (cardId === undefined && own.length === 0) cardId = null;
      }
      continue;
    }
    const diff = target - mine.reduce((s, entry) => s + entry.amountMinor, 0);
    if (diff !== 0) {
      const largest = mine.reduce((a, b) => (Math.abs(b.amountMinor) > Math.abs(a.amountMinor) ? b : a));
      largest.amountMinor += diff;
    }
    for (const entry of mine) if (entry.amountMinor !== 0) lines.push(entry);
  }
  // This member's own lines in a currency no category line speaks of, that already add up to nothing in it: the other
  // leg of an exchange (lira out, lira onto the exchange account), which a purchase never carries — it carries category
  // lines only. Withdrawal rate R8 files an exchange with its gain or loss pair in Personal, so a shared Personal book
  // sends it as a purchase; rebuilt from the category lines alone, a partner's note edit dropped the lira side here and
  // put the money back in the pocket (final review I3). Kept as they are. A currency whose own lines do not balance
  // is one a category line left; it goes as it always did.
  for (const currency of new Set(own.map((entry) => entry.currency))) {
    if (perCurrency.has(currency)) continue;
    const rest = own.filter((entry) => entry.currency === currency && entry.amountMinor !== 0);
    // With the figures they hold here, which need no rate of the day (and which the recalculation then owns).
    if (rest.length > 0 && rest.reduce((sum, entry) => sum + entry.amountMinor, 0) === 0) lines.push(...rest.map((entry) => ({ ...entry, amountBaseMinor: headBase.get(entry)! })));
  }
  return { lines, ratesToBase, cardId, refused, needsAccount };
}

/**
 * The ledger input for a purchase as it should now read (§7.4). Every fact that is not a winner stays `undefined`, so
 * `replaceTransactionTx` carries it exactly as when the payer edits it themselves; a `null` would clear it.
 */
async function ledgerInput(
  tx: Db,
  ctx: BookContext,
  head: string | null,
  state: PurchaseFields,
  winners: Record<string, unknown>,
  author: string,
  trust: PaidFromTrust,
  carriesDayOrder = false,
  carriesExact = false,
  kept: PrivateParts | null = null,
  landing: { lineageId: string; own?: OwnLanding } | null = null,
): Promise<{ input: PostTransactionInput; refused: boolean; needsAccount: boolean }> {
  const { lines, ratesToBase, cardId, refused, needsAccount } = await postingLines(tx, ctx, head, state.money, trust, kept, landing);
  const input: PostTransactionInput = { occurredOn: state.occurredOn, description: state.description, lines, ratesToBase, syncAuthor: author };
  // The card the money side is now on (§5.3): the owner's card, or none once it sits on a placeholder.
  if (cardId !== undefined) input.cardId = cardId;
  if ('channel' in winners) input.channel = state.channel;
  if ('excluded' in winners || 'excludedLines' in winners) {
    // Which of the travelling lines are out (0096): the lines the op names, else — an op from a build before it, which
    // says only `excluded` — every line or none. Both together (a build with it): the lines.
    const named = 'excludedLines' in winners ? new Set(state.excludedLines ?? []) : null;
    if (kept && head) {
      // A split here (0090): what travelled is the part in this book's alone. The other parts keep theirs.
      const mine = new Set(await categoriesInBooksTx(tx, lines, new Set([ctx.bookId])));
      const off = await excludedLinesTx(tx, head);
      for (const categoryId of mine) {
        if (named ? named.has(categoryId) : state.excluded === 1) off.add(categoryId);
        else off.delete(categoryId);
      }
      input.excludedFromReport = false;
      input.excludedParts = linesAmong(lines, off);
    } else if (named) {
      input.excludedFromReport = false;
      input.excludedParts = linesAmong(lines, named);
    } else {
      // The whole purchase's, as it travelled; a part's flag the head had is not carried over it.
      input.excludedFromReport = state.excluded === 1;
      input.excludedParts = null;
    }
  }
  if ('bill' in winners) {
    input.templateId = state.bill?.templateId ?? null;
    input.billMonth = state.bill?.billMonth ?? null;
  }
  // A split here keeps its own original-currency figure: it is the whole charge's, which a part never carries (0084).
  if ('money' in winners && !kept) {
    input.originalCurrency = state.money.originalCurrency;
    input.originalAmountMinor = state.money.originalAmountMinor;
  }
  // The place, whenever the op speaks of it: its own value when it won, and the one already here when it lost — never
  // the ledger's "a new date clears it", which would leave this row's place out of step with its field clock (a date
  // changed on one phone while the other moved the row). Only an op from a build without places leaves it to that rule.
  if ('dayOrder' in winners || carriesDayOrder) input.dayOrder = state.dayOrder ?? null;
  // The figure typed with cents, the same way: whenever the op speaks of it, as it now reads, so a new amount that lost
  // to it keeps the figure only when it still rounds to it. An op from a build without it leaves it to the ledger, which
  // keeps it while the amount stays. Never money: the lines above are posted whatever it says.
  if ('exactHundredths' in winners || carriesExact) input.exactHundredths = await exactForLinesTx(tx, state.exactHundredths, lines);
  return { input, refused, needsAccount };
}

async function recordPurchaseClocks(tx: Db, ctx: BookContext, lineageId: string, won: ReadonlyMap<string, { hlc: string }>): Promise<void> {
  for (const [field, { hlc }] of won) await setClock(tx, ctx, 'purchase', lineageId, field, hlc);
}

/**
 * Whether every winning field of a purchase op is one written in place — its place in the day (0067), its figure typed
 * with cents (0068) — and this database has the column for each. A database without one reposts the purchase as it
 * was, which changes no money.
 */
async function inPlaceOnly(tx: Db, winners: Record<string, unknown>): Promise<boolean> {
  const fields = Object.keys(winners);
  if (fields.length === 0) return false;
  for (const field of fields) {
    if (field === 'dayOrder' && (await dayOrderExists(tx))) continue;
    if (field === 'exactHundredths' && (await exactExists(tx))) continue;
    // A bill link (fix round 2) is a `bill_payments` row beside the purchase, never its money.
    if (field === 'billLink' && (await billPaymentsExist(tx))) continue;
    // So is the list of several bills it settles (0127).
    if (field === 'severalBills' && (await billPaymentsExist(tx))) continue;
    // A spread (card instalments C, 0121) is a way of counting it, kept beside the row: never its money either.
    if (field === 'spread' && (await purchaseSpreadsExist(tx))) continue;
    return false;
  }
  return true;
}

async function billPaymentsExist(tx: Db): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bill_payments'`)).length > 0;
}

/**
 * A purchase's bill link as it arrived (sync gaps F1, fix round 2: its own `billLink` field), written beside the row:
 * a link is a `bill_payments` row alone, the purchase keeping its own date, figure and no bill of its own. No link (an
 * unlink on the other phone) takes away the one here, and any the ledger carried across a repost, so it never comes
 * back. A Pay payment (`template_id` set) is the `bill` field's, and is never touched here. A bill this phone does not
 * hold (yet) links nothing; an op that carries no `billLink` (an older build) leaves the link here as it is.
 */
async function applyBillLinkTx(tx: Db, ctx: BookContext, transactionId: string, link: unknown): Promise<void> {
  if (!(await billPaymentsExist(tx))) return;
  const [row] = await tx.values<[string | null]>(sql`SELECT template_id FROM transactions WHERE id = ${transactionId}`);
  if (!row || row[0] !== null) return;
  const given = link && typeof link === 'object' ? (link as Record<string, unknown>) : null;
  const templateId = typeof given?.templateId === 'string' ? given.templateId : null;
  // A bill's month, or a weekly bill's day (2026-11-25, WEEKLY_BILLS_MIN_APP_VERSION).
  const billMonth = typeof given?.billMonth === 'string' && BILL_KEY.test(given.billMonth) ? given.billMonth : null;
  // A purchase that settles several bills here (0127) whose first is the one named keeps the others: the link said is
  // what it already reads as, and the list is `severalBills`'s to change.
  const here = await tx.values<[string, string]>(sql`SELECT template_id, bill_month FROM bill_payments WHERE transaction_id = ${transactionId} ORDER BY bill_month, template_id`);
  if (here.length > 1 && here[0]![0] === templateId && here[0]![1] === billMonth) return;
  await tx.run(sql`DELETE FROM bill_payments WHERE transaction_id = ${transactionId}`);
  if (!templateId || !billMonth) return;
  const known = await tx.values(sql`SELECT 1 FROM expense_templates WHERE id = ${templateId} AND workspace_id = ${ctx.ws.workspaceId}`);
  if (known.length === 0) return;
  await tx.run(sql`
    INSERT INTO bill_payments (transaction_id, workspace_id, template_id, bill_month)
    VALUES (${transactionId}, ${ctx.ws.workspaceId}, ${templateId}, ${billMonth}) ON CONFLICT DO NOTHING`);
}

/**
 * The several bills a purchase settles as they arrived (one payment, several bills; 0127), written beside the row: a
 * list makes its `bill_payments` rows exactly those — Pay's own bill's row (the `bill` field's) always stays. A bill
 * this phone does not hold links nothing. A month another posted payment here settles too is settled by the caller
 * (`settleTwicePaidBillsTx`), the same way on every phone. Null (back to one bill or none) keeps only the first, as
 * `bill` or `billLink` names it.
 */
async function applySeveralBillsTx(tx: Db, ctx: BookContext, transactionId: string, value: unknown): Promise<void> {
  if (!(await billPaymentsExist(tx))) return;
  const [row] = await tx.values<[string | null]>(sql`SELECT template_id FROM transactions WHERE id = ${transactionId}`);
  if (!row) return;
  const own = row[0];
  if (!Array.isArray(value)) {
    const here = await tx.values<[string, string]>(sql`
      SELECT template_id, bill_month FROM bill_payments WHERE transaction_id = ${transactionId}
      ORDER BY CASE WHEN template_id IS ${own} THEN 0 ELSE 1 END, bill_month, template_id`);
    for (const [templateId, billMonth] of here.slice(1)) {
      await tx.run(sql`DELETE FROM bill_payments WHERE transaction_id = ${transactionId} AND template_id = ${templateId} AND bill_month = ${billMonth}`);
    }
    return;
  }
  const wanted: { templateId: string; billMonth: string }[] = [];
  for (const item of value) {
    const given = item && typeof item === 'object' ? (item as Record<string, unknown>) : null;
    const templateId = typeof given?.templateId === 'string' ? given.templateId : null;
    const billMonth = typeof given?.billMonth === 'string' && BILL_KEY.test(given.billMonth) ? given.billMonth : null;
    if (!templateId || !billMonth) continue;
    if ((await tx.values(sql`SELECT 1 FROM expense_templates WHERE id = ${templateId} AND workspace_id = ${ctx.ws.workspaceId}`)).length === 0) continue;
    wanted.push({ templateId, billMonth });
  }
  const here = await tx.values<[string, string]>(sql`SELECT template_id, bill_month FROM bill_payments WHERE transaction_id = ${transactionId}`);
  for (const [templateId, billMonth] of here) {
    if (templateId === own || wanted.some((w) => w.templateId === templateId && w.billMonth === billMonth)) continue;
    await tx.run(sql`DELETE FROM bill_payments WHERE transaction_id = ${transactionId} AND template_id = ${templateId} AND bill_month = ${billMonth}`);
  }
  for (const { templateId, billMonth } of wanted) {
    await tx.run(sql`
      INSERT INTO bill_payments (transaction_id, workspace_id, template_id, bill_month)
      VALUES (${transactionId}, ${ctx.ws.workspaceId}, ${templateId}, ${billMonth}) ON CONFLICT DO NOTHING`);
  }
}

/**
 * A purchase's spread as it arrived (card instalments C, 0121): the payer's plan counts it Each month, so this phone
 * counts it a month at a time too, by the same function and figures. Null (the plan back at purchase, or gone) takes the
 * one here away. A database before 0121 keeps none; its clock is dropped by 0121 so the field is taken again once there.
 */
async function applySpreadTx(tx: Db, ctx: BookContext, transactionId: string, value: unknown): Promise<void> {
  if (!(await purchaseSpreadsExist(tx))) return;
  await tx.run(sql`DELETE FROM purchase_spreads WHERE transaction_id = ${transactionId}`);
  const spread = readPurchaseSpread(value);
  if (!spread) return;
  await tx.run(sql`
    INSERT INTO purchase_spreads (transaction_id, workspace_id, months, first_billed_month, total_minor, monthly_minor, statement_day, whole_base_minor)
    VALUES (${transactionId}, ${ctx.ws.workspaceId}, ${spread.months}, ${spread.firstBilledMonth}, ${spread.totalMinor}, ${spread.monthlyMinor}, ${spread.statementDay}, ${spread.wholeBaseMinor})`);
}

/** A purchase op for a lineage this device has not seen, without the money to post it: kept until its page ends, with the seq it came at. */
export type HeldOps = Map<string, { op: Extract<Op, { op: 'upsert' }>; changeSet: ChangeSet; seq: number; author: string }[]>;

/**
 * A purchase the share sent is filed in the share's book (A6 fix round 3), whatever book its categories are tagged into
 * here. The ledger files by the categories' books, and a category another copy on this phone holds (D-A3) is tagged into
 * that copy: the purchase would be filed there, and erased with it. Filed here, it stays with the share; erasing the
 * other copy spares it and keeps the category as a leftover, which the share's own category op adopts (D-A4).
 */
async function fileInOwnBookTx(tx: Tx, ctx: BookContext, transactionId: string): Promise<void> {
  const filed = await tx.values<[string]>(sql`SELECT book_id FROM book_transactions WHERE transaction_id = ${transactionId}`);
  if (filed.length === 1 && filed[0]![0] === ctx.bookId) return;
  if ((await tx.values(sql`SELECT 1 FROM books WHERE id = ${ctx.bookId}`)).length === 0) return; // an event's or group's log
  await tx.run(sql`DELETE FROM book_transactions WHERE transaction_id = ${transactionId}`);
  await tx.run(sql`INSERT INTO book_transactions (transaction_id, workspace_id, book_id) VALUES (${transactionId}, ${ctx.ws.workspaceId}, ${ctx.bookId})`);
}

/**
 * §7.2 `applyPurchase`. Returns false when the op had to be held. `own` (a whole-log pull only) lands this member's own
 * purchases with no head on own accounts (D-B6); one that went on this member's placeholder is noted in its
 * `needsAccount` by its lineage.
 */
async function applyPurchase(
  tx: Tx,
  ctx: BookContext,
  op: Extract<Op, { op: 'upsert' }>,
  changeSet: ChangeSet,
  authorDevice: string,
  own?: OwnLanding,
): Promise<boolean> {
  const lineage = await lineageOf(tx, op.id, ctx.bookId);
  if (lineage && lineage.head === null) return true; // void wins, for ever
  const won = await purchaseWinnersOf(tx, ctx, op, changeSet.hlc, authorDevice);
  // A spread is the payer's word alone (card instalments C): only their phone holds the plan. One from anyone else is
  // passed over and leaves no clock, so the payer's own word still wins whenever it comes.
  if (won.has('spread')) {
    const payer = lineage?.paidBy ?? carriedPayer(won.get('money')?.value);
    if (payer === null || (await authorMemberOf(tx, ctx.bookId, authorDevice)) !== payer) won.delete('spread');
  }
  if (won.size === 0) return true;
  const winners = Object.fromEntries([...won].map(([field, { value }]) => [field, value]));
  if (!lineage) {
    // A void for a purchase never posted here (a share made again sends every void it holds, recovery review N2):
    // void wins for ever, so the lineage is known as void, and any money that comes for it later is dropped by it.
    if (winners.void) {
      await tx.run(sql`INSERT INTO sync_lineage (lineage_id, book_id, head_transaction_id, paid_by, paid_label) VALUES (${op.id}, ${ctx.bookId}, NULL, '', '')`);
      await recordPurchaseClocks(tx, ctx, op.id, won);
      return true;
    }
    if (!('money' in winners)) return false;
  }
  if (winners.void) {
    const parts = await privatePartsTx(tx, ctx, lineage!.head!);
    if (parts) {
      // A purchase split across workspaces here (0084), whose part in this book was deleted: that part goes, and the
      // purchase stays as its other parts — an ordinary purchase in the other workspace, the card charged for what is
      // left. The lineage is void as for any other purchase; what stays was never in it.
      const [row] = await tx.values<[string, string]>(sql`SELECT occurred_on, description FROM transactions WHERE id = ${lineage!.head!}`);
      const { lines, ratesToBase } = await remainderOfTx(tx, lineage!.head!, parts);
      // The foreign figure was the whole charge's: what is left is a different amount, so it no longer stands.
      await replaceTransactionTx(tx, ctx.ws, lineage!.head!, {
        occurredOn: row![0],
        description: row![1],
        lines,
        ratesToBase,
        originalCurrency: null,
        originalAmountMinor: null,
        syncAuthor: changeSet.member,
      }, { usedMoneyBack: true });
    } else {
      // Another phone's delete is replayed as it was made, money back a payment here used included.
      await voidTransactionTx(tx, ctx.ws, lineage!.head!, {}, changeSet.member, { usedMoneyBack: true });
    }
    await rememberLastHeadTx(tx, op.id);
    await tx.run(sql`UPDATE sync_lineage SET head_transaction_id = NULL WHERE lineage_id = ${op.id}`);
    await recordPurchaseClocks(tx, ctx, op.id, won);
    return true;
  }
  if (lineage && (await inPlaceOnly(tx, winners))) {
    // Moved within its day, or its figure typed with cents corrected, and nothing else: written in place, as the
    // author's device did. Reposting would mint a new row for a change that is not money.
    if ('dayOrder' in winners) {
      const value = winners.dayOrder;
      await tx.run(sql`UPDATE transactions SET day_order = ${typeof value === 'number' && Number.isFinite(value) ? value : null} WHERE id = ${lineage.head!}`);
      // Withdrawal rate R13: a new place in the day reorders a foreign account's outflows. Capture is paused here, so
      // the account waits in the queue and is recalculated after the sync (R9).
      await markForeignDirtyTx(tx, ctx.ws, lineage.head!);
    }
    if ('exactHundredths' in winners) {
      // Judged against the lines here, as a repost judges it: a figure the amount no longer rounds from (a new amount
      // that reached this phone first) is none, whichever order the two changes arrive in.
      const value = await exactForTransactionTx(tx, winners.exactHundredths, lineage.head!);
      await tx.run(sql`UPDATE transactions SET exact_hundredths = ${value} WHERE id = ${lineage.head!}`);
    }
    if ('billLink' in winners) await applyBillLinkTx(tx, ctx, lineage.head!, winners.billLink);
    if ('severalBills' in winners) await applySeveralBillsTx(tx, ctx, lineage.head!, winners.severalBills);
    if ('spread' in winners) await applySpreadTx(tx, ctx, lineage.head!, winners.spread);
    // A bill month paid here and there before they met: both phones keep it with the same payment (bill-settle.ts).
    if ('billLink' in winners || 'severalBills' in winners) await settleTwicePaidBillsTx(tx, [lineage.head!]);
    await recordPurchaseClocks(tx, ctx, op.id, won);
    return true;
  }
  const current = lineage ? await projectPurchase(tx, lineage.head!, ctx.memberId, lineage) : null;
  const state = { ...(current ?? {}), ...winners } as PurchaseFields;
  state.money = { ...state.money, paidFrom: carriedPaidFrom(state.money.paidFrom) };
  const trust: PaidFromTrust = {
    authorMember: state.money.paidFrom?.owner === ctx.memberId ? await authorMemberOf(tx, ctx.bookId, authorDevice) : null,
    known: lineage?.paidFrom ?? null,
    head: lineage?.head ?? null,
  };
  // A purchase split across workspaces here (0084): an edit of its part in this book keeps the other parts, so long as
  // the part is still this device's own spending from its own money; otherwise the other parts leave it (below).
  const parts = lineage ? await privatePartsTx(tx, ctx, lineage.head!) : null;
  const ownStill = state.money.paidBy === ctx.memberId && (state.money.paidFrom?.owner ?? state.money.paidBy) === ctx.memberId;
  const kept = parts && ownStill ? parts : null;
  const { input, refused, needsAccount: onPlaceholder } = await ledgerInput(
    tx,
    ctx,
    lineage?.head ?? null,
    state,
    winners,
    changeSet.member,
    trust,
    'dayOrder' in op.fields,
    'exactHundredths' in op.fields,
    kept,
    { lineageId: op.id, ...(own ? { own } : {}) },
  );
  if (onPlaceholder) own?.needsAccount.add(op.id);
  // Another member now says they paid the part here: it becomes theirs, as for any purchase (its money side on their
  // placeholder), and the other parts stay this device's own, charged as they were, as a purchase of their own that
  // takes the import identity with it.
  const parted = parts && !ownStill ? parts : null;
  if (parted) input.externalRef = null;
  // Final review item 2: the lineage keeps the `paidFrom` in effect here — none when this device refused to land it on
  // its own item (the money side went on the payer's placeholder), so nothing reads it as on that item later.
  const from = refused ? null : state.money.paidFrom;
  if (!lineage) {
    // D-A2: under the lineage id while it is free here, else a local id (`remapId`). The lineage keeps its id; the row
    // already under it (a voided leftover, a pre-share copy's own) is left as it is.
    const id = await postTransactionTx(tx, ctx.ws, { ...input, id: await freeTransactionIdTx(tx, ctx.bookId, op.id) });
    if (!kept) await fileInOwnBookTx(tx, ctx, id);
    if ('billLink' in winners) await applyBillLinkTx(tx, ctx, id, winners.billLink);
    if ('severalBills' in winners) await applySeveralBillsTx(tx, ctx, id, winners.severalBills);
    if ('spread' in winners) await applySpreadTx(tx, ctx, id, winners.spread);
    await tx.run(
      sql`INSERT INTO sync_lineage (lineage_id, book_id, head_transaction_id, paid_by, paid_label, paid_from_owner, paid_from_item)
          VALUES (${op.id}, ${ctx.bookId}, ${id}, ${state.money.paidBy}, ${state.money.paidLabel}, ${from?.owner ?? null}, ${from?.itemId ?? null})`,
    );
    // Ranked once its lineage is known here, as on the phone it came from.
    await settleTwicePaidBillsTx(tx, [id]);
  } else {
    const was = lineage.head!;
    const id = await replaceTransactionTx(tx, ctx.ws, was, input, { usedMoneyBack: true });
    if (!kept) await fileInOwnBookTx(tx, ctx, id);
    if ('billLink' in winners) await applyBillLinkTx(tx, ctx, id, winners.billLink);
    if ('severalBills' in winners) await applySeveralBillsTx(tx, ctx, id, winners.severalBills);
    if ('spread' in winners) await applySpreadTx(tx, ctx, id, winners.spread);
    if (parted) await postRemainderTx(tx, ctx, was, parted, changeSet.member);
    await tx.run(
      sql`UPDATE sync_lineage SET head_transaction_id = ${id}, paid_by = ${state.money.paidBy}, paid_label = ${state.money.paidLabel},
          paid_from_owner = ${from?.owner ?? null}, paid_from_item = ${from?.itemId ?? null} WHERE lineage_id = ${op.id}`,
    );
    await settleTwicePaidBillsTx(tx, [id]);
  }
  await recordPurchaseClocks(tx, ctx, op.id, won);
  return true;
}

/* -------------------------------------------------------------- one change-set */

/** An op apply declines on purpose (a parent that is gone): recorded like a refusal. */
class SkipOp extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkipOp';
  }
}

/** Refusals every receiver makes alike, from the carried data alone (§7.1, task 4 fix round 1). */
const SKIPPABLE_POSTING = new Set(['TOO_FEW_LINES', 'ZERO_AMOUNT', 'UNBALANCED', 'NOT_INTEGER']);
const SKIPPABLE_LEDGER = new Set(['INVALID_DATE', 'INVALID_ORIGINAL', 'INVALID_MCC', 'INVALID_BILL_MONTH']);

/**
 * The SQLite constraint an error's own words name, for an error that arrived without its `code`: what a phone's worker
 * built before the sync refusal fix passes across (apps/web/src/db/worker.ts), SQLite's message alone. sqlite-wasm's
 * message starts with the extended code's name ("SQLITE_CONSTRAINT_CHECK: sqlite3 result code 275: CHECK constraint
 * failed: ..."); SQLite's own sentence may also stand alone ("CHECK constraint failed: ..."). Only those two, and only
 * at the start of the message: a wrapper's text (Drizzle's "Failed query: ... params: ...") can quote anything, a
 * person's note included, so it is never read — the cause chain reaches SQLite's own error.
 */
const SQLITE_PREFIX = /^(SQLITE_[A-Z_]+): sqlite3 result code \d+: /;
const SQLITE_SENTENCE: ReadonlyArray<[RegExp, string]> = [
  [/^CHECK constraint failed\b/, 'SQLITE_CONSTRAINT_CHECK'],
  [/^NOT NULL constraint failed\b/, 'SQLITE_CONSTRAINT_NOTNULL'],
];
function sqliteCodeOf(found: { code?: unknown; message?: unknown }): string | undefined {
  // A code is SQLite's own answer and wins: a message is read only when no code came with it.
  if (found.code !== undefined) return typeof found.code === 'string' ? found.code : undefined;
  if (typeof found.message !== 'string') return undefined;
  const prefixed = SQLITE_PREFIX.exec(found.message);
  if (prefixed) return prefixed[1];
  return SQLITE_SENTENCE.find(([sentence]) => sentence.test(found.message as string))?.[1];
}

/** The refusal in an error's cause chain that every receiver would make alike, or null (a bug: rethrow). */
export function deterministicRefusal(error: unknown): { name?: string; code?: string; message?: string } | null {
  for (let e: unknown = error, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth += 1) {
    const found = e as { name?: string; code?: string; message?: string };
    const { name, code } = found;
    if (name === 'SkipOp') return found;
    if (name === 'PostingError' && code && SKIPPABLE_POSTING.has(code)) return found;
    if (name === 'LedgerError' && code && SKIPPABLE_LEDGER.has(code)) return found;
    // CHECK and NOT NULL follow from the carried data alone; UNIQUE and FOREIGN KEY depend on rows only this device
    // has, so they stop the loop instead (task 4 fix round 2). Read from the message too when the code did not come
    // across (`sqliteCodeOf`), and for those two only: a phone must skip what every other receiver skips. Its record
    // reads the same on every device ("SQLITE_CONSTRAINT_CHECK: CHECK constraint failed: ..."), sqlite-wasm's prefix
    // dropped, since the code it repeats is recorded in front of it.
    const sqlite = sqliteCodeOf(found);
    if (sqlite === 'SQLITE_CONSTRAINT_CHECK' || sqlite === 'SQLITE_CONSTRAINT_NOTNULL') {
      const message = typeof found.message === 'string' ? found.message.replace(SQLITE_PREFIX, '') : found.message;
      return { name, code: sqlite, message };
    }
  }
  return null;
}

/** One op apply skipped: recorded in `sync_skipped` and reported by `pullAndApply`. */
export interface SkippedOp {
  seq: number;
  entity: string;
  id: string;
  error: string;
}

/** What one entry's apply is part of: its seq, and the skips it adds to. */
export interface ApplyRun {
  seq: number;
  skipped: SkippedOp[];
  /** Who wrote the entry (its signed `deviceId`); from the change-set's hlc when a test applies one directly. */
  author?: string;
  /** The book's first entry: its creator's seed, whose own member may be written as owner (§8.5). */
  creator?: boolean;
  /** The member an admitted introduction joins as, which it may write with the role 'member' (§8.5). */
  introducedMember?: string;
  /** Each op as the authority view decided it (`decideOpsTx`); worked out here when a test applies directly. */
  decisions?: (Op | AuthorityError)[];
  /** A shared event's log pulled again from its first entry: records are followed once at its end (`replayingEventLog`). */
  deferEventFollow?: boolean;
  /** A whole-log pull's landing of own purchases (D-B6), and its Needs an account list (`OwnLanding`). */
  own?: OwnLanding;
}

let savepoints = 0;

/**
 * Runs one op in a savepoint. A refusal every receiver would make alike is rolled back to the savepoint, recorded
 * durably in `sync_skipped`, and the entry goes on; anything else is a bug and is rethrown, so the entry's whole
 * transaction rolls back and the cursor stays before it (§7.1 stop).
 */
async function guarded(tx: Db, ctx: BookContext, run: ApplyRun, op: Op, fn: () => Promise<void>): Promise<void> {
  const name = sql.raw(`apply_op_${(savepoints += 1)}`);
  const noted = run.own?.needsAccount.has(op.id) ?? false;
  await tx.run(sql`SAVEPOINT ${name}`);
  try {
    await fn();
    await tx.run(sql`RELEASE ${name}`);
  } catch (error) {
    await tx.run(sql`ROLLBACK TO ${name}`);
    await tx.run(sql`RELEASE ${name}`);
    if (!noted) run.own?.needsAccount.delete(op.id); // what the op did is undone, its landing with it
    if (error instanceof HeldElsewhere) {
      // Sharing resilience D-A3: the one skip that depends on rows only this phone has — another copy here holds the
      // row. Kept apart from the refusals every receiver makes alike (`deterministicRefusal`), never sent, and cleared
      // by Place them now once that copy is gone.
      const skip: SkippedOp = { seq: run.seq, entity: op.entity, id: op.id, error: error.message };
      await tx.run(
        sql`INSERT INTO sync_skipped (book_id, seq, entity, id, error, at) VALUES (${ctx.bookId}, ${skip.seq}, ${skip.entity}, ${skip.id}, ${skip.error}, ${new Date().toISOString()})`,
      );
      run.skipped.push(skip);
      return;
    }
    const refusal = deterministicRefusal(error);
    if (!refusal) throw error;
    // An AuthorityError's own message already reads "AUTHORITY: ..." (authority.ts): recorded as-is, not doubled up
    // behind its class name, so every authority-refused skip's error starts the same way regardless of which check
    // raised it. Checked by type, not by sniffing the text (task 1 review round 1, finding 6): a plain `SkipOp` (a
    // parent gone here) shares `deterministicRefusal`'s name match but is not an authority refusal.
    const message = error instanceof AuthorityError ? error.message : `${refusal.code ?? refusal.name}: ${refusal.message}`;
    const skip: SkippedOp = { seq: run.seq, entity: op.entity, id: op.id, error: message };
    await tx.run(
      sql`INSERT INTO sync_skipped (book_id, seq, entity, id, error, at) VALUES (${ctx.bookId}, ${skip.seq}, ${skip.entity}, ${skip.id}, ${skip.error}, ${new Date().toISOString()})`,
    );
    run.skipped.push(skip);
  }
}

/* ------------------------------------------------------------ shared events */

const RECORD_KIND: Readonly<Record<string, EventPostingKind>> = { event_expense: 'expense', event_expense_detail: 'expense', event_settlement: 'settlement' };

/**
 * Shared events §5: what an applied op means for this phone's own books (`followEventOpTx`). In a savepoint of its own,
 * after the op itself: whatever this phone's derivation makes of the record — a ledger refusal, a rate core cannot read,
 * an account it no longer has — is this phone's alone, so it never rolls back the record every other phone took in, nor
 * stops the pull (controller ruling a). The record waits, marked 'malformed', and each sync tries it again
 * (`retryUnpostedEventRecords`); a person or category that changed what other records read brings those along too, each
 * on its own savepoint.
 */
async function followEventGuarded(tx: Tx, bookId: string, entity: string, id: string, author: string | null): Promise<void> {
  await followOneGuarded(tx, bookId, entity, id, author);
  if (entity !== 'event_person' && entity !== 'event_category') return;
  for (const { kind, recordId } of await recordsReadingTx(tx, bookId, entity, id)) {
    await followOneGuarded(tx, bookId, kind === 'expense' ? 'event_expense' : 'event_settlement', recordId, author);
  }
}

async function followOneGuarded(tx: Tx, bookId: string, entity: string, id: string, author: string | null): Promise<void> {
  const name = sql.raw(`follow_op_${(savepoints += 1)}`);
  await tx.run(sql`SAVEPOINT ${name}`);
  try {
    await followEventOpTx(tx, bookId, entity, id, author);
    await tx.run(sql`RELEASE ${name}`);
  } catch (error) {
    await tx.run(sql`ROLLBACK TO ${name}`);
    await tx.run(sql`RELEASE ${name}`);
    const kind = RECORD_KIND[entity];
    if (kind) {
      await tx.run(sql`
        INSERT INTO event_postings (book_id, record_id, kind, unposted) VALUES (${bookId}, ${id}, ${kind}, 'malformed')
        ON CONFLICT (book_id, record_id) DO UPDATE SET unposted = 'malformed'`);
    }
    console.warn(`sync: this phone could not bring its books in line with ${entity} ${id}; it waits`, error);
  }
}

/**
 * Ruling R8, in log order (controller ruling b): the event's currency here is the one the log last took, whatever the
 * per-field clocks would say. Two changes made before any expense can reach the log in the other order than their
 * clocks; the mark (`event_log_currency`) follows the log, so a stored currency that followed the clock would part from
 * it — and from the lock the first expense puts on it — on the phones whose own change lost. Set after every entry that
 * speaks of the event, own or not, and the event (its local row, its trip balance while empty) follows. Nothing emitted.
 */
async function takeLogCurrencyTx(tx: Tx, bookId: string): Promise<void> {
  const [mark] = await tx.values<[string]>(sql`SELECT currency FROM event_log_currency WHERE book_id = ${bookId}`);
  if (mark && mark[0] !== '') await tx.run(sql`UPDATE shared_events SET currency = ${mark[0]} WHERE book_id = ${bookId} AND currency <> ${mark[0]}`);
  await followSharedEventTx(tx, bookId);
}

/*
 * Controller ruling e: a phone that joins an event again (a restored phone, one whose person rejoined) drops the event's
 * rows and pulls the log from its first entry, but keeps its postings. Followed op by op, that pull would walk each
 * record through its history — the split before a friend changed it, the expense before it was taken over — replacing
 * and voiding the transactions this phone already holds and posting them anew without their card, photos or statement
 * match. So while such a pull runs (marked here, so a pull stopped half way goes on the same way), records are not
 * followed one op at a time; once the log is read to its end, each is brought in line once, against what it is now,
 * which leaves a transaction that already reads so as it is.
 */
const REPLAY_KEY = (bookId: string) => `shared-events.replay.${bookId}`;

async function replayingEventLog(database: Database, bookId: string): Promise<boolean> {
  const [marked] = await database.db.values(sql`SELECT 1 FROM settings WHERE key = ${REPLAY_KEY(bookId)}`);
  if (marked) return true;
  if ((await cursorOf(database, bookId)) !== 0) return false;
  const [kept] = await database.db.values(sql`SELECT 1 FROM event_postings WHERE book_id = ${bookId} AND transaction_id IS NOT NULL LIMIT 1`);
  if (!kept) return false;
  await database.db.run(sql`INSERT INTO settings (key, value) VALUES (${REPLAY_KEY(bookId)}, '1') ON CONFLICT (key) DO NOTHING`);
  return true;
}

/** The member whose change a record last took in here: the author of its latest field clock, by the view. */
async function lastAuthorTx(tx: Tx, bookId: string, recordId: string): Promise<string | null> {
  const [latest] = await tx.values<[string]>(sql`
    SELECT hlc FROM sync_field_clocks WHERE book_id = ${bookId} AND id = ${recordId} AND entity IN ('event_expense', 'event_expense_detail', 'event_settlement')
    ORDER BY hlc DESC LIMIT 1`);
  const device = latest ? hlcDeviceOf(latest[0]) : null;
  return device ? authorMemberOf(tx, bookId, device) : null;
}

/** After a replayed pull reached the log's end: the event, its categories and every record followed once, each alone. */
async function followReplayedEventLog(database: Database, bookId: string): Promise<void> {
  // Derived lines are in no workspace book, so nothing here is captured, as `retryUnpostedEventRecords` writes them.
  await database.transaction((tx) => takeLogCurrencyTx(tx, bookId));
  const categories = await database.db.values<[string]>(sql`SELECT id FROM event_categories WHERE book_id = ${bookId} ORDER BY id`);
  for (const [id] of categories) await database.transaction((tx) => followOneGuarded(tx, bookId, 'event_category', id, null));
  const records = await database.db.values<[string, string]>(sql`
    SELECT 'event_expense', id FROM event_expenses WHERE book_id = ${bookId}
    UNION ALL SELECT 'event_settlement', id FROM event_settlements WHERE book_id = ${bookId}
    ORDER BY 2`);
  for (const [entity, id] of records) {
    await database.transaction(async (tx) => followOneGuarded(tx, bookId, entity, id, await lastAuthorTx(tx, bookId, id)));
  }
  await database.db.run(sql`DELETE FROM settings WHERE key = ${REPLAY_KEY(bookId)}`);
}

/** The category and the settings that go with it when it is deleted (`deleteCategory`). */
const CATEGORY_SETTINGS = new Set(['category', 'category_need', 'category_colour']);

/**
 * The categories a change-set deletes that this device has used meanwhile (a purchase posted into one before the
 * delete arrived, a budget or bill made on it, a subcategory filed under it), each with why it stays. Ruled: the
 * receiver keeps such a category, and its need mark and colour, and records the delete as a skip — so nothing here is
 * ever left pointing at a category that is gone. The deleting device files what later arrives for it under the book's
 * Uncategorised (rule 4), as for any category it does not know.
 */
async function categoriesKeptTx(tx: Db, ctx: BookContext, ops: readonly Op[]): Promise<Map<string, string>> {
  const kept = new Map<string, string>();
  for (const op of ops) {
    if (op.entity !== 'category' || op.op !== 'delete') continue;
    const [row] = await tx.values<[string]>(sql`SELECT name FROM accounts WHERE id = ${op.id} AND workspace_id = ${ctx.ws.workspaceId}`);
    if (!row) continue;
    const uses = await categoryUsesTx(tx, op.id);
    if (uses.length > 0) kept.set(op.id, `kept here: ${categoryInUseMessage(row[0], uses)}`);
  }
  return kept;
}

/** The entities a build before amounts (0138) writes a budget's figure through; each keyed by the budget's id. */
const LEGACY_BUDGET_ENTITIES: ReadonlySet<string> = new Set(['budget', 'budget_frequency', 'budget_share']);

/** §7.2, inside the caller's transaction, capture already off. Held purchase ops go into `held`. */
export async function applyChangeSetTx(tx: Tx, ctx: BookContext, changeSet: ChangeSet, held: HeldOps = new Map(), run: ApplyRun = { seq: 0, skipped: [] }): Promise<void> {
  await receiveHlc(tx, changeSet.hlc);
  const author = run.author ?? decodeHlc(changeSet.hlc).deviceId;
  const decisions =
    run.decisions ?? (await decideOpsTx(tx, { bookId: ctx.bookId, author, hlc: changeSet.hlc, creator: run.creator ?? false, introducedMember: run.introducedMember }, changeSet.ops));
  const kept = await categoriesKeptTx(tx, ctx, changeSet.ops);
  let eventTouched = false;
  for (const [index, original] of changeSet.ops.entries()) {
    const decision = decisions[index]!;
    const op = decision instanceof AuthorityError ? original : decision;
    const entity = entityOf(op.entity);
    if (entity.kind === 'purchase') {
      if (op.op !== 'upsert') continue; // a purchase is never deleted, only voided
      await guarded(tx, ctx, run, op, async () => {
        if (!(await applyPurchase(tx, ctx, op, changeSet, author, run.own))) held.set(op.id, [...(held.get(op.id) ?? []), { op, changeSet, seq: run.seq, author }]);
      });
      continue;
    }
    // Who may write what (task 5 fix rounds 1–2): a refused op is a recorded skip, the same on every device.
    const skippedBefore = run.skipped.length;
    await guarded(tx, ctx, run, op, async () => {
      if (decision instanceof AuthorityError) throw decision;
      const keptBecause = op.op === 'delete' && CATEGORY_SETTINGS.has(op.entity) ? kept.get(op.id) : undefined;
      if (keptBecause) throw new SkipOp(keptBecause);
      // Shared goals §8.3–8.4: an op for a goal that is not shared here now, in log order, is dropped as ended; a write
      // the goals predicate refuses is a recorded skip, as on its author's phone at capture.
      if (await goalOpDroppedTx(tx, ctx.bookId, ctx.memberId, entity, op)) return;
      const goalWhy = await goalOpRefusalTx(tx, ctx.bookId, entity, op, await authorMemberOf(tx, ctx.bookId, author));
      if (goalWhy) throw new AuthorityError(goalWhy);
      const linkBefore = entity.entity === 'goal_share' ? await goalLinkOfTx(tx, op.id) : null;
      // §8.5: a goal or stage edit (its currency above all) can change what this member's own money counts for it. Read
      // before the op, while a deleted stage still names its goal; sent by this phone's next own transaction (R9).
      const editedGoal =
        entity.entity === 'goal' || entity.entity === 'goal_stage' ? await goalOfRowTx(tx, entity.entity, parseOpId(entity, op.id), op.op === 'upsert' ? op.fields : {}) : null;
      await applyRowOp(tx, ctx, entity, op, changeSet.hlc, changeSet.ops);
      if (editedGoal !== null) await addPendingSummaryGoalsTx(tx, [editedGoal]);
      await noteGoalLinkTx(tx, ctx.bookId, op, changeSet.hlc);
      // §8.3: every phone makes its own follow-up of a link or a leave — a private copy, the others' lines dropped.
      if (entity.entity === 'goal_share' && op.op === 'upsert') await followGoalShareTx(tx, ctx, op.id, linkBefore);
      if (entity.entity === 'goal_share_leave' && op.op === 'upsert') {
        const key = parseOpId(entity, op.id);
        await followGoalLeaveTx(tx, ctx, key.goal_id!, key.member_id!);
      }
      // Joint net worth §7.2 (task 8): this device's side of a transfer between partners follows its row — posted only
      // for a party, while the group is active and the author (the authority view's, never the change-set's claim) is in it.
      if (entity.entity === 'member_transfer' && op.op === 'upsert') await postTransferSideTx(tx, ctx.bookId, op.id, await authorMemberOf(tx, ctx.bookId, author));
    });
    // Shared events §5: an applied record brings this phone's own share in line, authored by the view's member. The
    // event's own row waits for the end of the entry: its currency is the log's (`takeLogCurrencyTx`).
    if (EVENT_ENTITIES.has(entity.entity) && run.skipped.length === skippedBefore) {
      if (entity.entity === 'shared_event') eventTouched = true;
      else if (!run.deferEventFollow) await followEventGuarded(tx, ctx.bookId, entity.entity, op.id, await authorMemberOf(tx, ctx.bookId, author));
    }
  }
  if (eventTouched) await takeLogCurrencyTx(tx, ctx.bookId);
  // A budget an older build changed (0138): it wrote only the columns before amounts, which every phone then reads.
  const budgetsTouched = changeSet.ops.filter((op) => LEGACY_BUDGET_ENTITIES.has(op.entity)).map((op) => op.id);
  if (budgetsTouched.length > 0 && !(await authorReadsAmountsTx(tx, ctx.bookId, author))) await reconcileBudgetAmountsTx(tx, budgetsTouched);
  // A held op whose lineage this change-set started is applied now, its clocks deciding as for any op.
  for (const [lineageId, ops] of [...held]) {
    if ((await tx.values(sql`SELECT 1 FROM sync_lineage WHERE lineage_id = ${lineageId} AND book_id = ${ctx.bookId}`)).length === 0) continue;
    held.delete(lineageId);
    for (const { op, changeSet: from, author: by } of ops) await guarded(tx, ctx, run, op, async () => void (await applyPurchase(tx, ctx, op, from, by, run.own)));
  }
}

/** One change-set in its own transaction, capture off (§7.2). What tests and a re-apply reach for. */
export async function applyChangeSet(database: Database, bookId: string, changeSet: ChangeSet): Promise<void> {
  await database.transaction((tx) => withCapturePaused(tx, async () => applyChangeSetTx(tx, await bookContextTx(tx, bookId), changeSet), changeSet, bookId));
}

/* ------------------------------------------------------------------ the loop */

export interface PullResult {
  /** Entries this call moved the cursor past. */
  applied: number;
  /** Ops skipped as refusals every receiver makes alike, each also kept in `sync_skipped`. */
  skipped: SkippedOp[];
  /** Why the loop stopped before the end of the log, and at which entry; the cursor stays before it (§7.1). */
  /**
   * `workspace behind` (joint-net-worth §4, task 4): a group log's entry introduces a device this device's view of the
   * linked workspace does not know yet. The pull waits for the workspace instead of refusing, so every device decides
   * the introduction against the same workspace pins.
   */
  stopped?: { seq: number; reason: 'bad signature' | 'drift' | 'not active' | 'needs invite' | 'workspace behind' };
  /**
   * Removals applied by this call, with the epoch each was made under — what `maybeRotate` looks at (§8.4) — and
   * whether it was a device leaving with its member (`leave`, a device removing itself; task 9a), at which seq.
   */
  removals: { epoch: number; target: string; seq: number; leave?: true }[];
  /** Devices this call pinned for the first time (§5.4), by id. */
  introduced: string[];
  /**
   * Own purchases this call put on this member's placeholder because no own account here matches their label (D-B6):
   * the "Needs an account" count. Absent when a result was not made by a pull.
   */
  needsAccount?: number;
}

/** The device id an hlc carries, or null for one that is not an hlc at all. */
function hlcDeviceOf(hlc: string): string | null {
  try {
    return decodeHlc(hlc).deviceId;
  } catch {
    return null;
  }
}

async function cursorOf(database: Database, bookId: string): Promise<number> {
  const [row] = await database.db.values<[number]>(sql`SELECT applied_seq FROM sync_cursor WHERE book_id = ${bookId}`);
  return row ? Number(row[0]) : 0;
}

async function setCursorTx(tx: Db, bookId: string, seq: number): Promise<void> {
  await tx.run(sql`INSERT INTO sync_cursor (book_id, applied_seq) VALUES (${bookId}, ${seq}) ON CONFLICT (book_id) DO UPDATE SET applied_seq = excluded.applied_seq`);
}

/** The signing key this device has pinned for a device of the book (§5.4), or none yet. */
async function pinnedKeyOf(database: Database, bookId: string, deviceId: string): Promise<JsonWebKey | null> {
  const [row] = await database.db.values<[string]>(sql`SELECT sign_jwk FROM book_devices WHERE book_id = ${bookId} AND device_id = ${deviceId}`);
  return row ? (JSON.parse(row[0]) as JsonWebKey) : null;
}

const jwkOf = (value: unknown): JsonWebKey | null => {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as JsonWebKey;
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' ? (value as JsonWebKey) : null;
};

/**
 * §5.4: an entry from a device this device has not pinned is trusted only as that device's introduction — a `change`
 * whose change-set upserts the author's own `device` row, whose `signJwk` is the key the relay supplied, derives to the
 * author's id, and verifies the entry's signature. Anything else from an unpinned device is refused.
 */
async function verifiesAsIntroduction(bookId: string, entry: SequencedEntry, changeSet: ChangeSet): Promise<boolean> {
  const intro = changeSet.ops.find((op) => op.entity === 'device' && op.id === entry.deviceId && op.op === 'upsert');
  if (!intro || intro.op !== 'upsert') return false;
  const inner = jwkOf(intro.fields.signJwk);
  if (!inner) return false;
  const [innerId, relayId] = await Promise.all([deviceIdOf({ signJwk: inner }).catch(() => null), deviceIdOf({ signJwk: entry.signJwk }).catch(() => null)]);
  if (innerId !== entry.deviceId || relayId !== entry.deviceId) return false;
  return verifyEntry(inner, bookId, entry);
}

/**
 * §7.1: pull from the cursor and apply, entry by entry, each in one transaction with the cursor's advance. The
 * cursor never passes an entry that was not applied: a bad signature, a missing epoch key or a change-set from too
 * far in the future stops the loop where it is. An entry this device wrote is already true here and only moves the
 * cursor. A signature is checked against the key pinned in `book_devices`; a device's first entry must introduce it
 * (§5.4). A rotation stores the new epoch key sealed for this device, if any (§5.3).
 */
export async function pullAndApply(
  database: Database,
  transport: SyncTransport,
  sealer: Sealer,
  bookId: string,
  now: () => number = Date.now,
  seen?: SeenLog,
  options: { landOwn?: boolean } = {},
): Promise<PullResult> {
  const [shared] = await database.db.values<[string, string]>(sql`SELECT relay_book_id, state FROM shared_books WHERE book_id = ${bookId}`);
  const removals: PullResult['removals'] = [];
  const introduced: string[] = [];
  if (!shared || shared[1] !== 'active') return { applied: 0, skipped: [], stopped: { seq: await cursorOf(database, bookId), reason: 'not active' }, removals, introduced };
  const relayBookId = shared[0];
  const self = sealer.deviceId;
  // A net-worth group log admits by the linked workspace's pins (joint-net-worth §4): the workspace it belongs to.
  const groupWorkspace = await groupLogWorkspaceOf(database.db, bookId);
  // A shared event's book: every member an owner (shared events §3), as in a group log, but admitted by invite terms.
  const eventLog = (await eventBookWorkspaceOf(database.db, bookId)) !== null;
  const replaying = eventLog && (await replayingEventLog(database, bookId));
  let since = await cursorOf(database, bookId);
  let applied = 0;
  const held: HeldOps = new Map();
  const skipped: SkippedOp[] = [];
  const needsAccount = new Set<string>();
  // A whole-log pull (Place them now, a rejoin reset) lands own purchases on own accounts (D-B6); the ordinary loop never.
  const recorded = options.landOwn ? await arrivingSidesTx(database.db, bookId) : new Map<string, ArrivingSide[]>();
  for (;;) {
    const { entries } = await transport.pull(relayBookId, since);
    if (entries.length === 0) break;
    for (const entry of entries) {
      let changeSet: ChangeSet | null = null;
      const openChange = async (): Promise<ChangeSet | 'missing'> => {
        try {
          return await sealer.open(bookId, entry as ChangeLogEntry);
        } catch (error) {
          if (error instanceof MissingEpochKeyError) return 'missing';
          throw error;
        }
      };
      const pinned = await pinnedKeyOf(database, bookId, entry.deviceId);
      let introducing = false;
      if (pinned) {
        if (!(await verifyEntry(pinned, bookId, entry))) return await finish({ seq: entry.seq, reason: 'bad signature' });
      } else if (await wasRefused(database.db, bookId, entry.deviceId)) {
        // Its introduction was refused: what it writes after is refused the same way, not a stop that blocks the book.
        await skipEntry(entry, entry.kind, entry.deviceId, 'AUTHORITY: its device was never admitted');
        continue;
      } else {
        if (entry.kind !== 'change') return await finish({ seq: entry.seq, reason: 'bad signature' });
        const opened = await openChange().catch(() => null);
        if (opened === 'missing') return needsInvite(entry.seq);
        if (!opened || !(await verifiesAsIntroduction(bookId, entry, opened))) return await finish({ seq: entry.seq, reason: 'bad signature' });
        changeSet = opened;
        introducing = true;
      }
      const own = entry.deviceId === self;
      if (entry.kind === 'change') {
        // Our own entries are opened too: their rows are already true here, but the authority view takes them in at
        // their seq like anyone's (fix round 2).
        if (!changeSet) {
          const opened = await openChange();
          if (opened === 'missing') return needsInvite(entry.seq);
          changeSet = opened;
        }
        // The change-set inside must be the one the signed envelope names.
        if (changeSet.hlc !== entry.hlc) return await finish({ seq: entry.seq, reason: 'bad signature' });
        // …and its hlc must carry the author's own id (§6.1): one stamped under another id — a stand-in minted before
        // the engine existed, say — is a recorded skip on every device alike (final review, I3).
        if (hlcDeviceOf(changeSet.hlc) !== entry.deviceId) {
          await skipEntry(entry, 'change', entry.deviceId, 'AUTHORITY: its hlc names another device than its author');
          continue;
        }
        if (!own && driftBlocks(decodeHlc(changeSet.hlc).ms, now())) return await finish({ seq: entry.seq, reason: 'drift' });
        // A group log's introduction of a device the linked workspace's view does not know yet waits for the workspace
        // (task 4 ruling): refusing now would be decided differently on a device whose workspace is further along.
        if (
          groupWorkspace !== null &&
          (await viewDevice(database.db, bookId, entry.deviceId)) === null &&
          (await viewDevice(database.db, groupWorkspace, entry.deviceId)) === null
        ) {
          return await finish({ seq: entry.seq, reason: 'workspace behind' });
        }
      }
      let rotationKey: Uint8Array | null = null;
      if (entry.kind === 'rotation') {
        const mine = entry.sealed.find((sealed) => sealed.deviceId === self && sealed.epoch === entry.epoch);
        rotationKey = mine ? await openSealedKey(sealer.device.agree.privateKey, bookId, mine).catch(() => null) : null;
      }
      let removal: PullResult['removals'][number] | null = null;
      let admitted = false;
      let applyingDecisions: (Op | AuthorityError)[] | undefined;
      await database.transaction((tx) =>
        withCapturePaused(tx, async () => {
          const landingRun: OwnLanding = { land: options.landOwn === true, recorded, needsAccount: new Set() };
          const run: ApplyRun = { seq: entry.seq, skipped: [], author: entry.deviceId, own: landingRun, ...(replaying ? { deferEventFollow: true } : {}) };
          const refuse = async (entity: string, id: string, error: string) => {
            const skip: SkippedOp = { seq: entry.seq, entity, id, error };
            await tx.run(sql`INSERT INTO sync_skipped (book_id, seq, entity, id, error, at) VALUES (${bookId}, ${entry.seq}, ${entity}, ${id}, ${error}, ${new Date().toISOString()})`);
            run.skipped.push(skip);
          };
          const known = await viewDevice(tx, bookId, entry.deviceId);
          const viewIntro = entry.kind === 'change' && known === null;
          if (known?.removedSeq != null || (await removedInView(tx, bookId, entry.deviceId))) {
            // I2: its author was removed earlier in the log, whatever hlc it picked. Counts for nothing, anywhere.
            await refuse(entry.kind, entry.deviceId, 'AUTHORITY: written after its device was removed');
          } else if (entry.kind !== 'change' && known === null) {
            await refuse(entry.kind, entry.deviceId, 'AUTHORITY: its device was never admitted');
          } else {
            const introWhy = viewIntro && changeSet ? await introductionRefusal(tx, bookId, entry.deviceId, entry.seq, changeSet) : null;
            if (introWhy) {
              await refuse('device', entry.deviceId, introWhy);
            } else {
              admitted = viewIntro && !own;
              if (viewIntro && changeSet) {
                const intro = changeSet.ops.find((op) => op.entity === 'device' && op.id === entry.deviceId && op.op === 'upsert');
                if (intro && intro.op === 'upsert' && typeof intro.fields.memberId === 'string') run.introducedMember = intro.fields.memberId;
              }
              run.creator = viewIntro && entry.seq === 1;
              if (changeSet) {
                run.decisions = applyingDecisions = await decideOpsTx(
                  tx,
                  { bookId, author: entry.deviceId, hlc: changeSet.hlc, creator: run.creator, introducedMember: run.introducedMember, own, groupLog: groupWorkspace !== null, everyMemberOwns: eventLog },
                  changeSet.ops,
                );
                // A rejoin's pull (§8.7, N2) notes what the log says, as the view took it, for what it sends after.
                seen?.note(changeSet, run.decisions);
                if (!own) await applyChangeSetTx(tx, await bookContextTx(tx, bookId), changeSet, held, run);
                else {
                  // Our own rows are already as we wrote them; what peers refuse is recorded here too.
                  for (const [i, decision] of run.decisions.entries()) {
                    // decision.message already reads "AUTHORITY: ..." (authority.ts): recorded as-is, matching guarded()'s format.
                    if (decision instanceof AuthorityError) await refuse(changeSet.ops[i]!.entity, changeSet.ops[i]!.id, decision.message);
                    // Shared goals §8.3: our own link op, as every peer judges it against the log, moves the log's link.
                    else if (decision.entity === 'goal_share') {
                      const why = await goalOpRefusalTx(tx, bookId, entityOf('goal_share') as RowEntity, decision, await authorMemberOf(tx, bookId, entry.deviceId), true);
                      if (why) await refuse(decision.entity, decision.id, `AUTHORITY: ${why}`);
                      else {
                        await noteGoalLinkTx(tx, bookId, decision, changeSet.hlc);
                        // I8: an off or delete of ours, now in the log: a line that reached the log just ahead of it
                        // was applied after our off dropped every line, and is gone again.
                        if (decision.op === 'upsert' && decision.fields.state !== undefined && decision.fields.state !== 'on') {
                          await dropOthersLinesTx(tx, bookId, decision.id, (await bookContextTx(tx, bookId)).memberId);
                        }
                      }
                    }
                  }
                  // I3: an own write to an event row the log refused (a friend's takeover took it first) goes back to
                  // what the log has, and the record's lines here follow it, as on every other phone.
                  if (eventLog) {
                    for (const [i, decision] of run.decisions.entries()) {
                      const op = changeSet.ops[i]!;
                      if (!(decision instanceof AuthorityError) || !EVENT_ENTITIES.has(op.entity)) continue;
                      if (await restoreRefusedOwnEventOpTx(tx, bookId, op, changeSet.hlc)) await followEventGuarded(tx, bookId, op.entity, op.id, null);
                    }
                  }
                  // …and whatever of our member edits the log did not take is put back to what it did (fix round 3).
                  const members = new Set(changeSet.ops.filter((op) => op.entity === 'member').map((op) => op.id));
                  if (members.size) await reconcileMembersTx(tx, await bookContextTx(tx, bookId), members, changeSet);
                  // R8: a currency change of this phone's own is put back to the log's currency — stripped once locked, or
                  // overtaken in log order before — and the event (its local row, its trip balance) follows.
                  if (eventLog && changeSet.ops.some((op) => op.entity === 'shared_event')) {
                    await takeLogCurrencyTx(tx, bookId);
                  }
                }
              }
              if (entry.kind === 'removal') {
                const why = await removalRefusal(tx, bookId, entry.deviceId, entry.target);
                if (why) await refuse('removal', entry.target, why);
                else {
                  await recordRemovalTx(tx, bookId, entry.target, entry.seq);
                  const ctx = await bookContextTx(tx, bookId);
                  const [gone] = await tx.values<[string]>(sql`SELECT member_id FROM book_devices WHERE book_id = ${bookId} AND device_id = ${entry.target}`);
                  const wasIn = gone ? await memberInBookTx(tx, bookId, gone[0]) : false;
                  await applyRemovalTx(tx, ctx, entry.target, entry.hlc);
                  // Shared goals, final review C1: a member whose last device this was stops counting in every shared goal.
                  if (gone) await followMemberGoneTx(tx, ctx, gone[0], wasIn);
                  // Leave (§8.4, task 9a) counts only on a device removing itself.
                  const leave = entry.leave === true && entry.target === entry.deviceId;
                  removal = leave ? { epoch: entry.epoch, target: entry.target, seq: entry.seq, leave: true } : { epoch: entry.epoch, target: entry.target, seq: entry.seq };
                }
              }
              if (entry.kind === 'rotation') {
                await receiveHlc(tx, entry.hlc);
                // Not sealed for this device: it was added after the rotator last pulled. Its next entry under the new
                // epoch stops the loop as `needs invite`.
                if (rotationKey) {
                  await sealer.storeEpochKeyTx(tx, bookId, entry.epoch, rotationKey);
                  await tx.run(sql`UPDATE shared_books SET epoch = max(epoch, ${entry.epoch}) WHERE book_id = ${bookId}`);
                }
              }
            }
          }
          skipped.push(...run.skipped);
          for (const lineageId of landingRun.needsAccount) needsAccount.add(lineageId);
          await setCursorTx(tx, bookId, entry.seq);
        }, () => {
          // What apply took in from another device, without the ops the authority view refused (§6.4 harness).
          const decisions = applyingDecisions;
          if (own || !changeSet || !decisions) return undefined; // our own, or refused as a whole
          return { ...changeSet, ops: changeSet.ops.filter((_, i) => !(decisions[i] instanceof AuthorityError)) };
        }, bookId),
      );
      if (admitted) introduced.push(entry.deviceId);
      if (removal) removals.push(removal);
      since = entry.seq;
      applied += 1;
    }
  }
  if (replaying) await followReplayedEventLog(database, bookId);
  return await finish();

  /** An entry refused as a whole, before anything of it is opened: recorded, and the cursor moves past it. */
  async function skipEntry(entry: SequencedEntry, entity: string, id: string, error: string): Promise<void> {
    await database.transaction(async (tx) => {
      await tx.run(sql`INSERT INTO sync_skipped (book_id, seq, entity, id, error, at) VALUES (${bookId}, ${entry.seq}, ${entity}, ${id}, ${error}, ${new Date().toISOString()})`);
      await setCursorTx(tx, bookId, entry.seq);
    });
    skipped.push({ seq: entry.seq, entity, id, error });
    since = entry.seq;
    applied += 1;
  }
  async function needsInvite(seq: number): Promise<PullResult> {
    // Nothing is captured while it waits: its clocks are kept with their values now (recovery review, N2).
    await database.transaction(async (tx) => {
      await keepClocksTx(tx, bookId);
      await tx.run(sql`UPDATE shared_books SET state = 'needs_invite' WHERE book_id = ${bookId}`);
    });
    return await finish({ seq, reason: 'needs invite' });
  }

  /** What was held for money that never came is dropped as a recorded skip, never silently (final review, minor 6). */
  async function finish(stopped?: PullResult['stopped']): Promise<PullResult> {
    for (const [lineageId, ops] of held) {
      for (const { seq } of ops) {
        const skip: SkippedOp = { seq, entity: 'purchase', id: lineageId, error: 'HELD: the purchase changed but its money never arrived; dropped' };
        await database.db.run(sql`INSERT INTO sync_skipped (book_id, seq, entity, id, error, at) VALUES (${bookId}, ${skip.seq}, ${skip.entity}, ${skip.id}, ${skip.error}, ${new Date().toISOString()})`);
        skipped.push(skip);
      }
    }
    held.clear();
    const out = { applied, skipped, removals, introduced, needsAccount: needsAccount.size };
    return stopped ? { ...out, stopped } : out;
  }
}

/**
 * After a rejoin's pull from 0 (§8.7, task 9a — S4): every member row of the book here is set to what the view decided.
 * A refused edit this device's backup made and drained before the backup was taken comes back from the log under the
 * old device's id, which is no longer "own": apply refuses it like anyone's, and the row the backup holds would keep
 * the refused value. Nothing is emitted.
 */
export async function reconcileAllMembersTx(tx: Tx, bookId: string): Promise<void> {
  const rows = await tx.values<[string]>(sql`SELECT member_id FROM book_members WHERE book_id = ${bookId}`);
  if (rows.length === 0) return;
  await reconcileMembersTx(tx, await bookContextTx(tx, bookId), new Set(rows.map(([id]) => id)), { v: 1, hlc: '', member: '', ops: [] });
}

/**
 * Puts this device's member rows back to what the authority view decided (fix round 3). Reached when the loop takes in
 * one of this device's own entries: an edit the log refused (a role only an owner may write, a delete, a re-make) or
 * one this device made from a view that lagged (an existence clock moved by a rename that crossed an owner's delete)
 * was already written here and never undone — so the row's role and its existence, with their clocks, are set to the
 * view's. Nothing is emitted: peers never took the edit in.
 */
async function reconcileMembersTx(tx: Tx, ctx: BookContext, memberIds: ReadonlySet<string>, changeSet: ChangeSet): Promise<void> {
  const entity = entityOf('member') as RowEntity;
  for (const memberId of memberIds) {
    const view = await viewMember(tx, ctx.bookId, memberId);
    const key = parseOpId(entity, memberId);
    const where = keyWhere(entity, key, ctx);
    const exists = await rowExists(tx, entity, where);
    if (!view) {
      // The log has never known this member: this device made the row and its introduction was refused (only an owner
      // makes a member), so no peer has it and nothing will ever take it in. It leaves here too, with its clocks and
      // tombstone, as if it had never been written (fix round 4).
      if (!exists) continue;
      await deleteRow(tx, entity, where, key);
      await tx.run(sql`DELETE FROM sync_field_clocks WHERE book_id = ${ctx.bookId} AND entity = 'member' AND id = ${memberId}`);
      await tx.run(sql`DELETE FROM sync_tombstones WHERE book_id = ${ctx.bookId} AND entity = 'member' AND id = ${memberId}`);
      continue;
    }
    if (view.deleted) {
      if (!exists) continue;
      await setTombstone(tx, ctx, 'member', memberId, view.rowHlc, await rowValuesOf(tx, entity, where));
      await tx.run(sql`UPDATE sync_tombstones SET hlc = ${view.rowHlc} WHERE book_id = ${ctx.bookId} AND entity = 'member' AND id = ${memberId}`);
      await deleteRow(tx, entity, where, key);
      await setClock(tx, ctx, 'member', memberId, ROW_CLOCK, view.rowHlc);
      continue;
    }
    if (!exists) {
      const kept = await retainedOf(tx, ctx, 'member', memberId);
      const op = changeSet.ops.find((o) => o.entity === 'member' && o.id === memberId && o.op === 'upsert');
      const carried = op && op.op === 'upsert' ? op.fields : {};
      const values: Record<string, unknown> = {};
      for (const field of Object.keys(entity.fields)) values[field] = field in kept ? kept[field] : carried[field];
      values.role = view.role;
      if (typeof values.name !== 'string' || typeof values.joinedAt !== 'string') {
        // Nothing here to rebuild it from: no tombstone kept its values and the op carried none. Left absent; the next
        // entry that names it whole brings it back.
        console.warn(`sync: member ${memberId} of book ${ctx.bookId} is alive in the log but this device has nothing to rebuild it from; left absent`);
        continue;
      }
      await tx.run(sql`DELETE FROM sync_tombstones WHERE book_id = ${ctx.bookId} AND entity = 'member' AND id = ${memberId}`);
      await insertRow(tx, ctx, entity, key, values, where);
      await setClock(tx, ctx, 'member', memberId, ROW_CLOCK, view.rowHlc);
    }
    const [row] = await tx.values<[string]>(sql`SELECT role FROM book_members WHERE ${where}`);
    if (row && row[0] !== view.role) await tx.run(sql`UPDATE book_members SET role = ${view.role} WHERE ${where}`);
    await setClock(tx, ctx, 'member', memberId, 'role', view.roleHlc);
    const [alive] = await tx.values<[string]>(sql`SELECT hlc FROM sync_field_clocks WHERE book_id = ${ctx.bookId} AND entity = 'member' AND id = ${memberId} AND field = ${ROW_CLOCK}`);
    if (alive && alive[0] > view.rowHlc) await setClock(tx, ctx, 'member', memberId, ROW_CLOCK, view.rowHlc);
  }
}

/**
 * A removal entry (§8.4): the device's `removedAt`, with a clock at the entry's hlc like any field, so a later edit of
 * another field from a device that has not seen the removal cannot undo it. The value is the entry's own time, the same
 * on every device. The author applies its own removal too.
 */
async function applyRemovalTx(tx: Tx, ctx: BookContext, deviceId: string, hlc: string): Promise<void> {
  await receiveHlc(tx, hlc);
  const clock = await clockOf(tx, ctx, 'device', deviceId, 'removedAt');
  if (clock !== null && clock >= hlc) return;
  const at = new Date(decodeHlc(hlc).ms).toISOString();
  await tx.run(sql`UPDATE book_devices SET removed_at = ${at} WHERE book_id = ${ctx.bookId} AND device_id = ${deviceId}`);
  await setClock(tx, ctx, 'device', deviceId, 'removedAt', hlc);
}

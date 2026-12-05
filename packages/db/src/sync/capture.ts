import { otherDeviceVersionsTx } from './device-versions';
import { uuidv7 } from '@expanses/core';
import { sql, type SQL } from 'drizzle-orm';
import type { Database, Db, Tx } from '../database';
import { bookSplitsExist, excludedLinesTx, splitExclusionExists } from '../repos/book-splits';
import { dayOrderExists } from '../repos/day-order-column';
import { exactExists } from '../repos/exact-column';
import { buildOpId, entityOf, GOAL_FAMILY, parseOpId, SHARED_ENTITIES, type RowEntity } from './shared-entities';
import { AuthorityError, eventBookWorkspaceOf, frozenFieldChanged, groupLogWorkspaceOf, isWriter, makesMember, renamesOnly, viewIsLastOwner, viewRoleOfDevice, writeOnceBroken } from './authority';
import { EVENT_ENTITIES, eventWriteRefusal } from './events/authority';
import { GOAL_SHARE_ENTITIES, goalWriteRefusal } from './goals/authority';
import { goalLinkOfTx, goalOfRowTx, leftWithLinkTx } from './goals/scope';
import { activeNetWorthGroup, NetWorthError } from '../repos/net-worth-sharing';
import { localDate, sendSummariesTx } from './net-worth/summaries';
import { sendGoalSummariesTx } from './goals/summaries';
import { type HeldRemovalGroup, keepHeldRemovalsTx } from './held-removals';
import { reserveAndSplit } from './split';
import { BUDGET_AMOUNTS_MIN_APP_VERSION, INSTALMENT_SPREAD_MIN_APP_VERSION, meetsVersion, NEEDS_THIRD_MARK_MIN_APP_VERSION, PLAN_SPREAD_MIN_APP_VERSION, PUT_AWAY_MIN_APP_VERSION, RESEND_ROW_CLOCK_MIN_APP_VERSION, SEVERAL_BILLS_MIN_APP_VERSION, SHARED_BILL_FUNDS_MIN_APP_VERSION } from './events/version';
import { decodeHlc } from './hlc';
// A cycle with bill-funds.ts (it captures through this file); only functions cross it, used at call time.
import { billFundAccountOut } from './bill-funds';
// A cycle with put-away.ts (it captures through this file); only functions cross it, used at call time.
import { isPutAwayOp, putAwayCrossedKey, refreshPutAwayTx } from './put-away';
// A cycle with set-aside-links.ts (it captures through this file); only functions cross it, used at call time.
import { isSetAsideLinkOp, setAsideLinksCrossedKey, setAsideLinksWaitTx } from './set-aside-links';
import { type PurchaseSpread, purchaseSpreadOfTx } from '../repos/instalment-spending';
import { holderLineageId } from './held';
import { fundAccountOut } from './private-fund';
import type { ChangeSet, Op } from './types';

/*
 * Capture (household-sharing spec §6.3): turning local writes to a shared book into ops, and ops into sealed
 * change-sets in `sync_outbox`, inside the very database transaction that made the writes — so a change-set is
 * durable exactly when its rows are (ruled O1).
 *
 * The outbox keeps each change-set as plaintext JSON; it is sealed and signed only when the engine drains it to the
 * relay (controller ruling, task 5; spec §6.3), under the book's epoch at that moment.
 *
 * `createDatabase().transaction` opens one `CaptureSession` per db transaction (the mutex serialises them, so there is
 * one current session per `Database`) and flushes it after the callback resolves and before `COMMIT`. Two kinds of
 * capture point feed it:
 *
 * - `withCapture(tx, target, fn)` around every in-place write of a row entity: snapshot the entity's synced fields
 *   before and after `fn`, and emit an upsert of the fields that differ, or a delete when the row left the book.
 * - `capturePostedTx` / `captureVoidingTx`, called by the ledger at its only two write sites (`postTransactionTx` and
 *   `markVoidTx`): they record which purchase lineages the transaction touched. At flush each lineage is resolved by
 *   its net effect, so a replace (void + post) is one correction and never a void (check #14).
 *
 * A write outside a shared book costs one lookup (the active `shared_books`, read once per transaction) and emits
 * nothing. Apply runs with capture switched off: `pauseCapture(tx)`.
 */

/**
 * Link my devices (§3.4): this install belongs to a group of the owner's devices and is not the one that keeps shared
 * workspaces in step (`settings 'self.seat'`). A group with no seat named is treated the same: never run sharing from a
 * copy that cannot show it is the seat. False on a database from before 0126 or with no group.
 */
export async function seatIsElsewhere(tx: Db): Promise<boolean> {
  try {
    const [row] = await tx.values<[string, string | null, string]>(sql`SELECT g.device_id, (SELECT value FROM settings WHERE key = 'self.seat'), g.state FROM self_group g WHERE g.id = 1`);
    // Unlinked: its data is its own again, household sharing included (its own device, as on any other phone).
    return !!row && row[2] === 'active' && row[1] !== row[0];
  } catch {
    return false;
  }
}

async function selfIsOwner(tx: Db, bookId: string): Promise<boolean> {
  return (await viewRoleOfDevice(tx, bookId, await localDeviceId(tx))) === 'owner';
}

/** A write that would leave a shared book with no owner (§8.5). */
export class LastOwnerError extends Error {
  constructor(message = "A shared workspace needs an owner: the last owner can't be removed or made a member") {
    super(message);
    this.name = 'LastOwnerError';
  }
}

/** A write of another member's name in a shared book (sharing resilience §10.2, D-D2): only that member renames themselves. */
export class MemberNameError extends Error {
  constructor(message = "A member's name is changed only by that member") {
    super(message);
    this.name = 'MemberNameError';
  }
}

/**
 * A write to a book that is no longer shared here (`shared_books.state = 'unshared'`, §8.6, task 9a): its owner stopped
 * sharing it, or this device left. The book stays with every row, read-only. Thrown from capture, inside the
 * transaction that tried, so the write is rolled back.
 */
export class BookReadOnlyError extends Error {
  constructor(
    readonly bookId: string,
    message = 'This workspace is no longer shared, and is kept read-only',
  ) {
    super(message);
    this.name = 'BookReadOnlyError';
  }
}

/**
 * Link my devices (spec §3.4): a write, on one of the owner's linked devices, to a workspace shared with someone else,
 * where another of the owner's devices — the seat — keeps it in step with the household. Until editing there comes
 * (Drop 6) the workspace is view-only here; the seat is where it is changed.
 */
export class SeatElsewhereError extends BookReadOnlyError {
  constructor(bookId: string) {
    super(bookId, 'This shared workspace is changed on the device that keeps it shared');
    this.name = 'SeatElsewhereError';
  }
}

/**
 * A write into a shared book before this device's sync engine is ready (`prepare()` failed at open — a key store that
 * would not open, say; final review I3): refused rather than stamped with an id no key vouches for, and said in words a
 * person can act on (recovery review, minor), since it reaches whatever screen tried the write.
 */
export class SyncNotReadyError extends Error {
  constructor() {
    super("Sharing isn't ready on this device yet, so this shared workspace can't be changed. Close the app, open it again, and try once more.");
    this.name = 'SyncNotReadyError';
  }
}

/** The settings key of the stand-in device id used only while no `KeyStore` identity is configured (see `localDeviceId`). */
export const DEVICE_SETTINGS_KEY = 'sync.device';

export interface CaptureConfig {
  /** Off: no transaction on this database captures anything. */
  enabled: boolean;
  /**
   * This device's id from its `KeyStore` (spec §5.1). The sync engine sets it when it is made; every hlc and every
   * entry this database emits carries it.
   */
  deviceId?: string;
  /** The clock's wall time, for tests. */
  now?: () => number;
  /**
   * Tests only (final review, I3): let `localDeviceId` mint and keep a random stand-in id in `settings` when no engine
   * has configured one. The app never sets it: a write to a shared book before the engine exists is a bug, and throws.
   */
  standInDeviceId?: boolean;
  /**
   * Told when a transaction writes with capture deliberately off (`withCapturePaused`: apply writing what another
   * device already emitted). The §6.4 test harness uses it to leave those writes out of its watch, and only those.
   */
  pausedWrites?: {
    /** `bookId`: the shared book (a workspace's, or a net-worth group log's) whose change-set is being applied. */
    begin(tx: Db, changeSet?: ChangeSet, bookId?: string): Promise<void>;
    end(tx: Db): Promise<void>;
    /** The ops apply actually took in, when they are known only after it ran (authority refusals left out). */
    applied?(tx: Db, changeSet: ChangeSet, bookId?: string): Promise<void>;
  };
}

export function defaultCaptureConfig(): CaptureConfig {
  return { enabled: true };
}

const configs = new WeakMap<object, CaptureConfig>();

/** Called by `createDatabase` so `configureCapture(database, …)` reaches the config its transactions read. */
export function registerCaptureConfig(database: object, config: CaptureConfig): void {
  configs.set(database, config);
  const db = (database as { db?: object }).db;
  if (db) configs.set(db, config);
}

/** Switches capture on or off for a database, or sets the device id it stamps (the sync engine does, from the KeyStore). */
export function configureCapture(database: Database, patch: Partial<CaptureConfig>): void {
  const config = configs.get(database);
  if (!config) throw new Error('configureCapture: this database was not made by createDatabase');
  Object.assign(config, patch);
}

/**
 * This device's id for sync — the one seam. It is the `KeyStore`'s `deviceId` (spec §5.1), which the sync engine puts in
 * the capture config when it is made; the app makes the engine before its first write (`openAppDb`, §5.1). Only a
 * database no engine was ever made for, and that says so (`standInDeviceId`: a test of capture alone, the §6.4
 * harness), falls back to a random stand-in kept in `settings`. Otherwise, with a shared book here and no id
 * configured, this throws rather than stamp a change with an id no key vouches for (final review, I3).
 */
export async function localDeviceId(tx: Db): Promise<string> {
  const config = sessions.get(tx)?.config ?? configs.get(tx);
  if (config?.deviceId) return config.deviceId;
  if (!config?.standInDeviceId) {
    const shared = await tx.values(sql`SELECT 1 FROM shared_books WHERE state = 'active' LIMIT 1`);
    // A book is shared here but no device is configured: the sync engine must be made before the first write.
    if (shared.length > 0) throw new SyncNotReadyError();
  }
  const rows = await tx.values<[string]>(sql`SELECT value FROM settings WHERE key = ${DEVICE_SETTINGS_KEY}`);
  if (rows[0]) return rows[0][0];
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  await tx.run(sql`INSERT INTO settings (key, value) VALUES (${DEVICE_SETTINGS_KEY}, ${id})`);
  return id;
}

export interface SharedBook {
  bookId: string;
  memberId: string;
  epoch: number;
}

/** What a purchase reads as (spec §4.3), minus `void`, which is only ever emitted as `{ void: true }`. */
export interface PurchaseFields {
  occurredOn: string;
  description: string;
  channel: 'online' | 'offline' | null;
  excluded: number;
  /**
   * The category lines of the purchase that travel and are left out of their workspace's reports, each on its own (0096):
   * absent when none is. `excluded` stays what it was — 1 when every one is, or the purchase is excluded whole — so a build
   * before this reads a purchase excluded whole as it always did and leaves a line excluded beside a counted one counted.
   */
  excludedLines?: string[];
  bill: { templateId: string; billMonth: string | null } | null;
  /**
   * The bill month a purchase was linked to after the fact (sync gaps F1: a `bill_payments` row alone, no `template_id`),
   * or null for none. Its own field, never `bill` (fix round 2): `bill` is a Pay payment only, as every build reads it,
   * and a build from before this one takes a field it does not know as nothing to post — it reposts the purchase as it
   * was, carrying its own links. Optional: an op from such a build carries none, and the receiver keeps what it has.
   */
  billLink?: { templateId: string; billMonth: string } | null;
  /**
   * Every bill's month the purchase settles, when it is two or more (one payment, several bills; 0127): its own bill's
   * first, then by month and bill. `bill` or `billLink` still carries the first, so a build before this reads that one
   * bill paid. Absent for one bill or none; going absent is said as null. A build before it would take the field's clock
   * and drop it, so it is held from the log until every phone can read it (`severalBillsWaitTx`, repair R10).
   */
  severalBills?: { templateId: string; billMonth: string }[] | null;
  money: PurchaseMoney;
  /**
   * Its place within its day when moved there by hand, or null (0067). Optional: an op from a device without it carries
   * none, and the receiver keeps what it has (an edit on the same day carries it, a new date clears it).
   */
  dayOrder?: number | null;
  /**
   * The amount as typed with cents, in hundredths, or null (0068). Optional for the same reason: an op from a device
   * without it carries none, and the receiver keeps what it has while the amount stays (an edit to a new amount clears it).
   */
  exactHundredths?: number | null;
  /**
   * The payer's instalment plan counts this purchase Each month (card instalments C, 0120/0121): what the other phone
   * needs to count it a month at a time, to the same rupiah. Absent when it counts at purchase; going absent is said as
   * null. A build before it takes the field's clock and drops it, so it is held from the log until every phone can read
   * it (`spreadWaitsTx`).
   */
  spread?: PurchaseSpread | null;
}

export interface PurchaseMoney {
  lines: { categoryId: string; amountMinor: number; currency: string; amountBaseMinor: number; memo: string | null }[];
  originalCurrency: string | null;
  originalAmountMinor: number | null;
  paidBy: string;
  paidLabel: string;
  /**
   * Joint net worth §5.3: whose shared item the money side is on — a group member's, the payer's own included — or null
   * for an account that is not a shared item (as before). Absent on the wire reads as null.
   */
  paidFrom: PaidFrom | null;
}

/** A group member's shared item, by its opaque id (§5.1): never a local account id. */
export interface PaidFrom {
  owner: string;
  itemId: string;
}

interface LineageRow {
  lineageId: string;
  bookId: string;
  head: string | null;
  paidBy: string;
  paidLabel: string;
  paidFrom: PaidFrom | null;
}

/** What a lineage already says about its payer, which a projection keeps where the row alone cannot tell. */
export type KnownPayer = Pick<LineageRow, 'paidBy' | 'paidLabel'> & { paidFrom?: PaidFrom | null };

interface LineageTouch {
  lineageId: string;
  /** The `sync_lineage` row as it stood when this transaction first touched the lineage. */
  known: LineageRow | null;
  /** The purchase as the other devices know it: the known head, projected before anything here changed it. */
  before: PurchaseFields | null;
  /** Every row of the lineage this transaction posted or voided, in order. */
  touched: string[];
}

type Slot = { kind: 'rows'; ops: { bookId: string; op: Op }[] } | { kind: 'lineage'; lineageId: string };

const sessions = new WeakMap<object, CaptureSession>();

/** Opened by `createDatabase().transaction` for each db transaction; flushed before COMMIT, closed after. */
export class CaptureSession {
  private enabled: boolean;
  private books: SharedBook[] | undefined;
  private unshared: Set<string> = new Set();
  /** Active shared books another of the owner's devices keeps in step (link my devices): view-only here. */
  private elsewhere: ReadonlySet<string> = new Set();
  private readonly slots: Slot[] = [];
  private readonly lineages = new Map<string, LineageTouch>();
  /** Joint net worth §5.3: the item the ledger was told a row's money side is on (`PostTransactionInput.paidFrom`). */
  private readonly paidFromHints = new Map<string, PaidFrom | null>();
  /** Joint net worth (§9): accounts, and transactions whose accounts, this transaction changed; their summaries are recomputed at flush. */
  private readonly dirtyAccounts = new Set<string>();
  private readonly dirtyGoals = new Set<string>();
  private readonly dirtyTransactions = new Set<string>();
  /**
   * Work a write leaves for the end of its db transaction (withdrawal rate, ruling R9): run by `flush` first, before
   * summaries and lineages, paused or not, so what a step writes is captured exactly like the write that asked for it.
   */
  private readonly steps = new Map<string, () => Promise<void>>();
  /** Values kept for the rest of this db transaction, by key (`sessionValueTx`). */
  private readonly values = new Map<string, unknown>();

  constructor(
    private readonly tx: Tx,
    readonly config: CaptureConfig,
  ) {
    this.enabled = config.enabled;
    sessions.set(tx, this);
  }

  pause(): void {
    this.enabled = false;
  }

  /** Whether this transaction still captures (not paused). */
  get capturing(): boolean {
    return this.enabled;
  }

  /** Captures again after `pause` — only `withCaptureSuspended` does, around writes that belong to no shared book. */
  resume(): void {
    this.enabled = true;
  }

  close(): void {
    if (sessions.get(this.tx) === this) sessions.delete(this.tx);
  }

  /** The shared books this device writes to, or none. The one lookup a write outside sharing costs. */
  async sharedBooks(): Promise<SharedBook[]> {
    if (!this.enabled) return [];
    if (this.books) return this.books;
    try {
      const rows = await this.tx.values<[string, string, number, string]>(
        sql`SELECT book_id, member_id, epoch, state FROM shared_books WHERE state IN ('active', 'unshared')`,
      );
      this.books = rows.filter((r) => r[3] === 'active').map(([bookId, memberId, epoch]) => ({ bookId, memberId, epoch: Number(epoch) }));
      this.unshared = new Set(rows.filter((r) => r[3] === 'unshared').map(([bookId]) => bookId));
      if (this.books.length > 0 && (await seatIsElsewhere(this.tx))) {
        // Link my devices (§3.4, Drop 6): another of the owner's devices keeps these in step with the household. A write
        // here is made as anywhere else, sent through the owner's channel, and the seat shares it from there; nothing
        // is captured for the household on this device.
        this.elsewhere = new Set(this.books.map((b) => b.bookId));
        this.books = [];
      }
    } catch {
      // A database stopped before migration 0056 has no sharing at all.
      this.books = [];
    }
    return this.books;
  }

  /** The refusal of a write to a read-only book: kept read-only (§8.6), or changed on the seat (link my devices). */
  refusal(bookId: string): BookReadOnlyError {
    return this.elsewhere.has(bookId) ? new SeatElsewhereError(bookId) : new BookReadOnlyError(bookId);
  }

  /** The books no longer shared here, read-only (§8.6). Read by the same one lookup as `sharedBooks`. */
  async readOnlyBooks(): Promise<ReadonlySet<string>> {
    await this.sharedBooks();
    return this.enabled ? this.unshared : new Set();
  }

  markAccountDirty(accountId: string): void {
    this.dirtyAccounts.add(accountId);
  }

  /** This member's own money for a shared goal changed (shared goals §8.5): its summary is recomputed at flush. */
  markGoalDirty(goalId: string): void {
    this.dirtyGoals.add(goalId);
  }

  markTransactionDirty(transactionId: string): void {
    this.dirtyTransactions.add(transactionId);
  }

  addStep(key: string, step: () => Promise<void>): void {
    if (!this.steps.has(key)) this.steps.set(key, step);
  }

  valueOf<T>(key: string, make: () => T): T {
    if (!this.values.has(key)) this.values.set(key, make());
    return this.values.get(key) as T;
  }

  /** Paused by apply or suspended, while capture is on for the database (`capturePausedTx`). */
  get paused(): boolean {
    return this.config.enabled && !this.enabled;
  }

  /** The Paid with choice a posting carried (§7.1): read when its lineage is projected at flush. */
  hintPaidFrom(transactionId: string, paidFrom: PaidFrom | null): void {
    this.paidFromHints.set(transactionId, paidFrom);
  }

  /**
   * Joint net worth (§9, task 6): the summary of every account this transaction touched — its entries, its profile, its
   * value — is recomputed here, before COMMIT, and sent if it changed. Nothing when this device is in no active group
   * (one lookup, and only for a transaction that touched an account while something is shared).
   */
  private async sendDirtySummaries(): Promise<void> {
    await this.sendDirtyGoalSummaries();
    if (this.dirtyAccounts.size === 0 && this.dirtyTransactions.size === 0) return;
    if (!this.config.enabled) return; // capture off for this database: nothing is shared from it
    const shared = this.enabled ? (await this.sharedBooks()).length > 0 : (await this.tx.values(sql`SELECT 1 FROM shared_books WHERE state = 'active' LIMIT 1`).catch(() => [])).length > 0;
    if (!shared) return;
    const touchedFrom = await this.touchedFrom();
    const ids = await this.dirtyItemAccounts();
    if (ids.length === 0) return;
    if (!this.enabled) {
      // Apply (capture paused): a peer's edit of a line on one of this device's items. Sent after apply commits, by the
      // group log's sync. Kept in the database, in apply's own transaction, so an app closed in between still sends them
      // (task 11 e2e: a reload between the two lost a partner's purchase on this device's card).
      await addPendingSummaryAccountsTx(this.tx, ids);
      return;
    }
    await sendSummariesTx(this.tx, ids, localDate(this.config.now?.() ?? Date.now()), touchedFrom);
  }

  /**
   * Shared goals §8.5: the summary of every shared goal this transaction's own money touched — a goal named by a repo
   * (`markGoalDirtyTx`), or one with a set-aside on an account whose balance moved — is recomputed here, before COMMIT,
   * and sent if it changed. Goals apply waited for are sent by the next own transaction, as account summaries are.
   */
  private async sendDirtyGoalSummaries(): Promise<void> {
    if (!this.config.enabled) return;
    const goals = new Set(this.dirtyGoals);
    this.dirtyGoals.clear();
    if (this.dirtyAccounts.size > 0 || this.dirtyTransactions.size > 0) {
      // Not cleared here: the net-worth summaries below read the same sets.
      const accounts = new Set(this.dirtyAccounts);
      for (const transactionId of this.dirtyTransactions) {
        for (const [accountId] of await this.tx.values<[string]>(sql`SELECT DISTINCT account_id FROM entries WHERE transaction_id = ${transactionId}`)) accounts.add(accountId);
      }
      if (accounts.size > 0) {
        const marks = sql.join([...accounts].map((id) => sql`${id}`), sql`, `);
        const found = await this.tx
          .values<[string]>(sql`SELECT DISTINCT e.goal_id FROM goal_earmarks e JOIN goal_shares s ON s.goal_id = e.goal_id AND s.state = 'on' WHERE e.account_id IN (${marks})`)
          .catch(() => []); // a database stopped before migration 0109 has no shared goals
        for (const [goalId] of found) goals.add(goalId);
      }
    }
    if (!this.enabled) {
      if (goals.size > 0) await addPendingSummaryGoalsTx(this.tx, [...goals]);
      return;
    }
    if ((await this.sharedBooks()).length === 0) return;
    for (const goalId of await takePendingSummaryGoalsTx(this.tx)) goals.add(goalId);
    if (goals.size === 0) return;
    await sendGoalSummariesTx(this.tx, [...goals], localDate(this.config.now?.() ?? Date.now()));
  }

  /**
   * The earliest date this write touched, when only transactions were written (final review item 7): each posted or
   * voided row's date — a replaced row's old date included, since its void is a touched row too. Undefined when an
   * account itself changed (a profile, a valuation, a new account), which can change any year: the tax part is rebuilt.
   */
  private async touchedFrom(): Promise<string | undefined> {
    if (this.dirtyAccounts.size > 0 || this.dirtyTransactions.size === 0) return undefined;
    let earliest: string | undefined;
    for (const transactionId of this.dirtyTransactions) {
      const [row] = await this.tx.values<[string]>(sql`SELECT occurred_on FROM transactions WHERE id = ${transactionId}`);
      if (!row) return undefined;
      if (earliest === undefined || row[0] < earliest) earliest = row[0];
    }
    return earliest;
  }

  /** The asset and liability accounts among what this transaction touched (categories are never items). */
  private async dirtyItemAccounts(): Promise<string[]> {
    const ids = new Set(this.dirtyAccounts);
    for (const transactionId of this.dirtyTransactions) {
      for (const [accountId] of await this.tx.values<[string]>(sql`SELECT DISTINCT account_id FROM entries WHERE transaction_id = ${transactionId}`)) ids.add(accountId);
    }
    this.dirtyAccounts.clear();
    this.dirtyTransactions.clear();
    const out: string[] = [];
    for (const id of ids) {
      const [row] = await this.tx.values<[string]>(sql`SELECT kind FROM accounts WHERE id = ${id}`);
      // A deleted account (no row) is kept: its item, if one was shared, goes out as removed.
      if (!row || row[0] === 'asset' || row[0] === 'liability') out.push(id);
    }
    return out;
  }

  /** While above zero, row slots go to the front of the transaction's order (`withCaptureFirst`). */
  private first = 0;
  /** Where the next front slot goes: after the front slots already reserved, in the order they were. */
  private firstAt = 0;

  reserveRowSlot(): { kind: 'rows'; ops: { bookId: string; op: Op }[] } {
    const slot = { kind: 'rows' as const, ops: [] as { bookId: string; op: Op }[] };
    if (this.first > 0) this.slots.splice(this.firstAt++, 0, slot);
    else this.slots.push(slot);
    return slot;
  }

  async capturingFirst<T>(fn: () => Promise<T>): Promise<T> {
    this.first += 1;
    try {
      return await fn();
    } finally {
      this.first -= 1;
    }
  }

  async touchLineage(lineageId: string, transactionId: string): Promise<void> {
    let touch = this.lineages.get(lineageId);
    if (!touch) {
      const known = await lineageRowOf(this.tx, lineageId);
      const books = await this.sharedBooks();
      const book = known && books.find((b) => b.bookId === known.bookId);
      const before = known?.head && book ? await projectPurchase(this.tx, known.head, book.memberId, known) : null;
      touch = { lineageId, known, before, touched: [] };
      this.lineages.set(lineageId, touch);
      this.slots.push({ kind: 'lineage', lineageId });
    }
    if (!touch.touched.includes(transactionId)) touch.touched.push(transactionId);
  }

  /**
   * A shared workspace's put-away (0145): the rows of this phone's own buys, sales and moves into savings recorded in it,
   * kept in step with the transactions this db transaction wrote, before anything is cut into change-sets, so what the
   * refresh writes goes out with them. Nothing while applying a partner's change or with nothing shared.
   */
  private async refreshPutAway(): Promise<void> {
    if (!this.enabled || this.dirtyTransactions.size === 0) return;
    const books = await this.sharedBooks();
    if (books.length === 0) return;
    // Never the save's undoing (review I4): in a savepoint of its own, and on any failure only its own writes and the
    // ops it captured go — the save commits as it would have, and the app's next open writes the rows again.
    const slots = this.slots.length;
    await this.tx.run(sql`SAVEPOINT put_away_refresh`);
    try {
      await refreshPutAwayTx(this.tx, books, [...this.dirtyTransactions]);
      await this.tx.run(sql`RELEASE put_away_refresh`);
    } catch (error) {
      await this.tx.run(sql`ROLLBACK TO put_away_refresh`);
      await this.tx.run(sql`RELEASE put_away_refresh`);
      this.slots.length = slots;
      console.warn('Saved; the shared workspace put-away rows wait for the next open', error);
    }
  }

  /** Resolves the lineages, cuts the ops into change-sets, puts them in the outbox, and writes the clocks. */
  async flush(): Promise<void> {
    // Steps first (withdrawal rate R9): a step may leave another, and what any of them writes is captured below.
    while (this.steps.size > 0) {
      const [key, step] = this.steps.entries().next().value as [string, () => Promise<void>];
      this.steps.delete(key);
      await step();
    }
    await this.refreshPutAway();
    await this.sendDirtySummaries();
    if (!this.enabled) return;
    if (this.slots.length === 0) return;
    const books = await this.sharedBooks();
    if (books.length === 0) return;
    const perBook = new Map<string, Op[]>();
    const push = (bookId: string, op: Op) => {
      const list = perBook.get(bookId) ?? [];
      list.push(op);
      perBook.set(bookId, list);
    };
    for (const slot of this.slots) {
      if (slot.kind === 'rows') {
        for (const { bookId, op } of slot.ops) push(bookId, op);
      } else {
        const resolved = await this.resolveLineage(this.lineages.get(slot.lineageId)!, books);
        if (resolved) push(resolved.bookId, resolved.op);
      }
    }
    if (perBook.size === 0) return;

    for (const [bookId, ops] of perBook) {
      await writeChangeSetsTx(this.tx, this.config, books.find((b) => b.bookId === bookId)!, ops);
    }
  }

  /** The net effect of this transaction on one lineage (spec §6.3's table). */
  private async resolveLineage(touch: LineageTouch, books: SharedBook[]): Promise<{ bookId: string; op: Op } | null> {
    const { known, lineageId } = touch;
    const head = await postedHeadOf(this.tx, touch);
    const headBook = head ? await bookOfTransaction(this.tx, head) : null;
    if (known && known.head === null) {
      // Void wins, for ever: nothing more is said under this lineage. A row of it filed in a shared book again — a
      // purchase moved out of the book and back, a split whose shared part was taken off and put back (0084) — is a
      // new purchase to the other devices: a lineage of its own, rooted at that row (`lineageOfTransaction` finds it
      // as the head of one from here on).
      const again = head && headBook ? books.find((b) => b.bookId === headBook) : undefined;
      if (!head || !again || head === lineageId) return null;
      return this.newLineage(head, head, again);
    }

    if (known) {
      const book = books.find((b) => b.bookId === known.bookId);
      if (!book) return null;
      if (head && headBook === known.bookId) {
        const after = (await projectPurchase(this.tx, head, book.memberId, known, this.paidFromHints.get(head)))!;
        await this.tx.run(
          sql`UPDATE sync_lineage SET head_transaction_id = ${head}, paid_by = ${after.money.paidBy}, paid_label = ${after.money.paidLabel},
              paid_from_owner = ${after.money.paidFrom?.owner ?? null}, paid_from_item = ${after.money.paidFrom?.itemId ?? null} WHERE lineage_id = ${lineageId}`,
        );
        const fields = diffFields(touch.before as unknown as Record<string, unknown> | null, after as unknown as Record<string, unknown>);
        return Object.keys(fields).length ? { bookId: book.bookId, op: { entity: 'purchase', id: lineageId, op: 'upsert', fields } } : null;
      }
      // Voided, or re-filed with no category line (check #18): it left the book.
      await rememberLastHeadTx(this.tx, lineageId);
      await this.tx.run(sql`UPDATE sync_lineage SET head_transaction_id = NULL WHERE lineage_id = ${lineageId}`);
      return { bookId: book.bookId, op: { entity: 'purchase', id: lineageId, op: 'upsert', fields: { void: true } } };
    }

    const book = head && headBook ? books.find((b) => b.bookId === headBook) : undefined;
    if (!head || !book) return null;
    return this.newLineage(lineageId, head, book);
  }

  /** A purchase the other devices have not got: its lineage row, and every field. */
  private async newLineage(lineageId: string, head: string, book: SharedBook): Promise<{ bookId: string; op: Op }> {
    const after = (await projectPurchase(this.tx, head, book.memberId, null, this.paidFromHints.get(head)))!;
    await this.tx.run(
      sql`INSERT INTO sync_lineage (lineage_id, book_id, head_transaction_id, paid_by, paid_label, paid_from_owner, paid_from_item)
          VALUES (${lineageId}, ${book.bookId}, ${head}, ${after.money.paidBy}, ${after.money.paidLabel}, ${after.money.paidFrom?.owner ?? null}, ${after.money.paidFrom?.itemId ?? null})`,
    );
    return { bookId: book.bookId, op: { entity: 'purchase', id: lineageId, op: 'upsert', fields: { ...after } } };
  }
}

/**
 * Cuts `ops` for one shared book into change-sets (spec §6.2), puts each in `sync_outbox` (plaintext, sealed at drain), and records the
 * field clocks — what a flush does, and what seeding (§6.5 step 3) does with every row in scope. Inside the caller's
 * transaction. Returns how many change-sets it wrote.
 */
export async function writeChangeSetsTx(
  tx: Tx,
  config: Pick<CaptureConfig, 'now'>,
  book: SharedBook,
  ops: readonly Op[],
  attach?: Pick<ChangeSet, 'invite'>,
): Promise<number> {
  if (ops.length === 0) return 0;
  const deviceId = await localDeviceId(tx);
  const createdAt = new Date().toISOString();
  const changeSets = await reserveAndSplit(tx, deviceId, book.memberId, ops, config.now?.());
  // An introduction's invite terms ride on its first change-set, beside the device op they vouch for (§8.2).
  if (attach && changeSets[0]) changeSets[0] = { ...changeSets[0], ...attach };
  const hold = ops.some(isThirdMark) && (await thirdMarkWaitsTx(tx, book.bookId, deviceId));
  const holdSpread = ops.some(isSpreadOp) && (await spreadWaitsTx(tx, book.bookId, deviceId));
  // Several bills (0127), held as a spread is: the rest of the op goes, and R10 sends the list once every phone reads it.
  const holdBills = ops.some(isSeveralBillsOp) && (await severalBillsWaitTx(tx, book.bookId, deviceId));
  if (holdBills) await tx.run(sql`DELETE FROM settings WHERE key = ${severalBillsCrossedKey(book.bookId)}`);
  // A spread held now was sent to nobody: the record of who R8 has sent spreads to goes, as R7's does for the marks.
  if (holdSpread) await tx.run(sql`DELETE FROM settings WHERE key = ${spreadsCrossedKey(book.bookId)}`);
  // A plan_spread (0123) is an entity an older build does not know at all: held back whole, as the marks are.
  const holdPlans = ops.some(isPlanSpreadOp) && (await planSpreadWaitsTx(tx, book.bookId, deviceId));
  if (holdPlans) await tx.run(sql`DELETE FROM settings WHERE key = ${planSpreadsCrossedKey(book.bookId)}`);
  // A budget_amount (0138), held back whole as a plan_spread is; R13 sends the amounts once every phone reads them.
  const holdAmounts = ops.some(isBudgetAmountOp) && (await budgetAmountsWaitTx(tx, book.bookId, deviceId));
  if (holdAmounts) await tx.run(sql`DELETE FROM settings WHERE key = ${budgetAmountsCrossedKey(book.bookId)}`);
  // A put_away (0145), held back whole as a plan_spread is; R15 sends this phone's rows once every phone reads them.
  const holdPutAway = ops.some(isPutAwayOp) && (await putAwayWaitsTx(tx, book.bookId, deviceId));
  if (holdPutAway) await tx.run(sql`DELETE FROM settings WHERE key = ${putAwayCrossedKey(book.bookId)}`);
  // A bill's fund and its entries (0150), held back whole as a put_away is; R17 sends them once every phone reads them.
  const holdFunds = ops.some(isBillFundOp) && (await billFundsWaitTx(tx, book.bookId, deviceId));
  if (holdFunds) await tx.run(sql`DELETE FROM settings WHERE key = ${billFundsCrossedKey(book.bookId)}`);
  // A set-aside link (0151), held back whole as a put_away is; R18 sends them once every phone reads them.
  const holdLinks = ops.some(isSetAsideLinkOp) && (await setAsideLinksWaitTx(tx, book.bookId, deviceId));
  if (holdLinks) await tx.run(sql`DELETE FROM settings WHERE key = ${setAsideLinksCrossedKey(book.bookId)}`);
  // A mark held now was sent to nobody, whoever R7 has sent to before — a phone that left and comes back under the
  // same device id among them: the record of who was sent the marks goes, so the next all-clear sends every one again.
  if (hold) await tx.run(sql`DELETE FROM settings WHERE key = ${thirdMarksCrossedKey(book.bookId)}`);
  // A held removal (review, fix/standby-version): kept as the change-set it will go out in, at a clock reserved now — never
  // resent at a fresh one, which would beat a later re-make by anyone (sync/held-removals.ts).
  const removalGroupOf = (op: Op): HeldRemovalGroup | null => {
    if (op.op !== 'delete') return null;
    if (holdPlans && isPlanSpreadOp(op)) return 'plan_spread';
    if (holdPutAway && isPutAwayOp(op)) return 'put_away';
    if (holdFunds && isBillFundOp(op)) return 'bill_fund';
    if (holdLinks && isSetAsideLinkOp(op)) return 'set_aside_link';
    return null;
  };
  const heldRemovals = new Map<HeldRemovalGroup, Op[]>();
  let written = 0;
  for (const changeSet of changeSets) {
    const marksOut = hold ? { ...changeSet, ops: changeSet.ops.filter((op) => !isThirdMark(op)) } : changeSet;
    const spreadsOut = holdSpread ? { ...marksOut, ops: marksOut.ops.flatMap(withoutSpread) } : marksOut;
    const billsOut = holdBills ? { ...spreadsOut, ops: spreadsOut.ops.flatMap(withoutSeveralBills) } : spreadsOut;
    const plansOut = holdPlans ? { ...billsOut, ops: billsOut.ops.filter((op) => !isPlanSpreadOp(op)) } : billsOut;
    const amountsOut = holdAmounts ? { ...plansOut, ops: plansOut.ops.filter((op) => !isBudgetAmountOp(op)) } : plansOut;
    const putAwayOut = holdPutAway ? { ...amountsOut, ops: amountsOut.ops.filter((op) => !isPutAwayOp(op)) } : amountsOut;
    const fundsOut = holdFunds ? { ...putAwayOut, ops: putAwayOut.ops.filter((op) => !isBillFundOp(op)) } : putAwayOut;
    const sent = holdLinks ? { ...fundsOut, ops: fundsOut.ops.filter((op) => !isSetAsideLinkOp(op)) } : fundsOut;
    if (sent.ops.length > 0 || sent.invite) {
      // Plaintext: the engine seals it when it drains (§6.3, §6.6).
      await tx.run(
        sql`INSERT INTO sync_outbox (id, book_id, hlc, entry_json, created_at) VALUES (${uuidv7()}, ${book.bookId}, ${changeSet.hlc}, ${JSON.stringify(sent)}, ${createdAt})`,
      );
      written += 1;
    }
    // A held mark's clocks too, as if it went: a partner's older word arriving meanwhile does not overwrite it here, and
    // R7 sends it at exactly these clocks once every phone can store it.
    for (const op of changeSet.ops) {
      const group = removalGroupOf(op);
      if (group) heldRemovals.set(group, [...(heldRemovals.get(group) ?? []), op]);
      else await recordClocks(tx, book.bookId, op, changeSet.hlc);
    }
  }
  for (const [group, removals] of heldRemovals) {
    const kept = await reserveAndSplit(tx, deviceId, book.memberId, removals, config.now?.());
    for (const changeSet of kept) for (const op of changeSet.ops) await recordClocks(tx, book.bookId, op, changeSet.hlc);
    await keepHeldRemovalsTx(tx, book.bookId, group, kept);
  }
  return written;
}

/** Where repair R9 keeps the devices it has sent the book's plan spreads to; cleared whenever one is held. */
export const planSpreadsCrossedKey = (bookId: string) => `repair.plan-spreads-crossed.v1.${bookId}`;

/** A plan with no purchase as it travels (0123): an entity a build before `PLAN_SPREAD_MIN_APP_VERSION` does not know. */
export const isPlanSpreadOp = (op: Op): boolean => op.entity === 'plan_spread';

/**
 * Whether a plan_spread must wait before going into this book's log: some other phone says a build before
 * `PLAN_SPREAD_MIN_APP_VERSION` (or none), or no other phone is in the book yet. Such a build's apply has no such entity
 * and would stop its pull at that entry.
 */
export async function planSpreadWaitsTx(tx: Db, bookId: string, selfDeviceId: string): Promise<boolean> {
  const others = await otherDeviceVersionsTx(tx, bookId, selfDeviceId);
  return others.length === 0 || others.some((version) => !meetsVersion(version, PLAN_SPREAD_MIN_APP_VERSION));
}

/**
 * Whether a put_away must wait before going into this book's log: some other phone says a build before
 * `PUT_AWAY_MIN_APP_VERSION` (or none), or no other phone is in the book yet — as `planSpreadWaitsTx`.
 */
export async function putAwayWaitsTx(tx: Db, bookId: string, selfDeviceId: string): Promise<boolean> {
  const others = await otherDeviceVersionsTx(tx, bookId, selfDeviceId);
  return others.length === 0 || others.some((version) => !meetsVersion(version, PUT_AWAY_MIN_APP_VERSION));
}

/** Where repair R17 keeps the devices it has sent the book's bill funds to; cleared whenever one is held. */
export const billFundsCrossedKey = (bookId: string) => `repair.bill-funds-crossed.v1.${bookId}`;

/** A bill's fund or one of its entries (0150): entities a build before `SHARED_BILL_FUNDS_MIN_APP_VERSION` does not know. */
export const isBillFundOp = (op: Op): boolean => op.entity === 'bill_fund' || op.entity === 'bill_fund_entry';

/**
 * Whether a bill's fund must wait before going into this book's log: some other phone says a build before
 * `SHARED_BILL_FUNDS_MIN_APP_VERSION` (or none), or no other phone is in the book yet — as `planSpreadWaitsTx`.
 */
export async function billFundsWaitTx(tx: Db, bookId: string, selfDeviceId: string): Promise<boolean> {
  const others = await otherDeviceVersionsTx(tx, bookId, selfDeviceId);
  return others.length === 0 || others.some((version) => !meetsVersion(version, SHARED_BILL_FUNDS_MIN_APP_VERSION));
}

/** Where repair R13 keeps the devices it has sent the book's budget amounts to; cleared whenever one is held. */
export const budgetAmountsCrossedKey = (bookId: string) => `repair.budget-amounts-crossed.v1.${bookId}`;

/** One amount of a budget as it travels (0138): an entity a build before `BUDGET_AMOUNTS_MIN_APP_VERSION` does not know. */
export const isBudgetAmountOp = (op: Op): boolean => op.entity === 'budget_amount';

/**
 * Whether a budget_amount must wait before going into this book's log: some other phone says a build before
 * `BUDGET_AMOUNTS_MIN_APP_VERSION` (or none), or no other phone is in the book yet — as `planSpreadWaitsTx`.
 */
export async function budgetAmountsWaitTx(tx: Db, bookId: string, selfDeviceId: string): Promise<boolean> {
  const others = await otherDeviceVersionsTx(tx, bookId, selfDeviceId);
  return others.length === 0 || others.some((version) => !meetsVersion(version, BUDGET_AMOUNTS_MIN_APP_VERSION));
}

/** Where repair R10 keeps the devices it has sent the book's several-bill lists to; cleared whenever one is held. */
export const severalBillsCrossedKey = (bookId: string) => `repair.several-bills-crossed.v1.${bookId}`;

/**
 * A purchase op that names several bills (0127): what a build before `SEVERAL_BILLS_MIN_APP_VERSION` drops. Only a list
 * is held: a null (the purchase back to one bill or none) always goes, so a phone that took the list before the hold
 * lets the other bills go too — R10 resends lists alone, and an older build loses nothing by a null (it reads one bill).
 */
export const isSeveralBillsOp = (op: Op): boolean => op.entity === 'purchase' && op.op === 'upsert' && Array.isArray(op.fields.severalBills);

/** A purchase op with its several bills taken out while they are held: the rest goes as ever, an op of nothing else not at all. */
function withoutSeveralBills(op: Op): Op[] {
  if (!isSeveralBillsOp(op) || op.op !== 'upsert') return [op];
  const { severalBills: _held, ...fields } = op.fields;
  if (Object.keys(fields).length === 0) return [];
  const rest: Op = { ...op, fields };
  if (rest.op === 'upsert' && rest.changed) rest.changed = rest.changed.filter((field) => field !== 'severalBills');
  if (rest.op === 'upsert' && rest.clocks) {
    const { severalBills: _clock, ...clocks } = rest.clocks;
    rest.clocks = clocks;
  }
  return [rest];
}

/**
 * Whether a purchase's several bills must wait before going into this book's log: some other phone in the book says a
 * build before `SEVERAL_BILLS_MIN_APP_VERSION` (or none), or no other phone is in it yet. Such a build would take the
 * field's clock and drop the list, reading one bill paid where this phone reads several — for good.
 */
export async function severalBillsWaitTx(tx: Db, bookId: string, selfDeviceId: string): Promise<boolean> {
  const others = await otherDeviceVersionsTx(tx, bookId, selfDeviceId);
  return others.length === 0 || others.some((version) => !meetsVersion(version, SEVERAL_BILLS_MIN_APP_VERSION));
}

/** Where repair R8 keeps the devices it has sent the book's instalment spreads to; cleared whenever a spread is held. */
export const spreadsCrossedKey = (bookId: string) => `repair.instalment-spreads-crossed.v1.${bookId}`;

/** A purchase op that says a spread (card instalments C): what a build before `INSTALMENT_SPREAD_MIN_APP_VERSION` drops. */
export const isSpreadOp = (op: Op): boolean => op.entity === 'purchase' && op.op === 'upsert' && 'spread' in op.fields;

/** A purchase op with its spread taken out while it is held: the rest goes as ever, and an op of nothing else goes not at all. */
function withoutSpread(op: Op): Op[] {
  if (!isSpreadOp(op) || op.op !== 'upsert') return [op];
  const { spread: _held, ...fields } = op.fields;
  if (Object.keys(fields).length === 0) return [];
  const rest: Op = { ...op, fields };
  if (rest.op === 'upsert' && rest.changed) rest.changed = rest.changed.filter((field) => field !== 'spread');
  if (rest.op === 'upsert' && rest.clocks) {
    const { spread: _clock, ...clocks } = rest.clocks;
    rest.clocks = clocks;
  }
  return [rest];
}

/**
 * Whether a purchase's spread must wait before going into this book's log: some other phone in the book says a build
 * before `INSTALMENT_SPREAD_MIN_APP_VERSION` (or none), or no other phone is in it yet — one joining later may be older.
 * Such a build would not refuse it, but would show the purchase whole while this phone spreads it.
 */
export async function spreadWaitsTx(tx: Db, bookId: string, selfDeviceId: string): Promise<boolean> {
  const others = await otherDeviceVersionsTx(tx, bookId, selfDeviceId);
  return others.length === 0 || others.some((version) => !meetsVersion(version, INSTALMENT_SPREAD_MIN_APP_VERSION));
}

/**
 * The instalment plans' door (card instalments C): called before a plan tied to this purchase is saved, changed, set to
 * count otherwise or removed — and before its card's statement day changes — so a shared purchase goes out with its new
 * `spread`. A spread is a way of counting, not money: no summary is marked dirty.
 */
export async function captureSpreadingTx(tx: Db, transactionId: string): Promise<void> {
  const session = sessionOf(tx);
  if (!session) return;
  const books = await session.sharedBooks();
  if (books.length === 0) return;
  const bookId = await bookOfTransaction(tx, transactionId);
  const lineageId = await lineageOfTransaction(tx, transactionId);
  const inShared = (bookId && books.some((b) => b.bookId === bookId)) || (await lineageRowOf(tx, lineageId)) !== null;
  if (inShared) await session.touchLineage(lineageId, transactionId);
}

/**
 * Called before a transaction's lines are re-pointed to another category in place (an old flat Business starter going,
 * `ensureBusinessGroups`): a shared purchase goes out again with the category it names now. The same touch as
 * `captureSpreadingTx`; nothing outside a shared book.
 */
export function captureRecategorisingTx(tx: Db, transactionId: string): Promise<void> {
  return captureSpreadingTx(tx, transactionId);
}

/** Where repair R7 keeps the devices it has sent the book's Debts & savings marks to; cleared whenever a mark is held. */
export const thirdMarksCrossedKey = (bookId: string) => `repair.third-marks-crossed.v1.${bookId}`;

/** A Debts & savings mark (0119): what a build before `NEEDS_THIRD_MARK_MIN_APP_VERSION` cannot store. */
export const isThirdMark = (op: Op): boolean => op.entity === 'category_need' && op.op === 'upsert' && op.fields.need === 'debts_savings';

/**
 * Whether a Debts & savings mark must wait before going into this book's log: some other phone still in the book says
 * an older build (or none), or no other phone is in it yet — one joining later may be on an older build, and an entry
 * in the log cannot be taken back. Its table would refuse the mark, and on a phone that refusal stops the pull there.
 */
export async function thirdMarkWaitsTx(tx: Db, bookId: string, selfDeviceId: string): Promise<boolean> {
  const others = await otherDeviceVersionsTx(tx, bookId, selfDeviceId);
  return others.length === 0 || others.some((version) => !meetsVersion(version, NEEDS_THIRD_MARK_MIN_APP_VERSION));
}

/** The capture config a database was made with (`createDatabase` registers it). */
export function captureConfigOf(database: Database): CaptureConfig {
  const config = configs.get(database);
  if (!config) throw new Error('captureConfigOf: this database was not made by createDatabase');
  return config;
}

/** Called by `createDatabase().transaction` at BEGIN. */
export function openCaptureSession(tx: Tx, config: CaptureConfig): CaptureSession {
  return new CaptureSession(tx, config);
}

function sessionOf(tx: Db): CaptureSession | undefined {
  return sessions.get(tx);
}

/**
 * Joint net worth (§9, task 6): this account's balance, profile or value changed in this transaction, so its summary
 * is recomputed at flush. For the writes that do not pass through a ledger door or `withCapture` on the account:
 * a price, an estimate, card terms, a delete, a share setting.
 */
export function markAccountDirtyTx(tx: Db, accountId: string): void {
  sessionOf(tx)?.markAccountDirty(accountId);
}

/**
 * An account and every pocket beside or under it, marked as `markAccountDirtyTx` does: what a joint pocket's card face
 * is drawn from (its account's tier and digits, the first pocket's bank) is kept on the account or another pocket, so a
 * write there must send the pockets again too (fix/sync-card-tier).
 */
export async function markAccountFamilyDirtyTx(tx: Db, accountId: string): Promise<void> {
  markAccountDirtyTx(tx, accountId);
  if (!sessionOf(tx)) return;
  const kin = await tx.values<[string]>(sql`
    SELECT id FROM accounts WHERE kind = 'asset' AND id <> ${accountId}
      AND (parent_id = ${accountId} OR parent_id = (SELECT parent_id FROM accounts WHERE id = ${accountId}))`);
  for (const [id] of kin) markAccountDirtyTx(tx, id);
}

/**
 * What is set aside on an account changed in this transaction (a goal's earmark, a draw): a joint money account's summary
 * carries that total (`ItemSummary.setAsideMinor`), so a joint one is marked as `markAccountDirtyTx` does. Any other
 * account is left alone: its summary carries no set-aside, and marking it would rebuild its tax part for nothing.
 */
export async function markSetAsideAccountDirtyTx(tx: Db, accountId: string): Promise<void> {
  if (!sessionOf(tx)) return;
  const joint = await tx.values(sql`SELECT 1 FROM nw_joint_accounts WHERE account_id = ${accountId}`).catch(() => []); // none before 0097
  if (joint.length > 0) markAccountDirtyTx(tx, accountId);
}

/** A shared goal's own member money changed in this transaction, so its summary is recomputed at flush (§8.5). */
export function markGoalDirtyTx(tx: Db, goalId: string): void {
  sessionOf(tx)?.markGoalDirty(goalId);
}

/** Where the accounts apply changed wait for their summaries to be sent: a local setting, never synced. */
const PENDING_SUMMARIES_KEY = 'nw.pending_summaries';

async function pendingSummaryAccountsTx(tx: Db): Promise<string[]> {
  const [row] = await tx.values<[string]>(sql`SELECT value FROM settings WHERE key = ${PENDING_SUMMARIES_KEY}`);
  if (!row) return [];
  try {
    const ids = JSON.parse(row[0]) as unknown;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Adds accounts apply changed to those waiting for their summaries (joint net worth §9), in the caller's transaction. */
export async function addPendingSummaryAccountsTx(tx: Db, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const all = [...new Set([...(await pendingSummaryAccountsTx(tx)), ...ids])];
  await tx.run(sql`INSERT INTO settings (key, value) VALUES (${PENDING_SUMMARIES_KEY}, ${JSON.stringify(all)}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
}

/**
 * The accounts apply changed since the last call, emptied as they are handed over — in the caller's transaction, so a
 * send that rolls back leaves them waiting for the next sync.
 */
export async function takePendingSummaryAccountsTx(tx: Db): Promise<string[]> {
  const ids = await pendingSummaryAccountsTx(tx);
  if (ids.length > 0) await tx.run(sql`DELETE FROM settings WHERE key = ${PENDING_SUMMARIES_KEY}`);
  return ids;
}

const PENDING_GOALS_KEY = 'goal.pending_summaries';

/** Shared goals apply changed the figures of, waiting for the next own transaction to send their summaries. */
export async function addPendingSummaryGoalsTx(tx: Db, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const all = [...new Set([...(await pendingGoalsTx(tx)), ...ids])];
  await tx.run(sql`INSERT INTO settings (key, value) VALUES (${PENDING_GOALS_KEY}, ${JSON.stringify(all)}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
}

async function pendingGoalsTx(tx: Db): Promise<string[]> {
  const [row] = await tx.values<[string]>(sql`SELECT value FROM settings WHERE key = ${PENDING_GOALS_KEY}`);
  if (!row) return [];
  try {
    const ids = JSON.parse(row[0]) as unknown;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** The goals waiting for their summaries, emptied as they are handed over, in the caller's transaction. */
export async function takePendingSummaryGoalsTx(tx: Db): Promise<string[]> {
  const ids = await pendingGoalsTx(tx);
  if (ids.length > 0) await tx.run(sql`DELETE FROM settings WHERE key = ${PENDING_GOALS_KEY}`);
  return ids;
}

/** Switches capture off for the rest of this db transaction. Apply calls it: applying never re-emits (spec §7.2). */
export function pauseCapture(tx: Db): void {
  sessionOf(tx)?.pause();
}

/**
 * Runs `fn` with capture off for the rest of this transaction, and tells the config's `pausedWrites` observer
 * where those writes begin and end, and which change-set they apply, in which book. Apply's door: what it writes was
 * emitted by the device that made the change.
 */
export async function withCapturePaused<T>(tx: Db, fn: () => Promise<T>, applying?: ChangeSet | (() => ChangeSet | undefined), bookId?: string): Promise<T> {
  const session = sessionOf(tx);
  session?.pause();
  const observer = session?.config.pausedWrites;
  await observer?.begin(tx, typeof applying === 'function' ? undefined : applying, bookId);
  const result = await fn();
  if (typeof applying === 'function') {
    const taken = applying();
    if (taken) await observer?.applied?.(tx, taken, bookId);
  }
  await observer?.end(tx);
  return result;
}

/**
 * Runs `fn` with capture off, then on again as it was (joint-net-worth §7.2, task 8): a transfer between partners' local
 * posting belongs to no workspace book and must never be emitted, but the group-log row written beside it in the same
 * transaction is. What `fn` posts still marks its accounts dirty, so their summaries go out at flush as for any write.
 */
export async function withCaptureSuspended<T>(tx: Db, fn: () => Promise<T>): Promise<T> {
  const session = sessionOf(tx);
  const was = session?.capturing ?? false;
  session?.pause();
  try {
    return await fn();
  } finally {
    if (was) session?.resume();
  }
}

/**
 * Runs `fn` with what it captures placed ahead of everything else this db transaction sends, in the order such calls
 * came. Only for a row nothing written earlier in the transaction can depend on — a category made for the first time —
 * that a row sent earlier may use: the withdrawal rate makes Exchange gain or Exchange loss at the end of a db
 * transaction, often after the shared purchase it goes on was touched, and a partner's phone that met the purchase
 * first would file its line Uncategorised (trip change-back fix, 17 Nov 2026).
 */
export function withCaptureFirst<T>(tx: Db, fn: () => Promise<T>): Promise<T> {
  const session = sessionOf(tx);
  return session ? session.capturingFirst(fn) : fn();
}

/**
 * Runs `step` at the end of this db transaction, before anything in it is captured, once per `key` (withdrawal rate,
 * ruling R9). False when `tx` is not inside `Database.transaction` (there is no end to wait for): the caller runs it now.
 */
export function beforeFlushTx(tx: Db, key: string, step: () => Promise<void>): boolean {
  const session = sessionOf(tx);
  if (!session) return false;
  session.addStep(key, step);
  return true;
}

/** A value kept for the rest of this db transaction under `key`, made by `make` the first time; null outside one. */
export function sessionValueTx<T>(tx: Db, key: string, make: () => T): T | null {
  return sessionOf(tx)?.valueOf(key, make) ?? null;
}

/**
 * Whether this transaction writes with capture paused — apply writing what another device already sent — while capture
 * is on for the database. A recalculation then waits for a transaction of its own (ruling R9): figures rewritten here
 * would never be sent, and the partner would keep the old ones. With capture off for the whole database there is
 * nothing to send, so nothing waits.
 */
export function capturePausedTx(tx: Db): boolean {
  return sessionOf(tx)?.paused ?? false;
}

/**
 * Whether an entity's rows can come back after a delete (controller ruling, spec §7.2): one keyed by anything but
 * its own minted `id` — a natural key (`bill_skip`, `book_income_override`) or another row's id (`category_need`,
 * `budget_frequency`, `bill_window`) — is made again under the same `Op.id`. Its upserts always carry every field
 * (naming the ones that changed in `changed`), and record the row's existence clock `@row`, so a delete and a re-make race by hlc like any field. An entity keyed by its
 * own `id` is never made again: its tombstone wins for ever (rule 3).
 */
export function isRevivable(entity: RowEntity): boolean {
  if (entity.revivable) return true;
  return !(entity.keyColumns.length === 1 && entity.keyColumns[0] === 'id');
}

/** The pseudo-field holding a revivable row's existence clock. */
export const ROW_CLOCK = '@row';

export interface CaptureTarget {
  entity: string;
  /** The row's `Op.id`. Omitted: every row of the entity in a shared book is compared (for writes over many rows). */
  id?: string;
  /** Narrows the comparison to one shared book. */
  bookId?: string;
}

/**
 * Runs an in-place write of row entities and records what it changed in a shared book (spec §6.3): an upsert of the
 * fields that differ, every field for a row that entered the book, a delete for one that left it. The ops take their
 * place in the transaction's order where this call began, so a category written here precedes a purchase posted into
 * it later in the same transaction.
 */
export async function withCapture<T>(tx: Db, target: CaptureTarget | readonly CaptureTarget[], fn: () => Promise<T>): Promise<T> {
  const session = sessionOf(tx);
  if (!session) return fn();
  // An account is a `category` row (its name, its archive): its net-worth summary is recomputed at flush (§9).
  for (const t of Array.isArray(target) ? (target as readonly CaptureTarget[]) : [target as CaptureTarget]) if (t.entity === 'category' && t.id !== undefined) session.markAccountDirty(t.id);
  const books = await session.sharedBooks();
  const readOnly = await session.readOnlyBooks();
  if (books.length === 0 && readOnly.size === 0) return fn();
  const targets = Array.isArray(target) ? (target as readonly CaptureTarget[]) : [target as CaptureTarget];
  // §8.6 (task 9a): a book no longer shared keeps every row as it was. Any change to one of its rows is refused here,
  // before anything is emitted, and rolls the whole transaction back. Only the targets that can be in such a book are
  // looked at (final review, minor 8): one that names another book, or a row keyed by another book's id, cannot be.
  const frozenTargets = readOnly.size > 0 ? targets.filter((t) => couldBeIn(t, readOnly)) : [];
  if (frozenTargets.length > 0) {
    const frozen = [...readOnly].filter((bookId) => frozenTargets.some((t) => couldBeIn(t, new Set([bookId])))).map((bookId) => ({ bookId, memberId: '', epoch: 0 }));
    const was = await snapshot(tx, frozen, frozenTargets);
    const inner = fn;
    fn = async () => {
      const result = await inner();
      const now = await snapshot(tx, frozen, frozenTargets);
      for (const [key, row] of was) {
        const after = now.get(key);
        if (!after || JSON.stringify([after.values, after.derived]) !== JSON.stringify([row.values, row.derived])) throw session.refusal(row.bookId);
      }
      for (const [key, row] of now) if (!was.has(key)) throw session.refusal(row.bookId);
      return result;
    };
  }
  if (books.length === 0) return fn();
  const slot = session.reserveRowSlot();
  const before = await snapshot(tx, books, targets);
  const result = await fn();
  // §8.5 (fix rounds 2–4): a shared book always keeps an owner. Deleting or demoting an owner is refused here, before
  // anything is emitted, and rolls the write back, when either the authority view has that member as the book's only
  // owner (the log's say, which a local self-promotion cannot change), or this device's rows would be left with no owner
  // at all (its own earlier writes still on their way to the log, or one statement over every owner). A write that
  // would be put back by the log anyway is not worth emitting.
  for (const was of before.values()) {
    if (was.entity.entity !== 'member' || was.values.role !== 'owner') continue;
    const [now] = await tx.values<[string]>(sql`SELECT role FROM book_members WHERE book_id = ${was.bookId} AND member_id = ${was.id}`);
    if (now?.[0] === 'owner') continue;
    if (await viewIsLastOwner(tx, was.bookId, was.id)) throw new LastOwnerError();
    const [owners] = await tx.values<[number]>(sql`SELECT count(*) FROM book_members WHERE book_id = ${was.bookId} AND role = 'owner'`);
    if (Number(owners?.[0] ?? 0) === 0) throw new LastOwnerError();
  }
  const after = await snapshot(tx, books, targets);
  // D-D2: a member's name is that member's own; only their devices change it (the log refuses anyone else's rename).
  // A new member row carries its name, and is judged as a making, not here.
  for (const [key, was] of before) {
    if (was.entity.entity !== 'member') continue;
    const now = after.get(key);
    if (!now || now.values.name === was.values.name) continue;
    if (books.find((book) => book.bookId === was.bookId)?.memberId !== was.id) throw new MemberNameError();
  }
  await refuseWrongLog(tx, before, after);
  // Shared goals §8.3 (option b): a goal's rows that left the book with its link (off, deleted, or this member left)
  // send nothing and are judged by nobody. Each phone does its own follow-up; a delete would end them for ever.
  const leftWithLink = new Set<string>();
  for (const [key, was] of before) {
    const now = after.get(key);
    if (GOAL_FAMILY.has(was.entity.entity) && (!now || now.bookId !== was.bookId) && (await leftWithLinkTx(tx, was.entity.entity, parseOpId(was.entity, was.id), was.values))) leftWithLink.add(key);
  }
  // Joint-net-worth spec §5.1 (task 1 re-review round 1 ruling): a writer-only row's local write is judged here,
  // before anything commits or is emitted, against the pre-image — with the same predicate (`isWriter`,
  // `frozenFieldChanged`) `decideRowWriter` judges a peer's entry by — so a bad local write never lands and its
  // own device never has to catch it after the fact; the peer-side decision then skips a device's own entries
  // entirely, since by the time it runs the live row already holds this write, not what a peer still has.
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if (leftWithLink.has(key)) continue;
    const was = before.get(key);
    const now = after.get(key);
    const entity = (was ?? now)!.entity;
    if (GOAL_SHARE_ENTITIES.has(entity.entity)) {
      // Shared goals §8.4: the predicate a peer's op meets on apply, against this write's pre-image and the link as
      // this phone has it once the write is made. A row pointed at but left as it was emits nothing to judge.
      if (was && now && was.bookId === now.bookId && Object.keys(diffFields(was.values, now.values)).length === 0) continue;
      const gone = !now || (was !== undefined && now.bookId !== was.bookId);
      const row = (was ?? now)!;
      const member = books.find((b) => b.bookId === row.bookId)?.memberId ?? null;
      const rowKey = parseOpId(entity, row.id);
      const goalId = await goalOfRowTx(tx, entity.entity, rowKey, row.values);
      const link = goalId === null ? null : await goalLinkOfTx(tx, goalId);
      const why = goalWriteRefusal(entity.entity, was?.values ?? null, gone ? null : now!.values, rowKey, member, link);
      if (why) throw new AuthorityError(why);
      continue;
    }
    if (EVENT_ENTITIES.has(entity.entity)) {
      // Shared events (rulings R1–R3): the same predicate a peer's op meets, against this write's pre-image — for a row
      // this write changed. A row it was pointed at but left as it was emits nothing, so there is nothing to judge: a
      // friend's split edit under a capture of both halves of a member's expense is not an edit of the money half
      // (controller ruling d).
      if (was && now && was.bookId === now.bookId && Object.keys(diffFields(was.values, now.values)).length === 0) continue;
      const gone = !now || (was !== undefined && now.bookId !== was.bookId);
      const row = (was ?? now)!;
      const member = books.find((b) => b.bookId === row.bookId)?.memberId ?? null;
      const why = eventWriteRefusal(entity.entity, was?.values ?? null, gone ? null : now!.values, parseOpId(entity, row.id), member);
      if (why) throw new AuthorityError(why);
      // R8: once an expense is here the currency stays; the log decides a race (`noteEventLogTx`).
      if (entity.entity === 'shared_event' && was && now && was.values.currency !== now.values.currency) {
        const [expense] = await tx.values(sql`SELECT 1 FROM event_expenses WHERE book_id = ${row.bookId} LIMIT 1`);
        if (expense) throw new AuthorityError('the currency is fixed once an expense exists');
      }
      continue;
    }
    if (!entity.writer) {
      // A write-once row (task 4 review round 1): judged by the same predicate its peers use.
      // A new row is judged as written (review round 1, finding 5): only a row that was here can be gone.
      const gone = !now || (was !== undefined && now.bookId !== was.bookId);
      if (await writeOnceBroken(entity, was?.values ?? null, gone ? null : now!.values)) throw new AuthorityError('write-once row');
      continue;
    }
    const bookId = (was ?? now)!.bookId;
    const member = books.find((b) => b.bookId === bookId)?.memberId ?? null;
    if (!was) {
      // A new row: authorized by its own new fields.
      if (!isWriter(entity, now!.values, parseOpId(entity, now!.id), member)) throw new AuthorityError('writer');
      continue;
    }
    if (!now || now.bookId !== was.bookId) {
      // A delete (or a row that left the book's scope): authorized by the pre-image's stored writer.
      if (!isWriter(entity, was.values, parseOpId(entity, was.id), member)) throw new AuthorityError('writer');
      continue;
    }
    // An edit: authorized by the pre-image (an already-good row cannot be taken over by rewriting who owns it),
    // and its writer-bearing field(s) may never move, even by its own rightful writer.
    if (!isWriter(entity, was.values, parseOpId(entity, was.id), member)) throw new AuthorityError('writer');
    if (frozenFieldChanged(entity, was.values, now.values)) throw new AuthorityError('writer');
  }
  for (const [key, was] of before) {
    const now = after.get(key);
    if (!now || now.bookId !== was.bookId) {
      if (leftWithLink.has(key)) continue;
      const gone: Op = { entity: was.entity.entity, id: was.id, op: 'delete' };
      // A revivable row's last values stay beside its tombstone, for a revive to merge with (§7.2).
      if (isRevivable(was.entity)) retainedValues.set(gone, was.values);
      slot.ops.push({ bookId: was.bookId, op: gone });
      if (now) slot.ops.push({ bookId: now.bookId, op: await fullUpsert(tx, now, books) });
      continue;
    }
    const fields = diffFields(was.values, now.values);
    await deriveFields(tx, was, now, fields, books);
    if (Object.keys(fields).length === 0) continue;
    // A revivable row travels whole, so a re-make after a delete never arrives as a fragment (see isRevivable).
    // It names what changed: only those fields win on a receiver (rule 1 stays per field).
    // Every other field it carries says the hlc it last changed at, so a receiver merges it by that clock (§7.2).
    if (isRevivable(now.entity)) {
      const whole = (await fullUpsert(tx, now, books)) as Extract<Op, { op: 'upsert' }>;
      const changed = Object.keys(fields);
      const clocks = await fieldClocksOf(tx, now.bookId, now.entity.entity, now.id, Object.keys(whole.fields).filter((f) => !changed.includes(f)));
      slot.ops.push({ bookId: now.bookId, op: { ...whole, changed, ...(Object.keys(clocks).length ? { clocks } : {}) } });
    }
    else slot.ops.push({ bookId: now.bookId, op: { entity: now.entity.entity, id: now.id, op: 'upsert', fields } });
  }
  for (const [key, now] of after) {
    if (!before.has(key)) slot.ops.push({ bookId: now.bookId, op: await fullUpsert(tx, now, books) });
  }
  return result;
}

/** The joint-net-worth entities that live only in a net-worth group log (spec §4, §5.1). */
const GROUP_LOG_ENTITIES: ReadonlySet<string> = new Set(['nw_proposal', 'nw_answer', 'nw_item', 'nw_pending', 'member_transfer']);

/**
 * Task 4 carry (task 6): the five group entities are written only into a group log (a book this device holds as one,
 * `nw_group_books`), and the workspace's `net_worth_group` link never into one — a summary written into the workspace
 * log would reach every workspace member (§4). Refused before anything is emitted, rolling the write back.
 */
async function refuseWrongLog(tx: Db, before: ReadonlyMap<string, RowState>, after: ReadonlyMap<string, RowState>): Promise<void> {
  const verdicts = new Map<string, boolean>();
  const isGroupLog = async (bookId: string) => {
    if (!verdicts.has(bookId)) verdicts.set(bookId, (await groupLogWorkspaceOf(tx, bookId)) !== null);
    return verdicts.get(bookId)!;
  };
  const eventVerdicts = new Map<string, boolean>();
  const isEventBook = async (bookId: string) => {
    if (!eventVerdicts.has(bookId)) eventVerdicts.set(bookId, (await eventBookWorkspaceOf(tx, bookId)) !== null);
    return eventVerdicts.get(bookId)!;
  };
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const was = before.get(key);
    const now = after.get(key);
    if (was && now && was.bookId === now.bookId && JSON.stringify(was.values) === JSON.stringify(now.values)) continue;
    for (const row of [was, now]) {
      if (!row) continue;
      const entity = row.entity.entity;
      if (GROUP_LOG_ENTITIES.has(entity) && !(await isGroupLog(row.bookId))) throw new AuthorityError(`${entity} outside a net-worth group log`);
      if (entity === 'net_worth_group' && (await isGroupLog(row.bookId))) throw new AuthorityError('net_worth_group inside a net-worth group log');
      // A shared event's rows live only in its own book, never in a workspace's (shared events §3).
      if (EVENT_ENTITIES.has(entity) && !(await isEventBook(row.bookId))) throw new AuthorityError(`${entity} outside a shared event's book`);
    }
  }
}

/** Whether a target's rows can lie in one of `bookIds`: not when it names another book, nor when its row is keyed by another book's id. */
function couldBeIn(target: CaptureTarget, bookIds: ReadonlySet<string>): boolean {
  if (target.bookId !== undefined) return bookIds.has(target.bookId);
  if (target.id === undefined) return true;
  const entity = rowEntity(target.entity);
  const keyedByBook = entity.scopeRule === 'id = bookId' || (entity.keyColumns.length === 1 && entity.keyColumns[0] === 'book_id');
  return keyedByBook ? bookIds.has(target.id) : true;
}

interface RowState {
  entity: RowEntity;
  bookId: string;
  id: string;
  values: Record<string, unknown>;
  derived: Record<string, unknown[]>;
}

function rowEntity(name: string): RowEntity {
  const entity = entityOf(name);
  if (entity.kind !== 'row') throw new Error(`withCapture: ${name} is not an in-place entity`);
  return entity;
}

/** Tables seen holding every column their entity names: a column is never taken away, so they are not asked again. */
const wholeTables = new WeakMap<object, Set<string>>();

/**
 * The entity's fields its table has on this database. A field a later migration adds (0148's `yearlyIncome`) is not
 * there on a database stopped before it — one being migrated a step at a time — and is left out rather than failing the
 * write; it has nothing to send there.
 */
async function presentFields(tx: Db, entity: RowEntity): Promise<string[]> {
  const names = Object.keys(entity.fields);
  const whole = wholeTables.get(tx) ?? new Set<string>();
  if (whole.has(entity.table)) return names;
  const have = new Set((await tx.values<[string]>(sql`SELECT name FROM pragma_table_info(${entity.table})`)).map((row) => row[0]));
  const present = names.filter((name) => have.has(entity.fields[name]!));
  if (present.length === names.length) {
    whole.add(entity.table);
    wholeTables.set(tx, whole);
  }
  return present;
}

const billFundsReadySeen = new WeakSet<object>();

/**
 * Whether this database has a bill fund as it travels (0150's account label and money, 0141's put-aside bill). One
 * stopped before it — a migration test's, migrated a step at a time — has no bill fund to send, and its scope and
 * account columns are not there to read.
 */
async function billFundsReady(tx: Db): Promise<boolean> {
  if (billFundsReadySeen.has(tx)) return true;
  const have = await tx.values(sql`SELECT 1 FROM pragma_table_info('sinking_funds') WHERE name = 'account_label'`);
  if (have.length === 0) return false;
  billFundsReadySeen.add(tx);
  return true;
}

async function snapshot(tx: Db, books: readonly SharedBook[], targets: readonly CaptureTarget[]): Promise<Map<string, RowState>> {
  const out = new Map<string, RowState>();
  for (const target of targets) {
    const entity = rowEntity(target.entity);
    if ((entity.entity === 'bill_fund' || entity.entity === 'bill_fund_entry') && !(await billFundsReady(tx))) continue;
    const fieldNames = await presentFields(tx, entity);
    const derivedNames = Object.keys(entity.derivedFields ?? {});
    const derivedColumns = derivedNames.flatMap((name) => entity.derivedFields![name]!);
    const columns = [...entity.keyColumns, ...fieldNames.map((f) => entity.fields[f]!), ...derivedColumns];
    const select = sql.raw(columns.map((c) => `t.${c}`).join(', '));
    let keyMatch: SQL = sql`1 = 1`;
    if (target.id !== undefined) {
      const key = parseOpId(entity, target.id);
      for (const column of entity.keyColumns) keyMatch = sql`${keyMatch} AND t.${sql.raw(column)} = ${key[column]}`;
    }
    for (const book of books) {
      if (target.bookId && target.bookId !== book.bookId) continue;
      const rows = await tx.values<unknown[]>(sql`SELECT ${select} FROM ${sql.raw(entity.table)} t WHERE ${keyMatch} AND ${entity.scope(book.bookId)}`);
      for (const row of rows) {
        const key = Object.fromEntries(entity.keyColumns.map((column, i) => [column, String(row[i])]));
        const id = buildOpId(entity, key);
        const values: Record<string, unknown> = {};
        fieldNames.forEach((name, i) => (values[name] = row[entity.keyColumns.length + i]));
        const derived: Record<string, unknown[]> = {};
        let at = entity.keyColumns.length + fieldNames.length;
        for (const name of derivedNames) {
          const width = entity.derivedFields![name]!.length;
          derived[name] = row.slice(at, at + width);
          at += width;
        }
        out.set(`${entity.entity}\u0000${id}`, { entity, bookId: book.bookId, id, values, derived });
      }
    }
  }
  return out;
}

async function fullUpsert(tx: Db, row: RowState, books: readonly SharedBook[]): Promise<Op> {
  const fields: Record<string, unknown> = { ...row.values };
  await deriveFields(tx, null, row, fields, books);
  return { entity: row.entity.entity, id: row.id, op: 'upsert', fields };
}

/** Adds each derived field (a bill's `payer`) whose columns changed, or every one when there is no before. */
async function deriveFields(tx: Db, before: RowState | null, after: RowState, fields: Record<string, unknown>, books: readonly SharedBook[]): Promise<void> {
  for (const [name, values] of Object.entries(after.derived)) {
    if (before && JSON.stringify(before.derived[name]) === JSON.stringify(values)) continue;
    if (after.entity.entity === 'bill' && name === 'payer') {
      const memberId = books.find((b) => b.bookId === after.bookId)!.memberId;
      fields.payer = await payerOf(tx, String(values[0]), memberId);
    }
    if (after.entity.entity === 'budget_amount' && name === 'fund') {
      // Its account is one of this person's own, which never leaves their phones (Q2 option a): said as whose it is.
      const fund = budgetFundField(values);
      const memberId = books.find((b) => b.bookId === after.bookId)!.memberId;
      fields.fund = fund ? { ...fund, accountId: await fundAccountOut(tx, fund.accountId, memberId) } : null;
    }
    if (after.entity.entity === 'bill_fund' && name === 'account') {
      // A bill fund's account is one person's own (0150): said as whose it is, with its name and money.
      const memberId = books.find((b) => b.bookId === after.bookId)!.memberId;
      fields.account = await billFundAccountOut(tx, values, memberId);
    }
  }
}

/** A budget amount's sinking fund columns (0140) as the one field they travel as: null with neither a fund nor kept months. */
export function budgetFundField(values: readonly unknown[]): { accountId: string | null; startedMonth: string | null; openingMinor: number; marks: string | null } | null {
  const [accountId, startedMonth, opening, marks] = values as [string | null, string | null, number | null, string | null];
  if (!accountId && !startedMonth && !marks && !Number(opening ?? 0)) return null;
  return { accountId: accountId ?? null, startedMonth: startedMonth ?? null, openingMinor: Number(opening ?? 0), marks: marks ?? null };
}

/** A bill's payer (spec §4.4): the member whose account pays it, and that account's name. */
async function payerOf(tx: Db, accountId: string, memberId: string): Promise<{ memberId: string; label: string }> {
  const rows = await tx.values<[string, string | null]>(
    sql`SELECT a.name, (SELECT m.member_id FROM book_member_accounts m WHERE m.account_id = a.id) FROM accounts a WHERE a.id = ${accountId}`,
  );
  const [name, placeholderMember] = rows[0] ?? ['', null];
  return { memberId: placeholderMember ?? memberId, label: name };
}

function diffFields(before: Record<string, unknown> | null, after: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(after)) {
    if (!before || JSON.stringify(before[field]) !== JSON.stringify(value)) out[field] = value;
  }
  // A list that is absent when empty (the lines left out, 0096) and was not: its going empty is a change, said as [].
  if (before && Array.isArray(before.excludedLines) && before.excludedLines.length > 0 && after.excludedLines === undefined) out.excludedLines = [];
  // Likewise a spread that is no more (the plan back at purchase, removed, or tied to another purchase): said as null.
  if (before && before.spread && after.spread === undefined) out.spread = null;
  // …and several bills that are one or none now.
  if (before && Array.isArray(before.severalBills) && after.severalBills === undefined) out.severalBills = null;
  return out;
}

/** The values a revivable row had when this device deleted it: never sent, kept beside the tombstone. */
const retainedValues = new WeakMap<Op, Record<string, unknown>>();

/** This device's clocks for some fields of a row, as an op carries them (fields with no clock are left out). */
async function fieldClocksOf(tx: Db, bookId: string, entity: string, id: string, fields: readonly string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const field of fields) {
    const rows = await tx.values<[string]>(sql`SELECT hlc FROM sync_field_clocks WHERE book_id = ${bookId} AND entity = ${entity} AND id = ${id} AND field = ${field}`);
    if (rows[0]) out[field] = rows[0][0];
  }
  return out;
}

export async function recordClocks(tx: Db, bookId: string, op: Op, hlc: string): Promise<void> {
  if (op.op === 'delete') {
    const last = retainedValues.get(op);
    // A removal sent again carrying the clock it was made at stays at that clock here, as on every receiver.
    const carried = op.clocks?.[ROW_CLOCK];
    const at = carried !== undefined && carried < hlc ? carried : hlc;
    await tx.run(
      sql`INSERT INTO sync_tombstones (book_id, entity, id, hlc, last_json) VALUES (${bookId}, ${op.entity}, ${op.id}, ${at}, ${last ? JSON.stringify(last) : null}) ON CONFLICT (book_id, entity, id) DO UPDATE SET hlc = excluded.hlc, last_json = coalesce(excluded.last_json, last_json)`,
    );
    return;
  }
  // A row this device deleted and made again under the same key is alive here again.
  await tx.run(sql`DELETE FROM sync_tombstones WHERE book_id = ${bookId} AND entity = ${op.entity} AND id = ${op.id}`);
  const entity = entityOf(op.entity);
  const named = op.changed ?? Object.keys(op.fields);
  // A member row's existence is an owner's (§8.5, fix round 2): a non-owner's edit of one does not move its existence
  // clock here either, so an owner's delete that crossed it wins on this device as it does everywhere.
  // A rename alone (D-D2) never does, an owner's included: a rename racing a removal stays dead.
  const existence = entity.kind === 'row' && isRevivable(entity) && (op.entity !== 'member' || makesMember(op) || (!renamesOnly(op) && (await selfIsOwner(tx, bookId))));
  // A row sent again at the clock it was made at (`clocks['@row']`, a repair's resend: fix/resend-row-clock) keeps that
  // existence clock here, as every receiver takes it — the resend is no re-make.
  const carriesRow = op.clocks?.[ROW_CLOCK] !== undefined;
  const fields = existence && !carriesRow ? [...named, ROW_CLOCK] : named;
  for (const field of fields) {
    await tx.run(
      sql`INSERT INTO sync_field_clocks (book_id, entity, id, field, hlc) VALUES (${bookId}, ${op.entity}, ${op.id}, ${field}, ${hlc}) ON CONFLICT (book_id, entity, id, field) DO UPDATE SET hlc = excluded.hlc`,
    );
  }
  // A field sent at its own clock (a revivable row's other fields; a seed or rejoin at the clocks it kept, N2) is at
  // that clock here too, as on every receiver that takes it.
  // Never later than the change-set (re-review, NEW-1), as every receiver takes it.
  for (const [field, carried] of Object.entries(op.clocks ?? {})) {
    if (named.includes(field) || (field === ROW_CLOCK && !existence)) continue;
    const at = carried > hlc ? hlc : carried;
    await tx.run(
      sql`INSERT INTO sync_field_clocks (book_id, entity, id, field, hlc) VALUES (${bookId}, ${op.entity}, ${op.id}, ${field}, ${at}) ON CONFLICT (book_id, entity, id, field) DO UPDATE SET hlc = max(hlc, excluded.hlc)`,
    );
  }
}

/**
 * A full upsert of every row of one in-place entity in the book (spec §6.5 step 2), in rowid order. Seeding's source:
 * the same snapshot and derivation capture uses, so a seeded row reads exactly as a later capture of it would.
 */
export async function rowUpsertsTx(tx: Db, book: SharedBook, entityName: string): Promise<Op[]> {
  const rows = await snapshot(tx, [book], [{ entity: entityName, bookId: book.bookId }]);
  const ops: Op[] = [];
  for (const row of rows.values()) ops.push(await fullUpsert(tx, row, [book]));
  return ops;
}

/**
 * How a repair's blanket resend (R15 put-away, R17 bill funds, R18 set-aside links) sends a revivable row it holds
 * again (review, fix/resend-row-clock). Such a resend goes at a fresh clock; read as the row made then, it would beat a
 * removal the partner made after the row but has not sent yet — one held while a device was on an older build, which
 * then lost to the resend on both phones: a link taken back, a fund dropped or a month added back, silently undone.
 *
 * - Once every device reads it: a row whose every clock here — its existence and each field's — is another member's
 *   device's holds nothing of this phone's: all of it came from the book's log, which every phone there has read (or has
 *   since removed the row). It is not sent again. One field of this phone's own (a change held here, never sent) and it
 *   goes, whoever made the row: the resend is what carries it. Not below that version: a removal a 263 build's sweep
 *   sent at a clock the relay already had reached no one, and the fresh resend is what keeps the phones alike until the
 *   sweep goes again carrying its clock (held-removals.ts).
 * - Any other row goes with `clocks['@row']`, the clock it exists from here, once every other device in the book says
 *   RESEND_ROW_CLOCK_MIN_APP_VERSION or later: every receiver then takes it from that clock, and this phone keeps it
 *   there too (`recordClocks`). Before that, as before this build: a fresh clock, read alike on every phone.
 * - A row no clock knows here (from before the entity travelled) goes at a fresh clock, as before.
 *
 * Never holds the resend itself: only how a row goes changes.
 */
export interface RowResend {
  bookId: string;
  self: string;
  memberId: string;
  /** Whether every other device in the book reads `clocks['@row']`. */
  carry: boolean;
}

export async function rowResendTx(tx: Db, book: SharedBook): Promise<RowResend> {
  const self = await localDeviceId(tx);
  const others = await otherDeviceVersionsTx(tx, book.bookId, self);
  return { bookId: book.bookId, self, memberId: book.memberId, carry: others.every((version) => meetsVersion(version, RESEND_ROW_CLOCK_MIN_APP_VERSION)) };
}

/** A revivable row's upsert as a blanket resend sends it (`RowResend`), or null when it is not sent again. */
export async function asResentTx(tx: Db, resend: RowResend, op: Op): Promise<Op | null> {
  if (op.op !== 'upsert') return op;
  const clocks = new Map(
    await tx.values<[string, string]>(sql`SELECT field, hlc FROM sync_field_clocks WHERE book_id = ${resend.bookId} AND entity = ${op.entity} AND id = ${op.id}`),
  );
  const rowAt = clocks.get(ROW_CLOCK);
  if (rowAt === undefined) return op;
  // Only once every device reads a carried clock: below it, a removal a 263 build's sweep lost may wait on the partner's
  // phone, and this resend at a fresh clock is what keeps the two phones alike until the sweep runs again (review).
  if (resend.carry && (await fromLogOnlyTx(tx, resend, [rowAt, ...Object.keys(op.fields).map((field) => clocks.get(field))]))) return null;
  return resend.carry ? { ...op, clocks: { ...op.clocks, [ROW_CLOCK]: rowAt } } : op;
}

/** Whether every clock given is known, and each a device's of another member of the book (none this phone's, nor unknown). */
async function fromLogOnlyTx(tx: Db, resend: RowResend, clocks: readonly (string | undefined)[]): Promise<boolean> {
  const devices = new Set<string>();
  for (const clock of clocks) {
    if (clock === undefined) return false;
    devices.add(decodeHlc(clock).deviceId);
  }
  for (const device of devices) {
    if (device === resend.self) return false;
    const [member] = await tx.values<[string]>(sql`SELECT member_id FROM book_devices WHERE book_id = ${resend.bookId} AND device_id = ${device}`);
    if (!member || member[0] === resend.memberId) return false;
  }
  return true;
}

/* ---------------------------------------------------------------- purchases */

async function lineageRowOf(tx: Db, lineageId: string): Promise<LineageRow | null> {
  const rows = await tx.values<[string, string | null, string, string, string | null, string | null]>(
    sql`SELECT book_id, head_transaction_id, paid_by, paid_label, paid_from_owner, paid_from_item FROM sync_lineage WHERE lineage_id = ${lineageId}`,
  );
  const row = rows[0];
  return row ? { lineageId, bookId: row[0], head: row[1], paidBy: row[2], paidLabel: row[3], paidFrom: paidFromOf(row[4], row[5]) } : null;
}

/**
 * The lineage a transaction row belongs to: the lineage whose head it is, else the root of its
 * `replaces_transaction_id` chain (the first row's id — which is also what apply posts a new lineage under).
 */
export async function lineageOfTransaction(tx: Db, transactionId: string): Promise<string> {
  const headOf = await tx.values<[string]>(sql`SELECT lineage_id FROM sync_lineage WHERE head_transaction_id = ${transactionId}`);
  if (headOf[0]) return headOf[0][0];
  const rows = await tx.values<[string]>(sql`
    WITH RECURSIVE chain(id, prev, depth) AS (
      SELECT id, replaces_transaction_id, 0 FROM transactions WHERE id = ${transactionId}
      UNION ALL
      SELECT t.id, t.replaces_transaction_id, c.depth + 1 FROM transactions t JOIN chain c ON t.id = c.prev
    )
    SELECT id FROM chain ORDER BY depth DESC LIMIT 1`);
  const root = rows[0]?.[0] ?? transactionId;
  // Sharing resilience D-A2: a purchase apply posted under a local id (`remapId`) because its lineage id was taken here
  // has a head whose chain starts at that local id. The row under the lineage id, and its replacements, are the holder,
  // not the purchase: they are a lineage of their own, never the purchase's.
  const [live] = await tx.values<[string]>(sql`SELECT head_transaction_id FROM sync_lineage WHERE lineage_id = ${root} AND head_transaction_id IS NOT NULL`);
  if (live && (await chainRootOf(tx, live[0])) !== root) return holderLineageId(root);
  return root;
}

/** The first row of a transaction's `replaces_transaction_id` chain. */
async function chainRootOf(tx: Db, transactionId: string): Promise<string> {
  const rows = await tx.values<[string]>(sql`
    WITH RECURSIVE chain(id, prev, depth) AS (
      SELECT id, replaces_transaction_id, 0 FROM transactions WHERE id = ${transactionId}
      UNION ALL
      SELECT t.id, t.replaces_transaction_id, c.depth + 1 FROM transactions t JOIN chain c ON t.id = c.prev
    )
    SELECT id FROM chain ORDER BY depth DESC LIMIT 1`);
  return rows[0]?.[0] ?? transactionId;
}

/** A lineage's `paid_from_*` columns as the purchase's `paidFrom`: both or nothing. */
export function paidFromOf(owner: string | null | undefined, itemId: string | null | undefined): PaidFrom | null {
  return owner && itemId ? { owner, itemId } : null;
}

/**
 * The book a transaction travels in: the one it is filed in, or — a purchase split across workspaces (0084) — the one of
 * its workspaces that is shared here (in any state: a share that ended keeps its book read-only), as only that part
 * travels. The ledger never lets a split have parts in two shared books (`splitRefusalTx`). Null for anything else.
 */
export async function bookOfTransaction(tx: Db, transactionId: string): Promise<string | null> {
  const rows = await tx.values<[string]>(sql`SELECT book_id FROM book_transactions WHERE transaction_id = ${transactionId}`);
  if (rows[0]) return rows[0][0];
  if (!(await bookSplitsExist(tx))) return null;
  const [part] = await tx.values<[string]>(sql`
    SELECT s.book_id FROM book_transaction_splits s JOIN shared_books b ON b.book_id = s.book_id
    WHERE s.transaction_id = ${transactionId} ORDER BY s.rowid LIMIT 1`);
  return part?.[0] ?? null;
}

/**
 * A purchase split across workspaces (0084): the categories of its part in the book it travels in (`bookOfTransaction`),
 * none when no workspace of it is shared. Null for any other transaction, whose every category line travels.
 */
async function travellingPartTx(tx: Db, transactionId: string): Promise<ReadonlySet<string> | null> {
  if (!(await bookSplitsExist(tx))) return null;
  if ((await tx.values(sql`SELECT 1 FROM book_transaction_splits WHERE transaction_id = ${transactionId} LIMIT 1`)).length === 0) return null;
  const bookId = await bookOfTransaction(tx, transactionId);
  if (!bookId) return new Set();
  const rows = await tx.values<[string]>(sql`SELECT category_account_id FROM book_categories WHERE book_id = ${bookId}`);
  return new Set(rows.map(([id]) => id));
}

/** Whether the part of a split that travels (`bookOfTransaction`) is left out of its workspace's reports (0090). */
async function travellingPartExcludedTx(tx: Db, transactionId: string): Promise<boolean> {
  if (!(await splitExclusionExists(tx))) return false;
  const bookId = await bookOfTransaction(tx, transactionId);
  if (!bookId) return false;
  const rows = await tx.values(sql`SELECT 1 FROM book_transaction_splits WHERE transaction_id = ${transactionId} AND book_id = ${bookId} AND excluded = 1`);
  return rows.length > 0;
}

/**
 * Why a purchase split across workspaces may not be filed as it stands, in words a screen shows; null when it may
 * (household sharing). At most one of its workspaces may be shared, or have been with its share still here: the
 * purchase travels in that one as its part there, and a lineage lives in one book. That part must be this member's own
 * spending, paid from this member's own money: the other parts never leave this phone, and the whole charge stays only
 * where the money was spent from. So money on another member's placeholder, or a purchase another member paid, stays whole.
 */
export async function splitRefusalTx(
  tx: Db,
  bookIds: readonly string[],
  moneyAccountIds: readonly string[],
  replacesTransactionId: string | null,
): Promise<string | null> {
  if ((await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shared_books'`)).length === 0) return null;
  const shared: string[] = [];
  for (const bookId of bookIds) if ((await tx.values(sql`SELECT 1 FROM shared_books WHERE book_id = ${bookId}`)).length > 0) shared.push(bookId);
  if (shared.length === 0) return null;
  if (shared.length > 1) return 'A purchase can be split with one shared workspace at most. Record the other shared workspace’s part as a purchase of its own there.';
  if (moneyAccountIds.length > 0 && (await tx.values(sql`SELECT 1 FROM book_member_accounts WHERE account_id IN ${[...moneyAccountIds]} LIMIT 1`)).length > 0) {
    return 'A purchase paid with another member’s money stays whole in the shared workspace.';
  }
  if (replacesTransactionId) {
    const lineageId = await lineageOfTransaction(tx, replacesTransactionId);
    const [paid] = await tx.values<[string, string]>(sql`
      SELECT l.paid_by, s.member_id FROM sync_lineage l JOIN shared_books s ON s.book_id = l.book_id
      WHERE l.lineage_id = ${lineageId} AND l.head_transaction_id IS NOT NULL`);
    if (paid && paid[0] !== paid[1]) return 'A purchase another member paid stays whole in the shared workspace.';
  }
  return null;
}

/** The lineage's posted row after this transaction: the latest touched row still posted, else the known head. */
async function postedHeadOf(tx: Db, touch: LineageTouch): Promise<string | null> {
  const candidates = [...touch.touched].reverse();
  if (touch.known?.head && !candidates.includes(touch.known.head)) candidates.push(touch.known.head);
  for (const id of candidates) {
    const rows = await tx.values<[string]>(sql`SELECT status FROM transactions WHERE id = ${id}`);
    if (rows[0]?.[0] === 'posted') return id;
  }
  return null;
}

/**
 * What a posted row reads as, as a purchase (spec §4.3). `memberId` is this device's member in the row's book; the
 * payer is this member when the money side names one of this device's own accounts, else the member whose
 * placeholder account it names (keeping the label the lineage already carries).
 *
 * Joint net worth §5.3 (`paidFrom`): the money side of a purchase paid from a group member's shared item sits on that
 * member's placeholder everywhere but on the owner's phone, where it is the item's own account. So a row on a
 * placeholder reads as paid from the placeholder's member's item when the posting said so (`hint`, the Paid with
 * choice) or the lineage already does (`known`), with the payer the lineage names; a row on the owner's own account
 * reads as the lineage says while that account is still the item. Otherwise a row on this member's own account reads
 * as paid by this member, from their own shared item when the account is one (Task 9 ruling), else from nothing.
 */
export async function projectPurchase(tx: Db, transactionId: string, memberId: string, known: KnownPayer | null, hint?: PaidFrom | null): Promise<PurchaseFields | null> {
  const placed = await dayOrderExists(tx);
  const typed = await exactExists(tx);
  const [row] = await tx.values<[string, string, string | null, string | null, number | null, string | null, number | null, number | null]>(
    sql`SELECT occurred_on, description, template_id, original_currency, original_amount_minor, card_id, ${placed ? sql`day_order` : sql`NULL`},
          ${typed ? sql`exact_hundredths` : sql`NULL`} FROM transactions WHERE id = ${transactionId}`,
  );
  if (!row) return null;
  const [occurredOn, description, templateId, originalCurrency, originalAmountMinor, cardId, dayOrder, exact] = row;
  const [flags] = await tx.values<[string | null, number]>(sql`SELECT channel, excluded FROM transaction_flags WHERE transaction_id = ${transactionId}`);
  // Every bill's month it settles (0127: one payment may settle several): its own bill's (Pay's) first, then by month
  // and bill — the order every phone names them in. The first is what `bill` and `billLink` carry, as ever.
  const settles = await tx.values<[string, string]>(sql`
    SELECT template_id, bill_month FROM bill_payments WHERE transaction_id = ${transactionId}
    ORDER BY CASE WHEN template_id IS ${templateId} THEN 0 ELSE 1 END, bill_month, template_id`);
  const payment = settles[0];
  const entryRows = await tx.values<[string, number, string, number, string | null, string, string, string | null]>(sql`
    SELECT e.account_id, e.amount_minor, e.currency, e.amount_base_minor, e.memo, a.kind, a.name,
           (SELECT m.member_id FROM book_member_accounts m WHERE m.account_id = e.account_id)
    FROM entries e JOIN accounts a ON a.id = e.account_id
    WHERE e.transaction_id = ${transactionId}
    ORDER BY e.rowid`);

  // Split across workspaces (0084): only the part in the book it travels in goes, never the other parts, their
  // categories, or the whole charge — the original-currency figure and the one typed with cents are the whole's.
  const part = await travellingPartTx(tx, transactionId);
  // That part's own Exclude from report (0090) is the purchase's: the ledger keeps a split's own flag off, so a split
  // excluded whole is every part excluded, and an older split excluded whole still reads as it did.
  const partExcluded = part ? await travellingPartExcludedTx(tx, transactionId) : false;
  const lines: PurchaseMoney['lines'] = [];
  const moneySide: { accountId: string; name: string; placeholderMember: string | null }[] = [];
  for (const [accountId, amountMinor, currency, amountBaseMinor, memo, kind, name, placeholderMember] of entryRows) {
    if (kind === 'income' || kind === 'expense') {
      if (part && !part.has(accountId)) continue;
      lines.push({ categoryId: accountId, amountMinor: Number(amountMinor), currency, amountBaseMinor: Number(amountBaseMinor), memo });
    } else if (!moneySide.some((m) => m.accountId === accountId)) {
      moneySide.push({ accountId, name, placeholderMember });
    }
  }

  // The lines left out on their own (0096): those of a part left out whole and those marked alone, or every line when the
  // purchase is excluded whole. Sorted, so the same set always reads the same.
  const wholeOut = Number(flags?.[1] ?? 0) === 1;
  const lineOff = await excludedLinesTx(tx, transactionId);
  const travelling = [...new Set(lines.map((line) => line.categoryId))];
  const outLines = travelling.filter((categoryId) => wholeOut || partExcluded || lineOff.has(categoryId)).sort();
  const allOut = travelling.length > 0 && outLines.length === travelling.length;

  let paidBy: string;
  let paidLabel: string;
  let paidFrom: PaidFrom | null = null;
  const knownFrom = known?.paidFrom ?? null;
  const own = moneySide.filter((m) => m.placeholderMember === null);
  if (own.length > 0) {
    const mapped = own.length === 1 ? await mappedItemTx(tx, own[0]!.accountId) : null;
    if (known && knownFrom && knownFrom.owner === memberId && known.paidBy !== memberId && mapped?.itemId === knownFrom.itemId) {
      // Another member paid from this member's item, and it still sits on that item here.
      paidBy = known.paidBy;
      paidLabel = known.paidLabel;
      paidFrom = knownFrom;
    } else {
      paidBy = memberId;
      const [card] = cardId ? await tx.values<[string, string | null]>(sql`SELECT account_id, last4 FROM cards WHERE id = ${cardId}`) : [];
      paidLabel = own.map((m) => (card && card[1] && card[0] === m.accountId ? `${m.name} ···· ${card[1]}` : m.name)).join(' + ');
      const item = mapped?.setting === 'total' ? await ownSharedItemTx(tx, transactionId, mapped) : null;
      paidFrom = item ? { owner: memberId, itemId: item } : null;
    }
  } else if (moneySide.length > 0) {
    const holder = moneySide[0]!.placeholderMember!;
    if (hint && hint.owner === holder && hint.owner !== memberId) {
      // This member paid from the holder's shared item (Paid with, §7.1): labelled as the item's summary names it. Only
      // an item still shared in this workspace's active group may be named (task 7 review round 1).
      await assertPayableTx(tx, transactionId, hint);
      paidBy = memberId;
      paidFrom = hint;
      paidLabel = (await itemNameTx(tx, hint)) ?? moneySide.map((m) => m.name).join(' + ');
    } else if (known && knownFrom && knownFrom.owner === holder && hint === undefined) {
      paidBy = known.paidBy;
      paidLabel = known.paidLabel;
      paidFrom = knownFrom;
    } else {
      paidBy = holder;
      paidLabel = known?.paidLabel ?? moneySide.map((m) => m.name).join(' + ');
    }
  } else {
    paidBy = known?.paidBy ?? memberId;
    paidLabel = known?.paidLabel ?? '';
    paidFrom = knownFrom;
  }

  return {
    occurredOn,
    description,
    channel: (flags?.[0] ?? null) as PurchaseFields['channel'],
    excluded: Number(flags?.[1] ?? 0) === 1 || partExcluded || allOut ? 1 : 0,
    ...(outLines.length > 0 ? { excludedLines: outLines } : {}),
    // A part never names a bill: the bill it pays may be the private workspace's, and its id is not the partner's to see.
    bill: templateId && !part ? { templateId: payment?.[0] ?? templateId, billMonth: payment?.[1] ?? null } : null,
    billLink: !templateId && !part && payment ? { templateId: payment[0], billMonth: payment[1] } : null,
    // Two bills or more (0127): the whole list, for a build that reads it. Absent otherwise.
    ...(!part && settles.length > 1 ? { severalBills: settles.map(([id, month]) => ({ templateId: id, billMonth: month })) } : {}),
    money: {
      lines,
      originalCurrency: part ? null : originalCurrency,
      originalAmountMinor: part || originalAmountMinor === null ? null : Number(originalAmountMinor),
      paidBy,
      paidLabel,
      paidFrom,
    },
    // Only where 0067 is: a database before it sends no place, as a device before it would not.
    ...(placed ? { dayOrder: dayOrder === null ? null : Number(dayOrder) } : {}),
    // Likewise only where 0068 is.
    ...(typed ? { exactHundredths: part || exact === null ? null : Number(exact) } : {}),
    // Only when the payer's plan counts it Each month (0120), or one came from the payer's phone (0121).
    ...((spread) => (spread ? { spread } : {}))(await purchaseSpreadOfTx(tx, transactionId, await bookOfTransaction(tx, transactionId))),
  };
}

/**
 * The item id of this member's own account when it is a shared item of the active group whose workspace the row is
 * filed in (Task 9 ruling: a Household purchase paid from one's own shared item carries it, so the partner's item page
 * can find it): an `nw_item_map` row and a `total` setting. Null for anything else, and outside that workspace, so no
 * other workspace's log ever carries an item id.
 */
async function ownSharedItemTx(tx: Db, transactionId: string, mapped: { groupBookId: string; itemId: string }): Promise<string | null> {
  const group = await activeNetWorthGroup(tx);
  if (!group || group.groupBookId !== mapped.groupBookId) return null;
  if ((await bookOfTransaction(tx, transactionId)) !== group.workspaceBookId) return null;
  return mapped.itemId;
}

/** The item one of this device's own accounts is known by (`nw_item_map`), with its share setting; null when it never was one. */
async function mappedItemTx(tx: Db, accountId: string): Promise<{ groupBookId: string; itemId: string; setting: string | null } | null> {
  if ((await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'nw_item_map'`)).length === 0) return null;
  const [row] = await tx.values<[string, string, string | null]>(sql`
    SELECT m.group_book_id, m.item_id, (SELECT s.setting FROM nw_share_settings s WHERE s.account_id = m.account_id)
    FROM nw_item_map m WHERE m.account_id = ${accountId}`);
  return row ? { groupBookId: row[0], itemId: row[1], setting: row[2] } : null;
}

/**
 * Refuses a Paid with choice of another member's item unless this person's net-worth group is active, is the
 * workspace the row is filed in, lists the item's owner, and the item is live in its log (not removed): what the form
 * offers, checked again at the write, so a stale form cannot name an item that has stopped being shared.
 */
async function assertPayableTx(tx: Db, transactionId: string, item: PaidFrom): Promise<void> {
  const group = await activeNetWorthGroup(tx);
  const bookId = await bookOfTransaction(tx, transactionId);
  const live =
    group !== null &&
    group.workspaceBookId === bookId &&
    group.members.includes(item.owner) &&
    (await tx.values(sql`SELECT 1 FROM nw_items WHERE book_id = ${group.groupBookId} AND item_id = ${item.itemId} AND owner = ${item.owner} AND removed = 0`)).length > 0;
  if (live) return;
  const [member] = bookId ? await tx.values<[string]>(sql`SELECT name FROM book_members WHERE book_id = ${bookId} AND member_id = ${item.owner}`) : [];
  const whose = member?.[0] ? `${member[0]}’s item` : 'That item';
  throw new NetWorthError('item-not-shared', `${whose} is no longer shared. Pick another way to pay.`);
}

/** A member's shared item's name, as its latest summary gives it; null when this device holds none. */
async function itemNameTx(tx: Db, item: PaidFrom): Promise<string | null> {
  const [row] = await tx.values<[string]>(sql`SELECT summary_json FROM nw_items WHERE item_id = ${item.itemId} AND owner = ${item.owner}`);
  try {
    const name = row ? (JSON.parse(row[0]) as { name?: unknown } | null)?.name : null;
    return typeof name === 'string' && name ? name : null;
  } catch {
    return null;
  }
}

/**
 * The ledger's insert door (`postTransactionTx`): records the new row's lineage — the lineage of the row it replaces,
 * or a new one rooted at itself. Cheap when nothing is shared: a fresh post filed in no shared book returns after the
 * one lookup.
 */
export async function capturePostedTx(
  tx: Db,
  transactionId: string,
  bookId: string | null,
  replacesTransactionId: string | null,
  paidFrom?: PaidFrom | null,
): Promise<void> {
  const session = sessionOf(tx);
  if (!session) return;
  session.markTransactionDirty(transactionId);
  if (paidFrom !== undefined) session.hintPaidFrom(transactionId, paidFrom);
  const books = await session.sharedBooks();
  const readOnly = await session.readOnlyBooks();
  // A purchase split across workspaces is in none of the ledger's one books: it travels in its shared one (0084).
  if (bookId === null && (books.length > 0 || readOnly.size > 0)) bookId = await bookOfTransaction(tx, transactionId);
  if (readOnly.size > 0) {
    // §8.6: nothing is posted into a book no longer shared, nor does anything in it change.
    if (bookId && readOnly.has(bookId)) throw session.refusal(bookId);
    const replaced = replacesTransactionId ? await bookOfTransaction(tx, replacesTransactionId) : null;
    if (replaced && readOnly.has(replaced)) throw session.refusal(replaced);
  }
  if (books.length === 0) return;
  if (replacesTransactionId === null) {
    if (bookId && books.some((b) => b.bookId === bookId)) await session.touchLineage(transactionId, transactionId);
    return;
  }
  const lineageId = await lineageOfTransaction(tx, replacesTransactionId);
  const inShared = (bookId && books.some((b) => b.bookId === bookId)) || (await lineageRowOf(tx, lineageId)) !== null;
  if (inShared) await session.touchLineage(lineageId, transactionId);
}

/**
 * A money account about to be renamed (a rename, or a plain account becoming the first pocket of one with pockets):
 * every shared purchase it paid for names it in `paidLabel`, so each is touched before the name changes and goes out
 * again with the new label at flush. Called before the write, so each lineage's before still reads the old name.
 */
export async function captureMoneyAccountRenamingTx(tx: Db, accountId: string): Promise<void> {
  const session = sessionOf(tx);
  if (!session) return;
  if ((await session.sharedBooks()).length === 0) return;
  const rows = await tx.values<[string, string]>(sql`
    SELECT l.lineage_id, l.head_transaction_id FROM sync_lineage l
    WHERE l.head_transaction_id IS NOT NULL
      AND l.head_transaction_id IN (SELECT transaction_id FROM entries WHERE account_id = ${accountId})`);
  for (const [lineageId, head] of rows) await session.touchLineage(lineageId, head);
}

/**
 * The ledger's card door (`setTransactionsCard`), called before a purchase's card changes in place: a shared
 * purchase's Paid with label names the card's digits, so its lineage is touched and goes out again with the new label
 * at flush. Not money, so no summary is marked dirty. A book no longer shared is read-only (§8.6), as an edit is.
 */
export async function captureCardChangingTx(tx: Db, transactionId: string): Promise<void> {
  const session = sessionOf(tx);
  if (!session) return;
  const books = await session.sharedBooks();
  const readOnly = await session.readOnlyBooks();
  if (books.length === 0 && readOnly.size === 0) return;
  const bookId = await bookOfTransaction(tx, transactionId);
  if (bookId && readOnly.has(bookId)) throw session.refusal(bookId);
  if (books.length === 0) return;
  const lineageId = await lineageOfTransaction(tx, transactionId);
  const inShared = (bookId && books.some((b) => b.bookId === bookId)) || (await lineageRowOf(tx, lineageId)) !== null;
  if (inShared) await session.touchLineage(lineageId, transactionId);
}

/**
 * The bill-link door (`linkPurchaseToBill`, `relinkPurchaseToBill`, `unlinkPurchaseFromBill`; sync gaps F1), called
 * before a purchase's `bill_payments` row changes in place: a shared purchase's `billLink` names it, so its lineage is
 * touched and goes out again with the new link (or none) at flush. Not money: no summary is marked dirty. A book no
 * longer shared is read-only (§8.6), as an edit is.
 */
export async function captureBillLinkingTx(tx: Db, transactionId: string): Promise<void> {
  await captureCardChangingTx(tx, transactionId);
}

/**
 * Keeps the transaction a lineage is about to lose as its head (it is being voided), so a joint account's list can still
 * read the deleted row (0100). Local only; a database from before the table keeps nothing.
 */
export async function rememberLastHeadTx(tx: Db, lineageId: string): Promise<void> {
  try {
    await tx.run(sql`
      INSERT INTO sync_lineage_last (lineage_id, transaction_id)
      SELECT lineage_id, head_transaction_id FROM sync_lineage WHERE lineage_id = ${lineageId} AND head_transaction_id IS NOT NULL
      ON CONFLICT (lineage_id) DO UPDATE SET transaction_id = excluded.transaction_id`);
  } catch {
    /* a database from before migration 0100 */
  }
}

/** The ledger's void door (`markVoidTx`), called before the status changes, so the lineage's before is still readable. */
export async function captureVoidingTx(tx: Db, transactionId: string): Promise<void> {
  const session = sessionOf(tx);
  if (!session) return;
  session.markTransactionDirty(transactionId);
  const books = await session.sharedBooks();
  const readOnly = await session.readOnlyBooks();
  if (books.length === 0 && readOnly.size === 0) return;
  const bookId = await bookOfTransaction(tx, transactionId);
  if (bookId && readOnly.has(bookId)) throw session.refusal(bookId); // §8.6
  if (books.length === 0) return;
  const lineageId = await lineageOfTransaction(tx, transactionId);
  const inShared = (bookId && books.some((b) => b.bookId === bookId)) || (await lineageRowOf(tx, lineageId)) !== null;
  if (inShared) await session.touchLineage(lineageId, transactionId);
}

/**
 * The ledger's reorder door (`moveTransactionInDay`), called before a row's place in its day changes: a shared
 * purchase's place travels as its `dayOrder`. Not money, so no summary is marked dirty. A book no longer shared is
 * read-only (§8.6), but a place in a list is this device's view of it: it is kept here and sent nowhere.
 */
export async function captureReorderingTx(tx: Db, transactionId: string): Promise<void> {
  const session = sessionOf(tx);
  if (!session) return;
  const books = await session.sharedBooks();
  if (books.length === 0) return;
  const bookId = await bookOfTransaction(tx, transactionId);
  const lineageId = await lineageOfTransaction(tx, transactionId);
  const inShared = (bookId && books.some((b) => b.bookId === bookId)) || (await lineageRowOf(tx, lineageId)) !== null;
  if (inShared) await session.touchLineage(lineageId, transactionId);
}

/**
 * The withdrawal rate's in-place door (spec §6): called before a transaction's base figures — and an exchange's gain or
 * loss pair — are rewritten in place, and once more right after the transaction is filed into a book, so a purchase in
 * a shared book goes out with its new figures as a `money` change (or, newly filed, as a new purchase; unfiled, as a
 * void). Every figure is money, so its accounts' summaries are recomputed too. Never refuses a book that is no longer
 * shared (§8.6): a revaluation is this phone's own bookkeeping, kept here and sent nowhere (ruling R16).
 */
export async function captureRevaluingTx(tx: Db, transactionId: string): Promise<void> {
  const session = sessionOf(tx);
  if (!session) return;
  session.markTransactionDirty(transactionId);
  const books = await session.sharedBooks();
  if (books.length === 0) return;
  const bookId = await bookOfTransaction(tx, transactionId);
  const lineageId = await lineageOfTransaction(tx, transactionId);
  const inShared = (bookId && books.some((b) => b.bookId === bookId)) || (await lineageRowOf(tx, lineageId)) !== null;
  if (inShared) await session.touchLineage(lineageId, transactionId);
}

/** Every in-place entity, for a write that may touch any of them. */
export const ALL_ROW_ENTITIES: readonly string[] = SHARED_ENTITIES.filter((e) => e.kind === 'row').map((e) => e.entity);

import { amountOfLegacy, type BudgetAmount, legacyOf, sameLegacy } from '@expanses/core';
import { legacyColumnsTx } from '../../src/sync/budget-amounts';
import { uuidv7 } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { vi } from 'vitest';
import { createAccount, createDatabase, createWorkspace, migrate, personalBook, type Database, type WorkspaceContext } from '../../src/index';
import { createNodeExecutor } from '../../src/node';
import type { SqlExecutor } from '../../src/executor';
import { paidFromOf, projectPurchase } from '../../src/sync/capture';
import { SyncEngine } from '../../src/sync/engine';
import { generateDevice, requestSignerOf, type DeviceKeys } from '../../src/sync/keys';
import { MemoryTransport } from '../../src/sync/memory-transport';
import { SHARED_ENTITIES, buildOpId, type RowEntity } from '../../src/sync/shared-entities';
import { MemoryShareRecordStore } from '../../src/sync/share-records';
import type { DevicePublic, SyncTransport } from '../../src/sync/types';

/*
 * A household of devices on one in-memory relay, for the apply and merge tests (spec §13). Every device has real keys
 * (spec §5): the relay checks each request's signature, entries are sealed and signed at drain, and joining is the real
 * invite and claim (§8.1–8.2).
 */

// A household test builds two or three databases and syncs them several times: under a loaded machine that passes the
// default 5 s, so every test file that builds one gets more room.
vi.setConfig({ testTimeout: 30_000 });

let template: Uint8Array | undefined;

/** The extended result codes sqlite-wasm prints in its messages, for the constraints apply has to tell apart. */
const RESULT_CODES: Readonly<Record<string, number>> = {
  SQLITE_CONSTRAINT_CHECK: 275,
  SQLITE_CONSTRAINT_FOREIGNKEY: 787,
  SQLITE_CONSTRAINT_NOTNULL: 1299,
  SQLITE_CONSTRAINT_PRIMARYKEY: 1555,
  SQLITE_CONSTRAINT_UNIQUE: 2067,
};

/** How a phone's SQLite errors reach apply: SQLite's message alone (a worker from before the sync refusal fix), or with its code carried. */
export type PhoneErrors = 'message' | 'carried';

/**
 * A phone's errors as a test sets them: `true` is `'message'`; a function is asked at each error, so a test can update
 * the phone in the middle. `'before-fix'` stands in for the build before the sync refusal fix as a whole — its apply could
 * not read the message, so the refusal reaches this apply as words it cannot read either, and the pull stops at it.
 */
export type PhoneErrorsSetting = boolean | PhoneErrors | (() => PhoneErrors | 'before-fix');

/**
 * An executor whose errors reach the caller as a phone's do. The phone's SQLite is sqlite-wasm, whose `SQLite3Error` has
 * no `code`, only `resultCode` and a message that starts with the code's name ("SQLITE_CONSTRAINT_CHECK: sqlite3 result
 * code 275: CHECK constraint failed: ..."). The web worker passes that across (apps/web/src/db/worker.ts): before the
 * sync refusal fix the message alone, rebuilt as a plain `Error` (`'message'`), so no `code` survived — a CHECK refusal
 * included; since then with the code, result code and name carried beside it (`'carried'`).
 */
export function asPhoneExecutor(inner: SqlExecutor, errors: PhoneErrors | (() => PhoneErrors | 'before-fix') = 'message'): SqlExecutor {
  const phone = (error: unknown) => {
    const code = (error as { code?: unknown } | null)?.code;
    const text = error instanceof Error ? error.message : String(error);
    if (typeof code !== 'string' || !code.startsWith('SQLITE_')) return new Error(text);
    const resultCode = RESULT_CODES[code] ?? 1;
    const wasm = `${code}: sqlite3 result code ${resultCode}: ${text}`;
    const shape = typeof errors === 'function' ? errors() : errors;
    if (shape === 'before-fix') return new Error(`(not read by the build before the sync refusal fix) ${wasm}`);
    const rebuilt = new Error(wasm);
    if (shape === 'carried') Object.assign(rebuilt, { code, resultCode, name: 'SQLite3Error' });
    return rebuilt;
  };
  return {
    query: (text, params, method) => inner.query(text, params, method).catch((error: unknown) => Promise.reject(phone(error))),
    execScript: (text) => inner.execScript(text).catch((error: unknown) => Promise.reject(phone(error))),
    exportBytes: () => inner.exportBytes(),
    importBytes: (bytes) => inner.importBytes(bytes),
  };
}

async function freshDatabase(baseCurrency: string, phoneErrors: PhoneErrorsSetting = false): Promise<{ database: Database; ws: WorkspaceContext }> {
  if (!template) {
    const seed = createDatabase(createNodeExecutor());
    await migrate(seed);
    template = await seed.exportBytes();
  }
  const database = createDatabase(phoneErrors ? asPhoneExecutor(createNodeExecutor(), phoneErrors === true ? 'message' : phoneErrors) : createNodeExecutor());
  await database.importBytes(template);
  const ws = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency });
  // The capture run (capture-setup.ts) shares every first Personal book from birth, as a stand-in for Share. A
  // household device shares only what it chooses, through the engine: that stand-in is taken back before any write.
  await database.execScript('DELETE FROM shared_books');
  return { database, ws };
}

export interface Device {
  name: string;
  database: Database;
  ws: WorkspaceContext;
  deviceId: string;
  public: DevicePublic;
  keys: DeviceKeys;
  transport: SyncTransport;
  engine: SyncEngine;
  /**
   * This device's share records, beside its keys and outside its database (sharing resilience §6.1): a restored
   * phone is a new device, so it starts with none. The engine keeps them (`SyncEngineOptions.shareRecords`).
   */
  records: MemoryShareRecordStore;
  /** This device's own bank account, in the workspace currency. */
  bank: string;
  /** A second own account in the workspace currency, for purchases paid from two places. */
  cash: string;
  /** This device's own dollar account (lines in another currency than the book's, ruled O2). */
  usd: string;
  memberId: string;
}

export class Household {
  readonly relay = new MemoryTransport();
  readonly devices: Device[] = [];
  bookId = '';
  relayBookId = '';

  async device(
    name: string,
    memberId: string = `member-${name}`,
    baseCurrency = 'IDR',
    appVersion = '0.3.0',
    engine: { now?: () => number; recordEveryMs?: number; phoneErrors?: PhoneErrorsSetting } = {},
  ): Promise<Device> {
    const { database, ws } = await freshDatabase(baseCurrency, engine.phoneErrors);
    const keys = await generateDevice();
    const { deviceId, public: pub } = keys;
    const bank = await createAccount(database, ws, { name: `${name} Bank`, kind: 'asset', subtype: 'bank', currency: baseCurrency });
    const usd = await createAccount(database, ws, { name: `${name} Dollars`, kind: 'asset', subtype: 'bank', currency: 'USD' });
    const cash = await createAccount(database, ws, { name: `${name} Wallet`, kind: 'asset', subtype: 'cash', currency: baseCurrency });
    const transport = this.relay.as(requestSignerOf(keys));
    const records = new MemoryShareRecordStore();
    const recordEvery = engine.recordEveryMs === undefined ? {} : { recordEveryMs: engine.recordEveryMs };
    const device: Device = {
      name,
      database,
      ws,
      deviceId,
      public: pub,
      keys,
      transport,
      engine: new SyncEngine(database, transport, keys, engine.now, { appVersion, shareRecords: records, ...recordEvery }),
      records,
      bank: bank.id,
      cash: cash.id,
      usd: usd.id,
      memberId,
    };
    // The app's open (sharing resilience §6.2): the share records are checked before any record is written.
    await device.engine.checkShareRecords();
    this.devices.push(device);
    return device;
  }

  /** The owner shares their Personal book (§6.5): the relay book, the seed. Drains nothing. */
  async share(owner: Device): Promise<string> {
    const book = await personalBook(owner.database, owner.ws);
    const { relayBookId } = await owner.engine.shareBook(book.id, { memberId: owner.memberId, memberName: owner.name, deviceName: `${owner.name}'s phone` });
    this.bookId = book.id;
    this.relayBookId = relayBookId;
    return book.id;
  }

  /** The real join (§8.1–8.2): the owner invites, the joiner previews, claims, introduces itself and syncs once. */
  async join(joiner: Device, owner: Device): Promise<void> {
    const { code } = await owner.engine.createInvite(this.bookId, { inviterName: owner.name });
    await joiner.engine.joinBook(code, { ws: joiner.ws, memberName: joiner.name, deviceName: `${joiner.name}'s phone`, memberId: joiner.memberId });
  }

  /**
   * A phone restored from a backup of `lost` (§8.7): the same database bytes, new device keys — a new device, as a
   * replaced or restored phone always is (§5.1). The lost phone leaves the household's list.
   */
  async restore(lost: Device, backup: Uint8Array): Promise<Device> {
    const database = createDatabase(createNodeExecutor());
    await database.importBytes(backup);
    const keys = await generateDevice();
    const transport = this.relay.as(requestSignerOf(keys));
    const records = new MemoryShareRecordStore();
    const engine = new SyncEngine(database, transport, keys, undefined, { shareRecords: records });
    const device: Device = { ...lost, database, keys, deviceId: keys.deviceId, public: keys.public, transport, engine, records };
    await engine.checkShareRecords();
    this.devices.splice(this.devices.indexOf(lost), 1, device);
    return device;
  }

  /** Every device drains, then every device pulls: nothing is left in flight. */
  async settle(devices: readonly Device[] = this.devices): Promise<void> {
    for (const d of devices) await d.engine.syncOnce(this.bookId);
    for (const d of devices) await d.engine.syncOnce(this.bookId);
  }
}

/** Ops this device's apply skipped (§7.1): a property run must end with none. */
export async function skipsOf(database: Database): Promise<unknown[]> {
  return database.db.values(sql`SELECT seq, entity, id, error FROM sync_skipped`);
}

/** This device's member in the book. */
export async function memberOf(database: Database, bookId: string): Promise<string> {
  const [row] = await database.db.values<[string]>(sql`SELECT member_id FROM shared_books WHERE book_id = ${bookId}`);
  return row![0];
}

/**
 * Every `SHARED_ENTITIES` entity of the book as this device reads it, in a form that must be identical on every
 * device: rows by `Op.id` with their synced fields; a bill's payer as the member only (its account is local and its
 * label is the paying device's account name); a purchase by lineage, as the purchase it reads as, or `'void'`.
 */
export async function projectBook(database: Database, bookId: string): Promise<Record<string, Record<string, unknown>>> {
  const memberId = await memberOf(database, bookId);
  const out: Record<string, Record<string, unknown>> = {};
  for (const entity of SHARED_ENTITIES) {
    if (entity.kind === 'purchase') {
      const lineages = await database.db.values<[string, string | null, string, string, string | null, string | null]>(
        sql`SELECT lineage_id, head_transaction_id, paid_by, paid_label, paid_from_owner, paid_from_item FROM sync_lineage WHERE book_id = ${bookId} ORDER BY lineage_id`,
      );
      const purchases: Record<string, unknown> = {};
      for (const [lineageId, head, paidBy, paidLabel, owner, itemId] of lineages) {
        // Read as capture reads it: the item another member paid from (a joint account, Paid with) keeps them the payer.
        purchases[lineageId] = head === null ? 'void' : await projectPurchase(database.db, head, memberId, { paidBy, paidLabel, paidFrom: paidFromOf(owner, itemId) });
      }
      out.purchase = purchases;
      continue;
    }
    // A budget's amounts (0138) are held from the log while a phone in the book is on an older build, which reads the
    // columns before instead: compared as each phone reads them, budget by budget, rather than row by row.
    if (entity.entity === 'budget_amount') {
      out.budget_amount = await projectAmounts(database, bookId);
      continue;
    }
    out[entity.entity] = await projectRows(database, bookId, entity);
  }
  return out;
}

/** Each budget of the book's amounts as listBudgets reads them: stored ones in step with the columns before, else those columns' one. */
async function projectAmounts(database: Database, bookId: string): Promise<Record<string, unknown>> {
  const budgets = await database.db.values<[string]>(
    sql`SELECT b.id FROM budgets b JOIN book_categories bc ON bc.category_account_id = b.category_account_id WHERE bc.book_id = ${bookId} ORDER BY b.id`,
  );
  const out: Record<string, unknown> = {};
  for (const [budgetId] of budgets) {
    const columns = await legacyColumnsTx(database.db, budgetId);
    if (!columns) continue;
    const rows = await database.db.values<[number, string | null, number | null, string, number | null, string | null, string | null]>(
      sql`SELECT amount_minor, share_basis, share_bp, frequency, every_n, starts_on, starts_in FROM budget_amounts WHERE budget_id = ${budgetId} ORDER BY sort_order, id`,
    );
    const stored: BudgetAmount[] = rows.map(([amountMinor, basis, bp, frequency, every, startsOn, startsIn]) => ({
      amountMinor: Number(amountMinor),
      share: basis && bp ? { basis: basis as 'take-home' | 'parent', bp: Number(bp) } : null,
      frequency: frequency as BudgetAmount['frequency'],
      every: every === null ? null : Number(every),
      startsOn,
      startsIn,
    }));
    out[budgetId] = stored.length > 0 && sameLegacy(legacyOf(stored), columns) ? stored : [amountOfLegacy(columns)];
  }
  return out;
}

async function projectRows(database: Database, bookId: string, entity: RowEntity): Promise<Record<string, unknown>> {
  const fields = Object.entries(entity.fields);
  const derived = entity.derivedFields ? Object.values(entity.derivedFields).flat() : [];
  const columns = [...entity.keyColumns, ...fields.map(([, c]) => c), ...derived];
  const rows = await database.db.values<unknown[]>(
    sql`SELECT ${sql.raw(columns.map((c) => `t.${c}`).join(', '))} FROM ${sql.raw(entity.table)} t WHERE ${entity.scope(bookId)}`,
  );
  const out: Record<string, unknown> = {};
  for (const row of rows) {
    const key = Object.fromEntries(entity.keyColumns.map((c, i) => [c, String(row[i])]));
    const values: Record<string, unknown> = {};
    fields.forEach(([name], i) => (values[name] = row[entity.keyColumns.length + i]));
    if (entity.entity === 'bill_fund') {
      // A bill fund's account (0150): an account held here reads as whose it is, as it travels.
      const accountId = String(row[entity.keyColumns.length + fields.length]);
      const [held] = await database.db.values<[string | null]>(
        sql`SELECT (SELECT m.member_id FROM book_member_accounts m WHERE m.account_id = a.id) FROM accounts a WHERE a.id = ${accountId}`,
      );
      values.account = held ? `private:${held[0] ?? (await memberOf(database, bookId))}` : accountId;
    } else if (derived.length) {
      const accountId = String(row[entity.keyColumns.length + fields.length]);
      const [placeholder] = await database.db.values<[string]>(sql`SELECT member_id FROM book_member_accounts WHERE account_id = ${accountId}`);
      values.payer = placeholder ? placeholder[0] : await memberOf(database, bookId);
    }
    out[buildOpId(entity, key)] = values;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The posted rows of one lineage in the book on this device. */
export async function postedRowsOf(database: Database, bookId: string, lineageId: string): Promise<string[]> {
  const rows = await database.db.values<[string]>(sql`
    WITH RECURSIVE forward(id) AS (
      SELECT ${lineageId}
      UNION ALL
      SELECT t.id FROM transactions t JOIN forward f ON t.replaces_transaction_id = f.id
    )
    SELECT t.id FROM transactions t JOIN forward f ON f.id = t.id
    WHERE t.status = 'posted' AND t.id IN (SELECT transaction_id FROM book_transactions WHERE book_id = ${bookId})`);
  return rows.map((r) => r[0]);
}

/** The head a lineage has on this device, or null when void. */
export async function headOf(database: Database, lineageId: string): Promise<string | null> {
  const [row] = await database.db.values<[string | null]>(sql`SELECT head_transaction_id FROM sync_lineage WHERE lineage_id = ${lineageId}`);
  return row ? row[0] : null;
}

/** The categories of the book on this device, by name. */
export async function categoryOf(database: Database, bookId: string, name: string): Promise<string> {
  const [row] = await database.db.values<[string]>(
    sql`SELECT a.id FROM accounts a JOIN book_categories bc ON bc.category_account_id = a.id WHERE bc.book_id = ${bookId} AND a.name = ${name} AND a.kind = 'expense'`,
  );
  if (!row) throw new Error(`no category ${name} in ${bookId}`);
  return row[0];
}

/**
 * Sharing resilience tests only (task A3): a second book on `d`'s phone holding the very rows of `from` — its `books`
 * row under a new id (as a 'family' workspace, so the phone keeps one Personal), with the same category and transaction
 * ids. A category and a transaction are filed in one book at most (`book_categories`, `book_transactions` are keyed by
 * them), so their filing rows move to the new book; `from` keeps its relay share and its lineages. Sharing the new book
 * sends ids another copy already holds on a partner's phone.
 */
export async function copyBookUnderNewIdForTest(d: Device, from: string): Promise<string> {
  const to = uuidv7();
  const columns = (await d.database.db.values<[string]>(sql`SELECT name FROM pragma_table_info('books')`)).map(([name]) => name);
  const select = columns.map((c) => (c === 'id' ? sql`${to}` : c === 'kind' ? sql`'family'` : sql.raw(c)));
  await d.database.db.run(sql`INSERT INTO books (${sql.raw(columns.join(', '))}) SELECT ${sql.join(select, sql`, `)} FROM books WHERE id = ${from}`);
  await d.database.db.run(sql`UPDATE book_categories SET book_id = ${to} WHERE book_id = ${from}`);
  await d.database.db.run(sql`UPDATE book_transactions SET book_id = ${to} WHERE book_id = ${from}`);
  return to;
}

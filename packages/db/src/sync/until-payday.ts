import { sql } from 'drizzle-orm';
import type { Database, Db, Tx } from '../database';
import { captureConfigOf, localDeviceId, type SharedBook, writeChangeSetsTx } from './capture';
import { meetsVersion } from './events/version';
import type { Op } from './types';

/*
 * Until payday in a shared workspace (0136): the book's `payday*` fields, one pot on every phone in it, so both read the
 * same days left, the same amount and the same side income added. A phone on an older build has no columns for them:
 * it applies the book's other fields, drops these and keeps their clocks, and shows no Until payday at all — nothing it
 * holds is wrong. Once it updates, migration 0136 drops those clocks, and the other phones send the values again
 * (repair R11, sync/repairs.ts) the first time they see it at this version or later.
 */

/**
 * The first app version that reads Until payday.
 *
 * Ship order: every build that says 0.5.11 must contain migration 0136. 0.5.10 is taken by Skip and Pause by weeks
 * (WEEKLY_STOPS_MIN_APP_VERSION), which may already be out without 0136: a phone saying 0.5.10 would be sent the values,
 * drop them, and never be sent them again.
 */
export const PAYDAY_MIN_APP_VERSION = '0.5.11';

/** The book fields Until payday is kept in, as the book entity names them. */
export const PAYDAY_FIELDS: Readonly<Record<string, string>> = {
  paydayDay: 'payday_day',
  paydayWeekend: 'payday_weekend',
  paydayPotMinor: 'payday_pot_minor',
  paydayLeaveOutBills: 'payday_leave_out_bills',
  paydayLeaveOutEvents: 'payday_leave_out_events',
  paydayAdded: 'payday_added',
};

/**
 * The other phones in a shared workspace on a build before `PAYDAY_MIN_APP_VERSION`, by name: they show no Until payday
 * until they update. Empty for a workspace that is not shared. A phone that has never said its version counts as one.
 */
export async function phonesBehindPayday(database: Database, bookId: string): Promise<string[]> {
  const tables = await database.db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'book_devices'`);
  if (tables.length === 0) return [];
  const self = await localDeviceId(database.db).catch(() => null);
  const rows = await database.db.values<[string, string, string | null]>(sql`
    SELECT d.device_id, d.name, d.app_version FROM book_devices d
    JOIN shared_books s ON s.book_id = d.book_id AND s.state = 'active'
    WHERE d.book_id = ${bookId} AND d.removed_at IS NULL ORDER BY d.name, d.device_id`);
  return rows.filter(([id, , version]) => id !== self && !meetsVersion(version, PAYDAY_MIN_APP_VERSION)).map(([, name]) => name || 'another phone');
}

/**
 * R11: the book's `payday*` fields sent again, each at the clock this phone holds it at — never a newer one, so a later
 * change on another phone still wins. A field with no clock here was never changed in the book: an updated phone already
 * holds its default. Returns how many ops (0 or 1).
 */
export async function resendPaydayTx(tx: Tx, database: Database, book: SharedBook): Promise<number> {
  const names = Object.keys(PAYDAY_FIELDS);
  const clocks = await tx.values<[string, string]>(sql`
    SELECT field, hlc FROM sync_field_clocks WHERE book_id = ${book.bookId} AND entity = 'book' AND id = ${book.bookId}
      AND field IN (${sql.join(names.map((name) => sql`${name}`), sql`, `)})`);
  if (clocks.length === 0) return 0;
  const [row] = await tx.values<unknown[]>(sql`SELECT ${sql.raw(Object.values(PAYDAY_FIELDS).join(', '))} FROM books WHERE id = ${book.bookId}`);
  if (!row) return 0;
  const fields: Record<string, unknown> = {};
  const held: Record<string, string> = {};
  for (const [field, hlc] of clocks) {
    fields[field] = row[names.indexOf(field)];
    held[field] = hlc;
  }
  const op: Op = { entity: 'book', id: book.bookId, op: 'upsert', fields, changed: [], clocks: held };
  await writeChangeSetsTx(tx, captureConfigOf(database), book, [op]);
  return 1;
}

/** Whether this database has the columns (0136). */
export async function paydayColumnsTx(tx: Db): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM pragma_table_info('books') WHERE name = 'payday_added'`)).length > 0;
}

import { otherDeviceVersionsTx } from './device-versions';
import { sql } from 'drizzle-orm';
import type { Database, Db, Tx } from '../database';
import { captureConfigOf, localDeviceId, rowUpsertsTx, type SharedBook, writeChangeSetsTx } from './capture';
import { meetsVersion, SET_ASIDE_LINKS_MIN_APP_VERSION } from './events/version';
import type { Op } from './types';
import { deadLinkKeysTx } from '../repos/set-aside-ticks';

/*
 * A bill's set-aside month confirmed (0151) in a shared workspace: the set_aside_link entity, keyed by the bill, the month
 * and the link (a transfer's first transaction id, or 'held'). Only the figure matters on the other phone — a transfer
 * between one person's own accounts never travels — so both phones read the same "Reserved this month".
 *
 * An entity a build before SET_ASIDE_LINKS_MIN_APP_VERSION does not know (its pull would stop on it): held out of the
 * book's log while any other phone there says an older build, its clocks kept as if sent, and sent by repair R18 once
 * every phone reads it — again for each phone newly seen there.
 */

const ENTITY = 'set_aside_link';

/** A set_aside_link op. */
export const isSetAsideLinkOp = (op: Op): boolean => op.entity === ENTITY;

/** Where repair R18 keeps the devices it has sent the book's set-aside links to; cleared whenever one is held. */
export const setAsideLinksCrossedKey = (bookId: string) => `repair.set-aside-links-crossed.v1.${bookId}`;

/** Whether a set-aside link must wait: some other phone in the book says an older build (or none), or none is there yet. */
export async function setAsideLinksWaitTx(tx: Db, bookId: string, selfDeviceId: string): Promise<boolean> {
  const others = await otherDeviceVersionsTx(tx, bookId, selfDeviceId);
  return others.length === 0 || others.some((version) => !meetsVersion(version, SET_ASIDE_LINKS_MIN_APP_VERSION));
}

/** R18's sending: every set-aside link of the book's bills, at the clocks each field is held at (a fresh one for none). */
export async function resendSetAsideLinksTx(tx: Tx, database: Database, book: SharedBook): Promise<number> {
  const rows = await rowUpsertsTx(tx, book, ENTITY);
  // A link to a transfer this phone has deleted is never sent again (review fix 3).
  const dead = await deadLinkKeysTx(tx);
  const ops: Op[] = [];
  for (const row of rows) {
    if (row.op !== 'upsert' || dead.has(row.id)) continue;
    const clocks: Record<string, string> = {};
    for (const field of Object.keys(row.fields)) {
      const [clock] = await tx.values<[string]>(sql`
        SELECT hlc FROM sync_field_clocks WHERE book_id = ${book.bookId} AND entity = ${ENTITY} AND id = ${row.id} AND field = ${field}`);
      if (clock) clocks[field] = clock[0];
    }
    ops.push(Object.keys(clocks).length === Object.keys(row.fields).length ? { ...row, changed: [], clocks } : row);
  }
  // A link this phone took back (unlinked, a month ticked again, its transfer deleted) — held too while a device read an
  // older build (fix/standby-version): a phone that took the link before the hold would reserve it for good. Only
  // removals made here, and only of links not made again since (a re-make clears the tombstone).
  const self = await localDeviceId(tx);
  const removed = await tx.values<[string]>(sql`SELECT id FROM sync_tombstones WHERE book_id = ${book.bookId} AND entity = ${ENTITY} AND substr(hlc, 18) = ${self} ORDER BY id`);
  for (const [id] of removed) ops.push({ entity: ENTITY, id, op: 'delete' });
  await writeChangeSetsTx(tx, captureConfigOf(database), book, ops);
  return ops.length;
}

/** Whether this database has 0151's table. */
export async function setAsideLinkTableTx(tx: Db): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'set_aside_links'`)).length > 0;
}

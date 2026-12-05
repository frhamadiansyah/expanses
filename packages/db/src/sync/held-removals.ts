import { uuidv7 } from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../database';
import { reserveAndSplit } from './split';
import type { ChangeSet, Op } from './types';

/*
 * A removal held out of a shared book's log while a device there reads an older build (review, fix/standby-version).
 *
 * A row of a revivable entity (a set-aside link, a bill's fund or one of its entries) can be made again after it is
 * removed, and apply lets the newer clock win — a delete at the clock of the change-set carrying it. A held removal
 * resent at a fresh clock once the gate opened would beat a later word of the partner's, made while both were held
 * (he takes November back at T1, she marks it Not reserved at T2; his resend at T3 deletes her mark on both phones).
 *
 * So a held removal is kept here as the change-set it will go out in, at a clock reserved the moment it was taken back
 * (and its tombstone is at that clock, as on every receiver), and goes into the outbox as it is — once — when its gate
 * opens. That clock was never sent, so the relay takes the entry; every phone, an older build included, applies the
 * delete at it, so a later re-make by anyone still stands. No new version gate: it is an ordinary change-set.
 *
 * Kept in this install's own `sync.` settings, beside its outbox: the clock names this device.
 */

/** The holds whose removals are kept here: each released by its repair (R9, R15, R17, R18). */
export type HeldRemovalGroup = 'plan_spread' | 'put_away' | 'bill_fund' | 'set_aside_link';

const ENTITIES: Record<HeldRemovalGroup, readonly string[]> = {
  plan_spread: ['plan_spread'],
  put_away: ['put_away'],
  bill_fund: ['bill_fund', 'bill_fund_entry'],
  set_aside_link: ['set_aside_link'],
};

const storeKey = (group: HeldRemovalGroup, bookId: string) => `sync.held-removals.${group}.${bookId}`;
/** Once per book and group: the removals a build before this fix held, left only as tombstones. */
const sweptKey = (group: HeldRemovalGroup, bookId: string) => `sync.held-removals-swept.${group}.${bookId}`;

async function storedTx(tx: Db, group: HeldRemovalGroup, bookId: string): Promise<ChangeSet[]> {
  const [row] = await tx.values<[string]>(sql`SELECT value FROM settings WHERE key = ${storeKey(group, bookId)}`);
  if (!row) return [];
  try {
    const parsed = JSON.parse(row[0]) as unknown;
    return Array.isArray(parsed) ? (parsed as ChangeSet[]) : [];
  } catch {
    return [];
  }
}

/** Keeps held removals as the change-sets they will go out in (each at its own reserved clock). */
export async function keepHeldRemovalsTx(tx: Db, bookId: string, group: HeldRemovalGroup, changeSets: readonly ChangeSet[]): Promise<void> {
  if (changeSets.length === 0) return;
  const all = [...(await storedTx(tx, group, bookId)), ...changeSets];
  await tx.run(sql`INSERT INTO settings (key, value) VALUES (${storeKey(group, bookId)}, ${JSON.stringify(all)}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
}

/**
 * Once the group's gate is open: every removal kept for it into the outbox, as it is, and the store emptied — sent once.
 * The first time, also each removal a build before this fix held and left only as this device's own tombstone. Never at
 * the tombstone's own clock: that is the clock of the change-set it was held out of, whose other ops may have gone out
 * at it, and the relay takes an entry at a clock it has already seen as that entry, unread (review minor, fix/resend-row-
 * clock) — the removal would reach no one, and never be tried again. So it goes at a clock reserved now, and its
 * tombstone here moves to that clock, as on every receiver. That is safe: a re-make of the row this phone has seen since
 * cleared the tombstone (no sweep then), and one not seen yet loses to the removal alike on every phone.
 * Returns how many ops it put in the outbox.
 */
export async function releaseHeldRemovalsTx(tx: Tx, bookId: string, group: HeldRemovalGroup, selfDeviceId: string, memberId: string): Promise<number> {
  const kept = await storedTx(tx, group, bookId);
  const out: ChangeSet[] = [...kept];
  const swept = (await tx.values(sql`SELECT 1 FROM settings WHERE key = ${sweptKey(group, bookId)}`)).length > 0;
  if (!swept) {
    const keptIds = new Set(kept.flatMap((changeSet) => changeSet.ops.map((op) => `${op.entity}\u0000${op.id}`)));
    const removals: Op[] = [];
    for (const entity of ENTITIES[group]) {
      const rows = await tx.values<[string]>(sql`
        SELECT id FROM sync_tombstones WHERE book_id = ${bookId} AND entity = ${entity} AND substr(hlc, 18) = ${selfDeviceId} ORDER BY hlc, id`);
      for (const [id] of rows) if (!keptIds.has(`${entity}\u0000${id}`)) removals.push({ entity, id, op: 'delete' });
    }
    for (const changeSet of await reserveAndSplit(tx, selfDeviceId, memberId, removals)) {
      for (const op of changeSet.ops) {
        await tx.run(sql`UPDATE sync_tombstones SET hlc = ${changeSet.hlc} WHERE book_id = ${bookId} AND entity = ${op.entity} AND id = ${op.id}`);
      }
      out.push(changeSet);
    }
    await tx.run(sql`INSERT INTO settings (key, value) VALUES (${sweptKey(group, bookId)}, ${new Date().toISOString()}) ON CONFLICT (key) DO NOTHING`);
  }
  const createdAt = new Date().toISOString();
  for (const changeSet of out) {
    await tx.run(sql`INSERT INTO sync_outbox (id, book_id, hlc, entry_json, created_at) VALUES (${uuidv7()}, ${bookId}, ${changeSet.hlc}, ${JSON.stringify(changeSet)}, ${createdAt})`);
  }
  await tx.run(sql`DELETE FROM settings WHERE key = ${storeKey(group, bookId)}`);
  return out.reduce((sum, changeSet) => sum + changeSet.ops.length, 0);
}

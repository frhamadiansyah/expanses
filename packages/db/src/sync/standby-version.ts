import { sql } from 'drizzle-orm';
import type { Database } from '../database';
import { seatIsElsewhere } from './capture';
import { openSealedKey } from './crypto';
import { meetsVersion } from './events/version';
import { type Sealer, verifyEntry } from './seal';
import { reserveAndSplit } from './split';
import { type ChangeSet, type SyncTransport, SyncTransportError } from './types';

/*
 * A standby device says its own version in a shared workspace (fix/standby-version, 5 Dec 2026).
 *
 * A linked device standing by in a shared workspace (Link my devices, Drop 5: the owner's Mac) never syncs it, so its
 * device row there kept the version it stood by on. Her own phones read it at the version it says in her own channel
 * (`bookDeviceVersionsTx`), but her partner's phone never sees that channel: there every version gate read the frozen
 * row and held the partner's changes of the gated kinds, clocks kept as if sent, for as long as the Mac stood by.
 *
 * So the standby device posts ONE thing into the workspace's log: its own device row's `appVersion` — exactly the op
 * every device posts on its own syncs (`syncOwnAppVersion`), which every build since joint net worth applies (C1: a
 * device row is written by its own device; an existing row keeps its fixed fields). Nothing is pulled, opened or applied
 * of the household's log, and nothing is written to the workspace's rows here (they are the seat's copy): the post is
 * sealed and appended directly, never through the outbox, and remembered in a `sync.` setting of this install alone.
 *
 * - Said once per version: the change-set is kept with its hlc until the relay has it, so an answer lost on the way is
 *   posted again at the same hlc (the relay answers with the first seq), and never posted twice once sent.
 * - Never back: nothing goes when the workspace's row already says this version or a newer one.
 * - A rotation the device never saw (a device taken out since it stood by): the new key was sealed for it in the
 *   rotation entry. Only rotation entries are looked at — signed by a device the seat's copy pins, the key sealed for
 *   this device opened — and how far it looked is kept per relay book, so a log is read once. A rotation with no key
 *   this device can open is where it waits. Change entries are never opened.
 */

export type StandbySaid = 'said' | 'nothing' | 'waiting';

export interface StandbyHost {
  database: Database;
  transport: SyncTransport;
  sealer: Sealer;
  appVersion?: string;
  now: () => number;
}

interface Memo {
  version: string;
  changeSet: ChangeSet;
  sent: boolean;
}

/** This install's own (`sync.` keys never travel to the owner's other devices). */
const memoKey = (bookId: string) => `sync.standby-version.${bookId}`;
/** By the relay's book, not the local one: a workspace shared again has a new log, read from its start. */
const keysSeenKey = (relayBookId: string) => `sync.standby-keys.${relayBookId}`;

async function setting(database: Database, key: string): Promise<string | null> {
  const [row] = await database.db.values<[string]>(sql`SELECT value FROM settings WHERE key = ${key}`);
  return row?.[0] ?? null;
}

async function putSetting(database: Database, key: string, value: string): Promise<void> {
  await database.db.run(sql`INSERT INTO settings (key, value) VALUES (${key}, ${value}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
}

function memoOf(value: string | null): Memo | null {
  if (value === null) return null;
  try {
    const memo = JSON.parse(value) as Memo;
    return typeof memo.version === 'string' && memo.changeSet && typeof memo.sent === 'boolean' ? memo : null;
  } catch {
    return null;
  }
}

async function newestKeyEpoch(database: Database, bookId: string): Promise<number | null> {
  const [row] = await database.db.values<[number | null]>(sql`SELECT max(epoch) FROM book_epoch_keys WHERE book_id = ${bookId}`);
  return row?.[0] === null || row?.[0] === undefined ? null : Number(row[0]);
}

/**
 * The keys of rotations since the last look, sealed for this device in the log's rotation entries. Stops — and looks
 * again next time from there — at a rotation by a device the seat's copy does not pin yet, and at one with no key this
 * device can open (left to the ordinary "needs invite" path: never read past). Returns false when it stopped there.
 */
async function catchUpKeys(host: StandbyHost, bookId: string, relayBookId: string): Promise<boolean> {
  const { database, transport, sealer } = host;
  const self = sealer.deviceId;
  let since = Number((await setting(database, keysSeenKey(relayBookId))) ?? 0) || 0;
  for (;;) {
    const { entries } = await transport.pull(relayBookId, since);
    if (entries.length === 0) return true;
    for (const entry of entries) {
      if (entry.kind === 'rotation') {
        const [pinned] = await database.db.values<[string]>(sql`SELECT sign_jwk FROM book_devices WHERE book_id = ${bookId} AND device_id = ${entry.deviceId}`);
        if (!pinned || !(await verifyEntry(JSON.parse(pinned[0]) as JsonWebKey, bookId, entry))) return false;
        const mine = entry.sealed.find((sealed) => sealed.deviceId === self && sealed.epoch === entry.epoch);
        const key = mine ? await openSealedKey(sealer.device.agree.privateKey, bookId, mine).catch(() => null) : null;
        if (!key) return false;
        await database.transaction((tx) => sealer.storeEpochKeyTx(tx, bookId, entry.epoch, key));
      }
      since = entry.seq;
      await putSetting(database, keysSeenKey(relayBookId), String(since));
    }
  }
}

/**
 * On a standby device: its own version into the shared workspace's log, when the workspace's row of it (the seat's
 * copy) says an older one. `nothing` when there is nothing to say (or this device is the seat, which says its version
 * on its own syncs), `waiting` when no key for the workspace's epoch can be had yet. A transport failure throws, and
 * the next run tries again with the same change-set.
 */
export async function sayStandbyVersion(host: StandbyHost, bookId: string): Promise<StandbySaid> {
  const { database, transport, sealer, appVersion } = host;
  if (!appVersion) return 'nothing';
  if (!(await seatIsElsewhere(database.db))) return 'nothing';
  const self = sealer.deviceId;
  const [shared] = await database.db.values<[string, number, string]>(sql`SELECT relay_book_id, epoch, state FROM shared_books WHERE book_id = ${bookId}`);
  if (!shared || shared[2] !== 'active') return 'nothing';
  const [relayBookId, sharedEpoch] = [shared[0], Number(shared[1])];
  const [row] = await database.db.values<[string, string | null, string | null]>(
    sql`SELECT member_id, app_version, removed_at FROM book_devices WHERE book_id = ${bookId} AND device_id = ${self}`,
  );
  if (!row || row[2] !== null) return 'nothing';
  if (row[1] !== null && meetsVersion(row[1], appVersion)) return 'nothing';
  let memo = memoOf(await setting(database, memoKey(bookId)));
  if (memo && memo.version === appVersion && memo.sent) return 'nothing';
  if (!memo || memo.version !== appVersion) {
    const memberId = row[0];
    memo = await database.transaction(async (tx) => {
      const [changeSet] = await reserveAndSplit(tx, self, memberId, [{ entity: 'device', id: self, op: 'upsert', fields: { appVersion } }], host.now());
      const made: Memo = { version: appVersion, changeSet: changeSet!, sent: false };
      await tx.run(sql`INSERT INTO settings (key, value) VALUES (${memoKey(bookId)}, ${JSON.stringify(made)}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
      return made;
    });
  }
  let epoch = await newestKeyEpoch(database, bookId);
  if (epoch === null || epoch < sharedEpoch) {
    if (!(await catchUpKeys(host, bookId, relayBookId))) return 'waiting';
    epoch = await newestKeyEpoch(database, bookId);
  }
  if (epoch === null) return 'waiting';
  try {
    await transport.append(relayBookId, await sealer.seal(bookId, epoch, memo.changeSet));
  } catch (error) {
    if (error instanceof SyncTransportError && error.status === 403) return 'nothing'; // taken out of the workspace: nothing to say
    if (!(error instanceof SyncTransportError && error.status === 409)) throw error;
    // Rotated past the newest key held here: the rotation's key, sealed for this device, then once more.
    if (!(await catchUpKeys(host, bookId, relayBookId))) return 'waiting';
    const newer = await newestKeyEpoch(database, bookId);
    if (newer === null || newer <= epoch) return 'waiting';
    await transport.append(relayBookId, await sealer.seal(bookId, newer, memo.changeSet));
  }
  await putSetting(database, memoKey(bookId), JSON.stringify({ ...memo, sent: true }));
  return 'said';
}

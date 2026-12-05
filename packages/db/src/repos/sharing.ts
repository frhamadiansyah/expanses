import { sql } from 'drizzle-orm';
import type { Database } from '../database';
import { sharingTablesExist } from '../sync/placeholder';
import { bookDeviceVersionsTx, holdsChangesBack } from '../sync/device-versions';

/*
 * What the sharing screens read (household sharing spec §11). Reads only, plus one bookkeeping write — when each
 * device of a shared book was last heard from — which lives in `settings`, never in a synced table.
 *
 * Every reader answers "nothing is shared" on a database one version behind, where migration 0056 has not run.
 */

export type SharedBookState = 'active' | 'needs_invite' | 'unshared';
export type MemberRole = 'owner' | 'member';

export interface SharedBookMember {
  memberId: string;
  name: string;
  role: MemberRole;
}

/** One shared book as the switcher and the status line need it. */
export interface SharedBookSummary {
  bookId: string;
  /** The book's id on the relay. */
  relayBookId: string;
  state: SharedBookState;
  /** This device's member. */
  memberId: string;
  members: SharedBookMember[];
  /** For an `unshared` book, the member who ended it here: whoever stopped sharing, or this device's own on a leave. */
  unsharedBy: string | null;
  /** For an `unshared` book, how: its owner stopped it, this member left, or this device was removed (final review, I2). */
  unsharedReason: 'stopped' | 'left' | 'removed' | null;
  /** A workspace's book, or a shared event's (shared events §3): the sharing screens list workspaces only. */
  kind: 'workspace' | 'event';
  /** When it was shared or joined here, ISO: what tells two copies of one name apart (sharing resilience, A8 review I-2). */
  sharedAt?: string | null;
}

export interface SharedDevice {
  deviceId: string;
  name: string;
  /** This device. */
  mine: boolean;
  /** When this device was last heard from — a sync of its own, or the newest change it wrote — in ms, or null. */
  seenAt: number | null;
  /** The version it is on, as every version gate of the workspace reads it (`bookDeviceVersionsTx`); null when never said. */
  version: string | null;
  /** Another device below the newest version gate: some changes wait until it updates (fix/standby-version). */
  waits: boolean;
}

export interface SharedMemberDetail extends SharedBookMember {
  /** This device's own member. */
  me: boolean;
  /** Its devices that are still in the book. */
  devices: SharedDevice[];
}

export interface SharingDetail {
  bookId: string;
  state: SharedBookState;
  memberId: string;
  /** This device's member is an owner. */
  owner: boolean;
  members: SharedMemberDetail[];
  /** Change-sets written here that the relay has not taken yet. */
  waiting: number;
}

const SEEN_KEY = (bookId: string) => `sync.seen.${bookId}`;

async function membersOf(database: Database, bookId: string): Promise<SharedBookMember[]> {
  const rows = await database.db.values<[string, string, string]>(
    sql`SELECT member_id, name, role FROM book_members WHERE book_id = ${bookId} ORDER BY joined_at, member_id`,
  );
  return rows.map(([memberId, name, role]) => ({ memberId, name, role: role as MemberRole }));
}

/**
 * Every book this device holds a `shared_books` row for, whatever its state, with its members. A net-worth group log
 * (joint-net-worth §4) is a `shared_books` row too, but no workspace: it is left out, and its workspace's sync syncs it.
 */
export async function listSharedBooks(database: Database): Promise<SharedBookSummary[]> {
  if (!(await sharingTablesExist(database.db))) return [];
  const groups = (await database.db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'nw_group_books'`)).length > 0;
  const rows = await database.db.values<[string, string, string, string, string | null, SharedBookSummary['unsharedReason'], string | null]>(
    groups
      ? sql`SELECT book_id, relay_book_id, state, member_id, unshared_by, unshared_reason, shared_at FROM shared_books
            WHERE book_id NOT IN (SELECT group_book_id FROM nw_group_books) ORDER BY shared_at, book_id`
      : sql`SELECT book_id, relay_book_id, state, member_id, unshared_by, unshared_reason, shared_at FROM shared_books ORDER BY shared_at, book_id`,
  );
  // A shared event's relay book has no `books` row either (shared events §3); it is listed, marked as an event's.
  const eventBooks = new Set((await database.db.values<[string]>(sql`SELECT book_id FROM event_books`).catch(() => [] as [string][])).map(([id]) => id));
  const out: SharedBookSummary[] = [];
  for (const [bookId, relayBookId, state, memberId, unsharedBy, unsharedReason, sharedAt] of rows) {
    out.push({
      bookId,
      relayBookId,
      state: state as SharedBookState,
      memberId,
      members: await membersOf(database, bookId),
      unsharedBy,
      unsharedReason,
      kind: eventBooks.has(bookId) ? 'event' : 'workspace',
      sharedAt,
    });
  }
  return out;
}

/** When each device of the book was last heard from, in ms. Kept in `settings`, which never syncs. */
export async function devicesSeen(database: Database, bookId: string): Promise<Record<string, number>> {
  const [row] = await database.db.values<[string]>(sql`SELECT value FROM settings WHERE key = ${SEEN_KEY(bookId)}`);
  if (!row) return {};
  try {
    const parsed = JSON.parse(row[0]) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

const RECEIVED_KEY = (bookId: string) => `sync.received.${bookId}`;

/** When THIS phone's own clock last saw news of each device, in ms: skew-proof, unlike the entry times in `devicesSeen`. */
async function devicesReceived(database: Database, bookId: string): Promise<Record<string, number>> {
  const [row] = await database.db.values<[string]>(sql`SELECT value FROM settings WHERE key = ${RECEIVED_KEY(bookId)}`);
  if (!row) return {};
  try {
    const parsed = JSON.parse(row[0]) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/**
 * Raises each device's last-heard time to what it is given; a time never goes backwards. A device whose time moved is
 * also stamped with `receivedAt`, this phone's own clock now, so a wrong clock on either side cannot make it look silent.
 */
export async function recordDevicesSeen(database: Database, bookId: string, seen: Record<string, number>, receivedAt: number = Date.now()): Promise<void> {
  if (Object.keys(seen).length === 0) return;
  const was = await devicesSeen(database, bookId);
  const received = await devicesReceived(database, bookId);
  let changed = false;
  for (const [deviceId, ms] of Object.entries(seen)) {
    if (!(ms <= (was[deviceId] ?? -Infinity))) {
      was[deviceId] = ms;
      received[deviceId] = receivedAt;
      changed = true;
    }
  }
  if (!changed) return;
  await database.db.run(
    sql`INSERT INTO settings (key, value) VALUES (${SEEN_KEY(bookId)}, ${JSON.stringify(was)}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  );
  await database.db.run(
    sql`INSERT INTO settings (key, value) VALUES (${RECEIVED_KEY(bookId)}, ${JSON.stringify(received)}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  );
}

/** A note on the Share page after this many days without a change from the other side (sharing resilience D-A10). */
export const SILENT_NOTE_DAYS = 7;
/** Keeping a copy as own is allowed once every owner has been silent this many days (D-A11). */
export const OWNERS_GONE_DAYS = 14;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export interface MemberSilence {
  memberId: string;
  name: string;
  role: 'owner' | 'member';
  /** The newest change heard from any of the member's devices, ISO; null when none was heard. */
  lastChangeAt: string | null;
  /** Whole days from `lastChangeAt` to now; null when none was heard. */
  silentDays: number | null;
}

interface ViewDeviceSeen {
  memberId: string;
  name: string;
  role: 'owner' | 'member';
  seenMs: number | null;
  /** The later of the entry time and this phone's receive time: either fresh signal counts. */
  liveMs: number | null;
}

/** Each device still in the view with its member, the member's role and when a change from it was last heard. */
async function viewDevicesSeen(database: Database, bookId: string): Promise<(ViewDeviceSeen & { deviceId: string })[]> {
  if (!(await sharingTablesExist(database.db))) return [];
  const seen = await devicesSeen(database, bookId);
  const received = await devicesReceived(database, bookId);
  const rows = await database.db.values<[string, string, string, string | null]>(sql`
    SELECT d.device_id, d.member_id, a.role, m.name FROM sync_authority_devices d
    JOIN sync_authority a ON a.book_id = d.book_id AND a.member_id = d.member_id
    LEFT JOIN book_members m ON m.book_id = d.book_id AND m.member_id = d.member_id
    WHERE d.book_id = ${bookId} AND d.removed_seq IS NULL AND a.deleted = 0 ORDER BY d.device_id`);
  return rows.map(([deviceId, memberId, role, name]) => ({
    deviceId,
    memberId,
    name: name ?? '',
    role: role === 'owner' ? 'owner' : 'member',
    seenMs: typeof seen[deviceId] === 'number' ? seen[deviceId]! : null,
    liveMs: [seen[deviceId], received[deviceId]].filter((v): v is number => typeof v === 'number').reduce<number | null>((a, v) => (a === null || v > a ? v : a), null),
  }));
}

/**
 * How long since each other member last changed anything (D-A10): the newest entry time heard from any of their
 * devices still in the view, which is a change, not a sync. Members of this device itself are left out.
 */
export async function memberSilence(database: Database, bookId: string, deviceId: string, now: number): Promise<MemberSilence[]> {
  const devices = await viewDevicesSeen(database, bookId);
  const mine = devices.find((device) => device.deviceId === deviceId)?.memberId;
  const out = new Map<string, MemberSilence & { newest: number | null }>();
  for (const device of devices) {
    if (device.memberId === mine) continue;
    const row = out.get(device.memberId) ?? { memberId: device.memberId, name: device.name, role: device.role, lastChangeAt: null, silentDays: null, newest: null };
    if (device.seenMs !== null && (row.newest === null || device.seenMs > row.newest)) row.newest = device.seenMs;
    out.set(device.memberId, row);
  }
  return [...out.values()].map(({ newest, ...row }) => ({
    ...row,
    lastChangeAt: newest === null ? null : new Date(newest).toISOString(),
    silentDays: newest === null ? null : Math.max(0, Math.floor((now - newest) / DAY_MS)),
  }));
}

/**
 * D-A11: every owner device in the view has been silent for `OWNERS_GONE_DAYS` and this phone synced within the last
 * hour, so the silence is the owners', not this phone's. An owner's own phone is never told so; an owner device never
 * heard from keeps it false. `since` is the newest change heard from the owners.
 */
export async function ownersGone(database: Database, bookId: string, deviceId: string, now: number): Promise<{ gone: boolean; since: string | null }> {
  const owners = (await viewDevicesSeen(database, bookId)).filter((device) => device.role === 'owner');
  // `since` is the owners' own newest change (what the copy names), not this phone's receive time.
  let newest: number | null = null;
  for (const owner of owners) if (owner.seenMs !== null && (newest === null || owner.seenMs > newest)) newest = owner.seenMs;
  const since = newest === null ? null : new Date(newest).toISOString();
  if (owners.length === 0 || owners.some((owner) => owner.deviceId === deviceId)) return { gone: false, since };
  if (owners.some((owner) => owner.liveMs === null || now - owner.liveMs < OWNERS_GONE_DAYS * DAY_MS)) return { gone: false, since };
  const [row] = await database.db.values<[string | null]>(sql`SELECT synced_at FROM shared_books WHERE book_id = ${bookId}`);
  const syncedAt = row?.[0] ? Date.parse(row[0]) : NaN;
  return { gone: Number.isFinite(syncedAt) && now - syncedAt <= HOUR_MS && now >= syncedAt, since };
}

/** Everything the workspace's sharing section shows (§11): its state, its members and their devices, what waits. */
export async function sharingDetail(database: Database, bookId: string, deviceId: string | null): Promise<SharingDetail | null> {
  if (!(await sharingTablesExist(database.db))) return null;
  const [row] = await database.db.values<[string, string]>(sql`SELECT state, member_id FROM shared_books WHERE book_id = ${bookId}`);
  if (!row) return null;
  const [state, memberId] = row;
  const seen = await devicesSeen(database, bookId);
  const deviceRows = await database.db.values<[string, string, string]>(
    sql`SELECT device_id, member_id, name FROM book_devices WHERE book_id = ${bookId} AND removed_at IS NULL ORDER BY added_at, device_id`,
  );
  const versions = new Map((await bookDeviceVersionsTx(database.db, bookId)).map((device) => [device.deviceId, device.version]));
  const members = (await membersOf(database, bookId)).map((member) => ({
    ...member,
    me: member.memberId === memberId,
    devices: deviceRows
      .filter(([, owner]) => owner === member.memberId)
      .map(([id, , name]) => {
        const version = versions.get(id) ?? null;
        return { deviceId: id, name, mine: id === deviceId, seenAt: seen[id] ?? null, version, waits: id !== deviceId && holdsChangesBack(version) };
      }),
  }));
  const [waiting] = await database.db.values<[number]>(sql`SELECT count(*) FROM sync_outbox WHERE book_id = ${bookId}`);
  return {
    bookId,
    state: state as SharedBookState,
    memberId,
    owner: members.some((member) => member.me && member.role === 'owner'),
    members,
    waiting: Number(waiting?.[0] ?? 0),
  };
}

/**
 * A book's sharing bookkeeping for a diagnostics screen: ids, counts and times only — never a name, an amount, a
 * description or a key. Every part is answered whether or not `shared_books` holds a row for the book, so a book whose
 * row went missing (a restored database) still shows what is left of it.
 */
export interface SharingDiagnostics {
  shared: {
    relayBookId: string;
    epoch: number;
    memberId: string;
    state: SharedBookState;
    sharedAt: string;
    syncedAt: string | null;
    unsharedBy: string | null;
    unsharedReason: string | null;
  } | null;
  /** Change-sets waiting in `sync_outbox`. */
  outbox: number;
  /** `sync_cursor.applied_seq`, or null with no cursor row. */
  cursor: number | null;
  members: { memberId: string; role: string }[];
  /** Each with the app version it last said on its own row (null when it never said one). */
  devices: { deviceId: string; memberId: string; removed: boolean; appVersion: string | null }[];
  /** The epochs whose sealed key this database holds (whether this device can open them is the engine's to say). */
  epochKeys: number[];
  /** Ops refused on apply, kept in `sync_skipped`: how many, and of which entities. */
  skipped: { count: number; entities: string[] };
}

/** Every `shared_books` row, a net-worth group log's and an event's too: for diagnostics, ids, states and times only. */
export async function sharedBookRows(database: Database): Promise<({ bookId: string } & NonNullable<SharingDiagnostics['shared']>)[]> {
  if (!(await sharingTablesExist(database.db))) return [];
  const rows = await database.db.values<[string, string, number, string, string, string, string | null, string | null, string | null]>(
    sql`SELECT book_id, relay_book_id, epoch, member_id, state, shared_at, synced_at, unshared_by, unshared_reason FROM shared_books ORDER BY shared_at, book_id`,
  );
  return rows.map(([bookId, relayBookId, epoch, memberId, state, sharedAt, syncedAt, unsharedBy, unsharedReason]) => ({
    bookId,
    relayBookId,
    epoch: Number(epoch),
    memberId,
    state: state as SharedBookState,
    sharedAt,
    syncedAt,
    unsharedBy,
    unsharedReason,
  }));
}

export async function sharingDiagnostics(database: Database, bookId: string): Promise<SharingDiagnostics> {
  const empty: SharingDiagnostics = { shared: null, outbox: 0, cursor: null, members: [], devices: [], epochKeys: [], skipped: { count: 0, entities: [] } };
  if (!(await sharingTablesExist(database.db))) return empty;
  const [row] = await database.db.values<[string, number, string, string, string, string | null, string | null, string | null]>(
    sql`SELECT relay_book_id, epoch, member_id, state, shared_at, synced_at, unshared_by, unshared_reason FROM shared_books WHERE book_id = ${bookId}`,
  );
  const [[outbox]] = (await database.db.values<[number]>(sql`SELECT count(*) FROM sync_outbox WHERE book_id = ${bookId}`)) as [[number]];
  const [cursor] = await database.db.values<[number]>(sql`SELECT applied_seq FROM sync_cursor WHERE book_id = ${bookId}`);
  const members = await database.db.values<[string, string]>(sql`SELECT member_id, role FROM book_members WHERE book_id = ${bookId} ORDER BY joined_at, member_id`);
  const devices = await database.db.values<[string, string, string | null, string | null]>(
    sql`SELECT device_id, member_id, removed_at, app_version FROM book_devices WHERE book_id = ${bookId} ORDER BY added_at, device_id`,
  );
  const epochs = await database.db.values<[number]>(sql`SELECT epoch FROM book_epoch_keys WHERE book_id = ${bookId} ORDER BY epoch`);
  const skipped = await database.db.values<[string, number]>(sql`SELECT entity, count(*) FROM sync_skipped WHERE book_id = ${bookId} GROUP BY entity ORDER BY entity`);
  return {
    shared: row
      ? {
          relayBookId: row[0],
          epoch: Number(row[1]),
          memberId: row[2],
          state: row[3] as SharedBookState,
          sharedAt: row[4],
          syncedAt: row[5],
          unsharedBy: row[6],
          unsharedReason: row[7],
        }
      : null,
    outbox: Number(outbox),
    cursor: cursor ? Number(cursor[0]) : null,
    members: members.map(([memberId, role]) => ({ memberId, role })),
    devices: devices.map(([deviceId, memberId, removedAt, appVersion]) => ({ deviceId, memberId, removed: removedAt !== null, appVersion })),
    epochKeys: epochs.map(([epoch]) => Number(epoch)),
    skipped: { count: skipped.reduce((sum, [, n]) => sum + Number(n), 0), entities: skipped.map(([entity]) => entity) },
  };
}

/**
 * How much of the book's outbox is left, counted in ops (rows and purchases) — what "Preparing N of M" counts while a
 * newly shared book's history goes up (§6.5 step 4).
 */
export async function outboxOps(database: Database, bookId: string): Promise<number> {
  if (!(await sharingTablesExist(database.db))) return 0;
  const [row] = await database.db.values<[number | null]>(
    sql`SELECT sum(json_array_length(entry_json, '$.ops')) FROM sync_outbox WHERE book_id = ${bookId}`,
  );
  return Number(row?.[0] ?? 0);
}

/** Who paid for a purchase in a shared book, and from what (§4.3): what a list row and a receipt say about it. */
export interface PurchasePayer {
  paidBy: string;
  /** "BCA ···· 1467", as the payer's own device named it. */
  paidLabel: string;
  /** The payer's name in the book; null when the member is not known here. */
  payerName: string | null;
  /** The payer is this device's own member. */
  mine: boolean;
  /** Joint net worth §5.3: whose shared item the money side is on (the payer's own included), or null. */
  paidFrom: { owner: string; itemId: string } | null;
}

/** The payer of each of these transactions that heads a purchase in a shared book; others are left out. */
export async function purchasePayers(database: Database, transactionIds: readonly string[]): Promise<Record<string, PurchasePayer>> {
  if (transactionIds.length === 0 || !(await sharingTablesExist(database.db))) return {};
  const out: Record<string, PurchasePayer> = {};
  // Bound parameters are capped per statement; a month's list stays well inside one chunk, a year's in a few.
  for (let i = 0; i < transactionIds.length; i += 400) {
    const chunk = transactionIds.slice(i, i + 400);
    const rows = await database.db.values<[string, string, string, string | null, string, string | null, string | null]>(sql`
      SELECT l.head_transaction_id, l.paid_by, l.paid_label, m.name, s.member_id, l.paid_from_owner, l.paid_from_item
      FROM sync_lineage l
      JOIN shared_books s ON s.book_id = l.book_id
      LEFT JOIN book_members m ON m.book_id = l.book_id AND m.member_id = l.paid_by
      WHERE l.head_transaction_id IN (${sql.join(
        chunk.map((id) => sql`${id}`),
        sql`, `,
      )})`);
    for (const [transactionId, paidBy, paidLabel, payerName, self, fromOwner, fromItem] of rows) {
      out[transactionId] = { paidBy, paidLabel, payerName, mine: paidBy === self, paidFrom: fromOwner && fromItem ? { owner: fromOwner, itemId: fromItem } : null };
    }
  }
  return out;
}

/**
 * The device checklist's lost share (sharing resilience plan, Task A8/A10), for a diagnostic build's Developer page
 * only: the book's `shared_books` row is deleted and nothing else, so the next open finds its share record `lost`.
 */
export async function forgetSharedBookRowForTest(database: Database, bookId: string): Promise<void> {
  await database.db.run(sql`DELETE FROM shared_books WHERE book_id = ${bookId}`);
}

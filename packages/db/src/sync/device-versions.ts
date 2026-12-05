import { sql } from 'drizzle-orm';
import type { Db } from '../database';
import { meetsVersion, NEWEST_GATE_VERSION } from './events/version';

/*
 * The version each device of a shared workspace is on, as every version gate of the workspace reads it (fix, 5 Dec 2026).
 *
 * A device says its version on its own `book_devices` row, corrected on each of its syncs (`syncOwnAppVersion`) — but a
 * linked device standing by in the workspace (Link my devices, Drop 5: the owner's Mac) never syncs it: its row keeps the
 * version it had the day it stood by, on every phone, for good (C1: only a device writes its own row). That device says
 * its version in the owner's own channel instead (`self_devices`, each device's own row). So on the owner's phones a
 * device of hers still linked reads at the newer of the two: both are versions it said itself, and a build never goes
 * back. One unlinked since reads at its row alone: her channel no longer speaks for it. Before
 * this, a Mac that stood by on an old build held every gate of the workspace for ever — the move of its budget funds to
 * their bills, bill funds, set-aside links — though it, her phone and her partner's were all on the new build.
 *
 * On the partner's phone her Mac reads at its row (her channel never reaches it): the standby device says its version in
 * the workspace's log itself once it updates (`standby-version.ts`, fix/standby-version), so the row moves on there too.
 */

export interface BookDeviceVersion {
  deviceId: string;
  name: string;
  /** Null for a device that never said one: behind every gate. */
  version: string | null;
}

/** The newer of two versions a device said; null only when it said neither. */
export function newerVersion(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return meetsVersion(a, b) ? a : b;
}

/** Every device still in a shared workspace (not removed), ordered by name then id, each at the version it is on. */
export async function bookDeviceVersionsTx(db: Db, bookId: string): Promise<BookDeviceVersion[]> {
  const rows = await db
    .values<[string, string, string | null, string | null]>(sql`
      SELECT d.device_id, d.name, d.app_version, (SELECT s.app_version FROM self_devices s WHERE s.device_id = d.device_id AND s.removed_at IS NULL)
      FROM book_devices d WHERE d.book_id = ${bookId} AND d.removed_at IS NULL ORDER BY d.name, d.device_id`)
    .catch(() =>
      // A database from before Link my devices (no self_devices): the rows alone.
      db
        .values<[string, string, string | null]>(sql`SELECT device_id, name, app_version FROM book_devices WHERE book_id = ${bookId} AND removed_at IS NULL ORDER BY name, device_id`)
        .then((plain) => plain.map(([id, name, version]) => [id, name, version, null] as [string, string, string | null, string | null]))
        .catch(() => [] as [string, string, string | null, string | null][]),
    );
  return rows.map(([deviceId, name, row, own]) => ({ deviceId, name, version: newerVersion(row, own) }));
}

/** The versions of every device in the workspace but `selfDeviceId`: what a hold of this phone's ops waits on. */
export async function otherDeviceVersionsTx(db: Db, bookId: string, selfDeviceId: string): Promise<(string | null)[]> {
  return (await bookDeviceVersionsTx(db, bookId)).filter((device) => device.deviceId !== selfDeviceId).map((device) => device.version);
}

/** Whether a device on `version` holds some changes of the workspace back until it updates: below the newest gate. */
export function holdsChangesBack(version: string | null): boolean {
  return !meetsVersion(version, NEWEST_GATE_VERSION);
}

import { bookDeviceVersionsTx } from './device-versions';
import { sql } from 'drizzle-orm';
import type { Db } from '../database';
import { localDeviceId } from './capture';
import { BUDGET_FUNDS_MIN_APP_VERSION, BUDGET_REPEAT_MIN_APP_VERSION, meetsVersion, WEEKLY_BILLS_MIN_APP_VERSION, WEEKLY_STOPS_MIN_APP_VERSION } from './events/version';

/**
 * The other phones in a shared workspace on a build before `version`, by name. Empty for a workspace that is not
 * shared, or before sharing. A phone that has never said its version counts as one of them.
 */
async function phonesBehind(db: Db, bookId: string, version: string): Promise<string[]> {
  const tables = await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'book_devices'`);
  if (tables.length === 0) return [];
  if ((await db.values(sql`SELECT 1 FROM shared_books WHERE book_id = ${bookId} AND state = 'active'`)).length === 0) return [];
  const self = await localDeviceId(db).catch(() => null);
  // A linked device of this owner standing by here reads at the version it says in her channel (`bookDeviceVersionsTx`).
  const rows = await bookDeviceVersionsTx(db, bookId);
  return rows.filter((device) => device.deviceId !== self && !meetsVersion(device.version, version)).map((device) => device.name || 'another phone');
}

/** `phonesBehind`, for a version gate kept elsewhere. */
export function phonesBehindOf(db: Db, bookId: string, version: string): Promise<string[]> {
  return phonesBehind(db, bookId, version);
}

/** The other phones that cannot read a bill that repeats every few weeks yet (see `WEEKLY_BILLS_MIN_APP_VERSION`). */
export function phonesBehindWeeklyBills(db: Db, bookId: string): Promise<string[]> {
  return phonesBehind(db, bookId, WEEKLY_BILLS_MIN_APP_VERSION);
}

/** The other phones that cannot read a budget by days or weeks yet (see `BUDGET_REPEAT_MIN_APP_VERSION`). */
export function phonesBehindBudgetRepeat(db: Db, bookId: string): Promise<string[]> {
  return phonesBehind(db, bookId, BUDGET_REPEAT_MIN_APP_VERSION);
}

/** The other phones that cannot read a bill by weeks skipped or paused yet (see `WEEKLY_STOPS_MIN_APP_VERSION`). */
export function phonesBehindWeeklyStops(db: Db, bookId: string): Promise<string[]> {
  return phonesBehind(db, bookId, WEEKLY_STOPS_MIN_APP_VERSION);
}

/** The other phones that cannot read a budget's sinking fund yet (see `BUDGET_FUNDS_MIN_APP_VERSION`). */
export function phonesBehindBudgetFunds(db: Db, bookId: string): Promise<string[]> {
  return phonesBehind(db, bookId, BUDGET_FUNDS_MIN_APP_VERSION);
}

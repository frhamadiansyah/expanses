import { isoDate } from '@expanses/core';
import { type Database, ownDevicesLinked, reserveGoalMonths, reserveGoalMonthsEverywhere, type ReserveRun, type ReserveScope, type WorkspaceContext } from '@expanses/db';

/*
 * When a goal's Monthly is reserved by itself (owner, 28 Nov 2026; code review of 22cb56de, items 2 and 4).
 *
 * - With the owner's devices linked, only after a pull (`SelfService.whenSynced`): the rows it reserves on then hold
 *   what the other devices did, so two of them never reserve on stale figures. Anything else that wants a run asks
 *   for a sync instead.
 * - With none linked: on open, on coming back to the app, and after a save that could change a month — a transfer
 *   into a Kept in account (its rate) or the Monthly itself — for the goals it touches only.
 */

/** A run for every workspace: the open, coming back, and after each pull. Never throws. */
export async function upkeepEverywhere(database: Database): Promise<ReserveRun | null> {
  return reserveGoalMonthsEverywhere(database, isoDate()).catch((error: unknown) => {
    console.warn('Goal months could not be reserved', error);
    return null;
  });
}

/** Whether the upkeep waits for a pull here: the owner's devices are linked. */
export function upkeepWaitsForPull(database: Database): Promise<boolean> {
  return ownDevicesLinked(database.db).catch(() => false);
}

/**
 * After a save that could change a month: linked, it asks for a pull (the run follows it); else it runs for `scope`
 * alone. Answers whether anything was reserved or moved here and now. Never throws.
 */
export async function upkeepAfterSave(
  o: { database: Database; ws: WorkspaceContext; syncNow?: (() => Promise<void>) | null },
  scope: ReserveScope,
): Promise<boolean> {
  if (await upkeepWaitsForPull(o.database)) {
    await o.syncNow?.().catch(() => undefined);
    return false;
  }
  const done = await reserveGoalMonths(o.database, o.ws, isoDate(), scope).catch((error: unknown) => {
    console.warn('Goal months could not be reserved', error);
    return null;
  });
  return !!done && done.reserved + done.switched > 0;
}

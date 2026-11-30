import { type CountsAs, defaultCountsAs } from '@expanses/core';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts } from '../schema';
import { categoryCounts } from '../schema-counts';
import { meetsVersion, REIMBURSEMENT_MIN_APP_VERSION } from '../sync/events/version';

// No import from './books': books.ts calls the gate below, and a class extended at load time must not sit in a cycle.

/** What a category's own row may hold: a Counts as, or 'none', an income's "counts as nothing" chosen over its default. */
export type StoredCountsAs = CountsAs | 'none';

const COUNTS_AS: readonly StoredCountsAs[] = ['cogs', 'opex', 'tax', 'pass_through', 'none'];

/**
 * The owner's other linked devices on a build before REIMBURSEMENT_MIN_APP_VERSION, by name. Empty with no devices
 * linked. A device that has never said its version counts as one of them.
 */
export async function devicesBehindReimbursement(db: Db): Promise<string[]> {
  const tables = await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'self_group'`);
  if (tables.length === 0) return [];
  const [group] = await db.values<[string, string]>(sql`SELECT device_id, state FROM self_group WHERE id = 1`);
  if (!group || group[1] !== 'active') return [];
  const rows = await db.values<[string, string, string | null]>(sql`
    SELECT device_id, name, app_version FROM self_devices WHERE removed_at IS NULL ORDER BY name, device_id`);
  return rows.filter(([id, , version]) => id !== group[0] && !meetsVersion(version, REIMBURSEMENT_MIN_APP_VERSION)).map(([, name]) => name || 'another device');
}

/** Refused: another of the owner's devices is on a build that knows neither Work workspaces nor Counts as. */
export class ReimbursementDevicesBehindError extends Error {
  readonly code = 'REIMBURSEMENT_DEVICES_BEHIND';
  constructor(readonly devices: string[]) {
    super(`Update cicis on ${devices.join(' and ')} first: an older version cannot read Work workspaces or Counts as.`);
    this.name = 'ReimbursementDevicesBehindError';
  }
}

/** Throws ReimbursementDevicesBehindError while any linked device of the owner is behind. */
export async function assertReimbursementDevicesTx(db: Db): Promise<void> {
  const behind = await devicesBehindReimbursement(db);
  if (behind.length > 0) throw new ReimbursementDevicesBehindError(behind);
}

/**
 * What each category counts as in its workspace's profit: its own saved choice, else its parent's, else its default by
 * key (`defaultCountsAs`), else its parent's default; failing all of those, an expense in a Business workspace counts
 * as running costs ('opex') and anything else as nothing (null): income, a Personal or Work category. A saved 'none'
 * (an income's own, or its parent's) is nothing (null) too, its default never asked. An id that is not a category of
 * this workspace is null.
 */
export async function countsAsOf(database: Database, ws: WorkspaceContext, categoryIds: string[]): Promise<Map<string, CountsAs | null>> {
  const result = new Map<string, CountsAs | null>(categoryIds.map((id) => [id, null]));
  const ids = [...new Set(categoryIds)];
  if (ids.length === 0) return result;
  const rows = await database.db.values<[string, string | null, string | null, string, string | null]>(sql`
    SELECT a.id, a.parent_id, a.system_key, a.kind, bk.kind FROM accounts a
      LEFT JOIN book_categories bc ON bc.category_account_id = a.id
      LEFT JOIN books bk ON bk.id = bc.book_id
     WHERE a.workspace_id = ${ws.workspaceId} AND a.subtype = 'category' AND a.id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`);
  const parentIds = [...new Set(rows.flatMap(([, parent]) => (parent ? [parent] : [])))];
  const parentKeys = new Map<string, string | null>();
  if (parentIds.length > 0) {
    const parents = await database.db
      .select({ id: accounts.id, key: accounts.systemKey })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ws.workspaceId), inArray(accounts.id, parentIds)));
    for (const parent of parents) parentKeys.set(parent.id, parent.key);
  }
  const lookup = [...new Set([...ids, ...parentIds])];
  const saved = new Map(
    (await database.db.select().from(categoryCounts).where(inArray(categoryCounts.categoryAccountId, lookup))).map((row) => [row.categoryAccountId, row.countsAs as StoredCountsAs]),
  );
  for (const [id, parent, key, kind, bookKind] of rows) {
    const chosen = saved.get(id) ?? (parent ? saved.get(parent) : undefined);
    if (chosen === 'none') {
      result.set(id, null);
      continue;
    }
    const found =
      chosen ??
      defaultCountsAs(key) ??
      (parent ? defaultCountsAs(parentKeys.get(parent) ?? null) : null) ??
      (kind === 'expense' && bookKind === 'business' ? 'opex' : null);
    result.set(id, found);
  }
  return result;
}

/**
 * Saves what one category counts as, replacing any earlier choice. 'none' is for an income only: it counts as nothing
 * even where its default is Pass-through (Client payments), which clearing would bring back. Refused while a linked
 * device of the owner is on an older build (REIMBURSEMENT_MIN_APP_VERSION), with a choice this app does not know, 'none'
 * on an expense, or with a category not here. The row reaches the owner's other devices (Link my devices); household
 * sharing does not carry it.
 */
export async function saveCountsAs(database: Database, ws: WorkspaceContext, input: { categoryId: string; countsAs: StoredCountsAs }): Promise<void> {
  if (!COUNTS_AS.includes(input.countsAs)) throw new Error(`${String(input.countsAs)} is not a Counts as this app knows`);
  await database.transaction(async (tx) => {
    await assertReimbursementDevicesTx(tx);
    const [category] = await tx
      .select({ id: accounts.id, kind: accounts.kind })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ws.workspaceId), eq(accounts.id, input.categoryId), eq(accounts.subtype, 'category')));
    if (!category) throw new Error('That category is not here');
    if (input.countsAs === 'none' && category.kind !== 'income') throw new Error('Only an income can count as nothing');
    const updatedAt = new Date().toISOString();
    await tx
      .insert(categoryCounts)
      .values({ categoryAccountId: category.id, countsAs: input.countsAs, updatedAt })
      .onConflictDoUpdate({ target: categoryCounts.categoryAccountId, set: { countsAs: input.countsAs, updatedAt } });
  });
}

/**
 * Takes away one category's own Counts as, so it follows its parent's, then its default by key, again. Refused like
 * `saveCountsAs` while a linked device of the owner is behind. A category with no choice of its own is left as it is.
 */
export async function clearCountsAs(database: Database, ws: WorkspaceContext, categoryId: string): Promise<void> {
  await database.transaction(async (tx) => {
    await assertReimbursementDevicesTx(tx);
    const [category] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ws.workspaceId), eq(accounts.id, categoryId), eq(accounts.subtype, 'category')));
    if (!category) throw new Error('That category is not here');
    await tx.delete(categoryCounts).where(eq(categoryCounts.categoryAccountId, category.id));
  });
}

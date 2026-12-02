import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { markAccountDirtyTx } from '../sync/capture';
import { meetsVersion, PUT_AWAY_MIN_APP_VERSION } from '../sync/events/version';
import { putAwayTablesExist } from '../sync/put-away';

/*
 * A Business workspace in net worth (0145, owner 2 Dec 2026). An account, asset or debt added while a Business workspace
 * is open belongs to that Business (`book_accounts`); one with no row is the owner's, as every account was before.
 *
 * The Business workspace's "Net worth" switch, on by default: on, its accounts, assets and debts are part of the owner's
 * net worth, shown apart in a Business group; off ("a separate company"), they stay inside that Business workspace —
 * left out of net worth, Assets, Liabilities and the joint household net worth everywhere else, and read only while that
 * Business workspace is open.
 */

/** Which accounts net worth leaves out here, and which it shows in a Business group, with the Business's name. */
export interface NetWorthScope {
  leftOut: ReadonlySet<string>;
  business: ReadonlyMap<string, { bookId: string; name: string }>;
}

const NONE: NetWorthScope = { leftOut: new Set(), business: new Map() };

/**
 * Net worth's reading of the Business workspaces, for the workspace open (`ws.bookId`): a Business whose switch is off is
 * left out everywhere but in itself. A pocket goes with its account.
 */
export async function netWorthScopeOf(db: Db, ws: WorkspaceContext): Promise<NetWorthScope> {
  if (!(await putAwayTablesExist(db))) return NONE;
  const rows = await db.values<[string, string, string, number]>(sql`
    SELECT ba.account_id, b.id, b.name, b.in_net_worth FROM book_accounts ba JOIN books b ON b.id = ba.book_id
    WHERE ba.workspace_id = ${ws.workspaceId} AND b.kind = 'business'`);
  if (rows.length === 0) return NONE;
  const leftOut = new Set<string>();
  const business = new Map<string, { bookId: string; name: string }>();
  const owners = new Map<string, { bookId: string; name: string; on: boolean }>();
  for (const [accountId, bookId, name, on] of rows) owners.set(accountId, { bookId, name, on: Number(on) === 1 });
  const pockets = await db.values<[string, string]>(sql`SELECT id, parent_id FROM accounts WHERE workspace_id = ${ws.workspaceId} AND parent_id IS NOT NULL`);
  for (const [id, parentId] of pockets) {
    const parent = owners.get(parentId);
    if (parent && !owners.has(id)) owners.set(id, parent);
  }
  for (const [accountId, owner] of owners) {
    if (!owner.on && owner.bookId !== ws.bookId) leftOut.add(accountId);
    else business.set(accountId, { bookId: owner.bookId, name: owner.name });
  }
  return { leftOut, business };
}

/**
 * Whether one account is kept out of net worth everywhere but its own Business workspace: what the joint household net
 * worth asks before it sends an item (summaries.ts `isItem`).
 */
export async function leftOutOfNetWorthTx(tx: Db, accountId: string): Promise<boolean> {
  if (!(await putAwayTablesExist(tx))) return false;
  const rows = await tx.values<[number]>(sql`
    SELECT 1 FROM book_accounts ba JOIN books b ON b.id = ba.book_id
    WHERE b.kind = 'business' AND b.in_net_worth = 0
      AND ba.account_id IN (${accountId}, (SELECT parent_id FROM accounts WHERE id = ${accountId}))
    LIMIT 1`);
  return rows.length > 0;
}

/**
 * A new account, asset or debt belongs to the Business workspace open when it was added. Nothing in any other workspace,
 * and nothing for a pocket: it goes with its account.
 */
export async function belongToOpenBusinessTx(tx: Db, ws: WorkspaceContext, accountId: string, parentId: string | null): Promise<void> {
  if (!ws.bookId || parentId || !(await putAwayTablesExist(tx))) return;
  const [book] = await tx.values<[string]>(sql`SELECT kind FROM books WHERE id = ${ws.bookId} AND workspace_id = ${ws.workspaceId}`);
  if (book?.[0] !== 'business') return;
  await tx.run(sql`INSERT INTO book_accounts (account_id, workspace_id, book_id) VALUES (${accountId}, ${ws.workspaceId}, ${ws.bookId}) ON CONFLICT (account_id) DO NOTHING`);
}

/** Whether a Business workspace counts in net worth (its switch); true for any other workspace and before 0145. */
export async function bookInNetWorth(database: Database, bookId: string): Promise<boolean> {
  if (!(await putAwayTablesExist(database.db))) return true;
  const [row] = await database.db.values<[number]>(sql`SELECT in_net_worth FROM books WHERE id = ${bookId}`);
  return row ? Number(row[0]) === 1 : true;
}

/** The owner's other linked devices on a build before PUT_AWAY_MIN_APP_VERSION, by name. Empty with none linked. */
export async function devicesBehindPutAway(db: Db): Promise<string[]> {
  const tables = await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'self_group'`);
  if (tables.length === 0) return [];
  const [group] = await db.values<[string, string]>(sql`SELECT device_id, state FROM self_group WHERE id = 1`);
  if (!group || group[1] !== 'active') return [];
  const rows = await db.values<[string, string, string | null]>(sql`
    SELECT device_id, name, app_version FROM self_devices WHERE removed_at IS NULL ORDER BY name, device_id`);
  return rows.filter(([id, , version]) => id !== group[0] && !meetsVersion(version, PUT_AWAY_MIN_APP_VERSION)).map(([, name]) => name || 'another device');
}

/** Refused: another of the owner's devices is on a build that would go on counting the Business in net worth. */
export class PutAwayDevicesBehindError extends Error {
  readonly code = 'PUT_AWAY_DEVICES_BEHIND';
  constructor(readonly devices: string[]) {
    super(`Update cicis on ${devices.join(' and ')} first: an older version would still count this workspace in net worth.`);
    this.name = 'PutAwayDevicesBehindError';
  }
}

/**
 * Turns a Business workspace's Net worth switch on or off. Off waits for every linked device of the owner to be on
 * PUT_AWAY_MIN_APP_VERSION (refused with PUT_AWAY_DEVICES_BEHIND, naming them); on is never refused. Its accounts'
 * joint household summaries are worked out again, so a partner's phone drops them (off) or gets them back (on).
 */
export async function setBookInNetWorth(database: Database, ws: WorkspaceContext, bookId: string, on: boolean): Promise<void> {
  await database.transaction(async (tx) => {
    if (!(await putAwayTablesExist(tx))) throw new Error('This database cannot keep that yet');
    const [book] = await tx.values<[string, number]>(sql`SELECT kind, in_net_worth FROM books WHERE id = ${bookId} AND workspace_id = ${ws.workspaceId}`);
    if (!book) throw new Error('That workspace is not here');
    if (book[0] !== 'business') throw new Error('Only a Business workspace can be left out of net worth');
    if (!on) {
      const behind = await devicesBehindPutAway(tx);
      if (behind.length > 0) throw new PutAwayDevicesBehindError(behind);
    }
    if ((Number(book[1]) === 1) === on) return;
    await tx.run(sql`UPDATE books SET in_net_worth = ${on ? 1 : 0} WHERE id = ${bookId}`);
    const accounts = await tx.values<[string]>(sql`
      SELECT account_id FROM book_accounts WHERE book_id = ${bookId}
      UNION SELECT a.id FROM accounts a JOIN book_accounts ba ON ba.account_id = a.parent_id WHERE ba.book_id = ${bookId}`);
    for (const [accountId] of accounts) markAccountDirtyTx(tx, accountId);
  });
}

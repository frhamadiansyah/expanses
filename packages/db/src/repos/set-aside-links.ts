import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';

/*
 * A bill's set-aside month confirmed (owner, 5 Dec 2026, H5 and option c; migration 0151): a transfer into the fund's
 * account linked to the month, or the month marked "Already in the account". A confirmation only — no money moves and the
 * fund's saved total stays its plan (core `sinkingProgress`); "Reserved this month" in Spending is what is linked.
 */

/** The link of "Already in the account": no transfer, the money was there. */
export const HELD_LINK = 'held';

/** One link of a set-aside month. */
export interface SetAsideLink {
  billId: string;
  /** YYYY-MM: the workspace month it confirms. */
  month: string;
  /** The transfer's transaction id, or null for "Already in the account". */
  transactionId: string | null;
  amountMinor: number;
  createdAt: string;
}

const seen = new WeakSet<object>();

/** Whether this database has 0151's table: one stopped before it links nothing. */
export async function setAsideLinksExist(db: Db): Promise<boolean> {
  if (seen.has(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'set_aside_links'`);
  if (rows.length === 0) return false;
  seen.add(db);
  return true;
}

type Row = [string, string, string, number, string];

const toLink = ([billId, month, link, amountMinor, createdAt]: Row): SetAsideLink => ({
  billId,
  month,
  transactionId: link === HELD_LINK ? null : link,
  amountMinor: Number(amountMinor),
  createdAt,
});

/** Every link of the open workspace, newest month first. */
export async function listSetAsideLinks(database: Database, ws: WorkspaceContext): Promise<SetAsideLink[]> {
  if (!(await setAsideLinksExist(database.db))) return [];
  const rows = await database.db.values<Row>(
    sql`SELECT template_id, bill_month, link, amount_minor, created_at FROM set_aside_links WHERE workspace_id = ${ws.workspaceId} ORDER BY bill_month DESC, created_at`,
  );
  return rows.map(toLink);
}

/** What is linked to each bill's set-aside in `month`, by bill id. */
export async function reservedByBillMonth(database: Database, ws: WorkspaceContext, month: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const link of await listSetAsideLinks(database, ws)) {
    if (link.month !== month) continue;
    out.set(link.billId, (out.get(link.billId) ?? 0) + link.amountMinor);
  }
  return out;
}

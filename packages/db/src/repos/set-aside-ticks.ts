import type { SinkingTicks } from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Db } from '../database';
import { withCapture, withCaptureSuspended } from '../sync/capture';

/*
 * What each bill's fund really put by, month by month (owner, 5 Dec 2026, B + b1), read from `set_aside_links` (0151):
 *
 * - links: a transfer's part ('<opaque id>' with its transaction id kept here) or "Already in the account" ('held');
 * - 'from': the first month that needs a tick, one row per stamp (`stampSetAsideTicks`); the latest stamp wins (review
 *   ruling 6), so two devices (or two phones) that stamped on different days agree once their rows have met, and no figure
 *   drops on the day a later stamp arrives;
 * - 'untick': a month before `from` taken back ("Not reserved").
 *
 * A link to a transfer this phone holds and has deleted counts for nothing. Kept apart from set-aside-links.ts so the
 * fund readers (sinking-funds.ts) can read it without the link pages' imports.
 */

/** The link of "Already in the account". */
export const HELD_LINK = 'held';
/** The link of the first month that needs a tick (b1). */
export const FROM_LINK = 'from';
/** The link of a month before the update taken back. */
export const UNTICK_LINK = 'untick';

const seen = new WeakSet<object>();

/** Whether this database has 0151's table. */
export async function setAsideLinksExist(db: Db): Promise<boolean> {
  if (seen.has(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'set_aside_links'`);
  if (rows.length === 0) return false;
  seen.add(db);
  return true;
}

/** Whether a transfer's edit chain, from its first row, still has a posted row; true for one this phone does not hold. */
export async function transferStands(db: Db, transactionId: string): Promise<boolean> {
  const here = await db.values(sql`SELECT 1 FROM transactions WHERE id = ${transactionId}`);
  if (here.length === 0) return true;
  const live = await db.values(sql`
    WITH RECURSIVE chain(id) AS (
      SELECT id FROM transactions WHERE id = ${transactionId}
      UNION ALL
      SELECT t.id FROM transactions t JOIN chain c ON t.replaces_transaction_id = c.id
    )
    SELECT 1 FROM transactions t JOIN chain c ON c.id = t.id WHERE t.status = 'posted' LIMIT 1`);
  return live.length > 0;
}

/** Each bill's ticks, by bill id. A bill with no row at all has none (every month counts by itself, as before). */
export async function setAsideTicksOf(db: Db, ws: WorkspaceContext): Promise<Map<string, SinkingTicks>> {
  const out = new Map<string, { from: string | null; linked: Map<string, number>; takenBack: Set<string> }>();
  if (!(await setAsideLinksExist(db))) return new Map();
  const rows = await db.values<[string, string, string, string | null, number]>(
    sql`SELECT template_id, bill_month, link, transaction_id, amount_minor FROM set_aside_links WHERE workspace_id = ${ws.workspaceId}`,
  );
  for (const [billId, month, link, transactionId, amountMinor] of rows) {
    const held = out.get(billId) ?? { from: null, linked: new Map<string, number>(), takenBack: new Set<string>() };
    out.set(billId, held);
    if (link === FROM_LINK) {
      // The latest stamp wins (review ruling 6): months begun before the last phone or device updated count by themselves,
      // so no figure drops the day a stamp arrives; MAX meets the same answer on every device as MIN would.
      if (held.from === null || month > held.from) held.from = month;
      continue;
    }
    if (link === UNTICK_LINK) {
      held.takenBack.add(month);
      continue;
    }
    if (transactionId && !(await transferStands(db, transactionId))) continue;
    held.linked.set(month, (held.linked.get(month) ?? 0) + Number(amountMinor));
  }
  return out;
}

/** Writes one of a fund's month marks ('from', 'untick') inside an open transaction, captured like a link. */
export async function writeTickMarkTx(tx: Db, ws: WorkspaceContext, input: { billId: string; month: string; link: typeof FROM_LINK | typeof UNTICK_LINK }): Promise<void> {
  if (!(await setAsideLinksExist(tx))) return;
  await withCapture(tx, { entity: 'set_aside_link', id: `${input.billId}|${input.month}|${input.link}` }, async () => {
    await tx.run(sql`
      INSERT INTO set_aside_links (template_id, bill_month, link, transaction_id, workspace_id, amount_minor, created_at)
      VALUES (${input.billId}, ${input.month}, ${input.link}, NULL, ${ws.workspaceId}, 0, ${new Date().toISOString()})
      ON CONFLICT (template_id, bill_month, link) DO NOTHING`);
  });
}

/** Whether a bill's fund has its first month that needs a tick stamped (b1). */
export async function tickFromOf(db: Db, ws: WorkspaceContext, billId: string): Promise<string | null> {
  if (!(await setAsideLinksExist(db))) return null;
  const [row] = await db.values<[string | null]>(sql`SELECT MAX(bill_month) FROM set_aside_links WHERE workspace_id = ${ws.workspaceId} AND template_id = ${billId} AND link = ${FROM_LINK}`);
  return row?.[0] ?? null;
}


/** The first row of a transaction's edit chain. */
async function chainRootTx(db: Db, transactionId: string): Promise<string> {
  const rows = await db.values<[string]>(sql`
    WITH RECURSIVE chain(id, prev, depth) AS (
      SELECT id, replaces_transaction_id, 0 FROM transactions WHERE id = ${transactionId}
      UNION ALL
      SELECT t.id, t.replaces_transaction_id, c.depth + 1 FROM transactions t JOIN chain c ON t.id = c.prev
    )
    SELECT id FROM chain ORDER BY depth DESC LIMIT 1`);
  return rows[0]?.[0] ?? transactionId;
}

/**
 * A transfer deleted (its last posted row voided) takes its set-aside links with it (review fix 3): each is removed as a
 * captured set_aside_link delete, so the partner's phone — which never holds the transfer — stops counting it too. An
 * edit keeps them (its chain still has a posted row). Never refuses: nothing here can stop a delete.
 */
export async function dropLinksOfDeletedTransferTx(tx: Db, ws: WorkspaceContext, transactionId: string): Promise<void> {
  if (!(await setAsideLinksExist(tx))) return;
  const root = await chainRootTx(tx, transactionId);
  if (await transferStands(tx, root)) return;
  const rows = await tx.values<[string, string, string]>(sql`
    SELECT template_id, bill_month, link FROM set_aside_links WHERE transaction_id = ${root} AND workspace_id = ${ws.workspaceId}`);
  const frozen = await billsOfReadOnlyBooksTx(tx);
  for (const [billId, month, link] of rows) {
    const drop = () => tx.run(sql`DELETE FROM set_aside_links WHERE template_id = ${billId} AND bill_month = ${month} AND link = ${link} AND workspace_id = ${ws.workspaceId}`);
    // A bill of a workspace no longer shared here (left, kept read-only, §8.6): taken here alone — that copy sends
    // nothing, and capture would refuse the change and roll the whole delete back (re-review).
    if (frozen.has(billId)) await withCaptureSuspended(tx, drop);
    else await withCapture(tx, { entity: 'set_aside_link', id: `${billId}|${month}|${link}` }, drop);
  }
}

/** The bills of workspaces no longer shared here (`shared_books.state = 'unshared'`): read-only copies. */
async function billsOfReadOnlyBooksTx(tx: Db): Promise<Set<string>> {
  const has = await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shared_books'`);
  if (has.length === 0) return new Set();
  const rows = await tx.values<[string]>(sql`
    SELECT x.id FROM expense_templates x
    JOIN book_categories bc ON bc.category_account_id = x.category_account_id
    JOIN shared_books s ON s.book_id = bc.book_id AND s.state = 'unshared'`);
  return new Set(rows.map(([id]) => id));
}

/** The keys (`bill|month|link`) of links to a transfer this phone holds and has deleted: never sent again. */
export async function deadLinkKeysTx(db: Db): Promise<Set<string>> {
  if (!(await setAsideLinksExist(db))) return new Set();
  const rows = await db.values<[string, string, string, string]>(sql`SELECT template_id, bill_month, link, transaction_id FROM set_aside_links WHERE transaction_id IS NOT NULL`);
  const out = new Set<string>();
  for (const [billId, month, link, transactionId] of rows) if (!(await transferStands(db, transactionId))) out.add(`${billId}|${month}|${link}`);
  return out;
}

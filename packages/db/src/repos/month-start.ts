import { monthStartOf, type MonthStartDay } from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';

/*
 * month_start_day (0118) is read and written by name, never through the books table: a database stopped before 0118
 * has no such column, and every select and insert the schema writes would name it. There, and for any value this
 * build does not offer, a workspace's months are calendar months — what they were before the setting.
 */
const monthStartColumn = new WeakMap<Db, boolean>();

export async function monthStartColumnExists(db: Db): Promise<boolean> {
  if (monthStartColumn.get(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('books') WHERE name = 'month_start_day'`);
  if (rows.length > 0) monthStartColumn.set(db, true);
  return rows.length > 0;
}

/** Each of the owner's workspaces' start days, by book id; empty before 0118. */
export async function monthStartsOf(db: Db, workspaceId: string): Promise<Map<string, MonthStartDay>> {
  if (!(await monthStartColumnExists(db))) return new Map();
  const rows = await db.values<[string, unknown]>(sql`SELECT id, month_start_day FROM books WHERE workspace_id = ${workspaceId}`);
  return new Map(rows.map(([id, day]) => [id, monthStartOf(Number(day))]));
}

/**
 * The day the open workspace's months start on: 1 when none is open (an owner-wide read), before books or 0118, or for
 * any value this build does not offer.
 */
export async function monthStartFor(database: Database, ws: WorkspaceContext): Promise<MonthStartDay> {
  if (!ws.bookId || !(await monthStartColumnExists(database.db))) return 1;
  const [row] = await database.db.values<[unknown]>(sql`SELECT month_start_day FROM books WHERE id = ${ws.bookId} AND workspace_id = ${ws.workspaceId}`);
  return row ? monthStartOf(Number(row[0])) : 1;
}

/**
 * The start day a bill's months are named by (`billMonthName`, owner 7 Dec 2026): its own workspace's — the one its
 * category is filed in — else the open workspace's; 1 before books or 0118. Names only: no stored month depends on it.
 */
export async function billMonthStartOf(db: Db, ws: WorkspaceContext, categoryAccountId: string): Promise<MonthStartDay> {
  return (await billMonthStartsOf(db, ws, [categoryAccountId])).get(categoryAccountId) ?? 1;
}

/** `billMonthStartOf` for several bills' categories at once (a list of transactions), every one given asked. */
export async function billMonthStartsOf(db: Db, ws: WorkspaceContext, categoryAccountIds: readonly string[]): Promise<Map<string, MonthStartDay>> {
  const ids = [...new Set(categoryAccountIds)];
  if (ids.length === 0) return new Map();
  if (!(await monthStartColumnExists(db))) return new Map(ids.map((id) => [id, 1]));
  const own = new Map<string, MonthStartDay>();
  for (let at = 0; at < ids.length; at += 500) {
    const part = ids.slice(at, at + 500);
    const rows = await db.values<[string, unknown]>(sql`
      SELECT bc.category_account_id, b.month_start_day FROM book_categories bc JOIN books b ON b.id = bc.book_id
      WHERE bc.workspace_id = ${ws.workspaceId} AND bc.category_account_id IN (${sql.join(part.map((id) => sql`${id}`), sql`, `)})`);
    for (const [id, day] of rows) own.set(id, monthStartOf(Number(day)));
  }
  let open: MonthStartDay = 1;
  if (ids.some((id) => !own.has(id)) && ws.bookId) {
    const [row] = await db.values<[unknown]>(sql`SELECT month_start_day FROM books WHERE id = ${ws.bookId} AND workspace_id = ${ws.workspaceId}`);
    if (row) open = monthStartOf(Number(row[0]));
  }
  return new Map(ids.map((id) => [id, own.get(id) ?? open]));
}

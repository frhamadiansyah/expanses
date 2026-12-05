import type { EverySide } from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Db } from '../database';

/*
 * P4 (owner, 5 Dec 2026; migration 0151): which group of the Every list an amount or a bill every few months was picked
 * from. Only 'monthly' ("every N months", the Monthly budget's) is stored; null is "N times a year" and everything set
 * before, the Yearly budget's. Read and written in SQL beside the drizzle tables, so a database stopped before 0151
 * reads every one as null — today's rule.
 */

const seen = new WeakSet<object>();

/** Whether this database has 0151's side columns. */
export async function everySideExists(db: Db): Promise<boolean> {
  if (seen.has(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('budget_amounts') WHERE name = 'side'`);
  if (rows.length === 0) return false;
  seen.add(db);
  return true;
}

const sideOf = (value: string | null): EverySide | null => (value === 'monthly' ? 'monthly' : null);

/** Each budget amount picked as "every N months", by amount id. */
export async function amountSidesOf(db: Db, ws: WorkspaceContext): Promise<Map<string, EverySide>> {
  if (!(await everySideExists(db))) return new Map();
  const rows = await db.values<[string, string | null]>(sql`SELECT id, side FROM budget_amounts WHERE workspace_id = ${ws.workspaceId} AND side IS NOT NULL`);
  return new Map(rows.flatMap(([id, side]) => (sideOf(side) ? [[id, sideOf(side)!] as const] : [])));
}

/** Each bill picked as "every N months", by bill id. */
export async function billSidesOf(db: Db, ws: WorkspaceContext): Promise<Map<string, EverySide>> {
  if (!(await everySideExists(db))) return new Map();
  const rows = await db.values<[string, string | null]>(sql`SELECT id, repeat_side FROM expense_templates WHERE workspace_id = ${ws.workspaceId} AND repeat_side IS NOT NULL`);
  return new Map(rows.flatMap(([id, side]) => (sideOf(side) ? [[id, sideOf(side)!] as const] : [])));
}

/** Writes an amount's side; nothing on a database before 0151. */
export async function writeAmountSideTx(db: Db, amountId: string, side: EverySide | null): Promise<void> {
  if (!(await everySideExists(db))) return;
  await db.run(sql`UPDATE budget_amounts SET side = ${side} WHERE id = ${amountId}`);
}

/** Writes a bill's side; nothing on a database before 0151. */
export async function writeBillSideTx(db: Db, ws: WorkspaceContext, billId: string, side: EverySide | null): Promise<void> {
  if (!(await everySideExists(db))) return;
  await db.run(sql`UPDATE expense_templates SET repeat_side = ${side} WHERE id = ${billId} AND workspace_id = ${ws.workspaceId}`);
}

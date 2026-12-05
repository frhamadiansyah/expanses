import { sql } from 'drizzle-orm';
import { type Database, saveExpenseTemplate as save, type WorkspaceContext } from '../src/index';

/*
 * A bill saved as before 0.5.22 (owner, 5 Dec 2026, B + b1): its fund's months count by themselves, as every fund's did
 * before the update — the path a fund set before the update takes until its first month that needs a tick. The tests of
 * other things than ticking (a fund's sums, its sync, the pot) save their bills this way, so their figures stay what
 * they test; spending-bills, set-aside-links and sinking-ticks test the ticks themselves.
 */
export async function saveExpenseTemplate(database: Database, ws: WorkspaceContext, input: Parameters<typeof save>[2]): Promise<string> {
  const id = await save(database, ws, input);
  const has = await database.db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'set_aside_links'`);
  if (has.length > 0) await database.db.run(sql`DELETE FROM set_aside_links WHERE template_id = ${id} AND link = 'from'`);
  return id;
}

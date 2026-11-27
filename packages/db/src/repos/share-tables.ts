import { sql } from 'drizzle-orm';
import type { Db } from '../database';

/**
 * Whether migration 0070 has run here. Every read and write of budget_shares asks first, so a database stopped at an
 * older version behaves as before: every budget an amount. A yes is remembered per handle; a no is not, since
 * migrate() may still run on the same handle.
 */
const known = new WeakMap<Db, boolean>();

export async function budgetSharesExist(db: Db): Promise<boolean> {
  if (known.get(db)) return true;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'budget_shares'`);
  const exists = rows.length > 0;
  if (exists) known.set(db, true);
  return exists;
}

const amounts = new WeakMap<Db, boolean>();

/**
 * Whether migration 0138 has run here: budget_amounts. Without it every budget is the one amount the columns before
 * hold, read and written as they always were. A yes is remembered per handle, as above.
 */
export async function budgetAmountsExist(db: Db): Promise<boolean> {
  if (amounts.get(db)) return true;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'budget_amounts'`);
  const exists = rows.length > 0;
  if (exists) amounts.set(db, true);
  return exists;
}

const funds = new WeakMap<Db, boolean>();

/**
 * Whether migration 0140 has run here: a budget amount's sinking fund (budget_amounts.fund_account_id and
 * fund_started_month). Without it no budget has a fund. A yes is remembered per handle, as above.
 */
export async function budgetFundColumnsExist(db: Db): Promise<boolean> {
  if (funds.get(db)) return true;
  if (!(await budgetAmountsExist(db))) return false;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM pragma_table_info('budget_amounts') WHERE name = 'fund_account_id'`);
  const exists = rows.length > 0;
  if (exists) funds.set(db, true);
  return exists;
}

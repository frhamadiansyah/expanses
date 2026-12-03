import { sql } from 'drizzle-orm';
import type { Database, Db, Tx } from '../database';
import { captureConfigOf, type SharedBook, writeChangeSetsTx } from './capture';
import type { Op } from './types';

/*
 * The Yearly budget in a shared workspace (0146): a category's Yearly income switch and the workspace's expected yearly
 * income, one value on every phone in it. A phone on an older build has no columns for them: it applies the rest of the
 * category and the take-home, drops these and keeps their clocks. Once it updates, migration 0146 drops those clocks, and
 * the other phones send the values again (repair R16, sync/repairs.ts) the first time they see it at
 * YEARLY_BUDGET_MIN_APP_VERSION or later.
 */

/**
 * R16: every Yearly income switch and the expected yearly income this phone holds a clock for, sent again at that clock —
 * never a newer one, so a later change on another phone still wins. A value with no clock here was never changed in the
 * book, and one at its default (off, nought) is what an updated phone holds already: neither is sent. Returns how many ops.
 */
export async function resendYearlyBudgetTx(tx: Tx, database: Database, book: SharedBook): Promise<number> {
  const ops: Op[] = [];
  const categories = await tx.values<[string, string]>(sql`
    SELECT c.id, c.hlc FROM sync_field_clocks c
    WHERE c.book_id = ${book.bookId} AND c.entity = 'category' AND c.field = 'yearlyIncome'
      AND c.id IN (SELECT category_account_id FROM book_categories WHERE book_id = ${book.bookId}) ORDER BY c.id`);
  for (const [id, hlc] of categories) {
    const [row] = await tx.values<[number]>(sql`SELECT yearly_income FROM accounts WHERE id = ${id}`);
    // Off is the column's default, what an updated phone holds already (and what every category's first copy carries).
    if (!row || Number(row[0]) === 0) continue;
    ops.push({ entity: 'category', id, op: 'upsert', fields: { yearlyIncome: Number(row[0]) }, changed: [], clocks: { yearlyIncome: hlc } });
  }
  const incomeClocks = new Map(
    await tx.values<[string, string]>(sql`
      SELECT field, hlc FROM sync_field_clocks WHERE book_id = ${book.bookId} AND entity = 'book_income' AND id = ${book.bookId}
        AND field IN ('expectedIncomeMinor', 'expectedYearlyIncomeMinor', '@row')`),
  );
  const yearlyClock = incomeClocks.get('expectedYearlyIncomeMinor');
  if (yearlyClock) {
    const [row] = await tx.values<[number, number]>(sql`SELECT expected_income_minor, expected_yearly_income_minor FROM book_budget_settings WHERE book_id = ${book.bookId}`);
    // A revivable entity's upsert carries every field, each at the clock held for it here (none named as changed).
    if (row && Number(row[1]) !== 0) {
      ops.push({
        entity: 'book_income',
        id: book.bookId,
        op: 'upsert',
        fields: { expectedIncomeMinor: Number(row[0]), expectedYearlyIncomeMinor: Number(row[1]) },
        changed: [],
        clocks: Object.fromEntries([...incomeClocks].filter(([field]) => field !== '@row')),
      });
    }
  }
  if (ops.length === 0) return 0;
  await writeChangeSetsTx(tx, captureConfigOf(database), book, ops);
  return ops.length;
}

/** Whether this database has the columns (0146). */
export async function yearlyBudgetColumnsTx(tx: Db): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM pragma_table_info('accounts') WHERE name = 'yearly_income'`)).length > 0;
}

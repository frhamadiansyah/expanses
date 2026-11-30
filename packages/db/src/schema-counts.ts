import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * A Counts as chosen by hand for one category (0143). No row: its default by key, else its parent's (`countsAsOf`).
 * 'none': an income chosen to count as nothing, over a Pass-through default.
 */
export const categoryCounts = sqliteTable('category_counts', {
  categoryAccountId: text('category_account_id').primaryKey(),
  countsAs: text('counts_as', { enum: ['cogs', 'opex', 'tax', 'pass_through', 'none'] }).notNull(),
  updatedAt: text('updated_at').notNull(),
});

import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const budgets = sqliteTable('budgets', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  categoryAccountId: text('category_account_id').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const budgetOverrides = sqliteTable('budget_overrides', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  budgetId: text('budget_id').notNull(),
  month: text('month').notNull(),
  amountMinor: integer('amount_minor').notNull(),
});

export const budgetSettings = sqliteTable('budget_settings', {
  workspaceId: text('workspace_id').primaryKey(),
  expectedIncomeMinor: integer('expected_income_minor').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const budgetIncomeOverrides = sqliteTable('budget_income_overrides', {
  workspaceId: text('workspace_id').notNull(),
  month: text('month').notNull(),
  amountMinor: integer('amount_minor').notNull(),
});

export const goalContributions = sqliteTable('goal_contributions', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  goalId: text('goal_id').notNull(),
  accountId: text('account_id').notNull(),
  deltaMinor: integer('delta_minor').notNull(),
  occurredOn: text('occurred_on').notNull(),
  source: text('source', { enum: ['earmark'] }).notNull(),
  createdAt: text('created_at').notNull(),
});

export const goalCalculators = sqliteTable('goal_calculators', {
  goalId: text('goal_id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  kind: text('kind', { enum: ['emergency', 'education', 'retirement'] }).notNull(),
  inputsJson: text('inputs_json').notNull(),
  computedMinor: integer('computed_minor').notNull(),
  computedAt: text('computed_at').notNull(),
});

/** A budget set as a % (0069). No row: an amount. */
export const budgetShares = sqliteTable('budget_shares', {
  budgetId: text('budget_id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  basis: text('basis', { enum: ['take-home', 'parent'] }).notNull(),
  shareBp: integer('share_bp').notNull(),
});

/** One amount of a budget, each with its own repeat (0138). No rows: the budget is read from the columns before. */
export const budgetAmounts = sqliteTable('budget_amounts', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  budgetId: text('budget_id').notNull(),
  sortOrder: integer('sort_order').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  shareBasis: text('share_basis', { enum: ['take-home', 'parent'] }),
  shareBp: integer('share_bp'),
  frequency: text('frequency', { enum: ['daily', 'weekly', 'monthly', 'months'] }).notNull(),
  everyN: integer('every_n'),
  startsOn: text('starts_on'),
  startsIn: text('starts_in'),
  copiedFromTemplateId: text('copied_from_template_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

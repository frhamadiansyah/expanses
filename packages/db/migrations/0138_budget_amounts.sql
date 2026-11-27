/* A budget made of several amounts, each with its own repeat (owner, 27 Nov 2026, mockup D): After school club is
   250.000 every month and 1.500.000 every 6 months from January. A month's budget is every amount due that month; the
   Plan tab reads the average month (core/budget/amounts.ts).

   One row per amount:
     amount_minor            as typed, in the budget's money; a % keeps the figure it came to when saved.
     share_basis, share_bp   set as a % of take-home or of the parent's budget (both or neither); a month's figure.
     frequency               'daily', 'weekly', 'monthly', or 'months' (every few months; a year is every 12).
     every_n                 weeks apart for a week (1 to 8), months apart for every few months (2 to 12); NULL otherwise.
     starts_on               YYYY-MM-DD: the day every 2 weeks or more is counted from (as budget_frequencies.starts_on).
     starts_in               YYYY-MM: the first month every few months is due in, forwards and back. NULL: spread over
                             every month as its average — only a Quarter or a Year set before this migration.
     copied_from_template_id the bill whose amount and repeat were copied in, for the sheet's "Copied from the … bill"
                             note. Not a link: the bill changing never touches the amount.

   Backfill: each budget becomes the one amount it already is, read from the columns before (budgets.amount_minor,
   budget_frequencies, budget_shares) exactly as listBudgets read them, under the budget's own id — the same id on every
   phone that runs this, so two phones of a shared workspace hold the same row and a resend never doubles a budget.
   A quarter and a year stay spread (starts_in NULL), so nothing reads differently until the budget is edited.

   The columns before stay written, in step, for one version (core `legacyOf`): one amount exactly as before, several as
   one monthly figure, their average month. A build before this one reads that; a budget with no amount rows here is
   read from them too. A side table, not columns on budgets, for the reason 0053 gives. */
CREATE TABLE budget_amounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  budget_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  share_basis TEXT CHECK (share_basis IS NULL OR share_basis IN ('take-home', 'parent')),
  share_bp INTEGER CHECK (share_bp IS NULL OR share_bp BETWEEN 1 AND 10000),
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'months')),
  every_n INTEGER CHECK (every_n IS NULL OR every_n BETWEEN 1 AND 12),
  starts_on TEXT,
  starts_in TEXT,
  copied_from_template_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((share_basis IS NULL) = (share_bp IS NULL))
);
CREATE INDEX budget_amounts_budget ON budget_amounts (budget_id, sort_order);
CREATE INDEX budget_amounts_workspace ON budget_amounts (workspace_id);

INSERT INTO budget_amounts (id, workspace_id, budget_id, sort_order, amount_minor, share_basis, share_bp, frequency, every_n, starts_on, starts_in, copied_from_template_id, created_at, updated_at)
SELECT
  b.id,
  b.workspace_id,
  b.id,
  0,
  CASE WHEN s.budget_id IS NOT NULL OR f.budget_id IS NULL THEN b.amount_minor ELSE f.amount_as_set_minor END,
  s.basis,
  s.share_bp,
  CASE
    WHEN s.budget_id IS NOT NULL OR f.budget_id IS NULL THEN 'monthly'
    WHEN f.frequency IN ('daily', 'weekly') THEN f.frequency
    ELSE 'months'
  END,
  CASE
    WHEN s.budget_id IS NOT NULL OR f.budget_id IS NULL OR f.frequency = 'daily' THEN NULL
    WHEN f.frequency = 'weekly' THEN max(1, coalesce(f.every_weeks, 1))
    WHEN f.frequency = 'quarterly' THEN 3
    ELSE 12
  END,
  CASE WHEN s.budget_id IS NULL AND f.frequency = 'weekly' AND coalesce(f.every_weeks, 1) > 1 THEN f.starts_on END,
  NULL,
  NULL,
  b.created_at,
  b.updated_at
FROM budgets b
LEFT JOIN budget_frequencies f ON f.budget_id = b.id
LEFT JOIN budget_shares s ON s.budget_id = b.id
-- A row that would break the table's checks is left to the columns before, which read it as they always did.
WHERE (CASE WHEN s.budget_id IS NOT NULL OR f.budget_id IS NULL THEN b.amount_minor ELSE f.amount_as_set_minor END) > 0;

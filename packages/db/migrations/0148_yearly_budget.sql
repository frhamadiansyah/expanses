/* The Yearly budget (owner, 3 Dec 2026): yearly costs are paid from yearly income — a bonus, a holiday allowance —
   never from the monthly budget.

   1. An income category can be Yearly income: its income shows on the Yearly budget page and counts toward the year's
      yearly income. Off (0) by default; Cashflow and the monthly take-home read it as before. Synced as the category
      entity's `yearlyIncome` field.

   2. The yearly income a workspace expects in a year, typed on the Yearly budget's Plan as the take-home is on the
      monthly one: per workspace (book_budget_settings, the book_income entity's `expectedYearlyIncomeMinor` field) and,
      for Personal, in the workspace-wide table before workspaces too. Nought: none typed.

   Additive only. */
ALTER TABLE accounts ADD COLUMN yearly_income INTEGER NOT NULL DEFAULT 0;
ALTER TABLE book_budget_settings ADD COLUMN expected_yearly_income_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE budget_settings ADD COLUMN expected_yearly_income_minor INTEGER NOT NULL DEFAULT 0;

/* No build before this one has the columns. One that applied a change from a newer phone kept the fields' clocks and
   dropped the values, so a value sent again would lose to the clock it already holds. Those clocks go, and the values
   are written when they are sent again — each phone sends them once it sees this one at YEARLY_BUDGET_MIN_APP_VERSION
   (sync/repairs.ts, R16 yearly budget). */
DELETE FROM sync_field_clocks WHERE (entity = 'category' AND field = 'yearlyIncome') OR (entity = 'book_income' AND field = 'expectedYearlyIncomeMinor');

/* Each workspace's chart shows only what was recorded in that workspace (owner, 2 Dec 2026).

   1. A trade's workspace. A buy or a sale now says which workspace it was recorded in (the Buy form's Workspace row,
      the open workspace by default), so Cashflow's money flow, Income page 2, Budget, Debts & savings and Health count
      a workspace's investments only there. Existing trades are given, in this order: the workspace their own
      transaction is filed in (book_transactions: a sale with a gain or a tax line), else the shared workspace it was
      recorded in as a redacted transfer (shared_transfers), else the owner's Personal workspace (the first open one of
      kind 'personal', else the first open one, as personalBookIdTx reads it) — but never a workspace shared with a
      household (review I1): a trade filed nowhere is never sent to a partner, so with Personal shared it stays NULL
      and reads owner-wide alone (as with no workspaces yet). Each device works this out from rows that are the same
      on every one of the owner's devices, so they all agree, and nothing is sent.

   2. A Business workspace's "Net worth" switch: on (1, the default) its accounts, assets and debts are part of the
      owner's net worth, in a Business group; off (0) they stay inside that Business workspace only. Local to the owner
      (household sharing keeps a book's kind on each phone and never carries it); the owner's own devices get it.

   3. Which Business workspace an account, asset or debt belongs to: one row per account added while that workspace was
      open. No row: the owner's, as every account was before. The owner's own devices get it; it never travels to a
      partner (accounts never do).

   4. What a shared workspace put away, as both phones count it: one row per buy, sale or move into or out of savings
      recorded in it, written by the member who recorded it, read the same on every phone (the recorder's own included),
      so the Family money flow is the same on both. Amounts are signed, in the item's own currency: a buy or money into
      savings is positive, a sale or money out of savings negative. A member's reserves (review I2) are month rows of
      their own, dated on the month's last day, in the workspace's money: goals shared there, its budgets' and bills'
      sinking funds, and a budget fund's share of its savings account. `source_id` is local only: the recorder's
      transaction lineage a row stands for (none for a month's reserves). */
ALTER TABLE investment_trades ADD COLUMN book_id TEXT;
UPDATE investment_trades SET book_id = COALESCE(
  (SELECT bt.book_id FROM book_transactions bt WHERE bt.transaction_id = investment_trades.transaction_id),
  (SELECT st.book_id FROM shared_transfers st WHERE st.transaction_id = investment_trades.transaction_id AND st.void = 0 ORDER BY st.book_id LIMIT 1),
  (SELECT p.id FROM (SELECT b.id FROM books b WHERE b.workspace_id = investment_trades.workspace_id AND b.archived_at IS NULL
    ORDER BY CASE WHEN b.kind = 'personal' THEN 0 ELSE 1 END, b.sort_order, b.created_at LIMIT 1) p
    WHERE p.id NOT IN (SELECT book_id FROM shared_books))
);
CREATE INDEX investment_trades_book ON investment_trades (book_id, occurred_on);

ALTER TABLE books ADD COLUMN in_net_worth INTEGER NOT NULL DEFAULT 1;

CREATE TABLE book_accounts (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  workspace_id TEXT NOT NULL,
  book_id TEXT NOT NULL
);
CREATE INDEX book_accounts_book ON book_accounts (book_id);

CREATE TABLE shared_put_away (
  book_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  occurred_on TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('savings', 'investment', 'goal_reserve', 'fund_reserve', 'bill_fund_reserve', 'fund_share')),
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  void INTEGER NOT NULL DEFAULT 0,
  source_id TEXT,
  PRIMARY KEY (book_id, item_id)
);
CREATE INDEX shared_put_away_on ON shared_put_away (book_id, occurred_on);

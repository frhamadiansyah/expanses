/* Counts as (reimbursement and Business, owner 30 Nov 2026): what a Business workspace's category counts as in its
   profit — cost of goods ('cogs'), running costs ('opex'), tax ('tax') or money that only passes through for a client
   ('pass_through'). One row per category whose Counts as the owner chose; no row: the category's own default by its
   key, else its parent's (`countsAsOf`). 'none' is an income's "counts as nothing" chosen over a Pass-through default
   (Client payments): a row, since no row would fall back to that default. The owner's own devices get it (Link my devices, replicate); household
   sharing does not carry it in this drop. Additive only. */
CREATE TABLE category_counts (
  category_account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  counts_as TEXT NOT NULL CHECK (counts_as IN ('cogs', 'opex', 'tax', 'pass_through', 'none')),
  updated_at TEXT NOT NULL
);

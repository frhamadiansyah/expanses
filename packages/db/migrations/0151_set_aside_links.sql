/* A bill's set-aside month confirmed (owner, 5 Dec 2026, H5 and option c; design note
   docs/superpowers/notes/2026-12-05-set-aside-spending.md). A bill saving up in its own sinking fund puts aside a figure
   each month; a month counts as reserved when what is linked to it reaches that figure. Linking is a confirmation only:
   no money moves, and the fund's saved total stays the plan worked out from its months (core sinkingProgress).

     template_id        the bill saving up
     bill_month         YYYY-MM, the workspace month it confirms
     link               'held' for "Already in the account" (the money was there, nothing moved), else an opaque id
                        worked out from the transfer (never its transaction id: a transfer between one person's own
                        accounts is private, and the key travels to a shared workspace's partner)
     transaction_id     the transfer's first transaction id (its edit chain's), on this person's own devices only;
                        null for 'held', and on the partner's phone
     amount_minor       how much of the transfer goes to this month (one transfer can be split across bills); for 'held',
                        the month's figure when it was marked
     created_at         when it was linked

   The key is the bill, the month and the link: the same link made on two devices is one row, and a link taken back and
   made again comes back. Travels to the owner's linked devices (replicate) and, in a shared workspace, to the partner's
   phone as the set_aside_link entity once every phone there says 0.5.22 (SET_ASIDE_LINKS_MIN_APP_VERSION). */
CREATE TABLE set_aside_links (
  template_id TEXT NOT NULL,
  bill_month TEXT NOT NULL,
  link TEXT NOT NULL,
  transaction_id TEXT,
  workspace_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (template_id, bill_month, link)
);
CREATE INDEX set_aside_links_transaction ON set_aside_links (transaction_id);

/* P4 (owner, 5 Dec 2026): the Every list decides Monthly or Yearly. An amount every few months, or a bill every few
   months, picked as "every N months" is the Monthly budget's (the whole amount in the months it falls in); picked as
   "N times a year" — and everything set before this version — the Yearly budget's, as before. Only 'monthly' is
   stored; null is today's rule, so nothing moves on update day, and an older build that drops the field reads it as
   it always did. Travels as a field of budget_amount and bill; set to 'monthly' in a shared workspace only while every
   phone there says 0.5.22 (EVERY_SIDE_MIN_APP_VERSION). */
ALTER TABLE budget_amounts ADD COLUMN side TEXT;
ALTER TABLE expense_templates ADD COLUMN repeat_side TEXT;

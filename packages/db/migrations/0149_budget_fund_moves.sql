/* A budget's sinking fund moves to its bill, or becomes a goal (owner, 4 Dec 2026, 4A: "Moved automatically ... nothing
   lost"). A fund is set on a bill only now; each budget amount that still has one from before (0140) is moved on open by
   the phone that holds its account (repos/budget-fund-moves.ts, design note .superpowers/sdd/sinking-fund-bill). One row
   a move, written BEFORE anything else changes, keeping every fact of the old fund — so a move stopped half-way finishes
   the same way at the next open, a linked device that pulls the row makes the same choice, and the old fund can be put
   back by hand. Nothing is deleted anywhere.

     id                 the same on every device: the amount and the month its fund was set up in
     amount_id          the budget amount whose fund moved; category_id its budget's category
     account_id         the account the fund kept its money in
     started_month      fund_started_month, as it was
     opening_minor      fund_opening_minor, as it was
     marks              fund_marks, as it was (the budget amount keeps them too)
     held_minor         what the fund held on the day it moved: the bill fund's Reserved, or the goal's earmark
     moved_on           YYYY-MM-DD the move was decided on; the new fund or Monthly starts the month after
     moved_to           'bill' | 'goal'; target_id the bill's id, or the goal's
     state              'pending' until the budget's fund is ended, then 'done'

   A replicated table (Link my devices); never sent to a household partner — each phone moves only the funds kept in
   accounts it holds. */
CREATE TABLE budget_fund_moves (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  amount_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  started_month TEXT NOT NULL,
  opening_minor INTEGER NOT NULL DEFAULT 0,
  marks TEXT,
  held_minor INTEGER NOT NULL DEFAULT 0,
  moved_on TEXT NOT NULL,
  moved_to TEXT NOT NULL,
  target_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);

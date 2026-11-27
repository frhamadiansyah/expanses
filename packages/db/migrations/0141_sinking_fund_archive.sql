/* A bill's own fund is never deleted when a budget takes it over (data safety, owner 27 Nov 2026): its row and its
   entries are put aside under a key of their own — bill_id becomes '<bill id>~<when>' — and marked, so every reader
   passes it over (`listSinkingFunds` reads only funds with no archived_at) and the bill's key is free for a fund of its
   own later. Undoing is putting the key back.

     archived_at        when it was put aside; NULL for a running fund.
     archived_reason    'adopted': its budget took it over; 'awaiting-budget': paid while its budget waited to take it
                        over, which it does from nothing at the next open; 'ended': set to None on the budget
                        while its round was due.
     archived_bill_id   the bill it belonged to.
     budget_amount_id   the budget amount that took it over. */
ALTER TABLE sinking_funds ADD COLUMN archived_at TEXT;
ALTER TABLE sinking_funds ADD COLUMN archived_reason TEXT;
ALTER TABLE sinking_funds ADD COLUMN archived_bill_id TEXT;
ALTER TABLE sinking_funds ADD COLUMN budget_amount_id TEXT;

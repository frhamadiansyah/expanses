/* A goal's Monthly, kept in one account and reserved by itself (owner, 28 Nov 2026, mockup goals batch §14). The
   Monthly sheet asks four things: Each month (in the goal's currency), Kept in (an account, or None), On the (the day)
   and Needed a month. On that day of every month from the month it was set up, the app reserves Each month in the
   Kept in account — the goal's earmark there grows — with nothing to tap. Today's Reserve | Transfer choice and the
   tap on each month go away.

     goal_dues.kept_in_account_id   the account the goal's monthly money waits in; NULL: None (the figure is a plan
                                    figure only, nothing happens by itself). The old columns (mode, account_id,
                                    to_account_id) are kept as they were: nothing is deleted.

   Existing settings: a Monthly that came due as Reserve keeps its In account; one that came due as Transfer keeps its
   To account (where the money went); one switched off, or never on, has None.

   One row per goal-month in goal_due_months (its key is goal_id + month) is what makes a month reserved: every device
   that runs the upkeep makes the same row and finds it there the next time, so the owner's two phones never reserve
   one month twice. Its amount_minor is the reserve in the Kept in account's own money, fixed once reserved.

     goal_amount_minor   the month's Each month in the goal's currency; NULL on a month from before 0142.
     rate_from           how the account's amount was found: 'same' (the account is in the goal's currency),
                         'transfer' (that month's recorded transfer into the account from the goal's currency, what
                         it received), 'day' (the day's rate; switched to the transfer's once one is recorded).
                         NULL on a month from before 0142.

   Both tables stay out of household sharing, as before (0111): the reserve goes through goal_earmarks, whose
   summaries already reach a shared goal's partner. Additive only. */
ALTER TABLE goal_dues ADD COLUMN kept_in_account_id TEXT;
UPDATE goal_dues SET kept_in_account_id = CASE WHEN mode = 'transfer' THEN to_account_id ELSE account_id END WHERE active = 1;
ALTER TABLE goal_due_months ADD COLUMN goal_amount_minor INTEGER;
ALTER TABLE goal_due_months ADD COLUMN rate_from TEXT;

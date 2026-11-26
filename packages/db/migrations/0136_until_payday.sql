/* Until payday (owner, 26 Nov 2026): a pot of flexible money from one payday to the next, on Wallet's second page.
   Typed once per workspace, so both phones of a shared workspace read the same pot: the book's own fields, synced as the
   book entity's `payday*` fields, the later change winning as the name does.

   payday_day            1–31, or null while Until payday is not set up; a shorter month pays on its last day.
   payday_weekend        'before' (the Friday before), 'after' (the Monday after) or 'same'.
   payday_pot_minor      the pot each payday, in the workspace's currency; null while not set up.
   payday_leave_out_*    1 while bills (spending linked to a recurring bill) and trips & events stay out of the pot.
   payday_added          JSON: the side income rows added to this period's pot, [{ "id": lineage id, "on": YYYY-MM-DD }].

   Additive only. */
ALTER TABLE books ADD COLUMN payday_day INTEGER;
ALTER TABLE books ADD COLUMN payday_weekend TEXT NOT NULL DEFAULT 'before';
ALTER TABLE books ADD COLUMN payday_pot_minor INTEGER;
ALTER TABLE books ADD COLUMN payday_leave_out_bills INTEGER NOT NULL DEFAULT 1;
ALTER TABLE books ADD COLUMN payday_leave_out_events INTEGER NOT NULL DEFAULT 1;
ALTER TABLE books ADD COLUMN payday_added TEXT NOT NULL DEFAULT '[]';

/* No build before this one has the columns. One that applied a change from a newer phone kept the fields' clocks and
   dropped the values, so the values sent again would lose to the clocks it already holds. Those clocks are none of this
   build's: they go, and the values are written when they are sent again — each phone sends them once it sees this one at
   PAYDAY_MIN_APP_VERSION (sync/repairs.ts, R11 until payday). */
DELETE FROM sync_field_clocks WHERE entity = 'book' AND field IN ('paydayDay', 'paydayWeekend', 'paydayPotMinor', 'paydayLeaveOutBills', 'paydayLeaveOutEvents', 'paydayAdded');

/* Until payday's pot source (owner, 26 Nov 2026): 'manual' — the pot each payday as typed (payday_pot_minor) — or
   'automatic', left after the plan: the take-home less debt payments, goals and the bills due this pay period, worked out
   live each time it is read. With 'automatic', bills are left out of the pot whatever payday_leave_out_bills holds.
   Synced as the book entity's `paydayPotSource` field.

   Additive only. */
ALTER TABLE books ADD COLUMN payday_pot_source TEXT NOT NULL DEFAULT 'manual' CHECK (payday_pot_source IN ('manual', 'automatic'));

/* No build before this one has the column. One that applied a change from a newer phone kept the field's clock and
   dropped the value, so the value sent again would lose to the clock it already holds. That clock goes, and the value is
   written when it is sent again — each phone sends it once it sees this one at PAYDAY_POT_MIN_APP_VERSION
   (sync/repairs.ts, R12 pot source). */
DELETE FROM sync_field_clocks WHERE entity = 'book' AND field = 'paydayPotSource';

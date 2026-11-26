/* Transportation (owner, 26 Nov 2026): Vehicle maintenance and Auto repair become one category, "Maintenance and
   repair". The key stays `transportation.vehicle_maintenance`, so card rules, capture and every transaction keep their
   category.

   Only a row that still carries its key and the very name the app gave it is renamed: one the owner renamed, even by a
   letter's case, keeps its own name, and an unkeyed row is the owner's own. Every book is covered, a joined one too:
   each phone runs this on its own copy and both end with the same name, so nothing is sent and no sync clock moves (as
   0117 did for the income names).

   Auto care, the new default, is not made here, and Auto repair is not put away here: the app does both on open
   (ensureCategoryKeys), once per book and only on the phone that owns the book, so the change reaches a joined phone
   by sync. */
UPDATE accounts SET name = 'Maintenance & repair'
 WHERE subtype = 'category' AND kind = 'expense' AND system_key = 'transportation.vehicle_maintenance' AND name = 'Vehicle maintenance';

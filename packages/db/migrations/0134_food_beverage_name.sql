/* "Food and beverage" becomes "Food & beverage" (owner, 26 Nov 2026), so it reads like its own "Cafe & dessert" and the
   other built-in names written with "&". The key stays `food_beverage`, so card rules, capture and every transaction
   keep their category. As 0133: only a row that still carries its key and the very name the app gave it is renamed, on
   each phone's own copy; nothing is sent and no sync clock moves. A row that reaches a phone by sync later with the old
   name is renamed on open (renameSyncedFormerDefaultsTx). */
UPDATE accounts SET name = 'Food & beverage' WHERE subtype = 'category' AND kind = 'expense' AND system_key = 'food_beverage' AND name = 'Food and beverage';

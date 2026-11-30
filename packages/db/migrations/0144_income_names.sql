/* Income names (owner, 30 Nov 2026): at most two words, "&" joining them. "Salary, wage, or pay" becomes "Salary &
   wages", "Gifts, awards, or grants" becomes "Gifts & grants", and "Side business & selling" becomes "Business
   earnings" (regular or not). Keys stay, so card rules, capture, budgets and every transaction keep their category.

   As 0133: only a row that still carries its key and the very name the app gave it is renamed. Any earlier name the app
   gave it is matched too, so a row on an older name ends on the newest in this one step. One the owner renamed, even by
   a letter's case, keeps its own name, and an unkeyed row is the owner's own. Each phone runs this on its own copy and
   both end with the same name, so nothing is sent and no sync clock moves. A row that reaches a phone by sync later
   with an old name is renamed on open (renameSyncedFormerDefaultsTx).

   As 0117: a book whose share is down keeps each field's clock with the value it had (sync_kept_clocks). The kept name
   moves with the row first, so the rename is not taken for a change made while the share was down.

   Profit payout and Personal sales, the new defaults, are not made here: the app adds them on open (ensureCategoryKeys),
   under ids worked out from the book, right after Business earnings. */
UPDATE sync_kept_clocks SET value_json = '"Salary & wages"' WHERE entity = 'category' AND field = 'name'
  AND value_json IN ('"Salary"', '"Salary, wage, or pay"')
  AND id IN (SELECT id FROM accounts WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.salary' AND name IN ('Salary', 'Salary, wage, or pay'));
UPDATE sync_kept_clocks SET value_json = '"Gifts & grants"' WHERE entity = 'category' AND field = 'name'
  AND value_json IN ('"Gifts Received"', '"Gifts, awards, and grants"', '"Gifts, awards, or grants"')
  AND id IN (SELECT id FROM accounts WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.gifts' AND name IN ('Gifts Received', 'Gifts, awards, and grants', 'Gifts, awards, or grants'));
UPDATE sync_kept_clocks SET value_json = '"Business earnings"' WHERE entity = 'category' AND field = 'name'
  AND value_json IN ('"Side business and selling"', '"Side business & selling"')
  AND id IN (SELECT id FROM accounts WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.side_business' AND name IN ('Side business and selling', 'Side business & selling'));
UPDATE accounts SET name = 'Salary & wages' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.salary' AND name IN ('Salary', 'Salary, wage, or pay');
UPDATE accounts SET name = 'Gifts & grants' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.gifts' AND name IN ('Gifts Received', 'Gifts, awards, and grants', 'Gifts, awards, or grants');
UPDATE accounts SET name = 'Business earnings' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.side_business' AND name IN ('Side business and selling', 'Side business & selling');

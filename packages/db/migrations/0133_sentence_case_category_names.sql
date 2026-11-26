/* Built-in category names in sentence case (owner, 26 Nov 2026): only the first word starts with a capital. Business &
   Invoices, Investment Income, Realized Gains, Cashback & Rewards (the income one and the card one) and Other Income
   become "Business & invoices", "Investment income", "Realized gains", "Cashback & rewards" and "Other income". With
   them, three income names shorten: "Bonus & benefits", "Gifts, awards, or grants" and "Side business & selling". Keys
   stay, so card rules, capture and every transaction keep their category.

   Bonus and Gifts were renamed once already (0117, from "Bonus" and "Gifts Received"). 0117 runs first on every phone,
   but either earlier name is matched here too, so a row on the oldest name ends on the newest in this one step.

   As 0117 did: only a row that still carries its key and the very name the app gave it is renamed. One the owner
   renamed, even by a letter's case, keeps its own name, and an unkeyed row is the owner's own. Every book is covered, a
   joined one too: each phone runs this on its own copy and both end with the same name, so nothing is sent and no sync
   clock moves. A phone on an older build keeps the old names until it updates; a rename either phone makes by hand
   still travels and wins as any later write does. A row that reaches a phone by sync later with an old name is renamed
   on open the same way (ensureCategoryKeys, renameSyncedFormerDefaultsTx). */
UPDATE accounts SET name = 'Business & invoices' WHERE subtype = 'category' AND kind = 'expense' AND system_key = 'business' AND name = 'Business & Invoices';
UPDATE accounts SET name = 'Investment income' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.investment' AND name = 'Investment Income';
UPDATE accounts SET name = 'Realized gains' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.realized_gains' AND name = 'Realized Gains';
UPDATE accounts SET name = 'Cashback & rewards' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.cashback' AND name = 'Cashback & Rewards';
UPDATE accounts SET name = 'Cashback & rewards' WHERE subtype = 'category' AND kind = 'expense' AND system_key = 'expense.cashback' AND name = 'Cashback & Rewards';
UPDATE accounts SET name = 'Other income' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.other' AND name = 'Other Income';
UPDATE accounts SET name = 'Bonus & benefits' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.bonus' AND name IN ('Bonus', 'Bonus and benefits');
UPDATE accounts SET name = 'Gifts, awards, or grants' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.gifts' AND name IN ('Gifts Received', 'Gifts, awards, and grants');
UPDATE accounts SET name = 'Side business & selling' WHERE subtype = 'category' AND kind = 'income' AND system_key = 'income.side_business' AND name = 'Side business and selling';

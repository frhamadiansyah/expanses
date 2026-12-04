/* Each card instalment plan says which workspace it counts in (owner, 4 Dec 2026).

   A plan paid back At purchase (an investment bought with the card, or a purchase still counted on its day) adds each
   billed instalment to Debt payments. Until now every workspace's Budget › Plan counted every plan, so a bond kept in
   the shared Family workspace but paid back from Personal money was a debt payment in both. Now a plan counts in its
   own workspace only; a read across every workspace (Financial health) counts each plan once.

   NULL is the owner's Personal workspace (the first open one of kind 'personal', else the first open one), as every
   plan saved before this one reads, and as a plan does whose workspace is no longer open. A plan added from now on
   starts in the open workspace, one made from a purchase in that purchase's. Nothing is filled in here: every device
   reads the same NULL the same way, so the owner's linked devices agree without a write.

   The card, its statements, its balance and net worth never read it. Plans never travel to a household partner;
   Link my devices carries the column with the row. 0146 is left to another branch. */
ALTER TABLE card_installments ADD COLUMN book_id TEXT;

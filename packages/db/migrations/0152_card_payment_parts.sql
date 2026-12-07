/* Pay several purchases, own amount (owner, 7 Dec 2026, option A): on a card statement, several purchases ticked and
   Pay may take a different amount. The money pays them in the statement's order, top down. A purchase it pays all that
   is left of is settled (card_settlements, 0038); one where the money runs out is paid in part; and one a lump payment
   had already covered part of is paid for what that left, without being settled (the lump stays on it). One payment
   may so pay part of more than one purchase, each a different share of it, so here each is named with how much.

     payment_transaction_id   the payment
     purchase_transaction_id  the purchase it paid part of
     amount_minor             what it paid of that purchase

   A payment that paid part of one purchase and nothing else is still a card_part_payments row (0130), how much being
   the payment's own amount: every row written before reads exactly as it did. Never more than the payment brings
   beside what it settled (statements.ts, `poolLinesOf`), so an edit of the payment still follows.

   A new table, so a linked device on an older build (Link my devices) holds every change made from it until it
   updates: an older build would not see these parts and would spend the payment as an ordinary one. Card settlements
   are not shared with a household, so neither is this. */
CREATE TABLE card_payment_parts (
  payment_transaction_id TEXT NOT NULL REFERENCES transactions(id),
  purchase_transaction_id TEXT NOT NULL REFERENCES transactions(id),
  workspace_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  PRIMARY KEY (payment_transaction_id, purchase_transaction_id)
);
CREATE INDEX card_payment_parts_purchase ON card_payment_parts(purchase_transaction_id);

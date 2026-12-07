/* Pay several purchases, own amount (owner, 7 Dec 2026, option A): on a card statement, several purchases ticked and
   Pay may take less than what is left of them. The money pays them in the statement's order, top down: those it reaches
   the end of are settled (card_settlements), the one where it runs out is paid in part (card_part_payments, 0130), the
   rest are not paid. The one payment then pays that purchase only part of what it brought, so how much is stored here.

     amount_minor   what the payment paid of the purchase, when that is less than the payment (it paid other purchases,
                    or money back ticked with them added to it). Null: all of the payment, up to what the purchase still
                    charged, as every row written before this version reads.

   Never more than the payment brings beside what it settled (statements.ts, `poolLinesOf`), so an edit of the payment
   still follows. A column only, so every row written before reads exactly as it did. This version exists so a linked
   device on an older build (Link my devices) holds every change made from it until it updates: an older build would
   read such a payment as paying that purchase first, up to all of it. Card settlements are not shared with a
   household, so neither is this. */
ALTER TABLE card_part_payments ADD COLUMN amount_minor INTEGER;

/* A bond's first coupon (owner, 8 Dec 2026): the first coupon after the buy, as its Settings show it, and it stays that
   day. Until now the terms kept only next_on, the coupon the app records next, which moves on as each is recorded — so a
   Settings row reading it moved too. next_on keeps that meaning (an older build on a linked device still walks from it);
   first_on is new beside it.

     first_on   the first coupon after the buy; null on terms saved before this, read as the earlier of next_on and the
                first coupon recorded on the bond

   A new column, so a linked device on an older build (Link my devices) holds every change made from it until it
   updates, and never sees next_on moved back. Bonds are not shared with a household. */
ALTER TABLE bond_coupons ADD COLUMN first_on TEXT;

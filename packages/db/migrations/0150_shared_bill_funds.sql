/* A bill's sinking fund in a shared workspace (owner, 5 Dec 2026, "Family A"): the fund and its entries travel to the
   partner's phone as the bill_fund and bill_fund_entry entities (sync/shared-entities.ts, design note
   docs/superpowers/notes/2026-12-05-family-bill-funds.md). Its account is one person's own and never leaves their phones:
   it travels as `private:<member id>` with the account's name and money, which the phone that does not hold the account
   keeps here, so it can say "Tabungan Tagihan · Wife's" and count the fund in that money.

     account_label      the account's name as its holder's phone said it; NULL on the holder's phone (it reads its own)
     account_currency   the account's money, likewise

   A linked device on a build before this (data version 149) holds every change-set of this version until it updates. */
ALTER TABLE sinking_funds ADD COLUMN account_label TEXT;
ALTER TABLE sinking_funds ADD COLUMN account_currency TEXT;

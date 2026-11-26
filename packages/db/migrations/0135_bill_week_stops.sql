/* Skip and Pause for a bill by weeks (owner, 26 Nov 2026): the prepaid electricity token, every 3 weeks. While away on
   holiday the token stays full; sometimes one top-up is simply not needed.

   A skip of such a bill is a bill_skips row whose month is the DAY skipped ('YYYY-MM-DD'), as its payments' bill_month
   has been since 0128: no change to bill_skips. A pause of such a bill is one bill_pauses row whose month is the DAY it
   began, with until_on the day it was resumed (null while it goes on): one row for the whole time away, open-ended, where
   a monthly bill's pause is a row per paused month. A top-up recorded after the day a pause began ends it as well; that
   is read from the payments, so nothing is written for it (and undoing the top-up leaves the bill paused again).

   Additive only: one nullable column. Every row written before keeps its meaning — a monthly pause's until_on is null and
   never read. A build before WEEKLY_STOPS_MIN_APP_VERSION reads neither a day-keyed skip nor a day-keyed pause for a bill
   by weeks, so a shared workspace takes them only while every other phone in it says that version (sync/events/version.ts),
   and a linked device on an older build holds every change of this data version until it updates. */
ALTER TABLE bill_pauses ADD COLUMN until_on TEXT;

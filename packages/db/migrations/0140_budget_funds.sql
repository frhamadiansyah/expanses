/* A budget's sinking fund (owner, 27 Nov 2026, mockup "Sinking funds"): an amount every few months (After school club,
   1.500.000 every 6 months from January) marks part of an account's money for itself on the 1st of every month, and on
   Budget reads as monthly: each month's budget is that month's mark, used. Nothing moves and nothing else is kept: the
   marks, what the fund paid and what it holds are worked out from the day (core budget/funds.ts), from these two and the
   category's spending.

     fund_account_id     the account the money is marked in; NULL: no fund. Always written with
                         fund_started_month: an account without a start month (a mix two phones' edits could leave)
                         reads as no fund on every phone.
     fund_started_month  YYYY-MM the fund was set up in (the first mark is the month after); NULL with no fund.
     fund_opening_minor  what the fund held when set up: a bill's own fund's savings, carried over when the budget
                         copied from that bill took the fund over. 0 otherwise.
     fund_marks          JSON {"YYYY-MM": [mark, due 0/1]}: the months already over when the fund or its amount last
                         changed, as they were then (Way 2), so a change never rewrites a month already read. Kept
                         after the fund ends, for those months.

   Two columns on the amount, not rows beside a bill's fund in sinking_funds (0101): a bill's fund is the owner's alone
   and never travels, but a budget's is read by every phone of a shared workspace — the Budget page counts it — so it
   travels with the amount it belongs to, as four more fields of the budget_amount entity (0138). A build before
   BUDGET_FUNDS_MIN_APP_VERSION passes the four fields over; a fund is set in a shared workspace only while every other
   phone there reads them (`saveBudgetAmounts`, refused with FUND_PHONES_BEHIND). */
ALTER TABLE budget_amounts ADD COLUMN fund_account_id TEXT;
ALTER TABLE budget_amounts ADD COLUMN fund_started_month TEXT;
ALTER TABLE budget_amounts ADD COLUMN fund_opening_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE budget_amounts ADD COLUMN fund_marks TEXT;


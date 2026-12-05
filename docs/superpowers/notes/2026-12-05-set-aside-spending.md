# Bills and set-asides in the Spending tab (owner, 5 Dec 2026)

Owner said "build 1" on 5 Dec 2026. Every point below is her decision unless marked **Ruling** (the controller's call,
reversible). Mockups (render them: `http://127.0.0.1:8932/<file>`, files in `.worktrees/budget-mockups/docs/mockups/`):

- `2026-12-05-bills-in-spending-auto-or-manual.html` — Option 1 (picked).
- `2026-12-05-option1-existing-budgets.html` — the seven cases with budgets already set up (authoritative for figures).
- `2026-12-05-still-to-reserve-pay.html` — R1: only the lines, nothing extra under the gauge (LOCKED).
- `2026-12-05-set-aside-s2.html` — D5 (lines in category boxes), T4 (the sheet), P (P2), H5 (linking).
- `2026-12-05-set-aside-last-two.html` — Q1 i (overspend minus), Q2 a ("Reserved").
- `2026-12-05-where-each-bill-shows.html`, `2026-12-05-spending-tab-explained.html` — explainers (figures illustrative).

## 1. Option 1: bills show in Spending by themselves

- Every bill of the month that is on the **Monthly** budget shows in Budget › Spending without any budget:
  - monthly-side bills (the Plan's Fixed budget bills, incl. weekly / every-N-weeks ones), and
  - not-monthly bills **with a sinking fund** (the Plan's Set aside).
  - Not-monthly bills **without** a fund stay on the Yearly page only (unchanged).
- **One rule:** a bill whose category is covered by a budget (that category or one above it — the same `under`/covered
  walk the Plan's `flexiblePlan` and `leftToSpend` already use) goes **inside** that budget's line. A bill in a category
  with no budget gets **its own line** in its category's box (the box exists because of the line).
- Nothing is deleted and nothing counts twice. Existing budgets stay as they are.
- Cases (mockup `option1-existing-budgets`):
  1. Budget = its bill (Internet 400.000 / 400.000, unpaid): one line, `400.000 of 400.000 · bill due 20 Dec`, bar empty
     until paid, then 0 and full.
  2. Budget bigger than its bill: one line, the bill and the rest share it.
  3. Budget with a yearly amount copied from a funded bill: one line, P2 (below).
  4. Budget smaller than its bill: before paying, `300.000 of 300.000` with a grey line `Bill 400.000 · 100.000 above
     budget`, bar empty; after paying `−100.000`, bar full, the part over darker + striped (existing O1 look).
  5. Budget, no bill: unchanged.
  6. Monthly bill, no budget (NEW): own line, figure = **left to pay** this month (`600.000`, caption `to pay · due 22 Dec`),
     solid bar fills as it is paid, 0 when paid.
  7. Funded yearly bill, no budget: own **striped** line (D5), figure = left to reserve this month.
- "No budget yet" keeps only spending that is not a bill line (a paid bill with no budget is now its own line instead).
- **Left to spend / gauge (V4b):** a bill or set-aside line with no budget now counts in the gauge: its month amount in
  Budgeted, its payments (or what is reserved) in Spent (solid), what is still to pay / to reserve in the striped piece.
  The left-to-spend figure for budget-only categories is unchanged (each such line adds to Budgeted and comes off it).
  Cashflow › Against budget must read the same reckoning (it shares `leftToSpend`).

## 2. D5: the set-aside line (striped)

- A funded not-monthly bill's line sits in its category's box, striped bar in the category colour (S3c: category colour
  and grey only — no green, no red).
- Figure = **left to reserve this month** (0 when done, bar full). Box figure adds lines' "left" together.
- R1 (LOCKED): nothing extra under the gauge (no "still to reserve" group).

## 3. P2: one budget with a monthly part and a funded yearly part

- One line, one figure = left to spend + left to reserve (e.g. `130.000 of 300.000`). Bar: solid = spent, striped =
  reserved. No grey sub-line.
- **Q1 i:** when the spending part goes over, the figure is the true shortfall, which equals the spending overspend
  (e.g. 250.000 spent of 200.000, 50.000 of 100.000 reserved ⇒ `−50.000`).
- The yearly amount is still counted once on the Plan (Set aside), never also in the monthly part.

## 4. T4: tapping a bill line / set-aside line

- Opens a sheet **shaped like the budget sheet** (✕ / ✓, grouped rows):
  - Amount, Every, Paid in (yearly) / due day (monthly) — **the bill's own values**; saving changes the bill (one value).
  - Grey line for a funded bill: `200.000 a month until September · into City Savings`.
  - `This month · December`: read-only figures — funded: **Reserved** / **Left**; monthly bill: **Paid** / **Left**
    (**Ruling**: "Paid" for a plain bill line).
  - No Link a transfer, no Open bill, no Add an amount, no Remove budget, no Just this month on this sheet.
  - Sinking fund account, Reserved (opening), History stay **only on the bill page**.
- **Every budget sheet** (CapSheet, one amount and several) gets the same read-only `This month · <Month>` group:
  Spent / Left, plus Reserved when the budget has a funded yearly amount (P2).
- **Q2 a:** the word is "Reserved" in these sheets (same word as the bill page's Reserved).

## 5. H5: linking a transfer to a set-aside month (both ways)

- Same Bill row a payment has. A **transfer into the fund's account** can link to a funded bill's month, shown as
  `Car tax · December · set aside`. One transfer can be split across two bills (like Pay several's parts).
- From the transfer: its Bill row picker lists, for a transfer into account X, the bills saving in X with month and
  `set aside · 100.000 left`.
- From the bill: the Sinking fund section lists the months (`December · 100.000 left`); tapping a month opens the same
  link page monthly bills use (`/bills/$billId/link`), showing only transfers into the fund's account.
- A month counts as reserved when what is linked to it reaches the month's amount. **Ruling (money math):** linking is
  a confirmation only — the fund's saved total stays the computed plan (opening + extras + each begun month's figure,
  as `sinkingProgress` does today). "Reserved this month" = linked transfers for that bill-month. ＋ Reserve stays extra
  money on top, as today. (Open with the owner: a month whose money was already in the account with no transfer.)
- Linking must sync like bill payment links do (personal: own devices; Family: the partner once on the new version).
  New fields/kinds need a migration and a `*_MIN_APP_VERSION` gate (next version after 0.5.21 ⇒ **0.5.22**), shipped
  with a Mac build at the same version.

### 5b. A month already in the account, no transfer (owner, 5 Dec 2026: option c)

Mockup `2026-12-05-reserved-no-transfer.html`, section c.

- Tapping a month in the bill's Sinking fund section opens ONE page. Header: `Car tax · December · 200.000 to reserve`.
- First group: an action row `Already in the account`, grey line `The 200.000 is in City Savings; nothing moved`.
- Then a group `Or link a transfer into City Savings` listing the transfers to link; already-linked ones show grey with
  their bill and month.
- Either way the month counts as reserved, shown as `Reserved · already in the account` or `Reserved · <date> transfer`.
- Both are a confirmation only: no money moves, the fund's saved total (the plan) is unchanged, and ＋ Reserve stays
  extra money on top. The "already in the account" mark is recorded (a link with no transaction) and syncs like the
  links; it is undoable (tap the month again to take it back).

### 5c. B + b1: a fund's set aside counts only what was really put by (owner, 5 Dec 2026)

Mockups `2026-12-05-set-aside-by-itself-or-ticked.html` (B) and `2026-12-05-b1-or-b2.html` (b1). **This replaces the
ruling in section 5 that linking is a confirmation only.**

- A fund's saved total = opening (Reserved) + extras (＋ Reserve), as today, **plus each month that is ticked**. A month
  is ticked when linked transfers reach its amount, or by "Already in the account" (option c), which records it as
  reserved with no money moved.
- A begun month that is not ticked adds nothing (today `sinkingProgress` adds every begun month by itself; that changes).
  An unticked past month stays "to reserve": the Spending line carries it (January shows 400.000 = December + January).
  The monthly figure must not silently recalculate because a month is unticked; plan entries and skips work as today.
- **b1:** months that began before this update count as ticked ("Reserved · before the update"), so nothing changes on
  update day. Any such month can be taken back on its month page ("Not reserved", undoable); it then shows "200.000 left"
  and is to reserve. The cut-off is deterministic and the same on her phone, her Mac and the partner's phone: a per-fund
  month stored once (record-first, synced; **latest wins** — coordinator's ruling 6 after review, replacing "earliest
  wins": figures can only rise or stay on update day), never "whenever this device first opened 0.5.22". A fund made
  after the update has no such months.
- Every reader of saved follows, each with tests: bill page bar, Spending lines and gauge, Plan, flow-saved /
  billFundReserves (Savings), Wallet set-aside (wallet-balance.ts), paid rounds (fundPaidRounds), the fund-pays-bill path.
- Data safety: no existing figure changes on update day (same db before and after: identical saved / Savings / Wallet for
  every fund). Version 0.5.22 with the gate.
- **Built** after the rebase onto main with feat/family-bill-funds (rulings 26–32).

## 6. Yearly Plan drawn like the Monthly Plan (owner, 5 Dec 2026)

Mockup `2026-12-05-yearly-plan-like-monthly.html`, right-hand column.

- Two groups instead of one flat list: "Yearly bills" (bills on the Yearly page) and "Yearly budgets" (yearly amounts),
  each with its total in the header. Names kept in constants (plan-names.ts): the legend names are still being chosen.
- Inside each: parent headings with the fold and children on tree lines, as the Monthly Plan's Fixed budget; a category
  with a single own row is a row on its own. Each row's due month(s) as its grey line ("March", "January, July").
- Taps unchanged; ＋ Add budget stays at the end of Yearly budgets.
- A yearly bill due in none of the year's months: row kept, grey "next: March 2027", figure "—", out of the totals. Same
  on the Yearly Spending list.

## 7. Bills in another money (owner, 5 Dec 2026)

Wherever a bill line shows (Plan, Yearly page, Spending): the figure is "≈ 2.350.000" in the workspace's money (today's
rate), the grey line keeps the month and adds the original ("August · SGD 200"); with no rate, the original alone and
out of the totals (as missingBillsNote says). The Split sheet's ≈ pattern.

## 8. P4: the Every list decides Monthly or Yearly (owner, 5 Dec 2026)

Mockup `2026-12-05-every-monthly-or-yearly.html`. No new row:

- The Every picker (budget amounts and bills) has two headed groups: "On the Monthly budget · paid from monthly income":
  Month, 2 months, 3 months, 6 months; "On the Yearly budget · paid from yearly income": Once a year, Twice a year,
  3 times a year, 4 times a year.
- "every N months" (no fund) is on the Monthly budget: the full amount in the months it falls in (Spending), the average
  on the Plan. "N times a year" is on the Yearly budget, as every not-monthly amount without a fund is today
  (core `amountSide`, budget/yearly.ts) — that rule changes.
- A sinking fund still overrides: a funded bill is Monthly as Reserved, whatever its Every.
- Update day: nothing moves. Every existing not-monthly amount or bill keeps its side (Yearly) and reads "N times a
  year" where 12/N is whole (6 → Twice a year, 4 → 3 times, 3 → 4 times, 12 → Once a year); any other ("Every 5
  months") keeps its words and stays Yearly. Only what is switched to "every N months" becomes Monthly. Test: identical
  Plan / Yearly / Spending figures before and after the migration.
- Likely a stored side or phrasing on budget amounts and bills (migration 0151 with the rest, synced, behind the 0.5.22
  gate; an older phone ignoring the field stays on today's behaviour).
- Monthly side in Spending: P2 / one-line rules apply when a budget mixes it with other amounts. No "you" in copy.
- **Built** (see "Rulings during build" 22–25 for how it is stored and the bill form's list).

## 9. Plan order and names (owner, 5 Dec 2026, option c)

Mockup `2026-12-05-plan-order-abc.html`, c. The same order for the bar, the legend and the groups below: Debt payments ·
Goal funds · Sinking funds · Fixed budget · Flexible budget · Unplanned. "Goal funding" is "Goal funds" and "Set aside" is
"Sinking funds" (`GOALS_ROW_LABEL`, `SET_ASIDE_LABEL`). "Reserved" stays the word for amounts (the bill page's Reserved,
This month Reserved / Left). Fixed budget and Flexible budget keep their names.

## 10. Gauge stripes all parallel on the page (owner, 5 Dec 2026, T5)

Mockup `2026-12-05-gauge-stripe-look.html`, T5. Every piece stays where it is; the stripes inside "still to pay" are all
parallel on the page (one fixed diagonal, "/"), not laid along the curve; the part over budget takes the other diagonal
("\"); the Yearly gauge is the same component. Why a page-fixed slant was avoided before (3 Dec): one slant crosses the
arc at different angles on its top and its sides, so stripes read as rungs on one part and streaks on another; the owner
prefers the even look of one slant. Drawn as paths in the gauge's own coordinates (bands counted from the ring's centre),
never a CSS/SVG pattern, so they sit the same in Pills and Thin, light and dark, phone and Mac.

**Replaced (owner, 5 Dec 2026, option 1 of `2026-12-05-gauge-stripes-1-4.html`):** option 1 replaces T5's page-fixed
slant because it looked wide on the left and narrow on the right. Every stripe now crosses the band at the same angle,
laid along the arc (gauge-geometry's `stripes`): bills still to pay lean +π/4, so they read "/" at the top of the arc;
the part over budget leans −π/4 ("\"). Period 5.5; share 0.45 for bills, 0.5 for over. Each piece's stripes are
anchored at the piece's end, so they meet the next piece the same way; the pieces stay where they were. One component
draws it everywhere: Spending, Cashflow › Against budget, the Yearly gauge and events, phone and Mac.

## Order

- Step A (no migration expected): sections 1, 3, 4, and the line of section 2.
- Step B: section 5 (migration, gate, sync), which gives section 2 its "reserved" figure.
- Ship A + B together as 0.5.22 (a set-aside line with nothing able to fill it would read as never done).
- Phone first; Mac desk equivalent in the same branch (Mac never weaker).

Copy rules: no "you"/"your", no "before the app", country-neutral. Invented data only in tests and fixtures.

## Rulings during build

Controller's calls made while building (reversible; flagged in the report).

1. **Nested budgets.** A bill or set-aside inside a budget is inside every budget above its category (the nearest and
   each one over it), so every line and box reads it; the gauge counts it once.
2. **A set-aside inside a budget that no amount follows** (e.g. Transport 1.000.000 covering Car tax with its own fund):
   it is part of that budget's money, as the Plan already reads it (Flexible budget = budget − set-aside). What is
   reserved counts in Spent, what is still to reserve in the striped piece, so **Left to spend drops by that month's
   set-aside against today** (today's gauge ignores it). A set-aside a budget amount follows (P2, `fundBillId`) adds its
   month to that budget's "of" and to Budgeted instead, so Left to spend is unchanged there. Lines of their own never
   change Left to spend.
3. **The "above budget" grey line** (case 4) is for unpaid bills only — `Bill 400.000 · 100.000 above budget`, `Bills …`
   for several — measured against what is left once what is still to reserve is kept aside. A set-aside never gets a
   grey line (P2: "No grey sub-line").
4. **Q1 i generalised:** figure = budget − spent − reserved, unless the spending part is over its own share (budget less
   the set-asides, never below nought): then the spending overspend.
5. **More linked than the month's figure** counts only the month's figure in Spending and the gauge (extra is money on
   top, like ＋ Reserve). The sheet shows Reserved capped the same way.
6. **A month already over** shows only what was paid or reserved: an unpaid bill or nothing-reserved set-aside of a past
   month has no line (J2's rule: no bills still to come in a past month).
7. **A bill by weeks** (several occurrences in a month) is one line: its occurrences added, due on the soonest unpaid.
8. **A payment of several bills with no parts** is not split by guessing: its line stays in "No budget yet".
9. **Boxes of only lines of their own** say what the figure is under it: `to pay · due 22 Dec`, `to reserve`, or
   `to pay and reserve`; with nothing left, `of <month total>`. A box with budgets adds ` · bill due 20 Dec` while a bill
   inside them is unpaid (case 1).
10. **T4 sheet:** Every keeps the bill's kind — a bill saving up offers Year and every 2–11 months; a monthly bill shows
    Month (read-only), a bill by weeks its weeks (read-only). Changing that is the bill page's (a fund would end). Due day
    for a monthly bill edits its pay-by day when it has one, else the day it comes out. ✓ with nothing changed writes
    nothing (a typed monthly figure is never worked out again for nothing); a change sends the fund's account with no
    figure, exactly as the bill page's Save does.
11. **This month on every budget sheet** appears when the budget has a line in the month (Spending or Plan); not on the
    Yearly budget's sheet, nor for a category with no budget yet. P2 rows read `Spent 250.000 of 200.000`, `Reserved
    50.000 of 100.000`, `Left −50.000` (Q1 mockup); other budgets `Spent 360.000`, `Left 640.000`.
12. **Months of a fund** are the fund's own months (YYYY-MM as `sinkingProgress` counts them); Spending reads the link of
    the workspace month with the same name. With a month start of 25 the two can be a few days apart; the figures are the
    same monthly figure.
13. **Links are keyed by the transfer's first row** (its edit chain), so an edited transfer keeps its link and a deleted
    one reserves nothing. "Already in the account" marks what the month still needs when it is marked. The key that
    travels (`link`) is an id worked out from the transfer (uuidv5), never its transaction id: a transfer between one
    person's own accounts is private (the capture run's privacy check caught the first version); the real id stays in
    a local `transaction_id` column, sent to her own devices only.
14. **Transfers offered** on a month's page are those into the fund's account from two months before it on, newest first;
    a transfer fully linked elsewhere is greyed with its bill and month. From a transfer, the bills are offered at the
    transfer's own workspace month.
15. **Household:** only the figure travels — a transfer between one person's own accounts never does — so the partner's
    phone counts the link's amount without seeing the transfer. Repair R18 (R17 is feat/family-bill-funds').
16. **Version:** apps/web says 0.5.22 (family-bill-funds says 0.5.21; on rebase keep 0.5.22). Migration 0151 sits after
    0150's gap until family merges.
17. **SetAsideBox** (budgets' own old funds, 0140, under the gauge) is left as it was: R1 concerns bill set-asides; budget
    funds still exist only in shared workspaces awaiting their move. **Replaced (build 261, 5 Dec 2026):** R1 holds for
    them too — the box is gone; a budget's old fund is a set-aside inside its own budget's line (and each budget above):
    its month's mark is Reserved and striped, not Spent, with Reserved / Left on its sheet; the figure, the cap and the
    gauge are as the sheet read them. The Plan's Sinking funds still lists it.
18. **Yearly Plan fold** uses the Fixed budget's fold store with keys `yearly-bills:<id>` / `yearly-budgets:<id>`, so a
    parent folded on one list is not folded on another.
19. **The Mac's Yearly desk** (DeskYearly) is not on main: the Mac runs the same YearlyBudget component, so it has the
    change. If feat/mac-v1 brings a DeskYearly, it should read `yearlyPlanGroups` / `yearlyPlanRowText`.
20. **"≈" look** is the Plan's existing small grey ≈ before the figure on Plan rows; on Spending and Yearly rows it is
    "≈ " in the figure text. The original is written as every amount is (`SGD 200,00`, the app's money format).
21. **A bill with no rate** on Spending (`billsDueBetween` leaves it out) still has no line there; on the Plans it is
    listed with its own figure.
22. **P4 storage:** `budget_amounts.side` and `expense_templates.repeat_side` (migration 0151, raw SQL beside the
    drizzle tables), only ever 'monthly' or null. Null = today's rule (Yearly), so every existing row reads as before on
    update day (test: identical sheet / Plan / Yearly / Spending figures before and after 0151). Saving without saying
    keeps what is stored (an amount by its id); a bill made monthly, weekly or yearly clears it. They travel as fields of
    `budget_amount` (`side`) and `bill` (`repeatSide`); an older build drops them and reads Yearly, so setting 'monthly'
    — or "3 times a year" (every 4, newly allowed on budgets) — in a shared workspace is refused while any phone there is
    below 0.5.22 (`EVERY_SIDE_MIN_APP_VERSION`, "Update cicis on … first").
23. **Words:** every few months with no side reads "N times a year" where 12 ÷ N is whole ("Twice a year", "3 times a
    year", "Once a year"; a budget's old every 2 months reads "6 times a year" and is offered in the list where it sits);
    any other gap keeps "every N months" and stays Yearly. The Plan's grey lines follow ("1.500.000 twice a year").
24. **The bill form's list** keeps its label "Repeats" (the bill page says Repeats) and its values `monthly`, `weeks` and
    `yearly`; the Yearly group also keeps "Every few months" with its Months row, for any gap the list has no row for
    (a bill could be every 2–11 months before) — Yearly, as before.
25. **Plan order c** also renames Spending's old budget-fund box header to "Sinking funds"; the bill page's month list is
    headed "Months" (b1 mockup), its rows still say "Reserved".
26. **5c storage:** no new column. The per-fund cut-off ("from") and a month taken back ("untick") are rows of 0151's
    `set_aside_links` (link 'from' / 'untick', amount 0), beside the transfer links and "Already in the account". They
    travel like links (own devices; the partner once every phone says 0.5.22). The cut-off is stamped once per fund
    (`stampSetAsideTicks`: on open, or after a pull with devices linked) at next month — every month begun by the update
    counts by itself, so nothing moves that day (test: identical saved, account set-aside, Savings and Plan before and
    after 0151). Two devices stamping on different days write two rows; the latest wins on every device once they meet
    (ruling 6: months begun before the last phone or device updated count by themselves, so no figure ever drops the day
    a stamp arrives — e.g. the partner updating in M and the owner in M+3 never leaves three months to tick).
    A fund made from 0.5.22 on (a bill's Sinking fund set, a budget fund moved to its bill) is stamped at its start month.
27. **Core:** `SinkingFundFacts.ticks`; `sinkingProgress.savedMinor` is what was really put by, `planSavedMinor` the plan
    (what it was before), `dueThisMonthMinor` this month's figure plus every earlier month not put by. `rawMinor` /
    `closedMinor` stay the plan, so every recalculation (skip, ＋ Reserve, Save) works from the plan: a month not ticked
    never moves the monthly figure. A month part-linked counts the part.
28. **Readers:** the bill page bar, the account's set-aside and the Wallet (all through `sinkingFundViews.savedMinor`),
    Savings (`billFundReserves`: each month counts what it put by, on its 1st), paid rounds (`fundPaidRounds`: what the
    round held at payment), and so the fund-pays-bill path in the sheet; the shared workspace's reserve rows refresh when
    a link changes. The Plan's Sinking funds row stays the month's plan figure (the Plan plans every month alike);
    Spending's line carries what is owed (`dueThisMonthMinor`) and counts this month as reserved when it began before the
    update.
29. **A month before the update** reads "Reserved · before the update"; its page shows Reserved (before the update) and
    a "Not reserved" row; taken back, "Not reserved · 200.000 left", and the same row reads "Reserved before the update"
    to undo it.
30. **An older partner phone** (0.5.21) knows no ticks: it reads every month as put by until it updates (links and
    stamps are held for it, then sent by R18).
31. **Tests written before B** that test other things (fund sums, their sync, the pot, ruling A) save their bills "as
    before the update" (`test/before-update.ts`, and inline in web's bill-fund-counted-once): their months count by
    themselves, the b1 path. budget-fund-moves and set-aside-links were changed to the new figures.
32. **Rebase:** onto main a0248577 (feat/family-bill-funds merged): kept R17 and R18 side by side, both holds in
    capture.ts, both gates; 0150 and 0151 in order; apps/web 0.5.22.

## Build 261 (owner, 5 Dec 2026)

33. **Every bill and set-aside shows on Spending.** A bill saving up in its own fund whose category has a yearly budget
    was dropped (the month's tree leaves that category out). It is now a line of its own in its parent's box, placed
    from `allLines`; no monthly budget above it holds it and the Yearly budget never does. A bill with no category, or
    one no tree holds, sits in an Other box, last.
34. **R1 for budgets' old funds** (ruling 17 replaced): no Sinking funds box under the gauge.
35. **Gauge stripes, option 1** (section 10 replaced).
36. **Plan › Sinking funds laid out like Fixed budget** (mockup `2026-12-05-sinking-funds-like-fixed.html`, right):
    under parent categories (from `allLines`) on tree lines, each heading its sum a month and folding with its own keys
    (`sinking:<id>` in the Fixed fold store), Other last; every row one line with one grey line "Month · Account"
    ("January, July" for several months), a bill's fund and a budget's old one alike, opening the bill or the budget.

## Build 262 (fix, 5 Dec 2026)

37. **A budget's old fund in a month it marks nothing yet** (the month it was set up in; its first mark is the next):
    the Plan's Sinking funds counted it at its figure (`fundRead.planMinor`) but Spending read 0 — its budget's month and
    mark are 0 there — so Government & taxes read "0 of 0" with Motor vehicle tax and Land & building tax at 0.
    Spending now reads it as the Plan does (`budgetFundsToReserve`): a set-aside of that figure inside its budget's line
    (and each budget above), Reserved 0, all of it still to reserve; in Budgeted and the striped piece once, so Left to
    spend is as it was (as a set-aside a budget amount follows). With no budget line over it (not expected: its own budget
    is always monthly), a striped line of its own in its parent's box that opens its budget. A month already over counts
    none of it. A month it marks reads as before: the mark is the month, reserved by itself.
38. **Why the old budget funds never moved (fix, 5 Dec 2026).** The move runs on every open (and after every pull of
    the owner's own devices); in a personal workspace every realistic shape moves (a yearly amount alone, beside a
    monthly one, under a parent with or without a budget, beside a yearly bill). In a shared workspace it waits until
    every other device there says 0.5.21 — and the owner's linked Mac stands by in each shared workspace (Link my
    devices, Drop 5) without ever syncing it, so its device row there keeps the version of the day it stood by, on every
    phone, for good (only a device writes its own row). Every gate of the workspace read that row: the move, and the holds
    of bill funds, set-aside links and the rest, waited for ever and said nothing (`behind` is shown nowhere). On the
    owner's phones a device of hers now reads at the newer of its row and what it says in her own channel
    (`bookDeviceVersionsTx`); a Mac really behind still holds. The partner's phone still reads her Mac at its row: the
    standby device should say its version in the workspace's log (its own row, C1 allows it) — a Mac build change, open.

## Build 263: fund lines, A1 (owner picked A1 on 5 Dec 2026)

Mockup `docs/mockups/2026-12-05-fund-fully-saved-3.html`, column A1. A bill's own fund and a budget's old fund alike.

39. **A normal month:** a fund line's figure is what is left to reserve, month − reserved, "of" the month, the ring
    reserved ÷ month (287.200 of 587.200, 51%). Already so; pinned by tests.
40. **Reserved more than its month:** left 0, never minus; ring and percent stop at 100%; never red or over in the box,
    the line or the gauge. The gauge counts min(reserved, month), so reserving more never grows Spent or the over piece
    nor lowers Left to spend below what exactly 100% reserved gives. Already so (`spendingBills` caps what is reserved at
    the month); pinned by tests. The extra counts toward later months as 5c does.
41. **Fully saved:** the fund already holds its whole round, so this month's figure is 0. Its line reads 0 with a full
    striped bar, "of" the round's target, ring 100% (a box holding only it: "0 of 1.200.000", 100%); inside a budget the
    target is added to the line's "of" and to Reserved, so what is left is as it was. The fund's sheet agrees (T4 and a
    budget's This month: Reserved = target, Left 0). A bill's fund: `monthBillItems` gives `fullySavedMinor` for this
    month and months to come up to its due month. A budget's fund: `budgetFundsToReserve` gives it when the month's mark
    (or the first one, before it begins) is 0 and it holds the amount (with what it paid that month, in its due month),
    in any month, one over too. Once the round is paid and the next begins, it reads as a normal month again.
    **Box figures may include a fully saved fund's target, while the gauge counts only this month:** a fully saved fund
    adds 0 to this month's Budgeted, Spent and still to reserve — it was saved in earlier months.

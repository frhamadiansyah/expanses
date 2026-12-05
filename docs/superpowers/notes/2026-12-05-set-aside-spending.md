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

## Order

- Step A (no migration expected): sections 1, 3, 4, and the line of section 2.
- Step B: section 5 (migration, gate, sync), which gives section 2 its "reserved" figure.
- Ship A + B together as 0.5.22 (a set-aside line with nothing able to fill it would read as never done).
- Phone first; Mac desk equivalent in the same branch (Mac never weaker).

Copy rules: no "you"/"your", no "before the app", country-neutral. Invented data only in tests and fixtures.

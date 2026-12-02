# Left to spend gauge (J2 + V4b) — build report

Branch `feat/left-to-spend-gauge` from main 4bd6a54d. Not merged, not pushed.

## What was built

- **One reckoning** — `apps/web/src/features/budget/left-to-spend.ts` (`leftToSpend`, pure, 11 unit tests):
  Left to spend = Budgeted − Spent − Bills still to pay.
  - Budgeted = outermost budgets of the month (`budgetProgress.capsMinor`, = `sheet.capsTotalMinor`), bills inside those budgets included. Plan untouched.
  - Spent = what those budgets saw go out, paid bills included at what they really cost.
  - Bills still to pay = planned amount of the month's bills (`planBillsFor(month)`, the Plan's own Fixed budget list) that are not paid, not skipped/paused, due inside the workspace's month, in a category a budget covers.
  - Example 7.000.000 − 2.200.000 − 700.000 = 4.100.000 is a test (and the e2e month).
- `PeriodBill.paid` (core) set by `billsDueBetween` (db) from the bill's state; Plan's Fixed budget and Until payday's pot count bills exactly as before (db test added).
- `useLeftToSpend(month, lines)` (budget/queries.ts) feeds both screens; `BudgetProgress` gained optional `billsToPayMinor`.
- **One gauge** — `BudgetGauge` redrawn to V4b; pieces laid out by a pure `gauge-pieces.ts` (9 unit tests): green left, one gap, grey stripes (bills to pay) joined to solid grey (spent); round outer ends only in Pills (half-disc caps; green's own round cap tucks under the knob), Thin square with the knob a tick; tiny pieces get a 3px sliver. No legend.
- **Over budget (O1)**: no green, no knob; from the left the part over in ink-3 grey, darker, striped the other way (−45°), a surface-coloured tick at the budget, then the bills' stripes and spent inside the budget. Label stays "Left to spend", figure "−Rp 400.000" in plain ink (screen reader: "Over budget by …").
- **Budget › Spending**: top card = the same gauge; ‹ month › inside the card at its top (M2); tap on the gauge still opens Month so far. Essential · Lifestyle · Debts & savings box removed (NeedsBox.tsx deleted; split-view helpers kept, still used by Income p2/Health/tests). Budget boxes unchanged. Plan tab unchanged.
- **Cashflow › Expense › Against budget**: same gauge, same J2 numbers.
- Tokens `--gauge-spent`, `--gauge-bills`, `--gauge-bills-ground` (light + dark).

## Rulings made

1. **A bill no budget covers is not counted** (neither in Budgeted nor Spent, so not in Bills still to pay). Budgeted is the budgets, not Plan's Fixed + Flexible, so a bill outside every budget stays on the Plan/Bills pages only.
2. Bills = the Plan's Fixed-budget list for that month; a sinking fund's "· reserved" set-aside is not a bill to pay and is left out; a funded bill's "· not reserved" shortfall counts if unpaid. A bill a budget's own fund pays this month is already removed by `plannedBillsBetween`.
3. **Past months (changed after review, 2 Dec)**: a month already over counts NO bills to pay — its gauge is Budgeted − Spent (its bills are not even read). This month and months to come keep bills to pay.
4. Over figure: "−Rp X" under "Left to spend", in plain ink — the gauge's own 6.2c wording (also the budget rows' and the event plan's), O1's no-colour rule. The old Spending card said "Over by Rp X"; Cashflow said "−Rp X" in red. Kept "−" so the event gauge's words do not change.
5. Left-to-spend figure in `--mean-good-ink` (darker green, as V4b); arc green `--mean-good` (palette's good).
6. Event "Against the plan" uses the same component, so it now draws green = left of the plan, grey = spent (it has no bills).
7. Month so far kept: tap the gauge (no chevron drawn, as in the M2 mockup).
8. Budget boxes keep their own figures (e.g. Utilities "800.000 of 2.000.000" while 700.000 of its bills are still to pay); boxes and gauge do not add up — as the owner's J2 note says.

## Review fixes (after the first hand-back)

- `planBillsFor` takes `{ sheet }`; `useLeftToSpend(month, sheetQuery)` reads the bills with the screen's own sheet (no second sheet read). The reading is null until sheet and bills are both in (Spending and Against budget wait, as they waited for the sheet). Keyed on the sheet's `dataUpdatedAt` and disabled while the sheet query is invalidated, so after a write (all queries invalidated at once) it never re-reads bills against the old sheet; the last reading of the same month stays as placeholder until the new one is in — no bill in both Spent and Bills to pay.
- Spent below nought (refunds above spending) is clamped to 0 in `gaugeSpent`/`gaugeLeft` and in `leftToSpend`: Budgeted 1.000.000, Spent −200.000, Bills 1.100.000 reads Spent Rp 0, −Rp 100.000, arc 100.000 over.
- Past months: see ruling 3.

## Tests

- vitest apps/web: 382 files / 4086 tests pass (before the last gauge-text tweak); after it, transactions+budget+events+essential-split 93 files / 1217 pass. packages/core 2373 pass; packages/db planned-bills/payday-pot/until-payday/bills-in-month pass (+1 new). tsc apps/web clean.
- e2e (E2E_PORT=5401, workers=1), budget/cashflow/gauge/chart-shape/palettes/over-budget/saved-so-far/month-starts-on/until-payday/event-plan/events/essential-split/health-ratios/left-to-spend on both projects: 117 passed first run; the spec failures caused by this change were fixed and re-run green (41 passed + the two health rows).
- Still failing, and failing on main 4bd6a54d too: event-plan.spec 411/603/754 and phone-event-plan:43 (plan hero status "+Rp 300.000 ▼" vs "▼ Rp 300.000 saved"), phone-cashflow-in-out:41 (card statement lacks "Credit card payment"), health-ratios-combinations row 7 (discard-changes sheet intercepts Next month). Known: health-ratios:12, phone-until-payday:47.
- Note: several existing specs write into docs/mockups unconditionally (phone-essential-split, cashflow-overview shots, split-trip, money-flow); those overwritten PNGs were restored, not committed. phone-budget-split-one's unconditional screenshots were removed.

## Mac branch (feat/mac-catalyst) after merging main

1. `BudgetGauge.tsx` conflicts: re-apply Mac's `plain` prop on the new V4b drawing (16px arc, no knob/tick, viewBox cropped to the arc — allow for the Pills half-disc end caps — no figures under, figure ink).
2. `DesktopBudgetBoxes.tsx` › `MonthBudgetBox`: pass `billsToPayMinor` in the progress it builds (e.g. `useLeftToSpend(month, sheet.lines).billsToPayMinor`) so the Mac gauge shows J2; decide with the owner whether `gaugeOf`/`DeskGauge.leftMinor` and the table's Total budgeted Left also take bills still to pay off, and whether the box lists a "Bills to pay" line.
3. `BudgetPage.tsx`: Mac split it into `BudgetPage` → `PhoneBudgetPage`; carry main's `LeftToSpendCard` (month inside the card, gauge toggle for Month so far), the `useLeftToSpend` reading, and the removed NeedsBox into `PhoneBudgetPage`. `NeedsBox.tsx` is deleted on main: drop its import on Mac.
4. Mac's own Spending split box (DesktopBudgetBoxes' Essential · Lifestyle split): the owner's option 1 was about the phone's Budget › Spending; ask before removing it from the Mac page (paid tier).
5. `e2e/budget.ts` `monthSoFar`: keep Mac's desk branch, use main's `left-to-spend-toggle` for the phone branch. Mac copies of phone-over-budget-o1 / phone-saved-so-far take main's versions.
6. `tokens.css`: main adds `--gauge-spent/-bills/-bills-ground` (light + dark) beside `--ph-track`; check they land in Mac's token blocks too.
7. No migration or version gate: no Mac build needed for compatibility, only for the look.

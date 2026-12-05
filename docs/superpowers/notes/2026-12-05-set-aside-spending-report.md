# Bills and set-asides in Spending — build report (5 Dec 2026)

Branch `feat/set-aside-spending` (from main 22fb6c52), worktree `.worktrees/set-aside-spending`. Requirements:
`2026-12-05-set-aside-spending.md` (rulings made while building are at its end, "Rulings during build").

## Status

| Item | State |
| --- | --- |
| Step A (sections 1–4): bills in Spending, D5 line, P2, Q1 i, T4, This month on every sheet | built, tested |
| Step B (section 5 as first written) + option c (5b): links, Already in the account, sync, R18 | built, tested — links are a confirmation only |
| 5c: B + b1 (saved counts only ticked months, cut-off per fund) | **not built** |
| 6: Yearly Plan like the Monthly Plan (+ "next: March 2027" rows, also on Yearly Spending) | built, tested |
| 7: bills in another money (≈ + original; no rate = original alone, not counted) | built, tested |
| 8: P4, the Every list decides Monthly or Yearly | built, targeted tests (round 2) |
| 9: Plan order c, "Goal funds" / "Sinking funds" | built, targeted tests (round 2) |
| 10: gauge stripes parallel on the page (T5) | built, targeted tests (round 2) |

Not ready to ship as 0.5.22 until 5c is built (after feat/family-bill-funds merges and this branch is rebased).

## Round 2 (P4, Plan order c, T5)

- **P4 storage:** `budget_amounts.side` and `expense_templates.repeat_side`, added to the same migration 0151, only ever
  'monthly' or null; null = today's rule (Yearly), so update day moves nothing. Core `amountSide` / `billSide` read it (a
  fund still wins). Travels as the `side` field of `budget_amount` and `repeatSide` of `bill`; an older build drops it
  and reads Yearly, so setting 'monthly' (or every 4 months, "3 times a year", newly allowed) in a shared workspace is
  refused while any phone there is below 0.5.22 (`EVERY_SIDE_MIN_APP_VERSION`). Files: core `budget/yearly.ts`,
  `budget/amounts.ts`; db `repos/every-side.ts`, `budgets.ts`, `expense-templates.ts`, `budget-split.ts`,
  `planned-bills.ts`, `sync/shared-entities.ts`, `sync/events/version.ts`; web `frequency-form.ts`
  (`AMOUNT_UNIT_GROUPS`, `times-N` units), `cap-sheet-state.ts`, `CapSheet.tsx` (optgroups), `bills/bill-every.ts`,
  `BillFormPage.tsx`, `bill-line-form.ts` / `BillLineSheet.tsx`, `plan-view.ts` (words). Rulings 22–24 in the note.
- **Plan order c:** `planBox` rows and bar, and PlanTab's groups: Debt payments · Goal funds · Sinking funds · Fixed
  budget · Flexible budget · Unplanned; `GOALS_ROW_LABEL` = "Goal funds", `SET_ASIDE_LABEL` = "Sinking funds" (also the
  Until payday pot's row and Spending's old budget-fund box). No Cashflow/Health/Mac screen used the old words.
- **T5:** `gauge-geometry.ts` `parallelStripes` (bands counted from the ring's centre, one page diagonal: "/" still to
  pay, "\\" over), used by BudgetGauge for Spending, Cashflow › Against budget, the Yearly gauge and events. Rendered
  and looked at; geometry tests for one slant everywhere, same bands for the same place, cover and the other diagonal.
- **Targeted tests only (machine kept quiet):** core budget-yearly (+5); db every-side (update-day identical figures,
  monthly amount and bill, every 4), sync/every-side-sync (travels; refused with a 0.5.21 partner), plus
  set-aside-links*, spending-bills, yearly-plan-rows, plan-bills-monthly, budget-amounts, budget-funds, the budget/bill
  sync files, shared-entities, self/tables — all pass; web budget, bills, transactions, wallet: 101 files, 1282 tests,
  all pass. Typecheck clean. **No full db/capture suite and no e2e since round 1.** e2e specs updated but not run:
  phone-budget-amounts and phone-budget-sheet-tidy now pick "times-2" (twice a year, the side those tests meant),
  phone-budget-plan-fixed's legend/heading order, phone-until-payday's "Goal funds", the gauge spec's comment.
- Test-only finding: two older-schema simulations (set-aside-links-sync, budget-amounts-sync) rebuild a table without
  0151's P4 columns while this build's entities name them; a real older build never writes them. Both helpers adjusted.

## What was built

### Step A (sections 1, 2-line, 3, 4)

- **Option 1** — every bill of the month shows in Budget › Spending by itself:
  - `apps/web/src/features/budget/spending-bills.ts` (pure): places each bill/set-aside inside every budget above its
    category, or as a line of its own; P2 one figure (left to spend + left to reserve); Q1 i overspend; case 4 grey line;
    what own lines add to the gauge; what own bill lines take out of "No budget yet". Tests: the seven cases of the
    mockup, Q1 i, past months, nested budgets, over-linked months (`spending-bills.test.ts`).
  - `packages/db/src/repos/spending-bills.ts` `monthBillItems`: the month's bills from the Plan's own reading
    (`planBillsFor`), each with what its payments came to by category (less what its own fund held — new
    `billFundTaken` on the sheet result), and set-asides at what the fund puts aside this month with what is linked.
  - `left-to-spend.ts`: `leftToSpend(…, extra)`; `queries.ts`: `useMonthSpending` (Left to spend + placed bills from one
    reading; `useLeftToSpend` reads it, so Cashflow › Against budget is the same reckoning).
  - Boxes: `budget-boxes.ts` (`spendingBoxes`, `lineSums`, `boxSums`, `boxOfLine`), `BudgetBoxes.tsx` (box per parent
    with own lines; solid/striped bar; grey note), `budget-tree.ts` (`noBudgetGroups` leaves out bill-line payments),
    `BudgetPage.tsx`.
- **T4** — `BillLineSheet.tsx` + `bill-line-form.ts` (pure, tested): Amount / Every / Paid in (or Due on), saved on the
  bill through `saveExpenseTemplate` exactly as the bill page saves; grey line `… a month until September · into …`;
  `This month · December`: Reserved/Left (set-aside) or Paid/Left (bill). Nothing written when nothing changed.
- **Every budget sheet** (`CapSheet.tsx`): read-only `This month · <Month>` — Spent / Left, plus Reserved for P2
  (`Spent 250.000 of 200.000`, `Reserved 50.000 of 100.000`).
- Mac: the Mac app runs the same `BudgetPage` / `CapSheet` (no separate desk Budget screen exists on main), so it has
  every change; the sheets are the same `Sheet` component it already uses.

### Step B (section 5 as first written + option c)

- Migration **0151** `set_aside_links` (template_id, bill_month, link = transfer's first transaction id or `held`,
  amount_minor, created_at); replicate table for Link my devices.
- `packages/db/src/repos/set-aside-links.ts`: `linkSetAside` (as much as the month needs from what is free of the
  transfer; split across bills), `markSetAsideHeld` ("Already in the account"), `unlinkSetAside`, `setAsideMonths`,
  `setAsideTransfers`, `setAsideChoicesForTransfer`, `reservedByBillMonth`. Keyed by the transfer's edit-chain root: an
  edited transfer keeps its link, a deleted one reserves nothing.
- Household: entity `set_aside_link` (composite key, revivable), held while any phone in the book says < 0.5.22
  (`SET_ASIDE_LINKS_MIN_APP_VERSION`, sync/events/version.ts), sent by repair **R18** once every phone reads it
  (`sync/set-aside-links.ts`, `capture.ts`, `repairs.ts`, `shared-entities.ts`).
- UI (`apps/web/src/features/bills/SetAsidePages.tsx`, `set-aside-words.ts`): bill page "Set aside by month" group;
  `/bills/$billId/link?month=` opens the option-c page for a funded bill (Already in the account on top, transfers into
  the fund's account under it, ✓ to take back); a transfer's receipt gets a Bill row (`Car tax · December · set aside`)
  opening `/transactions/$transactionId/set-aside`.
- The link key that travels is an id worked out from the transfer (uuidv5), never its transaction id: the capture run's
  privacy check caught the first version sending a private transfer's id. The real id is a local `transaction_id`
  column (replicated to her own devices, never to the partner).
- apps/web version **0.5.22** (package.json + lock).

### 6 and 7 (Yearly Plan, other money)

- `packages/db/src/repos/yearly-budget.ts`: `nextDue` (first month due after the year, for a row due in none of its
  months — figure 0, never added) and `original` (a bill in another money: its own figure; `noRate` when no rate — the row
  stays, adds nothing, and the money is named as before). `planned-bills.ts`: `noRate` bills listed apart.
- `yearly-view.ts`: `yearlyPlanGroups` (Yearly bills / Yearly budgets under parents, via the Fixed budget's
  `fixedBillGroups`), `yearlyPlanRowText`, `yearlyDueWords`, `nextDueWords`; `yearlyRowText` reads "—" and "next: …"
  on Spending. `YearlyBudget.tsx` `YearlyPlanSide` draws both groups with BudgetHeading / BudgetTreeRow and the Fixed
  fold (keys `yearly-bills:<id>`). Labels in `plan-names.ts`.
- `plan-view.ts` `fixedBillText(…, noRate)`: ≈ and the original on the grey line for a monthly bill in another money.
  Spending's own bill lines carry `original` (`monthBillItems`) and read "≈ 600.000" with the original under the bar.
- DeskYearly does not exist on main; the Mac runs the same YearlyBudget component.

## Not built: section 5c (B + b1)

What it needs (my estimate: a plan of its own, a day's work with tests):
1. Core: `sinkingProgress` takes the ticked months (and a cut-off month); a begun month adds only when ticked or at/before
   the cut-off and not taken back. `monthlyMinor`/recalc must not move because a month is unticked.
2. A per-fund cut-off stored once (record-first, earliest wins) — a `sinking_funds` column or a row, written by the first
   0.5.22 open of the fund's holder; replicate to own devices; for the partner it must travel with the `bill_fund`
   entity, which only feat/family-bill-funds adds. Building it before that merges means conflicting edits in
   sinking-funds.ts / capture.ts / shared-entities.ts.
3. "Not reserved" for a month before the cut-off: a link row of its own (e.g. link = `not-held`, amount 0) that the reader
   treats as unticking — fits 0151's table.
4. Readers: `sinkingFundViews`, bill page bar, Plan Set aside, `flow-saved` / `billFundReserves`, `wallet-balance.ts`,
   `fundPaidRounds` (held at payment), the fund-pays-bill path in the sheet, Spending (carry unticked past months).
5. The update-day test: same db before and after migration, identical saved / Savings / Wallet for every fund.

Until then, Spending's Reserved figure (links) and the fund's saved total (plan) are two different numbers: the set-aside
line can read "to reserve" while the bill page bar already counts the month.

## Not built: section 8 (P4)

Proposed storage (not written yet): a nullable `side` column on `budget_amounts` and on the bill's repeat row
('monthly' only when "every N months" is picked in the new list; null = today's rule, so update day moves nothing and an
older phone that drops the unknown field keeps today's reading), carried as a field of the `budget_amount` and `bill`
entities behind the 0.5.22 gate; core `amountSide` / `billSide` read it (a fund still wins). Then the grouped Every
picker in CapSheet, BillFormPage and the T4 sheet, the "N times a year" words, and the before/after-migration test.
Roughly a day with tests; it does not depend on feat/family-bill-funds, 5c does.

## Tests

- Typecheck: apps/web and packages/db clean (packages/core's own test files have 2 type errors already on main:
  budget-amounts.test.ts:122, points-mcc.test.ts:40).
- apps/web vitest: **393 files, 4185 tests, all pass** (new: spending-bills, bill-line-form, budget-boxes additions,
  yearly-view additions, plan-view foreign bill, set-aside-words).
- packages/db default run: 7 failures, exactly the known list (database ×3, income-categories ×2, self/link fourteen days
  ×2). New tests pass: spending-bills, set-aside-links, sync/set-aside-links-sync, yearly-plan-rows; budget-fund-moves'
  "max version is 149" changed to "149 is recorded" (0151 is now the highest).
- packages/db capture run: known failures (database ×3, income-categories ×2, budget-funds ×1, category-order ×1,
  statement-cover-recorded ×1) plus workspace-put-away-review's "2.000 moves … well under a second" (a timing test; it
  ran while the e2e builds were running on the same machine — worth one rerun on a quiet machine). My sync test failed
  there first on the privacy check (a private transfer id in the outbox); fixed, and it passes in both runs now. The
  rest of the capture run was not rerun after the fix (it takes ~40 minutes).
- e2e (phone, port 5461): new `phone-budget-spending-bills.spec.ts` (2 tests: the seven-case screen + T4 + This month;
  linking from the transfer, the month page, Already in the account and taking it back) pass. Budget/yearly/fund specs
  (phone + chromium): all pass except phone-until-payday:47 and phone-yearly-bills:34 (known) and chromium
  `budget-plan-no-dates.spec.ts:35`, which expects a yearly bill with no fund in Fixed budget (4.550.000) — stale since
  5A moved such bills to the Yearly budget on main; not touched by this branch's Plan code. Worth fixing on main.
- Screens looked at: Spending with bill/set-aside lines, the T4 sheet, the option-c month page, the transfer's Bill
  picker, the Yearly Plan.

## Unsure / for the owner

1. Ruling 2: a budget covering a funded bill that no amount follows now loses that bill's month from Left to spend
   (the Plan already counts it so). This changes the gauge for such setups on update day.
2. The capture run's put-away timing test (above).
3. 5c and P4 are not built; 0.5.22 should not ship without them unless the owner says so.
4. Rebase onto main after feat/family-bill-funds: expect conflicts in apps/web/package.json (keep 0.5.22),
   package-lock.json, sync/capture.ts (both add a hold), sync/repairs.ts (R17 vs R18 blocks), shared-entities.ts
   (both add entities + NEVER_SYNCED_COLUMNS), sync/events/version.ts (both append a gate), budget-fund-moves.test.ts.
   5c's cut-off should then be a field of family's `bill_fund` entity.

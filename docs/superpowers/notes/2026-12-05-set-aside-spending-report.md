# Bills and set-asides in Spending — build report (5 Dec 2026)

Branch `feat/set-aside-spending` (from main 22fb6c52), worktree `.worktrees/set-aside-spending`. Requirements:
`2026-12-05-set-aside-spending.md` (rulings made while building are at its end, "Rulings during build").

## Status in one line

**Step A is built and tested. Step B is built as first specified (links are a confirmation only); the owner's later B +
b1 decision (section 5c: a fund's saved total counts only ticked months) is NOT built** — it changes the core fund math
and every reader of it, and needs the cut-off to travel with the bill fund entity that feat/family-bill-funds adds.
Not ready to ship as 0.5.22 until 5c is built or the owner accepts confirmation-only links for now.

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
- apps/web version **0.5.22** (package.json + lock).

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

## Tests

(Filled in below from the final runs.)

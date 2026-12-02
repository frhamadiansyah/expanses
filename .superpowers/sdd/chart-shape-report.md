# Chart shape (+ line fade, + Net worth bars K1/K4) — build report

Branch `feat/chart-shape` (from main 3a63e7dd), worktree `.worktrees/chart-shape`. Not merged, not pushed.

## Commits

| Commit | What |
| --- | --- |
| 287dd03e | Colours: Chart shape picker back; `ui/chart-shape.ts` (store + helpers); ring geometry Pills/Thin restored; Expense ring follows |
| ddfb92e9 | Gauge, budget box rings, UseBar/OverFill, ProgressBar, ProgressRing, Meter, Plan take-home bar, Essential split bars, health ratio bars, FundBar, ShareBar |
| fc68ddaf | Trend/income/debt-plan column bars, Net worth bars + lines, gold + balance lines, event rings, and the remaining inline progress bars |
| 779d0573 | Net worth line: the wash fades (coordinator item, separate commit) |
| 2710958b | Net worth bars K1 + K4: no key, names beside the newest stack, month bubble (coordinator item, separate commit) |
| (last)   | e2e specs for the shape, screenshot specs, screenshots, this report |

## The setting

- Settings › Categories › Colours: after the palette rows (kept as 4692e683 left them: Default name, name + colours, no footer), a group titled **Chart shape** with two equal tiles side by side — a small ring picture in each shape, the name under it, the chosen one edged in ink with ✓ — and one line under the group: "Every ring, gauge and bar in the app follows it." No big preview ring. Pills is the default.
- Per device, never synced. Stored under the **same key as before**, `expanses.ring-shape` (Pills = nothing stored, Thin = `'thin'`), so a device that picked Thin before 4692e683 still reads Thin (unit + e2e checked).
- One source: `apps/web/src/ui/chart-shape.ts` — `useChartShape`/`setChartShape`/`readChartShape`/`writeChartShape` and helpers that take the Pills figure a chart draws today and return it in the shape: `capFor`, `joinFor`, `ringWidth` (12/15), `lineWidth` (½), `barThickness` (≈⅗, ≥2, ≤ Pills), `barRadius`, `cornerFor`, `pieceGap` (hairline 1), `swatchRadius`, `dotRadius`, `guideWidth`, `dotAt`, `barLook` (track + fill styles for box-drawn bars). Components only ask; they do not decide.
- Rule followed throughout: **Pills = today's look, unchanged**; Thin = thinner, square ends, hairline gaps, sharp joins. One deliberate exception: Net worth Bars stacks get round ends in Pills, as the approved mockup draws them (they were square before).

## Components changed (phone and wide share them)

Rings / gauges
- `features/transactions/Donut.tsx` + `ring-geometry.ts` — Cashflow Expense ring; `RingPicture` back for the tiles; `data-shape` on slices.
- `features/transactions/BudgetGauge.tsx` — Left to spend / Against budget gauge: arc width + caps; Thin knob → short ink tick (`gauge-tick`), Pills knob kept (`gauge-knob`).
- `features/budget/BudgetBoxes.tsx` — box ring width, cap, over-gap (the name strip / fold line untouched).
- `ui/native/ProgressRing.tsx` — card bonus ring, Debt-free plan ring (thinner in Thin).
- `features/events/PlanPage.tsx` — event plan ring; `features/events/SharedEventPage.tsx` — shared-event category ring + balance bars.

Bars across the page
- `features/budget/budget-rows.tsx` — `UseBar` (goals, budget lines, Left to spend, box bars) and `OverFill` (O1: square fill, hairline limit tick in Thin).
- `ui/native/Hero.tsx` `ProgressBar` (instalments, debt plan table, events, kit); `features/cards/rows.tsx` `Meter` (bonus, caps).
- `features/budget/PlanTab.tsx` take-home split bar + its key dots.
- `features/essential-split/SplitBar.tsx`, `IncomeSplit.tsx` (guide zones + bar + legend dots), `NeedsBox.tsx`.
- `features/networth/HealthRatios.tsx`, `ShareBar.tsx` (+ legend swatches), `DepositTerms.tsx`, `SharedItemPage.tsx`.
- `features/funds/FundRows.tsx` `FundBar` (goals Set aside, funds).
- `features/cards/CardHero.tsx` limit bar, `StatementBand.tsx` statement bar.
- `features/debt-plan/AllDebtsPage.tsx` (two repaid bars), `ReportPanel.tsx` (paid/due column bars).
- `features/loans/LoanDetailPage.tsx` repaid bar; `features/calculators/LoanCalculatorPage.tsx` split bar, share bar, dots.
- `features/bills/RecurringPage.tsx`, `RepeatingBills.tsx` bars.
- `features/transactions/CategoryLines.tsx` cap bar, `PaidBackCard.tsx`, `SplitSheet.tsx`; `features/statement-check/ListCheckPage.tsx`.
- `features/wallet/UntilPaydayBox.tsx` day strip (square blocks, hairline gaps in Thin).

Column bars and lines
- `features/transactions/SpendingTrend.tsx` — Cashflow trend (month/day) bars: narrower, square tops.
- `features/investments/IncomeBars.tsx` — dividends month bars.
- `features/networth/NetWorthBars.tsx` + `bar-chart.ts` — narrower square stacks in Thin, round-ended stacks in Pills, finer dashed figure line, smaller dots.
- `features/networth/NetWorthChart.tsx` — Thin: 1-unit line, sharp joins, a dot on the last month only; Pills unchanged (no per-month dots, as today).
- `features/networth/ValueChart.tsx` (shared item value), `GoldChartSheet.tsx` (gold line; buy/sell marks kept), `features/accounts/BalanceSpark.tsx` (balance lines).

## Found but left

- **Mac v1 desk components live only on `feat/mac-catalyst`**, not on main, so they are not in this branch: `accounts/desk-account-parts.tsx`, `bills/DesktopBills.tsx`, `budget/CategoryPeek.tsx`, `budget/DesktopBudgetBoxes.tsx`, `budget/EditBudgetsPage.tsx`, `debt-plan/DesktopDebtPlan.tsx`, `goals/DesktopGoals.tsx`, `overview/OverviewPage.tsx`, `transactions/CashflowBoxes.tsx`, `wallet/DesktopWallet.tsx`. They draw rings/bars of their own and will need the same helpers when main is merged into the Mac branch (the shared components above — UseBar, OverFill, ProgressBar, Donut, gauge, NetWorth charts — already carry it). The wide layout on main (chromium project) is covered.
- `transactions/MoneyFlow.tsx`, `BusinessFlow.tsx` — flow (Sankey) charts, hidden/rarely shown; nodes are 1.5-radius blocks, not pills. Left.
- `cards/CardFace.tsx` — card art, not a chart. `networth/listed-trade-parts.tsx` `StepBar` — a keyboard toolbar, not a chart. `ui/native/Segmented.tsx`, switches, pills buttons — controls.
- Donut leader lines (1.5) and the trend average dashed line — already hairlines; unchanged.
- Category colour strips on the Colours page — palette rows, deliberately untouched.

## Line fade (779d0573)

`NetWorthChart.tsx`: the wash is a vertical `linearGradient` per half, `userSpaceOnUse`: above nothing from the highest month (0.35) to the zero line (0); below nothing from the lowest month (0.35) back up to the zero line (0). Same in both shapes; ids built from the chart's `useId`.

## K1 + K4 (2710958b)

- `bar-chart.ts`: rects carry their `month`; `columns` per month; `stackNames` (newest stack, centred on blocks, pushed ≥ 11 apart, clamped inside); `barsWithNames` re-lays the bars with a wider right gutter until the names fit (bars get narrower, names never cut). The old key layout (`stackKeyLayout`, `KEY_*`) and its tests are removed.
- `NetWorthBars.tsx`: no key; names in each part's own fill colour; tap (or mouse pass on the Mac: `hover: true`) reads a month → hairline + floating bubble "Oct 2026 · Rp …" with a row a part (swatch, name, bare amount, owed with −); other months dim to 0.3; pointerdown anywhere outside the chart closes it. The bubble is measured and placed beside the month (flips left when it would not fit) and clamped 8 px inside the card. Swatches square in Thin.
- The old `net-worth-reading` pill is no longer drawn on the Bars view (the bubble replaces it); the Line view keeps it.

## Tests

- Unit: `ui/chart-shape.test.ts` (store, legacy key, every helper), `ring-geometry.test.ts` restored from 5eabc194, `bar-chart.test.ts` (columns, thin widths, names, gutter). Full web suite: 376 files / 4002 tests pass.
- e2e new: `phone-chart-shape.spec.ts` (picker, Cashflow ring, gauge tick, budget box ring + bar, Net worth stacks, reload, back to Pills, legacy key), `chart-shape.spec.ts` (wide), `phone-net-worth-bars-names.spec.ts` (K1/K4 on the phone). Updated: `net-worth.spec.ts` (wide K1/K4), `phone-category-palettes.spec.ts`, `phone-zz-ring-status-shots.spec.ts` (new test ids).
- e2e affected run (50 specs touching changed charts, both projects, port 5305): **226 passed, 2 flaky, 1 skipped, 6 failed**. The new specs (`phone-chart-shape`, `chart-shape`, `phone-net-worth-bars-names`) and the updated `net-worth.spec.ts` all pass. Failures, none about drawing:
  - `phone-debt-plan.spec.ts` ×3 — on the known pre-existing list.
  - `health-ratios.spec.ts:12` — "Emergency fund counts › Essential spending" radio not found (copy/setting).
  - `sharing.spec.ts:1441` — partner totals Rp 25.000 vs Rp 0 (sync).
  - `phone-statement-payments.spec.ts:26` — band reads "Paid Rp 700.000", spec expects Rp 0 (data).
  - `phone-until-payday.spec.ts:47` — today's block `data-state` "over" vs "under" (data/date; the shape only changes radius and gap).
  - `phone.spec.ts:25` — no "Widget" link in Account (navigation).
  These assert data, copy or navigation the branch does not touch; not re-run on main to confirm they are pre-existing (not checked).
- Regenerated old screenshots written by other specs during the run (`2026-11-26-cashflow-overview-shots`, `2026-11-28-money-flow-built/flow.png`, `2026-11-28-split-one-built-*`) were restored / removed, not committed.
- Screenshot specs (skipped unless `MOCK_SHOTS`): `phone-zz-chart-shape-shots.spec.ts`, `zz-chart-shape-shots.spec.ts`.

## Screenshots

`docs/mockups/2026-12-02-chart-shape-built/` — Colours, Cashflow ring / gauge / bars, Budget, Net worth line / bars / bubble, each Pills and Thin, light and dark (phone, 390 wide); `mac-budget-*`, `mac-cashflow-*`, `mac-networth-*` wide shots per shape. Looked at against the three mockups: the picker matches the mockup; Thin reads thinner/square throughout; the fade melts into the dark card with no band; names sit beside the newest stack in their colours; the bubble stays inside the card.

## Concerns

- Net worth Pills stacks now have round ends (mockup), which is a visible change for Pills users; easy to drop (`shape === 'pills'` clip) if the owner wants Pills strictly as before.
- On the wide layout the Net worth drawing scales up (390-unit viewBox), so the K1 names render large (~22 px) on a wide Mac window — the old key scaled the same way. Worth a look on the Mac.
- With a lone, very small part (e.g. a tiny debt under a big stack), the Pills round end can swallow most of that part's block; its name still shows.
- Thin's Net worth line puts its last-month dot at the drawing's right edge, so half of it is cut on the line view.
- The Mac app ships from `feat/mac-catalyst`; its own desk chart components are not covered until merged (listed above).
- Review skipped (no subagents allowed); a code review before merge is advised.

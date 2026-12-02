# Mac Cashflow table A4 + E1 + E5 — build report

Branch `feat/mac-table-a4` (from `feat/mac-catalyst` ecdbd651), worktree `.worktrees/mac-table-a4`. Not merged, not pushed.
Spec: memory `project-mac-table-a4.md`; reference mockup `docs/mockups/2026-12-02-mac-table-a4-live.html` (A4b mode) and
`2026-12-02-mac-table-columns.html` (A4, E1, E5) on `feat/budget-mockups`.

## What was built

### Columns (A4)
- `desk-columns.ts`: the layout model — order, hidden, widths (px, only once dragged/fitted), frozen; move / hide / show /
  toggle / freeze / setWidth / reset; `gridTemplate` (today's fr shares until a width is set; Record takes the rest once
  every column has a width); `tableMinWidth`; storage read/write that falls back to the default on anything broken.
- Kept **per workspace on this device** (localStorage key `cashflow-desk-columns:<bookId or workspaceId>`): a Business
  workspace can show Balance and hide Event while Family keeps the five. Reset (columns + sort) removes the key.
- `DeskTableHead.tsx`: the title row. Whole cell is the menu (click or right-click), shaded on hover/open; no ⌄, no sort
  mark (aria-sort carries it); Amount/Balance titles left, figures right. Menu: two sorts by kind (old to new / new to old,
  low to high / high to low, A to Z / Z to A) with ✓ on the right; Hide column (not Date/Amount); Freeze / Unfreeze column;
  Show column › (Notion rows: type icon, name, eye; fixed order 5 main | line | Workspace, Event, Goal, Balance; locked eye
  on Date and Amount); Reset. Drag a title = chip of its name + blue drop line; drag a border = one thin line down the whole
  table, double-click fits (canvas-measured longest words, title + icon included).
- Rows draw their cells in the layout's order (a `DeskColumnsContext` read by `DeskRow` and `QuickRowEditor`'s desk layout),
  so the typing row, waiting rows, Tab, ⇧Tab, block picks and paste follow what is on screen. Review keeps the five.
- Freeze: frozen cells (and the waiting-row circle) are `position: sticky` at offsets measured from the title cells, with
  the soft edge shadow on the last frozen column. Sliding sideways happens when the table is wider than its box (the
  existing rule: then the header does not stick to the top).
- Extra columns: Workspace (the row's filing workspace from the existing workspace badges, else the open one), Event, Goal
  (from the trade's or the transaction's goal), Balance = what the row's first money account held right after it
  (`running-balance.ts` + `use-running-balances.ts`: today's balance walked back over every posted row on that account,
  owner-wide, as the account page's own column does). Balance is read only while shown or filtered.

### Filters (A4 / A4b)
- `column-filters.ts`: text (contains, does not contain, is, is not, starts with, is empty, is not empty), number (=, ≠, >,
  <, ≥, ≤, between with one side open, is empty), date (is, before, after, on or before, on or after, between with one
  side open, is relative: Today, Yesterday, Past 7 days, This month, Last month), list (is any of, is none of, is empty;
  a parent category takes its children). Combined with AND. Pill words.
- `FilterPopover`: Notion-style "Category is any of ⌄" condition word with its compact menu; date field is the app style
  (grey "dd mmm yyyy" until picked, a Monday-first month calendar, no default day); list has Find and ✓ on the right with
  no left gutter; foot is Clear + "N rows". Number fields group as typed (the app's `amountInput`).
- Icon: three shortening lines at the right of every title, grey off / blue on.
- A4b pills on the Transactions line (whole words, wrap); a click opens that filter, ✕ takes it off. A hidden column's
  filter still shows its pill.
- Top Filter keeps only Show deleted, Only not recorded, Waiting for a category, Not monthly, and Clear all filters
  (which clears the column filters too; sort and search stay). Its dot lights for column filters as well.
- Today's Amount Over/Under and the Filter's Category/Payment method lists are gone into the column filters. A category
  or payment method set elsewhere (the v2 ring's slice, a remembered one-choice filter) becomes that column's filter.
  One Payment method picked still narrows the tiles/ring/bars to that account, as the old pick did.
- Persist like today's filters: `useRemembered('desk-column-filters')` — for the visit and back on Back (the page's other
  filters do the same; the old Amount Over/Under lasted only the visit).
- Count + Total follow; empty table shows "Nothing matches the search and filters. Clear search and filters".
- The order line above the table is gone (the `table-note` element stays for the cells' hints, empty otherwise).

### E1 paste check sheet
- `paste-check.ts` + `PasteCheckSheet.tsx`. The typing row's desk paste runs exactly today's parser and guesses
  (`parsePastedRows` → `pastedCells` → `valuesFromCells` → `pastedCategories`) and hands the rows to the sheet instead of
  landing them. The sheet lists Date, Note, Amount, Payment method (select), Category (select, guessed in italics) with ⚠
  and the reason (No date / Date not read: “…” / No amount / Amount not read: “…” / No payment method / Payment method not
  found: “…”). Rows can be unticked; Add N rows lands the ticked ones through today's `keepPasted` (marks kept, so
  learning still works); Cancel lands nothing. Rows with ⚠ still land as waiting rows (today's behaviour).

### E5 export
- `table-export.ts` + `lib/zip-store.ts` + `ExportSheet.tsx`. ⋯ › Export… → CSV or Excel (.xlsx), Only rows shown (ticked
  when a filter is on, the filter named). Columns as on screen in on-screen order (widths ignored); Amount and Balance
  each followed by their currency column; amounts as numbers (money in above zero, spending below); dates ISO (the xlsx
  stores real dates formatted yyyy-mm-dd). CSV: UTF-8 BOM, CRLF, RFC 4180 quoting, a `'` before text starting with = + - @.
  xlsx: minimal SpreadsheetML in a stored zip (no new dependency; package.json had no zip/xlsx lib). Saved through
  `lib/download.ts` `saveBytes` (download in a browser, share sheet in the native app).

### Wording
- "Paid with" → "Payment method" on the Cashflow and Review table titles, Group by's choice and the old order note.

## Rulings (decided here; say if wrong)
1. **Layout kept per workspace, on this device** (localStorage `cashflow-desk-columns:<bookId|workspaceId>`), not synced.
2. **Column filters persist the way the page's filters do** (`useRemembered`: for the visit and on Back), not across launches.
   The old Amount Over/Under lasted only the visit; it is now as long-lived as Category/Payment method were.
3. **Clear all filters** (top Filter) clears every filter including the column ones, but keeps the sort and the search
   (today's "Clear filters" also reset the sort; Reset in a title menu now does that). The empty table's "Clear search
   and filters" still clears everything, as before.
4. **One Payment method ticked** still narrows the tiles/ring/bars to that account (as the old single pick did); two or
   more, or "is none of", leave the tiles on the whole period.
5. **Freeze** = the left edge up to that column (and the waiting-row circle). One freeze at a time; the menu says
   "Unfreeze column" on every title while one is on (mockup behaviour).
6. **Balance** = the row's first money account (bank, wallet or card), debit-positive: a card owed reads below zero
   (grey). Waiting rows and deleted rows have none ("—"). It walks back from today's balance, so rows dated before an
   account's opening balance can read below zero (the ledger's own truth, as the account page shows it).
7. **Workspace column**: the workspace a row is filed in (existing badges), else the open workspace's name.
8. **Sorting by an extra column** (Workspace, Event, Goal, Balance) is done in the table on top of the page's date
   order; blanks sink to the bottom both ways.
9. **Paste check**: rows with ⚠ start ticked and still land as waiting rows (today's behaviour); the sheet only adds a
   chance to fix or drop them. Unmatched payment method text is shown as "<text> (new)" and still teaches on save.
10. **Export**: recorded rows only (waiting/not-recorded drafts and deleted rows are left out). Only rows shown off =
    the period's rows before the column filters (the page's search, Show and top-Filter narrowing still apply). Amount
    is signed (spending negative, money in positive); a row left out of the report exports its 0 as shown. Default
    format Excel (mockup shows it picked). File name "Cashflow <period>.csv|.xlsx".
11. **Names**: the title-cell button is "Column menu" and the icon "Column filter" (each described by the title), so they
    never collide with a form field named "Category" / "Payment method" on the same page (the Add panel). The popover
    is "<Column> filter".
12. Not changed: the account page's own "Balance after" title (the memory's "Balance after → Balance" read as the new
    column's name); Tab inside moved columns follows the columns' on-screen order (Date › … as arranged).
13. Date filter popover is right-aligned to its icon (mockup's rule), so Date's opens leftward over the sidebar edge.

## Tests
- Unit (vitest, apps/web): **428 files, 4628 tests pass**. New: `desk-columns.test.ts` (9: move/hide/show/toggle/freeze/
  widths/template/persistence/broken storage), `column-filters.test.ts` (13: every condition of each kind, relative days
  incl. month ends, AND, pills), `running-balance.test.ts` (4), `paste-check.test.ts` (4), `table-export.test.ts` (7: CSV
  exact text, xlsx unzipped part list + cell XML, Excel day serial, column letters, CRC, file names). The xlsx was also
  opened with Python `zipfile` (testzip clean) and every part parsed as XML.
- Typecheck: `tsc -p apps/web` clean.
- E2E chromium (`E2E_PORT=5461 E2E_RELAY_PORT=5462 --workers=1`): new `e2e/mac-table-a4.spec.ts` (9 journeys: title menu
  click/right-click + sort ticks + no marks; resize line, drag, fit, kept after reload; move with chip + drop line, rows
  and typing row follow, Reset; Hide/Show column with locked Date/Amount, Balance figures and sort; Freeze + sideways
  scroll + Unfreeze; every filter type incl. relative dates and Balance, AND; pills, pill opens filter, ✕, kept on Back,
  top Filter items + Clear all filters; paste check sheet with ⚠, picks, untick, Add 3 rows, Cancel; Export CSV exact
  downloaded text + xlsx downloaded zip) and `e2e/mac-table-a4-look.spec.ts` (screens, light+dark) — **all pass**.
- Existing Mac specs run: cashflow-desk, cashflow-cells, cashflow-controls, cashflow-waiting, review-cells, review-desk,
  review-filter, review-queue, table-extras(-keys,-more), transactions-table, quickrow-grouped-desk,
  amount-grouping-desk, mac-receipt, mac-tab-key, transaction-receipt — pass after updating the specs that used the old
  header (title menus are `menu` role now, Amount Over/Under → Amount filter, Category/Payment method from the column,
  "Clear filters" → "Clear all filters", paste helpers press "Add N rows"). Only failure there: cashflow-waiting:324
  (known stale :322, moved two lines).
- A whole-suite chromium run happened too (an over-wide filter; 828 tests, 2.4 h). Its failures outside the table were
  each run on feat/mac-catalyst HEAD ecdbd651 in a throwaway worktree: 30 fail there too (add-transaction 618/792/1411,
  day-order 19, asset-reporting, calculators 117, capture 59, card-identity, card-setup, card-statements 195, event-plan
  ×3, goal-funded-by, goals ×4, health-ratios 12, lend-borrow 89, navigation 14, placeholder-hiding, recovery 324,
  securities 117, sell-asset, set-aside ×2, sinking-fund, yearly-bills 66) plus the known stale ones (mac-account-pages
  99/184, net-worth-desk 24, wallet-desk 143, health-ratios-combinations row 7). The 9 that passed on base (budget ×4,
  budget-percent 64, calculators 23/187, category-set-copy, link-devices) all pass on this branch when rerun
  (link-devices flaky once). Three add-transaction failures that were mine (header buttons named like the Add form's
  "Category"/"Payment method" rows) are fixed by the "Column menu"/"Column filter" names.
- Review skipped: no separate code review pass was run (fast-track).

## Screenshots
`docs/mockups/2026-12-02-mac-table-a4-built/` (1440×900, light and dark): 01 table default, 02 header menu, 03 Show column,
04 text filter, 05 number filter, 06 date filter (calendar), 07 list filter, 08 three pills, 09 paste check sheet, 10 export sheet.
Looked at each against the A4 live mockup: whole-cell shading on hover/open, no ⌄/sort marks, three-line icon grey/blue,
menu with ✓ on the right, Show column rows in fixed order with eyes (locked ones faint), Notion-style condition word,
grey "dd mmm yyyy" date field + Monday calendar with today ringed, list ticks on the right with no gutter, "N rows" +
Clear foot, A4b pills wrapping on the Transactions line, Amount title left with figures right. Dark mode reads with the
app's mk tokens. Differences from the mockup: the app's own page chrome (tiles, title bar) and Record column stay; the
pills use the app's blue-on-pale tokens.

## Review fixes (after the coordinator's review; on top of the merge 9be0041d)
1. d6b2aa0b — number filters read signed figures (`readFigure` on `parseMajor`): Balance `< 0`, `< −100.000`, between
   −500.000 and 0 work; Amount takes 0 and marks a figure below zero (or words) as invalid (red outline, nothing applied,
   no pill). A Balance filter lets rows through while balances are still read (`balance: undefined`).
2. 0b7b85d2 — Export: a row left out of the report keeps its real amount (sign by direction: spending −, income and
   money back +) and a "Left out" column (Yes/blank) follows Currency.
3. 49d5e6d6 — Balance walk memoised once per read; accounts by Map.
4. 287b8189 — Paste check sheet: no cancel on a backdrop click; Cancel and Esc only (e2e checks both and that picks stay).
5. 43fd0ab1 — This month / Last month use the workspace's month start (`monthPeriod`/`periodMonthOf`); tests at 25.
6. e64c233b — Balance walked exactly as the account page's (`buildRows` order, `moveOf`, zero moves skipped,
   `balancesAfter`); old `runningBalances`/`movesOn` removed; same-day test against the page's own functions.
7. 14ada2c3 — an unreadable date matches no before/after/between/relative filter; Date gains "is empty" which finds it.
Results: tsc clean; vitest 428 files / 4638 tests pass; e2e chromium mac-table-a4, mac-table-a4-look, cashflow-desk,
table-extras(-keys,-more), review-cells/desk/filter/queue: 41 passed, 0 failed.

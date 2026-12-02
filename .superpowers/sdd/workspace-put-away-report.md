# Workspace put-away — report (2 Dec 2026)

Branch `fix/workspace-put-away` from main 4bd6a54d. Not merged, not pushed.

## The bug
`savedAndInvestedIn` read every account, savings move, goal reserve and trade on the phone, whatever workspace it was
in. The owner's Family flow therefore showed her private savings and investments (Rollover → Debts & savings →
Investments); the husband's phone, without her accounts, showed none.

## Rule built (owner: "each workspace's chart shows only what was recorded in that workspace")
- A transaction counts in the workspace it is filed in; a bare own move filed nowhere counts in **Personal**.
- A trade counts in the workspace it was recorded in (`investment_trades.book_id`, new). Its transaction follows the
  trade (a buy paid from savings in Business takes the savings out of Business, not Personal).
- A goal's reserves count in the shared workspace the goal is shared with, else Personal. A budget's sinking fund with
  its budget (already book-scoped); a bill's fund with its bill's category.
- Only what was **filed** in a shared workspace ever travels (review I1): a `book_transactions` row, a redacted transfer
  recorded there, or a trade put there (Workspace row / open workspace). The Personal fallback for things filed nowhere
  (`personalFallbackTx`) never lands on a shared workspace — not when Personal itself is shared, not after setBookKind
  made a shared workspace the first Personal-kind one, not in the 0145 backfill. Those count owner-wide only.
- A **shared** workspace reads every part from `shared_put_away` rows only (review I2) — savings moves and buys/sales,
  and also month rows of each member's goal reserves (goals shared there), budget-fund and bill-fund reserves and a
  budget fund's share of its savings account (kinds goal_reserve, fund_reserve, bill_fund_reserve, fund_share, dated on
  the month's last day, in the workspace's money). Each phone writes its own month rows before every sync of the
  workspace and on app open (`refreshPutAwayReserves`, last 13 months, skipped when a fingerprint is unchanged). Old
  shared-scope rule —
  one row per item, written by the member who recorded it (new `put_away` entity, no account ids travel) — so both
  phones add up the same numbers. Rows are kept in step at every capture flush (`refreshPutAwayTx`) and on app open
  (`refreshAllPutAway`, skipped when another linked device is the seat).
- The "business book puts away nothing" rule is gone (essential-split.ts): a Business chart shows its own.
- No workspace open (owner-wide reads): everything, as before.

## Buy form
Workspace is the first row (as on Expense/Income), on the open workspace: on a holding's Trade form it opens a picker
(the buy can go to another workspace; an edit keeps the trade's own); on Add › Trade it is the same app-switching row
Expense has. The short Gold/Fund/Listed sheets record in the open workspace (no row).

## Business "Net worth" switch
Business workspace settings: switch "Net worth", footer "Off for a separate company.", default on. An account, asset
or debt added while a Business workspace is open belongs to it (`book_accounts`, new). On: counted, and listed in a
Business group under Assets/Liabilities on Net worth. Off: left out of net worth, the series, Assets, Liabilities,
asset values and the joint household items everywhere except inside that Business workspace. Turning it off is refused
while a linked device is below 0.5.18 (PUT_AWAY_DEVICES_BEHIND).

## Migration 0145 `workspace_put_away`
- `investment_trades.book_id` + index. **Backfill**: the book of the trade's own transaction (`book_transactions`, a sale
  with a gain/tax line), else the shared workspace of its redacted transfer (`shared_transfers`), else the owner's
  Personal (first open 'personal' book, as `personalBookIdTx`), else NULL (read as Personal). Same on every own device.
- `books.in_net_worth INTEGER NOT NULL DEFAULT 1` (never travels to a partner: NEVER_SYNCED_COLUMNS).
- `book_accounts(account_id PK, workspace_id, book_id)` — replicate (Link my devices), never to a partner.
- `shared_put_away(book_id, item_id, occurred_on, kind, amount_minor, currency, recorded_by, void, source_id)` —
  replicate; household entity `put_away` (source_id local).

## Gate
`PUT_AWAY_MIN_APP_VERSION = '0.5.18'`; app version bumped to 0.5.18. Household: put_away ops are held out of a shared
book's log until every other phone says 0.5.18 (`putAwayWaitsTx`, clocks kept); R15 resends this phone's rows once they
do — an older build never meets the unknown entity, so no refusal-skip. Link my devices: data version 0145 is held by an
older device until it updates; the Business switch Off is refused meanwhile.

## Editing 0145 in place (re-review item 4)
- The migration runner (packages/db/src/migrations.ts `migrate`) keeps only `version` and `name` in schema_migrations —
  no checksum of the SQL. A recorded version with the same name is skipped; one with another name is re-run. So an
  edited 0145 is simply what every database that has not run 0145 yet runs.
- 0145 has never shipped: it exists only on fix/workspace-put-away (main 3cca3a7c, the latest shipped, has no 0145).
  Only a local test database that ran the first version would keep the narrower kind CHECK; none of the owner's do.

## Second re-review (2 Dec)
- refreshAllPutAway runs the transaction rows and the reserve rows each in its own try/catch (both log); the open
  fingerprint is kept only when both went through.
- The fingerprint also reads each workspace's month start and goal earmarks.
- The open path reads a lineage household sharing knows of (sync_lineage head, or a held root) with
  lineageOfTransaction, as the flush does: one row per remapped lineage. Item ids now hash under a fixed namespace, and
  reserve ids under namespaceOf(book id) (a 0042 'book-…' Personal id is no uuid).

## Tests after the review fixes and the merge of main 3cca3a7c (clean merge, no conflicts)
- packages/db default 4970 pass / 8 fail (the known 8); capture config 4782 pass / 10 fail (all 10 fail on main too).
- core 2373/2373; web vitest 4089/4089; tsc clean for db and web (core: the 2 known test-file errors).
- e2e same set, both projects: 148 passed, 1 flaky (sharing.spec.ts:1441, known flaky, passed on retry), 0 failed.
- New: test/sync/workspace-put-away-review.test.ts (I1 shared Personal + setBookKind + backfill, I2 two phones with a
  shared goal and a shared budget fund, I4 failing refresh, M2 2,000 rows), I3/M3/M1 tests in test/workspace-put-away.test.ts.

## Tests before the review (all on this branch, node_modules from the hot-journal worktree: main's root install is stale)
- packages/db default: 4957 pass, 8 fail — the known 8 (budget-funds ×1, database ×3, income-categories ×2,
  self/link ×2), the same 8 as the baseline run.
- packages/db capture config: 4767 pass, 12 fail — budget-funds ×2, budget-repeat, category-order, database ×3,
  income-categories ×2, statement-cover-recorded fail on main 4bd6a54d too (checked on an extract of main);
  debt-plan and ledger are 5 s timeouts under load and pass when run alone.
- packages/core 2373/2373; apps/web vitest 4066/4066; tsc clean for db and web (core: 2 errors in test files, same on main).
- e2e (E2E_PORT=5411, --workers=1, both projects): 149 passed, 0 failed, 0 flaky — money flow (phone-cashflow-overview,
  essential-split ×2), trades (buy-flow, foreign/fund/gold/listed ×2, trade-tabs, bond-card-buy), net worth (net-worth,
  net-worth-rows, bars-names, assets), workspaces (workspaces ×2, workspace-delete ×2, split-workspaces, business-chart,
  business-income), sharing (sharing, sharing-simplified), and the new phone-workspace-put-away.

New: `packages/db/test/workspace-put-away.test.ts` (two workspaces, backfill, business
switch), `packages/db/test/sync/workspace-put-away.test.ts` (two phones, private account on one; edit/delete/move;
0.5.17 partner + R15), `apps/web/e2e/phone-workspace-put-away.spec.ts` (Buy Workspace row; Business Net worth switch).
Updated: essential-split-review §3 (business now counts what was recorded in it); capture harness exempts held put_away.

## Review fixes (2 Dec, after the first hand-off)
- I1 privacy, I2 parity: above. I3: deleting/erasing a workspace moves its trades to Personal (NULL when Personal is
  shared), deletes its book_accounts and shared_put_away rows; an edited trade whose workspace is gone takes the open one.
- I4: the flush refresh runs in a SAVEPOINT; on any failure only its writes and captured ops roll back, it is logged,
  and the next open heals. App.tsx runs refreshAllPutAway in its own effect with its own catch.
- M2: app-open refresh batches lineage/head resolution (two recursive reads per 400 ids) and skips on an unchanged
  fingerprint. 2,000 shared moves: ~1.1 s writing every row (first open after update), ~0.4 s re-reading all, ~1 ms
  when nothing changed (db test harness).
- M3: Move to workspace (replaceTransaction moveToBook) re-points the trade to the moved transaction and its workspace.
- M1: confirmed — Business Net worth Off leaves its assets out of the Coretax daftar harta (assetValuesAt filters them);
  its debts were still in the utang, now left out too for consistency (tax-inputs.ts). Owner's meaning: Off = separate
  company.
- Capture run: tests about put-away in a workspace of one's own are listed in capture-setup's UNSHARED_PREMISE (the
  capture run shares Personal, which by the new rule changes what they read); the shared case has its own tests.

## Leftovers / not done
- Shared reserves are read by whole month (rows dated on the month's last day): a shared workspace's week view counts
  a month's reserve only when the week holds that month's last day. The fund share is summed month by month.
- Existing accounts have no Business: only accounts added while a Business is open belong to it. No way yet to move an
  existing account into a Business (an account-settings Workspace row would do it).
- Business Overview chart (business flow) does not draw put-away; only the split/Debts & savings counts it.
- Joint household items of a switched-off Business are removed when its accounts' summaries are next worked out (the
  switch marks them dirty; a partner gets the removal at the next sync).
- Transfer form Workspace row and owner's draw: out of scope (owner undecided / parked).

## Mac (feat/mac-catalyst, not edited)
- DesktopNetWorth / networth-desk-model: split rows with `business` into a Business group (as OverviewPage's
  BusinessColumn), totals unchanged.
- Mac workspace settings (DeskWorkspaces in sharing/DeskSharing.tsx): the Business "Net worth" switch + footer, and the
  PUT_AWAY_DEVICES_BEHIND message.
- Mac Buy / desk trade panel: Workspace row first (TradeForm and TransactionCard get it on merge if the Mac reuses them;
  any Mac-only trade panel needs `bookId` passed to recordTrade/replaceTrade).
- Mac must ship at 0.5.18 with migration 0145 (gate).

Screenshots: docs/mockups/2026-12-02-workspace-put-away-built/.

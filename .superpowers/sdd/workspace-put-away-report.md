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
- A **shared** workspace reads its moves into/out of savings and its buys/sales from `shared_put_away` rows only —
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

## Tests (all on this branch, node_modules from the hot-journal worktree: main's root install is stale)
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

## Leftovers / not done
- Shared goal reserves and budget-fund reserves on everyday accounts are still each phone's own (as before 0145).
- A shared workspace's "fund share" of a savings account (`intoFundAccountsMinor`) is 0 there.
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

# A bill's sinking fund in a shared workspace (Family A) — design note

Branch `feat/family-bill-funds`, 5 Dec 2026. Owner picked **A** on the mockup "Family sinking fund"
(`.worktrees/budget-mockups/docs/mockups/2026-12-05-family-sinking-fund.html`): one rule everywhere, the fund is on the
bill, in Personal and in Family, and both phones of a shared workspace show the same fund, Reserved, bar, monthly line,
History, Plan › Set aside, Left to spend and pot. Rule: data safety first — a fund lost or counted twice is the worst
outcome.

## What exists today (0.5.20)

- A bill's fund is `sinking_funds` (0101, key `bill_id`) + `sinking_fund_entries` (0103: `opening` = Reserved, `extra`
  = ＋ Reserve, `skip`, `plan`). Paid, the round is put aside under `'<bill>~<ISO time>'` (0141, reason `paid`) and a new
  round starts at once under the bill's id (`renewBillFundTx`).
- Both tables are `replicate` for Link my devices; neither is a household entity, so the partner never sees a bill
  fund. `moveBudgetFundsOnOpen` therefore skips any workspace with a `shared_books` row.
- Precedent: a budget's fund (0140) travels as one derived field of `budget_amount`; an account the partner does not
  hold travels as `private:<member>` (0.5.17, `sync/private-fund.ts`), and only its holder moves or ends it.

## What travels: two new entities

| entity | table | key | revivable | scope |
| --- | --- | --- | --- | --- |
| `bill_fund` | `sinking_funds` | `bill_id` (the bill's id, or a put-aside round's key) | yes (composite-free key that is not `id`) | `bill_id` or `archived_bill_id` is a bill of the book |
| `bill_fund_entry` | `sinking_fund_entries` | `id` | **yes** (new `revivable: true` flag: a Reserved cleared and set again comes back) | its `bill_id` is a `bill_fund` key in scope |

- `bill_fund` fields: `monthlyMinor, startedMonth, extraMinor, createdAt, custom, archivedAt, archivedReason,
  archivedBillId, budgetAmountId`, plus one derived field `account` = `{ accountId, label, currency }` from
  `account_id` and two new columns (migration **0150**): `account_label`, `account_currency`.
- `bill_fund_entry` fields: `billId, kind, month, amountMinor, occurredOn, createdAt`.
- `workspace_id` never travels. Put-aside rounds travel too (History and Cashflow read them).
- Capture: every write in `repos/sinking-funds.ts` runs inside `withCapture` (funds first, entries second, so a
  receiver never meets an entry before its fund). An entry whose fund is gone for good (tombstoned) is dropped on
  apply; deleting a fund on apply deletes its entries with it.

## The account: one person's

- The phone that holds the account stores its id. It goes out as `private:<member>` (the member a placeholder stands
  for, else this phone's) with the account's name and money; the other phone stores the marker, the name and the money.
  A marker of this phone's own member never replaces the own account a row holds (as `fundAccountIn`).
- On the phone that does not hold it: the row reads "City Savings · Rina's" (name, then whose), is not opened, and the
  account cannot be changed or set to None there (refused `FUND_ACCOUNT_PRIVATE`, as a budget fund's is). ＋ Reserve,
  Reserved, skips and the monthly figure are entries/fields of the fund, never a write on the account: they work on
  both phones. (The free-money check of ＋ Reserve can only run on the holder's phone; the other phone skips it, as
  `fundRoom` already does for an account it cannot find.)
- Readers (`sinkingFundViews`, `billFundsInMoney`) read a fund in an account not held here by its label and money,
  so Set aside, Left to spend, the pot and the Yearly budget count it on both phones. Cashflow's own-ledger reserve
  (`billFundReserves`, `local`) counts only accounts held here, so the put_away reserve rows are still sent by the
  holder alone — never twice.

## Ids: the same on every phone

- Fund: the bill's id (as today).
- Put aside on payment: `'<bill>~paid~<bill month>'` (was `~<ISO time>`): both phones recording the same round's
  payment write the same row. Taken already (the same round paid twice): `~2`, `~3`…
- Started again after payment: same key (the bill), every field worked out from the bill and the paid round;
  `created_at` = the first day of its start month, so both phones make the same row.
- Reserved (`opening`): `stableId(bill, 'fund-opening:<fund created_at>')`, changed in place — never a second opening
  (two phones typing Reserved offline end with one figure, last word wins, never the sum). Cleared = the row deleted;
  set again = revived (revivable entries).
- Plan from a month: `stableId(bill, 'fund-plan:<created_at>:<month>')` (an id given by an upkeep is kept).
- Skip: `stableId(bill, 'fund-skip:<created_at>:<month>')`.
- ＋ Reserve (`extra`): a fresh id each time — two people reserving are two real reserves, both counted.
- A stable id already used by a row of another fund key (a put-aside round): a fresh id instead.

## Conflicts

As every revivable row: per field, last writer wins by HLC (`rowWinnersOf`); delete against edit by HLC; entries are a
union by id, the same id merged field by field. So a fund edited on both phones offline converges.

One case LWW would get wrong: **two funds made for one bill on two phones before either saw the other's** (a bill
fund each phone set on a Family bill before 0.5.21; or both setting one offline). Merged field by field, both
Reserveds would count — doubled. Rule (simple, visible): **the fund made first stays the bill's fund on both phones;
the other is put aside** (reason `clash`, key `'<bill>~clash~<its created_at>'`, entries with it — nothing deleted,
recoverable). Detected on apply: a full upsert of a bill's running fund, a running fund here under the same key with
another `created_at`, and no clock on it from another member yet (never met). Earlier `created_at` wins (tie: lower
member id), the same answer on both phones. The phone whose fund lost puts it aside and, at its next repairs pass,
sends that put-aside row and its entries' new key (fresh clocks), so the other phone moves those entries off the bill
too (until then that phone may briefly count them on the winner — self-healing within one sync).

## Gate

`SHARED_BILL_FUNDS_MIN_APP_VERSION = '0.5.21'` (apps/web bumped to 0.5.21; migration 0150).

- Household: `bill_fund`/`bill_fund_entry` are entities a 0.5.20 build does not know (`entityOf` would throw and stop
  its pull). So, as `put_away`/`plan_spread`: held out of the book's log while any other phone says an older build
  (or none is there), their clocks kept as if sent; **R17** sends every fund and entry of the book (funds first) and a
  delete for each removed, once every other phone says 0.5.21 — and again for each phone newly seen there. Rows from
  before (no clock) go at a fresh clock. A 0.5.20 partner therefore receives nothing and breaks nothing; its bill pages
  show no fund, as today.
- Link my devices: change-sets now say data version 150; a linked device on 0.5.20 (149) holds them until it updates.
  The Mac ships at the same version.
- The move (`moveBudgetFundsOnOpen`): the shared-workspace hold is replaced by this gate — a shared workspace's budget
  funds move once every other phone there says 0.5.21 (and every linked device 0.5.20, as before). A 0.5.20 phone still
  skips shared workspaces itself, so only 0.5.21 phones move.

## The move in a shared workspace: once, never twice

- Only the phone that holds the fund's account moves it (`heldAccounts`); on the other phone the account is a marker,
  so it never moves the same fund. Record first (`budget_fund_moves`, replicate only), deterministic ids, then the
  bill fund (captured: reaches the partner), then the budget fund ended (captured), then the record done — unchanged.
- A moved fund that comes back (the partner's older word on the budget amount winning after the move) is ended again
  on the next open (a done record whose amount again has a fund from the same start month), so neither phone counts
  it twice for long.

## What an older partner phone does

Nothing new reaches it. It keeps reading Family budgets' funds until the move, which waits for it to update. After it
updates, R17 brings every bill fund across, and the move runs on the holder's phone once.

## Tests

`packages/db/test/sync/family-bill-funds.test.ts`: owner sets fund + Reserved on a Family bill → partner reads the same
fund, Reserved, bar figures, name with whose; partner ＋ Reserve → owner sees it; both pay the round → one put-aside
row, one next round; offline edits of the same fund converge; Reserved typed on both offline → one figure; partner on
0.5.20 → nothing sent, move held; partner updates → funds cross, move runs once, no duplicate; partner cannot change
the account or end the fund; a 0.5.20 partner skips nothing; two funds on one bill before sharing → one fund, the other
put aside, Reserved never doubled.

# Moving budgets' sinking funds to bills or goals (4A) — design note

Branch `feat/sinking-fund-bill`, 4 Dec 2026. Owner picks 1A 2A 3A 4A (5A later). Rule: data safety first; the
owner's phone, her Mac (linked devices) and her husband's phone (household sharing) must never end with a fund lost
or counted twice.

## What exists today

- A budget's fund lives on the amount row: `budget_amounts.fund_account_id / fund_started_month / fund_opening_minor
  / fund_marks` (0140). It is part of the `budget_amount` entity, so it travels to the partner in a shared workspace,
  and `budget_amounts` is a `replicate` table, so it travels to the owner's linked devices. An account the partner does
  not hold travels as the marker `private:<member>` (0.5.17).
- A bill's fund lives in `sinking_funds` + `sinking_fund_entries` (0101/0103), keyed by bill id. Never sent to the
  partner; `replicate` for linked devices. Reserved = the `opening` entry.
- Until this branch, `adoptBillFundsOnOpen` (every open) moved bill funds INTO budgets copied from them. This branch
  stops that (1A) — otherwise it would move a fund straight back after 4A moves it out.
- Until this branch a bill fund ended when its bill was paid. This branch starts it again at once for the next round
  (`renewBillFundTx`), so a fund moved from a budget keeps saving round after round, as the budget's did, and the bill
  Settings line "then 100.000 a month" is true.

## Where the move runs: on open, not in a migration

A SQL migration cannot do it:
1. What the fund holds today is worked out from the day and the category's spending (core `budget/funds.ts`), not
   stored — a migration has no clock or core.
2. The cleared fund columns must be *captured* so the partner's copy and the linked devices' copies clear too. A
   migration writes without capture: the partner would keep the fund, and the two phones would count different money.
3. Whether the account is this phone's own, and whether every other device is on a new enough build, are only known
   at run time.

So `moveBudgetFundsOnOpen(database, ws, today)` runs per workspace, like `retireTypedFundMonthlies`:
- not linked: in `bootstrap` (after migrations), every open;
- linked to own devices: after a pull (`self.whenSynced`, next to `upkeepEverywhere`), never before it — the same rule
  goal months follow, so it works on rows that already hold what the other devices did.

It is tried every open and does nothing once no budget amount has a running fund. A failure (an error, a gate) leaves
everything as it was and the next open tries again.

## Which device moves a fund

Only a device that holds the fund's account: an asset account row on this phone, in the fund's money. A fund whose
account reads as a marker (`private:…`, the partner's own) or an id this phone cannot find is left for the phone that
holds it. So in a shared Family workspace the owner's phone moves the funds kept in her accounts and the husband's
phone moves those kept in his; the cleared columns reach the other phone through household sync.

## What it becomes

For each amount with a running fund (`budgetFundClaims`, own accounts only), with `held` = what it holds today:

1. **A bill**: the bill the amount was copied from, else the single active bill every few months or a year in the
   budget's category or under it — with a fixed amount in the account's money, no running fund of its own, and an
   amount of at least `held`. Several candidates: the one with the budget's amount; still several, or none: a goal.
   The bill gets a fund in the same account: started next month, Reserved (`opening` entry) = `held`, the monthly
   worked out to the bill's next due month. (Next month, because `held` already counts this month's mark: the bill
   fund's own month would count it again.)
2. **A goal** otherwise: same name as the budget's category, target = the amount, by = the month the fund saves for,
   Kept in = the account, Each month = the fund's figure now, started next month (same reason); what it holds = an
   earmark of `held` in the account.

Then the budget amount's fund is ended the way None ends it (`setBudgetAmountFund(…, null)`): the months already over
are kept as they read (Way 2) and the budget stays as a plain spending limit, every N months.

## Nothing lost: a record first

Migration **0149** adds `budget_fund_moves` (a `replicate` table, not shared with the partner):
`id, workspace_id, amount_id, category_id, account_id, started_month, opening_minor, marks, held_minor, moved_to
('bill'|'goal'), target_id, state ('pending'|'done'), moved_on, created_at`. It keeps every fact of the old fund, so the
move can be undone by hand, and it is what makes a half-done move finish the same way:

1. Find or write the record (own transaction). A record already there for this amount and start month — written by
   this device or pulled from a linked one — fixes the target: the choice is never made twice.
2. Write the target with ids that are the same on every device (`stableId(amountId, 'fund-move:<started month>…')`):
   the bill's opening entry, the goal, its stage; the bill fund is keyed by bill id and the earmark by goal + account.
3. End the budget's fund (captured: partner + linked devices clear it too).
4. Mark the record done.

A stop between 2 and 3 leaves the money claimed twice until the next open (the account may read short), never lost;
the next open redoes 2 (same rows) and 3.

## Held: shared workspaces (4 Dec 2026, owner decision pending)

A bill's fund (`sinking_funds`) syncs to the owner's own devices only, never to the partner, so a shared (Family)
budget's fund moved to a bill would leave the partner's phone. Until that is decided, `moveBudgetFundsOnOpen` moves
nothing in a workspace that is or was shared (any `shared_books` row): its budgets keep their funds. The partner-phone
gate below applies once that hold is lifted.

## Two devices running it

- Owner's linked devices: the move waits for a pull, so the second device normally sees the cleared columns (nothing
  to do) or the pending record (same target, same ids). If both run before either syncs, they write the same ids; the
  rows merge as one (Link my devices merges by id). Figures worked out on different days could differ by a month's
  mark; the later write of a row wins. Bounded and visible, not a loss.
- Owner and partner: each moves only funds in accounts it holds, so they never move the same fund.

## Version gate

`SINKING_BILL_MIN_APP_VERSION = '0.5.20'` (new, in `sync/events/version.ts`). `feat/yearly-budget` (not on main) already
takes 0.5.19 for `YEARLY_BUDGET_MIN_APP_VERSION` with migration 0146 ("every build that says 0.5.19 must contain 0146"),
so this gate takes the next number and stays independent of which branch merges first. If both ship in one build,
both gates may say that build's version. Package versions are not bumped here (release step).

The move runs only while:
- every other linked device of the owner says 0.5.20 or later (`self_devices.app_version`), and
- for a budget in a shared workspace, every other phone there says 0.5.20 or later (`phonesBehindOf`).

Until then budget funds stay as they are and keep working (the sheet no longer shows the row, but the Budget page,
the account and Plan still read them). Why gate it: an older build still offers the budget's Sinking fund row and
still runs `adoptBillFundsOnOpen`, which would take a moved bill fund back into the budget on that device.

Ship order: every build that says 0.5.20 must contain migration 0149 and the move. The Mac ships at the same version.

## What a device on an old build sees

- It does not get the move at all while it is behind (the gate). Once every device is new, an old build cannot be in
  the group (except one linked later): it would read the result fine — a plain budget (every N months), a bill fund
  (0101/0103), a goal with Kept in (0142) — all known since 0.5.15. A linked device on a build before 0149 holds every
  change of data version 0149 until it updates, as for any migration.
- If an old build sets a budget fund again later, the next open of a new build moves it too (its own record, keyed
  by its start month).

## Tests (as built, packages/db/test/budget-fund-moves.test.ts + flow-saved.test.ts)

- Done: copied-from bill; bill found in the category, several → the one at the budget's amount; no bill → goal (name,
  target, due, earmark, Kept in from next month); the account's set-aside unchanged by the move; run twice = same row
  counts; a pending record with the budget's fund restored finishes with the same rows; a linked device behind →
  nothing moves, named; an account this phone does not hold → left alone; 0149 adds the table; Cashflow's savings
  count December once.
- Not yet: a shared workspace's phone behind (uses the same `phonesBehindOf` as every other gate); the move in
  `test/self/upkeep-twice.test.ts` (two devices, same ids) — worth adding before merge.

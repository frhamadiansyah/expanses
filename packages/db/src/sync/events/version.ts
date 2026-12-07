/*
 * Shared events need every phone in on them to know the seven entities (shared events §7, "App version"; ruling R10).
 * A joiner below this version is refused before it claims anything; a build that predates events altogether refuses the
 * invite itself, by its preview's currency ('XXX').
 */

/** The lowest app version that understands shared events. */
export const SHARED_EVENTS_MIN_APP_VERSION = '0.4.0';

/**
 * The first app version that reads a shared trip's Split costs and Plan switches (0116). An older build applies the
 * event's other fields and passes these over, keeping their clocks: it shows splits and the plan as before, and once it
 * updates it holds neither value. So each phone sends the two again for a device in the event the first time it sees
 * that device at this version or later (sync/repairs.ts, trip switches).
 */
export const TRIP_SWITCHES_MIN_APP_VERSION = '0.5.3';

/**
 * The first app version whose category_needs table takes Debts & savings (0119). An older build's table refuses it by
 * its CHECK, and on a phone that refusal reaches apply without SQLite's code (the worker passes only the message), so
 * apply cannot tell it from a fault and stops the pull at that entry. So a Debts & savings mark is never put in a shared
 * book's log until every other phone in the book says this version or later (capture.ts, `writeChangeSetsTx`); its
 * clock is kept here as if sent, and it goes at that clock once they do (repairs.ts, R7).
 */
/*
 * Ship order: every build that says 0.5.4 must contain migration 0119 — this constant and feat/month-starts-on's
 * MONTH_START_MIN_APP_VERSION go out together in one build (TestFlight 133). A 0.5.4 build without 0119 would be taken
 * for one that can store the mark, and stop on it.
 *
 * Left open: a phone on an older build that joins a book after a Debts & savings mark has already gone into its log
 * (every phone there was at 0.5.4 when it went) stops its pull at that entry, as the hazard above says; nothing is lost
 * and it carries on from there once it updates. Shared books hold two phones today, and TestFlight installs the latest.
 */
export const NEEDS_THIRD_MARK_MIN_APP_VERSION = '0.5.4';

/**
 * The first app version that reads a purchase's `spread` (card instalments C, 0120 and 0121): a purchase its payer's
 * plan counts Each month, which every phone in the book then counts a month at a time, to the same rupiah. An older build
 * would not refuse the field — it takes its clock and drops it — but it would show the purchase whole on its day while
 * the payer's phone spreads it, and repost the purchase for nothing. So, as for the Debts & savings marks, a `spread` is
 * kept out of a shared book's log until every other phone there says this version or later (capture.ts,
 * `writeChangeSetsTx`), its clock kept as if sent, and goes at that clock once they do (repairs.ts, R8).
 *
 * Ship order: every build that says 0.5.5 must contain migrations 0120 and 0121.
 */
export const INSTALMENT_SPREAD_MIN_APP_VERSION = '0.5.5';

const segment = (parts: readonly string[], i: number) => {
  const n = Number(parts[i]);
  return Number.isFinite(n) ? n : 0;
};

/** Whether `have` is at least `want`, release segment by release segment; an unknown version never is. */
export function meetsVersion(have: string | null, want: string): boolean {
  if (have === null) return false;
  const a = have.split('.');
  const b = want.split('.');
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (segment(a, i) !== segment(b, i)) return segment(a, i) > segment(b, i);
  }
  return true;
}

/**
 * The first app version that knows the plan_spread entity (0123): a card instalment plan with no purchase, counted Each
 * month in a shared workspace. A build before it has no such entity and stops its pull on one (`entityOf` throws), so a
 * plan_spread op is never put in a shared book's log until every other phone there says this version or later
 * (capture.ts, `writeChangeSetsTx`), its clocks kept as if sent; R9 sends it once they do (repairs.ts).
 *
 * Ship order: every build that says 0.5.6 must contain migration 0123.
 */
export const PLAN_SPREAD_MIN_APP_VERSION = '0.5.6';

/**
 * The first app version that reads a purchase's `severalBills` (one payment, several bills; 0127): a purchase that
 * settles two bills or more — one marketplace checkout paying the internet and two phone bills. An older build would
 * not refuse the field — it takes its clock and drops it — and would read only the first bill paid (`bill` or
 * `billLink` still names it), for good. So, as a spread is, `severalBills` is kept out of a shared book's log until
 * every other phone there says this version or later (capture.ts, `writeChangeSetsTx`), its clock kept as if sent, and
 * goes at that clock once they do (repairs.ts, R10).
 *
 * Ship order: every build that says 0.5.7 must contain migration 0127.
 */
export const SEVERAL_BILLS_MIN_APP_VERSION = '0.5.7';

/**
 * The first app version that reads a bill that repeats every few weeks (2026-11-25): the bill's `repeat` is 'weeks'
 * with `repeatEvery` in weeks, and each of its payments is keyed by its day ('YYYY-MM-DD') where every other bill's is
 * keyed by its month. An older build would read the bill as monthly, and would refuse such a payment's day as a bill
 * month (INVALID_BILL_MONTH, skipped): the purchase would be missing on that phone. So a bill is set to repeat by weeks
 * in a shared workspace only while every other phone in it says this version or later (`saveExpenseTemplate`, refused
 * with WEEKS_PHONES_BEHIND, naming them), and a linked device on an older build holds every change of this data
 * version (migration 0128) until it updates.
 *
 * Ship order: every build that says 0.5.8 must contain migration 0128 and bills by weeks.
 *
 * Left open, as for the Debts & savings marks: a phone on an older build that joins a shared workspace after one of its
 * bills went weekly skips that bill's payments until it updates. Shared books hold two phones today.
 */
export const WEEKLY_BILLS_MIN_APP_VERSION = '0.5.8';

/**
 * The first app version that reads a budget by days or weeks the way Budget C counts it (2026-11-25): a month's budget
 * is the amount × the days, the Mondays, or the dates N weeks apart in that month (budget_frequencies.every_weeks and
 * starts_on, 0129). An older build would read a budget every 3 weeks as every week — three times the money — and a day
 * or a week as its average month, so the two phones would judge the same month differently. So a budget is set to
 * repeat by days or weeks in a shared workspace only while every other phone in it says this version or later
 * (`saveBudget`, `saveBudgets`, refused with REPEAT_PHONES_BEHIND, naming them), and a linked device on an older build
 * holds every change of this data version (migration 0129) until it updates.
 *
 * Ship order: 0.5.9. TestFlight 175 already went out as 0.5.8 with bills by weeks (0128) but without Budget C, so a
 * phone saying 0.5.8 may not read it; every build that says 0.5.9 contains migration 0129 and Budget C.
 */
export const BUDGET_REPEAT_MIN_APP_VERSION = '0.5.9';

/**
 * The first app version that reads Skip and Pause on a bill by weeks (2026-11-26): a skip keyed by the day skipped
 * (bill_skips.month 'YYYY-MM-DD') and a pause keyed by the day it began, open until bill_pauses.until_on (migration
 * 0135). An older build stores both rows as they come and reads neither for a bill by weeks: it would still show the
 * skipped date as due and the paused bill as due, so the two phones would count Still to pay, Budget and Cashflow
 * differently. It would also drop a pause's `untilOn` (a field it does not have), so once it updated it would read a
 * resumed pause as still going on. So a bill by weeks is skipped or paused in a shared workspace only while every other
 * phone in it says this version or later (`skipBill`, `pauseWeeklyBill`, refused with WEEKS_STOP_PHONES_BEHIND, naming
 * them), and a linked device on an older build holds every change of this data version (migration 0135) until it updates.
 *
 * Ship order: every build that says 0.5.10 must contain migration 0135 and Skip and Pause by weeks.
 *
 * Left open, as for bills by weeks: a phone on an older build that joins a shared workspace after one of its weekly
 * bills was skipped or paused shows those dates as due until it updates, and reads a pause resumed before it updated as
 * going on until the next top-up is recorded (a top-up ends a pause by itself). Shared books hold two phones today.
 */
export const WEEKLY_STOPS_MIN_APP_VERSION = '0.5.10';

/**
 * The first app version that reads a budget made of several amounts, each with its own repeat (0138): the
 * budget_amount entity. A build before it has no such entity and would stop its pull on one (`entityOf` throws), so, as
 * a plan_spread is, a budget_amount op is kept out of a shared book's log until every other phone there says this
 * version or later (capture.ts, `writeChangeSetsTx`), its clocks kept as if sent; repair R13 sends them once they do
 * (sync/budget-amounts.ts). Meanwhile such a build reads each budget from the columns before, kept in step (core
 * `legacyOf`): one amount exactly as before, several as one monthly figure, their average month. And a budget such a build
 * changes is read here from the columns it wrote (apply, `reconcileBudgetAmountsTx`).
 *
 * Ship order: every build that says 0.5.13 must contain migration 0138.
 */
export const BUDGET_AMOUNTS_MIN_APP_VERSION = '0.5.13';

/**
 * The first app version that reads a budget's sinking fund (0140): two more fields of the budget_amount entity
 * (`fundAccountId`, `fundStartedMonth`). With one, the Budget page reads the amount as monthly — each month its mark,
 * used — and the month it is due in leaves the payment out. An older build would not refuse the fields — it takes their
 * clocks and passes them over — but it would read the same budget every few months, so the two phones would judge the
 * month differently. So a fund is set, moved or ended in a shared workspace only while every other phone there says this
 * version or later (`saveBudgetAmounts`, refused with FUND_PHONES_BEHIND, naming them), and a linked device on an older
 * build holds every change of this data version (migration 0140) until it updates. No repair is needed: nothing is held
 * back, it is refused.
 *
 * Ship order: every build that says 0.5.14 must contain migrations 0140 and 0141 (0141 is local: a bill's fund put
 * aside when its budget takes it over).
 *
 * Left open, as for bills by weeks: a phone on an older build that joins a shared workspace after one of its budgets got
 * a fund reads that budget every few months until it updates. Shared books hold two phones today.
 */
export const BUDGET_FUNDS_MIN_APP_VERSION = '0.5.14';

/**
 * The first app version that reads a goal's Monthly kept in an account and reserved by itself (0142, owner 28 Nov
 * 2026): `goal_dues.kept_in_account_id` and the month rows `reserveGoalMonths` writes. The owner's own linked devices
 * share these rows (Link my devices), and an older build still has the Reserve | Transfer taps and its own write path:
 * it holds every change of data version 0142 until it updates, so it would show a month the newer device reserved as
 * still open, and a tap there would reserve it again under another id. So while any linked device of the owner says an
 * older version (`self_devices.app_version`), nothing is reserved by itself and Kept in cannot be set
 * (`saveGoalMonthly`, refused with KEPT_IN_DEVICES_BEHIND, naming them). Household sharing is not involved: goal dues
 * never travel there.
 *
 * Ship order: every build that says 0.5.15 must contain migration 0142 and the Monthly kept in. The Mac ships at the
 * same version.
 */
export const GOAL_KEPT_IN_MIN_APP_VERSION = '0.5.15';

/**
 * The first app version that knows Work workspaces and Counts as (reimbursement and Business, 0143, owner 30 Nov
 * 2026): a book of kind 'work' and the `category_counts` rows. The owner's own linked devices share both (Link my
 * devices): an older build has no 'work' kind to show or choose, and no table for Counts as, so it holds every change of
 * data version 0143 until it updates. So while any linked device of the owner says an older version
 * (`self_devices.app_version`), a Work workspace cannot be made or chosen and Counts as cannot be saved (`createBook`,
 * `setBookKind`, `saveCountsAs`, refused with REIMBURSEMENT_DEVICES_BEHIND, naming them). Household sharing keeps a
 * book's kind on each phone and carries no Counts as, so it is not involved.
 *
 * Ship order: every build that says 0.5.16 must contain migration 0143. The Mac ships at the same version.
 */
export const REIMBURSEMENT_MIN_APP_VERSION = '0.5.16';

/**
 * The first app version that withholds a budget fund's private account (Q2 option a, 1 Dec 2026): a fund kept in one of
 * the owner's own accounts travels in a shared book as `private:<member id>` (sync/private-fund.ts), and a phone of that
 * owner never lets such a marker replace the real account it holds — whether it comes in the book's log or over Link my
 * devices. An older build of the same owner (a Mac on 0.5.16) would store a marker of hers over her real account and copy
 * it to her other devices, so the marker is sent, and R14 resends funds, only while every linked device of the owner
 * says this version or later (`self_devices.app_version`). Until then the account goes out as it always did.
 *
 * Ship order: the iPhone and the Mac ship at the same version.
 */
export const PRIVATE_FUND_MIN_APP_VERSION = '0.5.17';

/**
 * The first app version that counts each workspace's put-away by what was recorded in it (0145, owner 2 Dec 2026): a
 * trade's workspace (`investment_trades.book_id`), a Business workspace's Net worth switch (`books.in_net_worth`), the
 * Business an account belongs to (`book_accounts`) and the put_away entity — a shared workspace's buys, sales and moves
 * into savings, sent by the member who recorded them, so both phones draw the same money flow.
 *
 * - Household: put_away is an entity a build before this one does not know at all and would stop its pull on
 *   (`entityOf` throws). So, as a plan_spread is, a put_away op is kept out of a shared book's log until every other
 *   phone there says this version or later (capture.ts, `writeChangeSetsTx`), its clocks kept as if sent; R15 sends this
 *   phone's rows once they do (repairs.ts). Meanwhile each phone counts what it holds.
 * - Link my devices: a linked device on an older build holds every change of data version 0145 until it updates. A
 *   Business workspace's Net worth switch is turned off only while every linked device of the owner says this version
 *   or later (`setBookInNetWorth`, refused with PUT_AWAY_DEVICES_BEHIND, naming them): an older Mac would go on adding
 *   that Business into net worth.
 *
 * Ship order: every build that says 0.5.18 must contain migration 0145. The Mac ships at the same version.
 */
export const PUT_AWAY_MIN_APP_VERSION = '0.5.18';

/**
 * The first app version that reads the Yearly budget (0148, owner 3 Dec 2026): an income category's Yearly income switch
 * (`accounts.yearly_income`, the category entity's `yearlyIncome`) and a workspace's expected yearly income
 * (`book_budget_settings.expected_yearly_income_minor`, the book_income entity's `expectedYearlyIncomeMinor`).
 *
 * - Household: both are fields of entities every build knows. An older build applies the rest, drops these and keeps
 *   their clocks, and shows no Yearly budget — nothing it holds is wrong. Once it updates, migration 0148 drops those
 *   clocks, and the other phones send the values again (repair R16, sync/repairs.ts) the first time they see it at this
 *   version or later, as R12 does for the pot's source.
 * - Link my devices: every change-set says the sender's data version (`schema`, its LATEST_VERSION). A build saying
 *   0.5.18 already carries 0147, so this one's must be newer than that for the hold to work: the migration is 0148, not
 *   0146 (left as a gap), and a linked device on 0.5.18 (data version 147) holds every change-set this build sends
 *   (schema 148) until it updates — it never applies one keeping only the columns it has, which would drop the Yearly
 *   income fields with no clock to bring them back. R16 is household only; none is needed here.
 *
 * Ship order: every build that says 0.5.19 must contain migration 0148. The Mac ships at the same version.
 */
export const YEARLY_BUDGET_MIN_APP_VERSION = '0.5.19';

/**
 * The first app version where a sinking fund is set on a bill only (owner, 4 Dec 2026, 1A/4A): a budget amount's fund
 * from before (0140) is moved on open to its bill, or becomes a goal (repos/budget-fund-moves.ts, migration 0149), and a
 * budget copied from a bill no longer takes the bill's fund over (`adoptBillFundsOnOpen` no longer runs).
 *
 * - Link my devices: an older build still offers the budget's Sinking fund row and still takes a bill's fund into the
 *   budget copied from it, on its own, at every open — it would move a fund straight back. So nothing is moved while
 *   any other linked device of the owner says an older version (`self_devices.app_version`).
 * - Household: in a shared workspace nothing is moved while any other phone there says an older version.
 *
 * Ship order: every build that says 0.5.20 must contain migration 0149 and the move. The Mac ships at the same version.
 */
export const SINKING_BILL_MIN_APP_VERSION = '0.5.20';

/**
 * The first app version where a bill's sinking fund is shared in a shared workspace (owner, 5 Dec 2026, "Family A";
 * design note docs/superpowers/notes/2026-12-05-family-bill-funds.md): the bill_fund and bill_fund_entry entities
 * (`sinking_funds`, `sinking_fund_entries`), with the fund's account said as whose it is (migration 0150).
 *
 * - Household: both are entities a build before this one does not know, and it would stop its pull on one (`entityOf`
 *   throws). So, as a put_away is, their ops are kept out of a shared book's log until every other phone there says this
 *   version or later (capture.ts, `billFundsWaitTx`), their clocks kept as if sent; R17 sends every fund and entry of the
 *   book once they do (sync/bill-funds.ts). Meanwhile a phone on an older build sees no fund on a shared bill, as before.
 * - The move of a shared workspace's budget funds to their bills (`moveBudgetFundsOnOpen`) waits for the same: a fund
 *   moved to a bill before the partner's phone reads bill funds would leave that phone.
 * - Link my devices: every change-set says data version 150; a linked device on 0.5.20 (149) holds them until it updates.
 *
 * Ship order: every build that says 0.5.21 must contain migration 0150. The Mac ships at the same version.
 */
export const SHARED_BILL_FUNDS_MIN_APP_VERSION = '0.5.21';

/**
 * The first app version where a bill's set-aside month can be confirmed (owner, 5 Dec 2026, H5 and option c; design note
 * docs/superpowers/notes/2026-12-05-set-aside-spending.md): migration 0151's `set_aside_links`, a transfer into the
 * fund's account linked to the month or the month marked "Already in the account", read by Budget › Spending as the
 * month's Reserved.
 *
 * - Household: the set_aside_link entity, which a build before this one does not know (its pull would stop on it): held
 *   out of a shared book's log until every other phone there says this version or later (capture.ts), its clocks kept
 *   as if sent; R18 sends every link of the book then (sync/set-aside-links.ts).
 * - Link my devices: change-sets say data version 151; a linked device on an older build holds them until it updates.
 *
 * Ship order: every build that says 0.5.22 must contain migration 0151. The Mac ships at the same version.
 */
export const SET_ASIDE_LINKS_MIN_APP_VERSION = '0.5.22';

/**
 * P4 (owner, 5 Dec 2026): an amount or a bill every few months picked as "every N months" is the Monthly budget's
 * (`budget_amounts.side`, `expense_templates.repeat_side`, migration 0151), and "3 times a year" (every 4 months) is a
 * repeat a budget can have. A build before this one drops the field on apply and reads the amount as yearly — the two
 * phones would disagree — so in a shared workspace either is set only while every other phone there says this version
 * or later. Ship order: every build that says 0.5.22 contains 0151. The Mac ships at the same version.
 */
export const EVERY_SIDE_MIN_APP_VERSION = '0.5.22';

/**
 * The first app version whose apply reads a resent row's existence clock (review, fix/resend-row-clock, 5 Dec 2026): an
 * upsert of a revivable row may carry `clocks['@row']`, the clock the row was made at on the sender, and the receiver
 * decides revive or stay deleted — and records the row's existence — at the earlier of that and the change-set's clock.
 * A blanket resend (R15 put-away, R17 bill funds, R18 set-aside links) carries it only while every other device in the
 * book says this version or later: a build before it reads the resend as the row made again at a fresh clock, so the
 * sender, keeping its own clock, would part from it. Below it, the resend goes as before this build (a fresh clock, read
 * alike on both phones). Nothing is held or refused for it, so it is not a gate a device "waits" on (NEWEST_GATE_VERSION).
 *
 * Ship order: every build that says 0.5.23 contains this apply. The Mac ships at the same version.
 */
export const RESEND_ROW_CLOCK_MIN_APP_VERSION = '0.5.23';

/**
 * The first app version where a bill's own sinking fund counts in Essential · Lifestyle · Debts & savings as a budget's
 * fund does (owner, 7 Dec 2026): its months as spending in its category, its reserve and its share of the savings
 * account it is kept in no longer put away (repos/essential-split.ts, `billFundSplitOn`). The share travels in a member's
 * `fund_share` rows, which a build before this one sends without it: a phone reading the new rule against them would
 * count a partner's fund twice, as spending and as the money moved into its account. So in a shared workspace the new
 * rule — read and sent alike — waits until every other device there says this version or later; until then every phone
 * reads and sends the rule before it, and the phones agree. A workspace no household shares reads the new rule at once.
 * Nothing is held or refused for it, so it is not a gate a device "waits" on (NEWEST_GATE_VERSION).
 *
 * Ship order: the iPhone and the Mac ship at the same version.
 */
export const BILL_FUND_SPLIT_MIN_APP_VERSION = '0.5.25';

/**
 * The first app version where Cashflow keeps a moved sinking fund's months before its move (owner, 7 Dec 2026, C4;
 * repos/moved-fund-history.ts): each month from the old budget fund's first to the move's own reads what that fund
 * reserved in it, and the bill fund's opening (or the goal's earmark) that carried the money over is no new saving. Both
 * the money flow's Savings — sent in a member's put_away rows (`fund_reserve`, `bill_fund_reserve`, `fund_share`) — and
 * the split's fund rows change for those months. A build before this one works its rows out the old way (the move month
 * gets everything at once) and reads the split by it, so a phone reading the new rule against an older one's rows would
 * count a fund's share of its savings account in one month and its marks in others. So in a shared workspace the new
 * rule — read and sent alike — waits until every other device there says this version or later; until then every phone
 * reads and sends the rule before it. A workspace no household shares reads the new rule at once. Nothing is held or
 * refused for it, so it is not a gate a device "waits" on (NEWEST_GATE_VERSION).
 *
 * Ship order: the iPhone and the Mac ship at the same version.
 */
export const MOVED_FUND_HISTORY_MIN_APP_VERSION = '0.5.26';

/**
 * The newest of this build's version gates (fix/standby-version, 5 Dec 2026): a device of a shared workspace that says
 * an older build (or none) holds some changes back — held out of the log, or refused with "Update cicis on … first" —
 * until it updates. The one rule the Sharing screens name a device by. A new gate goes in this list (a test checks
 * that every exported gate meets it).
 */
export const NEWEST_GATE_VERSION: string = [
  NEEDS_THIRD_MARK_MIN_APP_VERSION,
  INSTALMENT_SPREAD_MIN_APP_VERSION,
  PLAN_SPREAD_MIN_APP_VERSION,
  SEVERAL_BILLS_MIN_APP_VERSION,
  WEEKLY_BILLS_MIN_APP_VERSION,
  BUDGET_REPEAT_MIN_APP_VERSION,
  WEEKLY_STOPS_MIN_APP_VERSION,
  BUDGET_AMOUNTS_MIN_APP_VERSION,
  BUDGET_FUNDS_MIN_APP_VERSION,
  GOAL_KEPT_IN_MIN_APP_VERSION,
  REIMBURSEMENT_MIN_APP_VERSION,
  PRIVATE_FUND_MIN_APP_VERSION,
  PUT_AWAY_MIN_APP_VERSION,
  YEARLY_BUDGET_MIN_APP_VERSION,
  SINKING_BILL_MIN_APP_VERSION,
  SHARED_BILL_FUNDS_MIN_APP_VERSION,
  SET_ASIDE_LINKS_MIN_APP_VERSION,
  EVERY_SIDE_MIN_APP_VERSION,
].reduce((newest, version) => (meetsVersion(newest, version) ? newest : version));

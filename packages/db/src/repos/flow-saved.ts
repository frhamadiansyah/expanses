import { addMonths, isoDate, monthlyAt, monthPeriod, type MonthStartDay, periodMonthOf, type SinkingEntry, sinkingMonthCounted } from '@expanses/core';
import { BILL_FUND_SPLIT_MIN_APP_VERSION, FUND_WORKSPACE_MONTHS_MIN_APP_VERSION } from '../sync/events/version';
import { phonesBehindOf } from '../sync/weekly-bills';
import { setAsideTicksOf } from './set-aside-ticks';
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { accounts, entries, transactions } from '../schema';
import { assetProfiles, investmentTrades } from '../schema-assets';
import { goalContributions } from '../schema-budget';
import { goalDraws } from '../schema-goals';
import { type BookMoney, bookMoneyFor, type Unconverted } from './book-currency';
import { listBudgets } from './budgets';
import { eventOnlyExists, notEventOnly } from './event-only';
import { billMonthStartsOf, monthStartFor } from './month-start';
import { movedFundCarriedIds, movedFundHistoryOn, movedFundMonths, movedUntilOf } from './moved-fund-history';
import { setAsideTablesExist } from './set-aside-tx';
import { budgetFundColumnsExist } from './share-tables';
import { sinkingArchiveExists, sinkingEntriesTableExists, sinkingLabelExists, sinkingTableExists } from './sinking-funds';
import { BROKER_CASH_SUBTYPES, EVERYDAY_SUBTYPES, personalFallbackTx, putAwayTablesExist, SAVINGS_SUBTYPES, sharedPutAwayIn } from '../sync/put-away';

/*
 * Where money that was not spent went (Cashflow › Overview's money flow, owner 28 Nov 2026, mockup c): Savings — moved
 * into a savings account, a time deposit or a broker's cash (owner, 7 Dec 2026), or reserved for a goal or a sinking
 * fund — and Investments — things bought, less things sold.
 * Read beside `periodFlows`, never inside it: its put-away figure mixes loan principal and broker cash in, which the
 * flow already shows in a category or leaves as cash.
 */

/** How many of the period's months a sinking fund is read for, most recent first: a year is twelve. */
const MAX_FUND_MONTHS = 12;

export interface SavedAndInvested {
  /**
   * Money put away in the period, net, never below nought: what came into savings accounts, time deposits and a broker's
   * cash (an RDN) less what left them (spending paid from them, moves out to everyday accounts, a buy paid from a savings
   * account — never one paid from a broker's cash, counted when the money moved there), plus the net change in
   * what is reserved on everyday accounts for goals and for sinking funds (budgets' and bills'). A move between two savings
   * accounts, and a reserve that moved with its money into a savings account, count nothing.
   */
  savingsMinor: number;
  /**
   * What made up `savingsMinor` before it was held at nought (each may be below nought). `intoFundAccountsMinor` is the
   * funds' share of `intoSavingsMinor` on savings accounts a sinking fund is kept in, a budget's or a bill's own (owner,
   * 7 Dec 2026) — at most what those funds marked less what they paid, at most what came in — which the Essential ·
   * Lifestyle · Debts & savings split counts as spending in the funds' categories, so it leaves that part out (`putAwayFor`).
   * A shared workspace sends it as its `fund_share` rows.
   */
  savingsParts: { intoSavingsMinor: number; intoFundAccountsMinor: number; goalReservesMinor: number; fundReservesMinor: number; billFundReservesMinor: number };
  /**
   * What was bought in the period (bonds, shares, funds, gold…, its fee and tax included, goal or no goal) less what
   * sales brought back to cash, never below nought. A buy paid from a broker's cash, and a sale whose money stayed in
   * savings or a broker's cash, are neither: that money was put away when it moved there (owner, 7 Dec 2026).
   */
  investmentsMinor: number;
  investmentParts: { boughtMinor: number; soldMinor: number };
  currency: string;
  missing: Unconverted[];
}

/**
 * Which workspace's put-away is read (0145, owner 2 Dec 2026: "each workspace's chart shows only what was recorded in
 * that workspace"). Null: the whole of the owner's money, as before workspaces (no workspace open, or a database before
 * 0145). `shared`: a workspace shared with a household, read from its put_away rows alone, so every phone in it adds
 * up the same numbers (sync/put-away.ts).
 */
interface PutAwayScope {
  bookId: string;
  /**
   * Where what was filed nowhere counts: the owner's Personal workspace — never a shared one (review I1): a Personal
   * shared with a household counts only what was filed in it, and the rest is read owner-wide alone.
   */
  personalId: string | null;
  shared: boolean;
}

async function putAwayScopeOf(database: Database, ws: WorkspaceContext): Promise<PutAwayScope | null> {
  if (!ws.bookId || !(await putAwayTablesExist(database.db))) return null;
  const shared = (await database.db.values(sql`SELECT 1 FROM shared_books WHERE book_id = ${ws.bookId} LIMIT 1`).catch(() => [])).length > 0;
  return { bookId: ws.bookId, personalId: await personalFallbackTx(database.db, ws.workspaceId), shared };
}

/**
 * A shared workspace's put-away, read from its put_away rows alone — every member's, and every part: moves into and out
 * of savings, buys and sales, goals' and sinking funds' reserves and a fund's share of its savings account (review I2).
 * Nothing of this phone's own ledger, so every phone in the workspace adds up exactly the same numbers.
 */
async function sharedSavedAndInvested(database: Database, bookId: string, range: { from: string; to: string }, money: BookMoney): Promise<SavedAndInvested> {
  const parts = { intoSavingsMinor: 0, intoFundAccountsMinor: 0, goalReservesMinor: 0, fundReservesMinor: 0, billFundReservesMinor: 0 };
  let boughtMinor = 0;
  let soldMinor = 0;
  for (const item of await sharedPutAwayIn(database.db, bookId, range)) {
    const amount = item.currency === money.currency ? item.amountMinor : (money.convertForeign?.(item.amountMinor, item.currency, item.occurredOn) ?? 0);
    if (item.kind === 'savings') parts.intoSavingsMinor += amount;
    else if (item.kind === 'fund_share') parts.intoFundAccountsMinor += amount;
    else if (item.kind === 'goal_reserve') parts.goalReservesMinor += amount;
    else if (item.kind === 'fund_reserve') parts.fundReservesMinor += amount;
    else if (item.kind === 'bill_fund_reserve') parts.billFundReservesMinor += amount;
    else if (amount > 0) boughtMinor += amount;
    else soldMinor -= amount;
  }
  return {
    savingsMinor: Math.max(0, parts.intoSavingsMinor + parts.goalReservesMinor + parts.fundReservesMinor + parts.billFundReservesMinor),
    savingsParts: parts,
    investmentsMinor: Math.max(0, boughtMinor - soldMinor),
    investmentParts: { boughtMinor, soldMinor },
    currency: money.currency,
    missing: money.missing(),
  };
}

/**
 * Savings and Investments over a period, in the open workspace's currency, as the Overview's flow reads them. The same
 * workspace and period as every other figure of the flow; amounts converted on their own day, as the rest of it is.
 *
 * Each workspace counts only what was recorded in it (0145): a transaction in the workspace it is filed in (a bare move
 * of the owner's own money, filed nowhere, in Personal), a trade in the workspace it was recorded in, a goal's reserve in
 * the shared workspace the goal is shared with (else Personal), a sinking fund with its budget or bill. A shared
 * workspace's moves into savings and its trades are read from its put_away rows, every member's, the same on every phone.
 */
export async function savedAndInvestedIn(
  database: Database,
  ws: WorkspaceContext,
  range: { from: string; to: string },
  /**
   * `local`: a shared workspace read from this phone's own ledger, as one workspace of its own — this member's share of
   * it, what its put_away rows are written from (sync/put-away-reserves.ts). Never what a chart shows.
   */
  opts: { today?: string; local?: boolean } = {},
): Promise<SavedAndInvested> {
  const money = await bookMoneyFor(database, ws, { foreign: true });
  const found = await putAwayScopeOf(database, ws);
  if (found?.shared && !opts.local) return sharedSavedAndInvested(database, found.bookId, range, money);
  const scope = found ? { ...found, shared: false } : null;
  // An amount kept in an account's own money (a set-aside, a buy): converted on its day when that is not the read one.
  const readIn = (amountMinor: number, currency: string | null, onDate: string): number => {
    if (!currency || currency === money.currency) return amountMinor;
    return money.convertForeign!(amountMinor, currency, onDate) ?? 0;
  };

  const own = await database.db
    .select({ id: accounts.id, kind: accounts.kind, subtype: accounts.subtype, currency: accounts.currency })
    .from(accounts)
    .where(eq(accounts.workspaceId, ws.workspaceId));
  const invest = new Set(
    (await database.db.select({ accountId: assetProfiles.accountId, planGroup: assetProfiles.planGroup }).from(assetProfiles).where(eq(assetProfiles.workspaceId, ws.workspaceId)))
      .filter((profile) => profile.planGroup === 'invest')
      .map((profile) => profile.accountId),
  );
  const byId = new Map(own.map((account) => [account.id, account]));
  const isSavings = (id: string) => {
    const account = byId.get(id);
    return !!account && account.kind === 'asset' && SAVINGS_SUBTYPES.includes(account.subtype) && !invest.has(id);
  };
  const isBrokerCash = (id: string) => isSavings(id) && BROKER_CASH_SUBTYPES.includes(byId.get(id)!.subtype);
  const isEveryday = (id: string) => {
    const account = byId.get(id);
    return !!account && account.kind === 'asset' && EVERYDAY_SUBTYPES.includes(account.subtype) && !invest.has(id);
  };

  // ── Into savings accounts, net ────────────────────────────────────────────────────────────────────────────────
  const eventOnly = await eventOnlyExists(database.db);
  const rows = await database.db
    .select({
      transactionId: entries.transactionId,
      accountId: entries.accountId,
      amountMinor: entries.amountMinor,
      currency: entries.currency,
      amountBaseMinor: entries.amountBaseMinor,
      kind: accounts.kind,
      subtype: accounts.subtype,
      occurredOn: transactions.occurredOn,
    })
    .from(entries)
    .innerJoin(transactions, eq(entries.transactionId, transactions.id))
    .innerJoin(accounts, eq(entries.accountId, accounts.id))
    .where(
      and(
        eq(entries.workspaceId, ws.workspaceId),
        eq(transactions.status, 'posted'),
        gte(transactions.occurredOn, range.from),
        lte(transactions.occurredOn, range.to),
        ...(eventOnly ? [notEventOnly(transactions.id)] : []),
      ),
    );
  const trades = await database.db
    .select({
      transactionId: investmentTrades.transactionId,
      kind: investmentTrades.kind,
      accountId: investmentTrades.accountId,
      cashAccountId: investmentTrades.cashAccountId,
      occurredOn: investmentTrades.occurredOn,
      grossMinor: investmentTrades.grossMinor,
      feeMinor: investmentTrades.feeMinor,
      taxMinor: investmentTrades.taxMinor,
      id: investmentTrades.id,
    })
    .from(investmentTrades)
    .where(and(eq(investmentTrades.workspaceId, ws.workspaceId), eq(investmentTrades.status, 'active'), gte(investmentTrades.occurredOn, range.from), lte(investmentTrades.occurredOn, range.to)));
  /*
   * The workspace each transaction and trade counts in, when one workspace is read (0145): a trade's own, else the one
   * its transaction is filed in, else the shared one it was recorded in as a redacted transfer, else Personal.
   */
  const bookOfTrade = new Map<string, string | null>();
  const bookOfTx = new Map<string, string>();
  if (scope) {
    for (const [id, bookId] of await database.db.values<[string, string | null]>(sql`
      SELECT id, book_id FROM investment_trades WHERE workspace_id = ${ws.workspaceId} AND status = 'active' AND occurred_on >= ${range.from} AND occurred_on <= ${range.to}`)) {
      bookOfTrade.set(id, bookId ?? scope.personalId);
    }
    const inRange = sql`SELECT id FROM transactions WHERE workspace_id = ${ws.workspaceId} AND occurred_on >= ${range.from} AND occurred_on <= ${range.to}`;
    for (const [id, bookId] of await database.db.values<[string, string]>(sql`
      SELECT transaction_id, book_id FROM shared_transfers WHERE void = 0 AND transaction_id IN (${inRange}) ORDER BY book_id DESC`)) {
      bookOfTx.set(id, bookId);
    }
    for (const [id, bookId] of await database.db.values<[string, string]>(sql`SELECT transaction_id, book_id FROM book_transactions WHERE transaction_id IN (${inRange})`)) bookOfTx.set(id, bookId);
    for (const trade of trades) if (trade.transactionId) bookOfTx.set(trade.transactionId, bookOfTrade.get(trade.id) ?? scope.personalId ?? '');
  }
  /** Whether a transaction is the workspace's: always, with none open. */
  const txHere = (transactionId: string) => !scope || (bookOfTx.get(transactionId) ?? scope.personalId) === scope.bookId;
  const tradeHere = (tradeId: string) => !scope || (bookOfTrade.get(tradeId) ?? scope.personalId) === scope.bookId;
  // A sale whose cash landed in a savings account or a time deposit is money moving from investments into savings, not
  // new money put away (owner review, 1 Dec 2026): it is left out of both Savings here and what was sold below.
  const saleIntoSavings = new Set(trades.filter((trade) => trade.kind === 'sell' && trade.transactionId && trade.cashAccountId && isSavings(trade.cashAccountId)).map((trade) => trade.transactionId!));
  // A buy paid from a broker's cash (owner, 7 Dec 2026, option 1): the money was put away when it moved there, so the buy
  // is neither money out of savings here nor bought below.
  const buyFromBrokerCash = new Set(trades.filter((trade) => trade.kind === 'buy' && trade.transactionId && trade.cashAccountId && isBrokerCash(trade.cashAccountId)).map((trade) => trade.transactionId!));
  const perTransaction = new Map<string, { savingsMinor: number; byAccount: Map<string, number>; leftOut: boolean }>();
  for (const row of rows) {
    if (!txHere(row.transactionId)) continue;
    const roll = perTransaction.get(row.transactionId) ?? { savingsMinor: 0, byAccount: new Map<string, number>(), leftOut: saleIntoSavings.has(row.transactionId) || buyFromBrokerCash.has(row.transactionId) };
    // An opening balance or a correction (equity) is no money moving, and a loan or a payable taken out is borrowed money.
    if (row.kind === 'equity') roll.leftOut = true;
    if (row.kind === 'liability' && (row.subtype === 'loan' || row.subtype === 'payable') && row.amountBaseMinor < 0) roll.leftOut = true;
    if (isSavings(row.accountId)) {
      const amount = (money.converts ? money.convert(row.amountMinor, row.currency, row.occurredOn) : row.amountBaseMinor) ?? 0;
      roll.savingsMinor += amount;
      roll.byAccount.set(row.accountId, (roll.byAccount.get(row.accountId) ?? 0) + amount);
    }
    perTransaction.set(row.transactionId, roll);
  }
  let intoSavingsMinor = 0;
  const intoByAccount = new Map<string, number>();
  for (const roll of perTransaction.values()) {
    if (roll.leftOut) continue;
    intoSavingsMinor += roll.savingsMinor;
    for (const [accountId, amount] of roll.byAccount) intoByAccount.set(accountId, (intoByAccount.get(accountId) ?? 0) + amount);
  }

  // The workspace each goal's reserves count in: the shared one it is shared with, else Personal.
  const goalBook = new Map<string, string>();
  if (scope) {
    const shares = await database.db.values<[string, string]>(sql`SELECT goal_id, book_id FROM goal_shares WHERE state = 'on' ORDER BY book_id DESC`).catch(() => [] as [string, string][]);
    for (const [goalId, bookId] of shares) goalBook.set(goalId, bookId);
  }
  const goalHere = (goalId: string | null) => !scope || (goalId !== null && (goalBook.get(goalId) ?? scope.personalId) === scope.bookId);

  // ── Reserved on everyday accounts for goals, net ───────────────────────────────────────────────────────────────
  // A reserve on a savings account or a broker's cash is already in the move that brought the money there (owner, 7 Dec
  // 2026); one on a holding is counted when bought. On an everyday account it is the only sign the money was put away.
  let goalReservesMinor = 0;
  const reserve = (accountId: string | null, amountMinor: number, onDate: string) => {
    if (!accountId || !isEveryday(accountId) || amountMinor === 0) return;
    goalReservesMinor += readIn(amountMinor, byId.get(accountId)?.currency ?? null, onDate);
  };
  // A moved budget fund's months before its move are read back (owner, 7 Dec 2026, C4), and what carried its money over —
  // the bill fund's opening, the goal's earmark — is no new saving. In a shared workspace once every device reads so.
  const history = await movedFundHistoryOn(database, ws);
  const carried = history ? await movedFundCarriedIds(database, ws) : { openings: new Set<string>(), contributions: new Set<string>() };
  // Set aside by hand, taken back, moved between goals, a goal's month done.
  const changes = await database.db
    .select({ id: goalContributions.id, goalId: goalContributions.goalId, accountId: goalContributions.accountId, deltaMinor: goalContributions.deltaMinor, occurredOn: goalContributions.occurredOn })
    .from(goalContributions)
    .where(and(eq(goalContributions.workspaceId, ws.workspaceId), gte(goalContributions.occurredOn, range.from), lte(goalContributions.occurredOn, range.to)));
  for (const change of changes) if (goalHere(change.goalId) && !carried.contributions.has(change.id)) reserve(change.accountId, change.deltaMinor, change.occurredOn);
  if (await setAsideTablesExist(database.db)) {
    // Spent from (what it was for), moved off with the money (a tagged transfer, a buy), or moved on to another account.
    // A borrow leaves the promise standing until it is paid back, so it changes nothing here.
    const draws = await database.db
      .select({ goalId: goalDraws.goalId, accountId: goalDraws.accountId, intent: goalDraws.intent, amountMinor: goalDraws.amountMinor, toAccountId: goalDraws.toAccountId, toAmountMinor: goalDraws.toAmountMinor, occurredOn: goalDraws.occurredOn })
      .from(goalDraws)
      .innerJoin(transactions, eq(goalDraws.transactionId, transactions.id))
      .where(and(eq(goalDraws.workspaceId, ws.workspaceId), eq(transactions.status, 'posted'), inArray(goalDraws.intent, ['spend', 'move']), gte(goalDraws.occurredOn, range.from), lte(goalDraws.occurredOn, range.to)));
    for (const draw of draws) {
      if (!goalHere(draw.goalId)) continue;
      reserve(draw.accountId, -draw.amountMinor, draw.occurredOn);
      if (draw.intent === 'move' && draw.toAccountId) reserve(draw.toAccountId, draw.toAmountMinor ?? 0, draw.occurredOn);
    }
  }
  // A transfer tagged to a goal sets what landed aside on its destination.
  const arrivals = await database.db
    .select({ goalId: transactions.goalId, accountId: entries.accountId, amountMinor: entries.amountMinor, occurredOn: transactions.occurredOn })
    .from(entries)
    .innerJoin(transactions, eq(entries.transactionId, transactions.id))
    .where(
      and(
        eq(entries.workspaceId, ws.workspaceId),
        eq(transactions.status, 'posted'),
        sql`${transactions.goalId} is not null`,
        sql`${entries.amountMinor} > 0`,
        gte(transactions.occurredOn, range.from),
        lte(transactions.occurredOn, range.to),
      ),
    );
  for (const arrival of arrivals) if (goalHere(arrival.goalId)) reserve(arrival.accountId, arrival.amountMinor, arrival.occurredOn);

  // ── Budgets' sinking funds (0140), net ─────────────────────────────────────────────────────────────────────────
  // Each whole month of the period up to today: the month's mark less what the fund paid in it, for a fund marked on an
  // everyday account (one in a savings account is in the money moved there).
  let fundReservesMinor = 0;
  // The savings accounts budgets' sinking funds are kept in, with what those funds marked less what they paid, over the same months.
  const fundMarks = new Map<string, number>();
  const startDay = await monthStartFor(database, ws);
  if (await budgetFundColumnsExist(database.db)) {
    const today = opts.today ?? isoDate();
    const months: string[] = [];
    for (let month = periodMonthOf(range.to < today ? range.to : today, startDay); months.length < MAX_FUND_MONTHS; month = addMonths(month, -1)) {
      const { from, to } = monthPeriod(month, startDay);
      if (from < range.from) break;
      // A month the period ends inside (a week, two chosen dates) has not been read whole: its mark is left out.
      if (to <= range.to) months.push(month);
    }
    // A month up to an amount's move is read from the move alone (C4): a fund given to the amount again after it never
    // counts those months a second time (its kept months), as the split's fund rows read them (`fundRowsIn`).
    const movedUntil = history ? await movedUntilOf(database, ws) : new Map<string, string>();
    for (const month of months) {
      for (const budget of await listBudgets(database, ws, month)) {
        for (const amount of budget.amounts) {
          if (month <= (movedUntil.get(amount.id) ?? '')) continue;
          const read = amount.fundRead?.month;
          if (amount.fund && isSavings(amount.fund.accountId)) fundMarks.set(amount.fund.accountId, (fundMarks.get(amount.fund.accountId) ?? 0) + (read?.markMinor ?? 0) - (read?.paidMinor ?? 0));
          if (!read || !amount.fund || !isEveryday(amount.fund.accountId)) continue;
          if ((byId.get(amount.fund.accountId)?.currency ?? money.currency) !== money.currency) continue;
          fundReservesMinor += read.markMinor - read.paidMinor;
        }
      }
    }
    // C4: a moved fund's months up to its move, as its budget's fund read them — its amount no longer keeps the account.
    if (history) {
      for (const at of await movedFundMonths(database, ws, months)) {
        const net = at.markMinor - at.paidMinor;
        if (isSavings(at.accountId)) fundMarks.set(at.accountId, (fundMarks.get(at.accountId) ?? 0) + net);
        if (!isEveryday(at.accountId) || (byId.get(at.accountId)?.currency ?? money.currency) !== money.currency) continue;
        fundReservesMinor += net;
      }
    }
  }

  // ── Bills' own sinking funds (0101), net ───────────────────────────────────────────────────────────────────────
  // A bill's fund counts with its bill, in the workspace of the bill's category. One on an everyday account is a reserve;
  // one in a savings account (in the read money) is in the money moved there, and takes its share of it below, as a
  // budget's fund does.
  const inMoney = (accountId: string) => (byId.get(accountId)?.currency ?? money.currency) === money.currency;
  // Its share of a savings account only with the split's rule for bills' funds (BILL_FUND_SPLIT_MIN_APP_VERSION): sent in a
  // shared workspace's fund_share rows, which every phone there must read by the same rule.
  const billShares = await billFundSplitOn(database, ws);
  const billFunds = await billFundReserves(database, ws, range, opts.today ?? isoDate(), startDay, (accountId) => inMoney(accountId) && (isEveryday(accountId) || (billShares && isSavings(accountId))), scope?.bookId ?? null, carried.openings);
  let billFundReservesMinor = 0;
  for (const [accountId, net] of billFunds) {
    if (isEveryday(accountId)) billFundReservesMinor += net;
    else fundMarks.set(accountId, (fundMarks.get(accountId) ?? 0) + net);
  }

  // ── Bought, less sold ──────────────────────────────────────────────────────────────────────────────────────────
  // Every buy and sale counts in its own period, by its own date, whatever paid it — an account, a card, Not recorded,
  // or bought before the paying account's records start (owner, 28 Nov 2026: most past buys are typed in later with
  // old dates). A buy costs its amount with fee and tax; a sale gives back what came to cash (its gain included: that
  // is Realized gains income on the left as well). What the period's income does not cover is the flow's Rollover. A
  // fund switch (a sell and a buy sharing one transaction) is money that stayed invested: neither half counts. A sale's
  // cash landing in a savings account, a time deposit or a broker's cash stayed put away too: neither sold here nor
  // Savings above; so did a buy paid from a broker's cash (owner, 7 Dec 2026), counted when the money moved there.
  const perTrade = new Map<string, number>();
  for (const trade of trades) if (trade.transactionId) perTrade.set(trade.transactionId, (perTrade.get(trade.transactionId) ?? 0) + 1);
  let boughtMinor = 0;
  let soldMinor = 0;
  for (const trade of trades) {
    if (!tradeHere(trade.id)) continue;
    if (trade.transactionId && (perTrade.get(trade.transactionId) ?? 0) > 1) continue;
    const currency = byId.get(trade.accountId)?.currency ?? null;
    if (trade.kind === 'buy' && !(trade.transactionId && buyFromBrokerCash.has(trade.transactionId))) boughtMinor += readIn(trade.grossMinor + trade.feeMinor + trade.taxMinor, currency, trade.occurredOn);
    if (trade.kind === 'sell' && !(trade.transactionId && saleIntoSavings.has(trade.transactionId))) soldMinor += readIn(trade.grossMinor - trade.feeMinor - trade.taxMinor, currency, trade.occurredOn);
  }

  /*
   * The fund's share of what moved through its savings account (owner re-review, 1 Dec 2026; a bill's own fund too, owner
   * 7 Dec 2026, what it reserved there net, as `billFundReserves` reads it): what its funds marked less
   * what they paid over the months, never more than the account's net inflow — the rest is general savings, put away as
   * any other. A bill paid from the fund comes back here (the share goes below nought), since the fund's month is already
   * spending: 5.000.000 in, a 500.000 month and a 1.500.000 bill paid from the fund leave 4.500.000 put away.
   */
  let intoFundAccountsMinor = 0;
  for (const [accountId, marked] of fundMarks) intoFundAccountsMinor += Math.min(marked, intoByAccount.get(accountId) ?? 0);

  return {
    savingsMinor: Math.max(0, intoSavingsMinor + goalReservesMinor + fundReservesMinor + billFundReservesMinor),
    savingsParts: { intoSavingsMinor, intoFundAccountsMinor, goalReservesMinor, fundReservesMinor, billFundReservesMinor },
    investmentsMinor: Math.max(0, boughtMinor - soldMinor),
    investmentParts: { boughtMinor, soldMinor },
    currency: money.currency,
    missing: money.missing(),
  };
}

/** One step of a bill's fund: what it held went up (or, when it let go, down) on `on`. */
export interface BillFundStep {
  on: string;
  minor: number;
  /** A month's set-aside (YYYY-MM, the fund's month); null for an opening or an extra, and for letting go. */
  month: string | null;
  /** The opening entry's id, for a step up from an opening: a moved fund's (C4) carried money over, no new saving. */
  entryId?: string;
}

/** One bill's sinking fund (a round of it), walked through what it held, day by day. */
export interface BillFundWalk {
  key: string;
  billId: string;
  accountId: string;
  /** The fund account's money: its own where it is held here, as its holder's phone sent it for a partner's (0150). */
  currency: string | null;
  /** Every step up, capped at the bill's amount, then the step down when it let go (paid or ended), oldest first. */
  steps: BillFundStep[];
}

/**
 * Bills' own sinking funds (0101, local), each walked as what it holds is worked out (core `sinkingProgress`): no money
 * moves for a fund — its opening and extras on their days, each begun month's figure on the 1st (a skipped month nothing),
 * never past the bill's amount — so each step up is a reserve on its day.
 *
 * A fund ends when it is put aside (0141). Paid: the bill's payment that let it go — the first payment of the bill's
 * round (bill month from the fund's start on), recorded between the fund's start and its putting aside — gives back all
 * it held, on that payment's own date. Taken over by a budget with no payment: it gives nothing back — the budget's fund
 * carries the money on from there (its opening), and pays it out later, which is counted with the budgets' funds. Ended
 * (a budget's None) or paid with the payment since undone: let go on the day it was put aside, which is the one date
 * there is. A fund released before 0141 was deleted with its history, so it counts nothing anywhere.
 *
 * `bookId`: the workspace read (0145): only the funds of bills whose category is in it. Null: every bill's.
 */
export async function billFundWalks(database: Database, ws: WorkspaceContext, today: string, bookId: string | null = null): Promise<BillFundWalk[]> {
  if (!(await sinkingTableExists(database.db))) return [];
  const archive = await sinkingArchiveExists(database.db);
  const sent = (await sinkingLabelExists(database.db)) ? sql`f.account_currency` : sql`NULL`;
  const rows = await database.db.values<[string, string, number, string, number, string, string | null, string | null, string | null, string | null]>(
    archive
      ? sql`SELECT f.bill_id, f.account_id, f.monthly_minor, f.started_month, f.extra_minor, f.created_at, f.archived_at, f.archived_reason, f.archived_bill_id, coalesce(a.currency, ${sent})
            FROM sinking_funds f LEFT JOIN accounts a ON a.id = f.account_id WHERE f.workspace_id = ${ws.workspaceId}`
      : sql`SELECT f.bill_id, f.account_id, f.monthly_minor, f.started_month, f.extra_minor, f.created_at, NULL, NULL, NULL, a.currency
            FROM sinking_funds f LEFT JOIN accounts a ON a.id = f.account_id WHERE f.workspace_id = ${ws.workspaceId}`,
  );
  const inBook = bookId
    ? new Set(
        (
          await database.db.values<[string]>(sql`
            SELECT x.id FROM expense_templates x JOIN book_categories bc ON bc.category_account_id = x.category_account_id
            WHERE x.workspace_id = ${ws.workspaceId} AND bc.book_id = ${bookId}`)
        ).map(([id]) => id),
      )
    : null;
  const funds = rows.filter(([key, , , , , , , , billId]) => !inBook || inBook.has(billId ?? key));
  if (funds.length === 0) return [];
  const entriesOf = new Map<string, SinkingEntry[]>();
  if (await sinkingEntriesTableExists(database.db)) {
    const list = await database.db.values<[string, string, string, string | null, number, string]>(
      sql`SELECT id, bill_id, kind, month, amount_minor, occurred_on FROM sinking_fund_entries WHERE workspace_id = ${ws.workspaceId} ORDER BY occurred_on, created_at, id`,
    );
    for (const [id, key, kind, month, amountMinor, occurredOn] of list) {
      entriesOf.set(key, [...(entriesOf.get(key) ?? []), { id, kind: kind as SinkingEntry['kind'], month, amountMinor: Number(amountMinor), occurredOn }]);
    }
  }
  const billIds = [...new Set(funds.map(([key, , , , , , , , billId]) => billId ?? key))];
  const billRows = await database.db.values<[string, number | null, string]>(sql`SELECT id, amount_minor, category_account_id FROM expense_templates WHERE workspace_id = ${ws.workspaceId} AND id IN ${billIds}`);
  const targets = new Map(billRows.map(([id, amount]) => [id, amount === null ? null : Number(amount)]));
  // Each month begins on its bill's workspace's first day of it (owner, 7 Dec 2026, C3): from the 25th, January's
  // set-aside begins on 25 December, as the Spending line and every other figure of that month read it.
  // In a shared workspace once every device there walks so (FUND_WORKSPACE_MONTHS_MIN_APP_VERSION): the walk is sent in
  // put_away rows; until then every phone walks the calendar's months.
  const walkBook = bookId ?? ws.bookId ?? null;
  const byWorkspace = !walkBook || (await phonesBehindOf(database.db, walkBook, FUND_WORKSPACE_MONTHS_MIN_APP_VERSION)).length === 0;
  const startOf = byWorkspace ? await billMonthStartsOf(database.db, ws, billRows.map(([, , category]) => category)) : new Map<string, number>();
  const monthStartOfBill = new Map(billRows.map(([id, , category]) => [id, startOf.get(category) ?? 1]));
  // The payments of these bills: their round, their own date, and when they were recorded.
  const payments = await database.db.values<[string, string, string, string]>(sql`
    SELECT p.template_id, p.bill_month, t.occurred_on, t.created_at FROM bill_payments p
    JOIN transactions t ON t.id = p.transaction_id AND t.status = 'posted'
    WHERE p.workspace_id = ${ws.workspaceId} AND p.template_id IN ${billIds}
    ORDER BY t.created_at`);

  // What each month really put by (owner, 5 Dec 2026, B + b1): a month counts only once ticked, or before the update.
  const ticks = await setAsideTicksOf(database.db, ws);
  const walks: BillFundWalk[] = [];
  for (const [key, accountId, monthlyMinor, startedMonth, extraMinor, createdAt, archivedAt, reason, archivedBillId, currency] of funds) {
    const billId = archivedBillId ?? key;
    const target = targets.get(billId) ?? null;
    const facts = { monthlyMinor: Number(monthlyMinor), startedMonth, entries: entriesOf.get(key) ?? [] };
    const legacy = Number(extraMinor);
    // Where the fund stopped, and what let it go.
    let endOn: string | null = null;
    let gives = false;
    if (archivedAt) {
      const paid = payments.find(([id, billMonth, , recordedAt]) => id === billId && billMonth >= startedMonth && recordedAt >= createdAt && recordedAt <= archivedAt);
      if (paid) {
        endOn = paid[2];
        gives = true;
      } else {
        endOn = archivedAt.slice(0, 10);
        gives = reason !== 'adopted';
      }
    }
    // Every step up, on its day: the lumps on theirs, each begun month's figure on its 1st — none past the end, or today.
    const until = endOn !== null && endOn < today ? endOn : today;
    const ups: BillFundStep[] = [];
    if (legacy > 0) ups.push({ on: createdAt.slice(0, 10), minor: legacy, month: null });
    for (const entry of facts.entries) if (entry.kind === 'opening' || entry.kind === 'extra') ups.push({ on: entry.occurredOn, minor: entry.amountMinor, month: null, ...(entry.kind === 'opening' ? { entryId: entry.id } : {}) });
    const skipped = new Set(facts.entries.filter((entry) => entry.kind === 'skip' && entry.month).map((entry) => entry.month!));
    const begins = (month: string) => monthPeriod(month, monthStartOfBill.get(billId) ?? 1).from;
    for (let month = startedMonth; begins(month) <= until; month = addMonths(month, 1)) {
      if (!skipped.has(month)) ups.push({ on: begins(month), minor: sinkingMonthCounted(ticks.get(billId), month, monthlyAt(facts, month)).countedMinor, month });
    }
    ups.sort((a, b) => a.on.localeCompare(b.on));
    const steps: BillFundStep[] = [];
    let raw = 0;
    let held = 0;
    for (const step of ups) {
      if (step.on > until) break;
      raw += step.minor;
      const next = Math.max(0, target === null ? raw : Math.min(target, raw));
      steps.push({ on: step.on, minor: next - held, month: step.month, ...(step.entryId ? { entryId: step.entryId } : {}) });
      held = next;
    }
    if (gives && endOn !== null) steps.push({ on: endOn, minor: -held, month: null });
    walks.push({ key, billId, accountId, currency, steps });
  }
  return walks;
}

/** No more months of sinking funds than this are read for one period: two years, the newest. */
export const FUND_MONTHS_MAX = 24;

/**
 * The workspace months whose sinking funds a period counts: the period's own month when it is exactly one (any month,
 * as the Budget page reads it); otherwise each whole month inside it up to this month, the newest `FUND_MONTHS_MAX`.
 */
export function fundMonthsIn(from: string, to: string, monthStart: MonthStartDay, currentMonth: string): string[] {
  const first = periodMonthOf(from, monthStart);
  const own = monthPeriod(first, monthStart);
  if (own.from === from && own.to === to) return [first];
  const last = [periodMonthOf(to, monthStart), currentMonth].sort()[0]!;
  const months: string[] = [];
  for (let at = last; months.length < FUND_MONTHS_MAX && at >= first; at = addMonths(at, -1)) {
    const days = monthPeriod(at, monthStart);
    if (days.from >= from && days.to <= to) months.push(at);
  }
  return months.reverse();
}

/**
 * Whether a bill's own sinking fund counts in the split as a budget's does, and takes its share of the savings account it
 * is kept in (BILL_FUND_SPLIT_MIN_APP_VERSION): always where no household shares the workspace read; in a shared one once
 * every other device there says that version or later.
 */
export async function billFundSplitOn(database: Database, ws: WorkspaceContext): Promise<boolean> {
  if (!ws.bookId) return true;
  return (await phonesBehindOf(database.db, ws.bookId, BILL_FUND_SPLIT_MIN_APP_VERSION)).length === 0;
}

/**
 * What bills' own sinking funds reserved in the period, net, by the account each is kept in (`billFundWalks`), for the
 * accounts `counts` lets in: each month's set-aside in the workspace month named for it, when the period counts that
 * month's funds (`fundMonthsIn`, the months the split marks it in — so what it takes off put away is exactly what it
 * counts as spending); an opening, an extra and letting go on their own days. From the 5th, "November" runs 5 November –
 * 4 December: its set-aside counts there, whatever month its 1st falls in.
 */
async function billFundReserves(
  database: Database,
  ws: WorkspaceContext,
  range: { from: string; to: string },
  today: string,
  startDay: MonthStartDay,
  counts: (accountId: string) => boolean,
  bookId: string | null = null,
  /** Opening entries that carried a moved budget fund's money over (C4): counted in no month — its own months were. */
  carried: ReadonlySet<string> = new Set(),
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const months = new Set(fundMonthsIn(range.from, range.to, startDay, periodMonthOf(today, startDay)));
  const inPeriod = (step: BillFundStep) => (step.month !== null ? months.has(step.month) : step.on >= range.from && step.on <= range.to && !(step.entryId && carried.has(step.entryId)));
  for (const walk of await billFundWalks(database, ws, today, bookId)) {
    if (!counts(walk.accountId)) continue;
    const net = walk.steps.filter(inPeriod).reduce((sum, step) => sum + step.minor, 0);
    out.set(walk.accountId, (out.get(walk.accountId) ?? 0) + net);
  }
  return out;
}

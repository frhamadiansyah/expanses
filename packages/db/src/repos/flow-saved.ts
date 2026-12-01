import { addMonths, isoDate, monthlyAt, monthPeriod, periodMonthOf, type SinkingEntry } from '@expanses/core';
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { accounts, entries, transactions } from '../schema';
import { assetProfiles, investmentTrades } from '../schema-assets';
import { goalContributions } from '../schema-budget';
import { goalDraws } from '../schema-goals';
import { bookMoneyFor, type Unconverted } from './book-currency';
import { listBudgets } from './budgets';
import { eventOnlyExists, notEventOnly } from './event-only';
import { monthStartFor } from './month-start';
import { setAsideTablesExist } from './set-aside-tx';
import { budgetFundColumnsExist } from './share-tables';
import { sinkingArchiveExists, sinkingEntriesTableExists, sinkingTableExists } from './sinking-funds';

/*
 * Where money that was not spent went (Cashflow › Overview's money flow, owner 28 Nov 2026, mockup c): Savings — moved
 * into a savings account or a time deposit, or reserved for a goal or a sinking fund — and Investments — things bought, less things sold.
 * Read beside `periodFlows`, never inside it: its put-away figure mixes loan principal and broker cash in, which the
 * flow already shows in a category or leaves as cash.
 */

/** A savings pot: still cash, but put away. A broker's cash and a holding are not: money there is counted when bought. */
const SAVINGS_SUBTYPES = ['savings', 'time_deposit'];
/** Everyday money: where a reserve (a goal's set-aside, a sinking fund's mark) is the only sign the money was put away. */
const EVERYDAY_SUBTYPES = ['cash', 'bank', 'ewallet', 'emoney', 'other_cash'];
/** How many of the period's months a sinking fund is read for, most recent first: a year is twelve. */
const MAX_FUND_MONTHS = 12;

export interface SavedAndInvested {
  /**
   * Money put away in the period, net, never below nought: what came into savings accounts and time deposits less what
   * left them (spending paid from them, moves out to everyday accounts, a buy paid from them), plus the net change in
   * what is reserved on everyday accounts for goals and for sinking funds (budgets' and bills'). A move between two savings
   * accounts, and a reserve that moved with its money into a savings account, count nothing.
   */
  savingsMinor: number;
  /**
   * What made up `savingsMinor` before it was held at nought (each may be below nought). `intoFundAccountsMinor` is the
   * funds' share of `intoSavingsMinor` on savings accounts a budget's sinking fund is kept in — at most what those funds
   * marked less what they paid, at most what came in — which the Essential · Lifestyle · Debts & savings split counts as spending in the
   * funds' categories, so it leaves that part out (`putAwayFor`).
   */
  savingsParts: { intoSavingsMinor: number; intoFundAccountsMinor: number; goalReservesMinor: number; fundReservesMinor: number; billFundReservesMinor: number };
  /**
   * What was bought in the period (bonds, shares, funds, gold…, its fee and tax included, goal or no goal) less what
   * sales brought back to cash, never below nought.
   */
  investmentsMinor: number;
  investmentParts: { boughtMinor: number; soldMinor: number };
  currency: string;
  missing: Unconverted[];
}

/**
 * Savings and Investments over a period, in the open workspace's currency, as the Overview's flow reads them. The same
 * workspace and period as every other figure of the flow; amounts converted on their own day, as the rest of it is.
 */
export async function savedAndInvestedIn(database: Database, ws: WorkspaceContext, range: { from: string; to: string }, opts: { today?: string } = {}): Promise<SavedAndInvested> {
  const money = await bookMoneyFor(database, ws, { foreign: true });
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
    })
    .from(investmentTrades)
    .where(and(eq(investmentTrades.workspaceId, ws.workspaceId), eq(investmentTrades.status, 'active'), gte(investmentTrades.occurredOn, range.from), lte(investmentTrades.occurredOn, range.to)));
  // A sale whose cash landed in a savings account or a time deposit is money moving from investments into savings, not
  // new money put away (owner review, 1 Dec 2026): it is left out of both Savings here and what was sold below.
  const saleIntoSavings = new Set(trades.filter((trade) => trade.kind === 'sell' && trade.transactionId && trade.cashAccountId && isSavings(trade.cashAccountId)).map((trade) => trade.transactionId!));
  const perTransaction = new Map<string, { savingsMinor: number; byAccount: Map<string, number>; leftOut: boolean }>();
  for (const row of rows) {
    const roll = perTransaction.get(row.transactionId) ?? { savingsMinor: 0, byAccount: new Map<string, number>(), leftOut: saleIntoSavings.has(row.transactionId) };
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

  // ── Reserved on everyday accounts for goals, net ───────────────────────────────────────────────────────────────
  // A reserve on a savings account is already in the move that brought the money there; one on broker cash or a holding
  // is counted when bought. On an everyday account it is the only sign the money was put away.
  let goalReservesMinor = 0;
  const reserve = (accountId: string | null, amountMinor: number, onDate: string) => {
    if (!accountId || !isEveryday(accountId) || amountMinor === 0) return;
    goalReservesMinor += readIn(amountMinor, byId.get(accountId)?.currency ?? null, onDate);
  };
  // Set aside by hand, taken back, moved between goals, a goal's month done.
  const changes = await database.db
    .select({ accountId: goalContributions.accountId, deltaMinor: goalContributions.deltaMinor, occurredOn: goalContributions.occurredOn })
    .from(goalContributions)
    .where(and(eq(goalContributions.workspaceId, ws.workspaceId), gte(goalContributions.occurredOn, range.from), lte(goalContributions.occurredOn, range.to)));
  for (const change of changes) reserve(change.accountId, change.deltaMinor, change.occurredOn);
  if (await setAsideTablesExist(database.db)) {
    // Spent from (what it was for), moved off with the money (a tagged transfer, a buy), or moved on to another account.
    // A borrow leaves the promise standing until it is paid back, so it changes nothing here.
    const draws = await database.db
      .select({ accountId: goalDraws.accountId, intent: goalDraws.intent, amountMinor: goalDraws.amountMinor, toAccountId: goalDraws.toAccountId, toAmountMinor: goalDraws.toAmountMinor, occurredOn: goalDraws.occurredOn })
      .from(goalDraws)
      .innerJoin(transactions, eq(goalDraws.transactionId, transactions.id))
      .where(and(eq(goalDraws.workspaceId, ws.workspaceId), eq(transactions.status, 'posted'), inArray(goalDraws.intent, ['spend', 'move']), gte(goalDraws.occurredOn, range.from), lte(goalDraws.occurredOn, range.to)));
    for (const draw of draws) {
      reserve(draw.accountId, -draw.amountMinor, draw.occurredOn);
      if (draw.intent === 'move' && draw.toAccountId) reserve(draw.toAccountId, draw.toAmountMinor ?? 0, draw.occurredOn);
    }
  }
  // A transfer tagged to a goal sets what landed aside on its destination.
  const arrivals = await database.db
    .select({ accountId: entries.accountId, amountMinor: entries.amountMinor, occurredOn: transactions.occurredOn })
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
  for (const arrival of arrivals) reserve(arrival.accountId, arrival.amountMinor, arrival.occurredOn);

  // ── Budgets' sinking funds (0140), net ─────────────────────────────────────────────────────────────────────────
  // Each whole month of the period up to today: the month's mark less what the fund paid in it, for a fund marked on an
  // everyday account (one in a savings account is in the money moved there).
  let fundReservesMinor = 0;
  // The savings accounts budgets' sinking funds are kept in, with what those funds marked less what they paid, over the same months.
  const fundMarks = new Map<string, number>();
  if (await budgetFundColumnsExist(database.db)) {
    const startDay = await monthStartFor(database, ws);
    const today = opts.today ?? isoDate();
    const months: string[] = [];
    for (let month = periodMonthOf(range.to < today ? range.to : today, startDay); months.length < MAX_FUND_MONTHS; month = addMonths(month, -1)) {
      const { from, to } = monthPeriod(month, startDay);
      if (from < range.from) break;
      // A month the period ends inside (a week, two chosen dates) has not been read whole: its mark is left out.
      if (to <= range.to) months.push(month);
    }
    for (const month of months) {
      for (const budget of await listBudgets(database, ws, month)) {
        for (const amount of budget.amounts) {
          const read = amount.fundRead?.month;
          if (amount.fund && isSavings(amount.fund.accountId)) fundMarks.set(amount.fund.accountId, (fundMarks.get(amount.fund.accountId) ?? 0) + (read?.markMinor ?? 0) - (read?.paidMinor ?? 0));
          if (!read || !amount.fund || !isEveryday(amount.fund.accountId)) continue;
          if ((byId.get(amount.fund.accountId)?.currency ?? money.currency) !== money.currency) continue;
          fundReservesMinor += read.markMinor - read.paidMinor;
        }
      }
    }
  }

  // ── Bills' own sinking funds (0101), net ───────────────────────────────────────────────────────────────────────
  const billFundReservesMinor = await billFundReserves(database, ws, range, opts.today ?? isoDate(), (accountId) => isEveryday(accountId) && (byId.get(accountId)?.currency ?? money.currency) === money.currency);

  // ── Bought, less sold ──────────────────────────────────────────────────────────────────────────────────────────
  // Every buy and sale counts in its own period, by its own date, whatever paid it — an account, a card, Not recorded,
  // or bought before the paying account's records start (owner, 28 Nov 2026: most past buys are typed in later with
  // old dates). A buy costs its amount with fee and tax; a sale gives back what came to cash (its gain included: that
  // is Realized gains income on the left as well). What the period's income does not cover is the flow's Rollover. A
  // fund switch (a sell and a buy sharing one transaction) is money that stayed invested: neither half counts. A sale's
  // cash landing in a savings account or a time deposit stayed put away too: neither sold here nor Savings above.
  const perTrade = new Map<string, number>();
  for (const trade of trades) if (trade.transactionId) perTrade.set(trade.transactionId, (perTrade.get(trade.transactionId) ?? 0) + 1);
  let boughtMinor = 0;
  let soldMinor = 0;
  for (const trade of trades) {
    if (trade.transactionId && (perTrade.get(trade.transactionId) ?? 0) > 1) continue;
    const currency = byId.get(trade.accountId)?.currency ?? null;
    if (trade.kind === 'buy') boughtMinor += readIn(trade.grossMinor + trade.feeMinor + trade.taxMinor, currency, trade.occurredOn);
    if (trade.kind === 'sell' && !(trade.transactionId && saleIntoSavings.has(trade.transactionId))) soldMinor += readIn(trade.grossMinor - trade.feeMinor - trade.taxMinor, currency, trade.occurredOn);
  }

  /*
   * The fund's share of what moved through its savings account (owner re-review, 1 Dec 2026): what its funds marked less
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

/**
 * What bills' own sinking funds (0101, local) reserved in the period, net, on the accounts `counts` lets in (everyday
 * accounts in the read money; a fund in a savings account is in the money moved there). Nothing moves for a fund: what
 * it holds is worked out (core `sinkingProgress`) — its opening and extras on their days, each begun month's figure on
 * the 1st (a skipped month nothing), never past the bill's amount — so each step up is a reserve on its day.
 *
 * A fund ends when it is put aside (0141). Paid: the bill's payment that let it go — the first payment of the bill's
 * round (bill month from the fund's start on), recorded between the fund's start and its putting aside — gives back all
 * it held, on that payment's own date. Taken over by a budget with no payment: it gives nothing back — the budget's fund
 * carries the money on from there (its opening), and pays it out later, which is counted with the budgets' funds. Ended
 * (a budget's None) or paid with the payment since undone: let go on the day it was put aside, which is the one date
 * there is. A fund released before 0141 was deleted with its history, so it counts nothing anywhere.
 */
async function billFundReserves(
  database: Database,
  ws: WorkspaceContext,
  range: { from: string; to: string },
  today: string,
  counts: (accountId: string) => boolean,
): Promise<number> {
  if (!(await sinkingTableExists(database.db))) return 0;
  const archive = await sinkingArchiveExists(database.db);
  const rows = await database.db.values<[string, string, number, string, number, string, string | null, string | null, string | null]>(
    archive
      ? sql`SELECT bill_id, account_id, monthly_minor, started_month, extra_minor, created_at, archived_at, archived_reason, archived_bill_id FROM sinking_funds WHERE workspace_id = ${ws.workspaceId}`
      : sql`SELECT bill_id, account_id, monthly_minor, started_month, extra_minor, created_at, NULL, NULL, NULL FROM sinking_funds WHERE workspace_id = ${ws.workspaceId}`,
  );
  const funds = rows.filter(([, accountId]) => counts(accountId));
  if (funds.length === 0) return 0;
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
  const targets = new Map(
    (await database.db.values<[string, number | null]>(sql`SELECT id, amount_minor FROM expense_templates WHERE workspace_id = ${ws.workspaceId} AND id IN ${billIds}`)).map(([id, amount]) => [id, amount === null ? null : Number(amount)]),
  );
  // The payments of these bills: their round, their own date, and when they were recorded.
  const payments = await database.db.values<[string, string, string, string]>(sql`
    SELECT p.template_id, p.bill_month, t.occurred_on, t.created_at FROM bill_payments p
    JOIN transactions t ON t.id = p.transaction_id AND t.status = 'posted'
    WHERE p.workspace_id = ${ws.workspaceId} AND p.template_id IN ${billIds}
    ORDER BY t.created_at`);

  const inRange = (day: string) => day >= range.from && day <= range.to;
  let total = 0;
  for (const [key, , monthlyMinor, startedMonth, extraMinor, createdAt, archivedAt, reason, archivedBillId] of funds) {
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
    const steps: { on: string; minor: number }[] = [];
    if (legacy > 0) steps.push({ on: createdAt.slice(0, 10), minor: legacy });
    for (const entry of facts.entries) if (entry.kind === 'opening' || entry.kind === 'extra') steps.push({ on: entry.occurredOn, minor: entry.amountMinor });
    const skipped = new Set(facts.entries.filter((entry) => entry.kind === 'skip' && entry.month).map((entry) => entry.month!));
    for (let month = startedMonth; `${month}-01` <= until; month = addMonths(month, 1)) {
      if (!skipped.has(month)) steps.push({ on: `${month}-01`, minor: monthlyAt(facts, month) });
    }
    steps.sort((a, b) => a.on.localeCompare(b.on));
    let raw = 0;
    let held = 0;
    for (const step of steps) {
      if (step.on > until) break;
      raw += step.minor;
      const next = Math.max(0, target === null ? raw : Math.min(target, raw));
      if (inRange(step.on)) total += next - held;
      held = next;
    }
    if (gives && endOn !== null && inRange(endOn)) total -= held;
  }
  return total;
}

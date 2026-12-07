import { addMonths, addMonthsToDate, isoDate, periodMonthOf, type SinkingFundFacts, type SinkingMonth, sinkingProgress } from '@expanses/core';
import { eq } from 'drizzle-orm';
import { ownerScope, type WorkspaceContext } from '../context';
import type { Database } from '../database';
import { accounts } from '../schema';
import { privateFundMember } from '../sync/private-fund';
import { sql } from 'drizzle-orm';
import { bookMoneyFor } from './book-currency';
import { yearlyBills } from './expense-templates';
import { listSinkingFunds, type SinkingFundRow } from './sinking-funds';
import { billMonthStartsOf } from './month-start';

/** The facts core's walk takes, from a fund or its view (whose `monthlyMinor` is the current figure, not the first plan's). */
export function sinkingFactsOf(fund: Pick<SinkingFundRow, 'baseMonthlyMinor' | 'startedMonth' | 'entries' | 'ticks'>): SinkingFundFacts {
  return { monthlyMinor: fund.baseMonthlyMinor, startedMonth: fund.startedMonth, entries: fund.entries, ...(fund.ticks ? { ticks: fund.ticks } : {}) };
}

export interface SinkingFundView extends SinkingFundRow {
  name: string;
  /** The bill's category. */
  categoryAccountId: string;
  /** The bill's amount, in the fund account's money (a fund is refused where the two differ). */
  targetMinor: number;
  currency: string;
  /**
   * The account's name as this phone says it: its own name where it is held here; in a shared workspace, on the phone
   * that does not hold it, its name and whose it is ("Tabungan Tagihan · Wife’s", 0150).
   */
  accountName: string;
  /** Whether the account is held on this phone: only then is it opened, or the fund moved or ended, from here. */
  accountHeld: boolean;
  /** YYYY-MM the bill is next due in. */
  dueMonth: string;
  /** YYYY-MM-DD the bill comes out. */
  dueOn: string;
  /** What is set aside today: what was really put by (owner, 5 Dec 2026, B + b1), never above the plan's. */
  savedMinor: number;
  /** What the plan has set aside by today (every begun month counted): what a month's figure is worked out from. */
  planSavedMinor: number;
  /** What the fund needs this month: this month's figure and every earlier month not really put by (B). */
  dueThisMonthMinor: number;
  /** What was settled before this month: opening, extras and the months before it (core `SinkingProgress`). */
  closedMinor: number;
  monthsDone: number;
  monthsTotal: number;
  /** Every begun month, oldest first. */
  months: SinkingMonth[];
  /**
   * The month today is in, as the fund's bill's workspace counts months (owner, 7 Dec 2026, C3): what a change made today
   * (money put in, a month skipped) counts its months from, so writing reads the months the view shows.
   */
  currentMonth: string;
}

/**
 * Every sinking fund with what it has set aside on `today`. A fund whose bill is gone, skipped, or has no fixed amount
 * sets nothing aside: the rows are released when the bill is deleted, and this is the belt and braces. One started again
 * once its bill was paid reads for the next round.
 */
export async function sinkingFundViews(database: Database, ws: WorkspaceContext, today: string = isoDate()): Promise<SinkingFundView[]> {
  const funds = await listSinkingFunds(database.db, ws);
  if (funds.length === 0) return [];
  // A fund belongs to the owner, whichever workspace is open.
  const bills = new Map((await yearlyBills(database, ownerScope(ws), today)).map((bill) => [bill.id, bill]));
  const accountRows = await database.db
    .select({ id: accounts.id, name: accounts.name, currency: accounts.currency })
    .from(accounts)
    .where(eq(accounts.workspaceId, ws.workspaceId));
  const accountsById = new Map(accountRows.map((row) => [row.id, row]));
  // Each fund's months are its bill's workspace's (owner, 7 Dec 2026, C3): from the 25th, 27 December is in "January", so
  // January is the month begun and the one to reserve, as every other figure of that workspace's month reads it.
  const startOf = await billMonthStartsOf(database.db, ws, [...bills.values()].map((bill) => bill.categoryAccountId));
  const views: SinkingFundView[] = [];
  for (const fund of funds) {
    const bill = bills.get(fund.billId);
    // A fund in a partner's own account (a shared workspace, 0150): read by the name and money its holder's phone sent.
    const account = accountsById.get(fund.accountId) ?? (await partnerAccountOf(database, fund));
    if (!bill || !account || bill.amountMinor === null || bill.state === 'skipped') continue;
    // Paid, the round's fund was put aside and one of its own started again for the next round (owner, 4 Dec 2026): for
    // the rest of the month the bill still reads as paid, so that fund is read against the round after it, never dropped.
    let dueMonth = bill.billMonth;
    let dueOn = bill.window.opensOn;
    if (bill.state === 'paid') {
      const every = bill.repeat === 'yearly' ? 12 : bill.repeat === 'months' ? (bill.repeatEvery ?? 0) : 0;
      if (every <= 0 || fund.startedMonth < bill.billMonth) continue;
      dueMonth = addMonths(bill.billMonth, every);
      dueOn = addMonthsToDate(bill.window.opensOn, every);
    }
    const currentMonth = periodMonthOf(today, startOf.get(bill.categoryAccountId) ?? 1);
    const progress = sinkingProgress(sinkingFactsOf(fund), bill.amountMinor, dueMonth, today, currentMonth);
    views.push({
      ...fund,
      name: bill.name,
      categoryAccountId: bill.categoryAccountId,
      targetMinor: bill.amountMinor,
      currency: account.currency ?? ws.baseCurrency,
      accountName: account.name,
      accountHeld: accountsById.has(fund.accountId),
      dueMonth,
      dueOn,
      ...progress,
      currentMonth,
    });
  }
  return views.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name));
}

/** A partner's own account a fund is kept in, as this phone can say it: its name and whose it is, and its money. */
async function partnerAccountOf(database: Database, fund: SinkingFundRow): Promise<{ name: string; currency: string | null } | null> {
  const member = privateFundMember(fund.accountId);
  if (member === null || fund.accountLabel === null) return null;
  const [named] = await database.db.values<[string]>(sql`SELECT name FROM book_members WHERE member_id = ${member} AND name <> '' LIMIT 1`).catch(() => [] as [string][]);
  return { name: named ? `${fund.accountLabel} · ${named[0]}’s` : fund.accountLabel, currency: fund.accountCurrency };
}

export async function sinkingFundOf(database: Database, ws: WorkspaceContext, billId: string, today: string = isoDate()): Promise<SinkingFundView | null> {
  return (await sinkingFundViews(database, ws, today)).find((view) => view.billId === billId) ?? null;
}

/**
 * The bills saving up in a running fund of their own in the open workspace's money (review 3, 4 Dec 2026). A fund in
 * another money is read as no fund by the Plan, the sheet, the pot and the Yearly budget alike — as the dated reading
 * leaves it out (`plannedBillsBetween`'s counted funds) — so its bill is counted as any bill is, on one page only.
 */
export async function billFundsInMoney(database: Database, ws: WorkspaceContext): Promise<Set<string>> {
  const funds = await listSinkingFunds(database.db, ws);
  if (funds.length === 0) return new Set();
  const money = (await bookMoneyFor(database, ws)).currency;
  const currencies = new Map(
    (await database.db.select({ id: accounts.id, currency: accounts.currency }).from(accounts).where(eq(accounts.workspaceId, ws.workspaceId))).map((row) => [row.id, row.currency ?? ws.baseCurrency]),
  );
  return new Set(funds.filter((fund) => (currencies.get(fund.accountId) ?? fund.accountCurrency ?? ws.baseCurrency) === money).map((fund) => fund.billId));
}

import { addMonths, isoDate, monthlyAt, monthPeriod, periodMonthOf } from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { withCapture } from '../sync/capture';
import { namespaceOf, uuidv5 } from '../sync/uuidv5';
import { listExpenseTemplates } from './expense-templates';
import { monthStartFor } from './month-start';
import { type SinkingFundView, sinkingFactsOf, sinkingFundViews } from './sinking-views';
import { listSinkingFunds } from './sinking-funds';
import { contextOf, listWorkspaces } from './workspaces';
import { FROM_LINK, HELD_LINK, setAsideLinksExist, tickFromOf, transferStands, UNTICK_LINK, writeTickMarkTx } from './set-aside-ticks';

/*
 * A bill's set-aside month confirmed (owner, 5 Dec 2026, H5 and option c; migration 0151): a transfer into the fund's
 * account linked to the month, or the month marked "Already in the account". A confirmation only — no money moves and
 * the fund's saved total stays its plan (core `sinkingProgress`); ＋ Reserve stays extra money on top. "Reserved this
 * month" in Spending is what is linked to the month.
 *
 * A transfer is linked by the first row of its edit chain (`replaces_transaction_id`), so an edited transfer keeps its
 * links; one deleted (no posted row left in its chain) reserves nothing, and its links read as nothing.
 */


export { HELD_LINK, setAsideLinksExist };

export class SetAsideLinkError extends Error {
  constructor(
    readonly code: 'NO_FUND' | 'NOT_A_TRANSFER' | 'NOTHING_FREE' | 'BAD_AMOUNT' | 'BAD_MONTH' | 'NO_TABLE',
    message: string,
  ) {
    super(message);
    this.name = 'SetAsideLinkError';
  }
}

/** One link of a set-aside month. */
export interface SetAsideLink {
  billId: string;
  /** YYYY-MM: the month it confirms. */
  month: string;
  /** The transfer's first transaction id (its edit chain's), or null for "Already in the account". */
  transferId: string | null;
  amountMinor: number;
  createdAt: string;
}

/** The key of a transfer's link: worked out from it, never its id (a transfer between own accounts is private). */
async function linkKeyOf(billId: string, transferId: string): Promise<string> {
  return uuidv5(await namespaceOf(billId), `set-aside-transfer:${transferId}`);
}

/** The posted row of a transfer's edit chain, from its first row; null once it is deleted. */
async function liveOf(db: Db, rootId: string): Promise<{ id: string; occurredOn: string } | null> {
  const rows = await db.values<[string, string, string]>(sql`
    WITH RECURSIVE chain(id) AS (
      SELECT id FROM transactions WHERE id = ${rootId}
      UNION ALL
      SELECT t.id FROM transactions t JOIN chain c ON t.replaces_transaction_id = c.id
    )
    SELECT t.id, t.occurred_on, t.status FROM transactions t JOIN chain c ON c.id = t.id WHERE t.status = 'posted' LIMIT 1`);
  return rows[0] ? { id: rows[0][0], occurredOn: rows[0][1] } : null;
}

/** The first row of a transaction's edit chain. */
async function rootOf(db: Db, transactionId: string): Promise<string> {
  const rows = await db.values<[string]>(sql`
    WITH RECURSIVE chain(id, prev, depth) AS (
      SELECT id, replaces_transaction_id, 0 FROM transactions WHERE id = ${transactionId}
      UNION ALL
      SELECT t.id, t.replaces_transaction_id, c.depth + 1 FROM transactions t JOIN chain c ON t.id = c.prev
    )
    SELECT id FROM chain ORDER BY depth DESC LIMIT 1`);
  return rows[0]?.[0] ?? transactionId;
}

/**
 * Every link of the open workspace that still stands: "Already in the account" marks, and links to transfers not
 * deleted. A link this phone cannot resolve to a transfer (one made on the partner's phone, whose own transfers never
 * travel) still counts what it says.
 */
export async function listSetAsideLinks(database: Database, ws: WorkspaceContext): Promise<SetAsideLink[]> {
  if (!(await setAsideLinksExist(database.db))) return [];
  const rows = await database.db.values<[string, string, string, string | null, number, string]>(
    sql`SELECT template_id, bill_month, link, transaction_id, amount_minor, created_at FROM set_aside_links WHERE workspace_id = ${ws.workspaceId} ORDER BY bill_month DESC, created_at`,
  );
  const out: SetAsideLink[] = [];
  for (const [billId, month, link, transactionId, amountMinor, createdAt] of rows) {
    // A month's tick marks ('from', 'untick') are no link of money.
    if (link === FROM_LINK || link === UNTICK_LINK) continue;
    // A transfer this phone holds and has deleted reserves nothing; one it does not hold (the partner's) counts as said.
    if (transactionId && !(await transferStands(database.db, transactionId))) continue;
    out.push({ billId, month, transferId: link === HELD_LINK ? null : (transactionId ?? link), amountMinor: Number(amountMinor), createdAt });
  }
  return out;
}

/** What is linked to each bill's set-aside in `month`, by bill id. */
export async function reservedByBillMonth(database: Database, ws: WorkspaceContext, month: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const link of await listSetAsideLinks(database, ws)) {
    if (link.month !== month) continue;
    out.set(link.billId, (out.get(link.billId) ?? 0) + link.amountMinor);
  }
  return out;
}

/** A transfer into an account, as the link pages list it. */
export interface SetAsideTransfer {
  /** Its first transaction id: what a link holds. */
  transferId: string;
  /** Its posted row now. */
  transactionId: string;
  occurredOn: string;
  fromName: string;
  toName: string;
  /** What went into the account. */
  amountMinor: number;
  /** What of it is linked to set-aside months already, each bill and month. */
  linked: { billId: string; billName: string; month: string; amountMinor: number }[];
  /** What is not linked yet. */
  freeMinor: number;
}

/** Live transfers into `accountId` on or after `from`, newest first: an entry into it, one out of another money account, no category. */
async function transfersInto(database: Database, ws: WorkspaceContext, accountId: string, from: string): Promise<SetAsideTransfer[]> {
  const rows = await database.db.values<[string, string, number, string, string]>(sql`
    SELECT t.id, t.occurred_on, e.amount_minor, a.name, f.name
    FROM transactions t
    JOIN entries e ON e.transaction_id = t.id AND e.account_id = ${accountId} AND e.amount_minor > 0
    JOIN accounts a ON a.id = e.account_id
    JOIN entries o ON o.transaction_id = t.id AND o.account_id <> ${accountId} AND o.amount_minor < 0
    JOIN accounts f ON f.id = o.account_id AND f.kind IN ('asset', 'liability')
    WHERE t.workspace_id = ${ws.workspaceId} AND t.status = 'posted' AND t.occurred_on >= ${from}
      AND NOT EXISTS (SELECT 1 FROM entries c JOIN accounts ca ON ca.id = c.account_id WHERE c.transaction_id = t.id AND ca.kind IN ('income', 'expense'))
    GROUP BY t.id
    ORDER BY t.occurred_on DESC, t.created_at DESC`);
  const links = await listSetAsideLinks(database, ws);
  const names = new Map((await listExpenseTemplates(database, ws, { withArchived: true })).map((bill) => [bill.id, bill.name]));
  const out: SetAsideTransfer[] = [];
  for (const [id, occurredOn, amountMinor, toName, fromName] of rows) {
    const transferId = await rootOf(database.db, id);
    const linked = links
      .filter((link) => link.transferId === transferId)
      .map((link) => ({ billId: link.billId, billName: names.get(link.billId) ?? 'Bill', month: link.month, amountMinor: link.amountMinor }));
    const amount = Number(amountMinor);
    out.push({ transferId, transactionId: id, occurredOn, fromName, toName, amountMinor: amount, linked, freeMinor: Math.max(0, amount - linked.reduce((sum, link) => sum + link.amountMinor, 0)) });
  }
  return out;
}

/** A bill's running fund in the open workspace, or a refusal. */
async function fundOf(database: Database, ws: WorkspaceContext, billId: string, today: string): Promise<SinkingFundView> {
  const fund = (await sinkingFundViews(database, ws, today)).find((view) => view.billId === billId);
  if (!fund) throw new SetAsideLinkError('NO_FUND', 'That bill has no sinking fund');
  return fund;
}

/** One month of a bill's fund, as its Sinking fund section lists it. */
export interface SetAsideMonth {
  /** YYYY-MM. */
  month: string;
  /** What the fund puts aside that month. */
  amountMinor: number;
  reservedMinor: number;
  leftMinor: number;
  /** How it was reserved: "Already in the account", or the transfers' days. */
  held: boolean;
  transferDays: string[];
  current: boolean;
  /** b1: it began before the update and counts by itself ("Reserved · before the update"); "Not reserved" takes it back. */
  before: boolean;
  /** b1: a month before the update taken back: it needs a tick like any other; undone from its page. */
  takenBack: boolean;
}

/**
 * The months of a bill's fund this round, newest first, each with what is linked to it: what the Sinking fund section
 * lists (H5, option c). This month counts what the fund adds now (the Plan's Set aside, never past the bill); a month
 * before, what it added then; a month skipped is not listed.
 */
export async function setAsideMonths(database: Database, ws: WorkspaceContext, billId: string, today: string = isoDate()): Promise<SetAsideMonth[]> {
  const fund = (await sinkingFundViews(database, ws, today)).find((view) => view.billId === billId);
  if (!fund) return [];
  const links = (await listSetAsideLinks(database, ws)).filter((link) => link.billId === billId);
  const days = new Map<string, string>();
  for (const link of links) {
    if (!link.transferId || days.has(link.transferId)) continue;
    const live = await liveOf(database.db, link.transferId);
    if (live) days.set(link.transferId, live.occurredOn);
  }
  // A month before the update counts by itself unless taken back (b1): its figure is reserved, with no link.
  // This month by the plan, never past the bill (the Plan's Sinking funds figure); a month before, what it planned then.
  const thisMonth = Math.max(0, fund.planSavedMinor - Math.min(fund.targetMinor, fund.closedMinor));
  const takenBack = fund.ticks?.takenBack ?? new Set<string>();
  return fund.months
    .filter((month) => !month.skipped)
    .map((month) => {
      const amountMinor = month.current ? thisMonth : month.amountMinor;
      const mine = links.filter((link) => link.month === month.month);
      const linkedMinor = mine.reduce((sum, link) => sum + link.amountMinor, 0);
      // What the month really put by (B): all of it before the update, else what is linked.
      const before = month.ticked === 'before';
      const reservedMinor = before ? amountMinor : linkedMinor;
      return {
        month: month.month,
        amountMinor,
        reservedMinor,
        leftMinor: Math.max(0, amountMinor - reservedMinor),
        held: mine.some((link) => link.transferId === null),
        transferDays: mine.flatMap((link) => (link.transferId && days.has(link.transferId) ? [days.get(link.transferId)!] : [])),
        current: month.current,
        before,
        takenBack: takenBack.has(month.month),
      };
    })
    .filter((month) => month.amountMinor > 0 || month.reservedMinor > 0)
    .reverse();
}

/**
 * The transfers a set-aside month can be linked to (option c's page): into the fund's account, from the month two
 * before `month` on, newest first, each with what is already linked of it.
 */
export async function setAsideTransfers(database: Database, ws: WorkspaceContext, billId: string, month: string, today: string = isoDate()): Promise<{ accountId: string; accountName: string; transfers: SetAsideTransfer[] }> {
  const fund = await fundOf(database, ws, billId, today);
  const { from } = monthPeriod(addMonths(month, -2), await monthStartFor(database, ws));
  return { accountId: fund.accountId, accountName: fund.accountName, transfers: await transfersInto(database, ws, fund.accountId, from) };
}

async function writeLink(database: Database, ws: WorkspaceContext, input: { billId: string; month: string; transferId: string | null; amountMinor: number }): Promise<void> {
  if (!(await setAsideLinksExist(database.db))) throw new SetAsideLinkError('NO_TABLE', 'This database cannot link a set-aside yet');
  const createdAt = new Date().toISOString();
  const link = input.transferId === null ? HELD_LINK : await linkKeyOf(input.billId, input.transferId);
  await database.transaction(async (tx) => {
    await withCapture(tx, { entity: 'set_aside_link', id: `${input.billId}|${input.month}|${link}` }, async () => {
      await tx.run(sql`
        INSERT INTO set_aside_links (template_id, bill_month, link, transaction_id, workspace_id, amount_minor, created_at)
        VALUES (${input.billId}, ${input.month}, ${link}, ${input.transferId}, ${ws.workspaceId}, ${input.amountMinor}, ${createdAt})
        ON CONFLICT (template_id, bill_month, link) DO UPDATE SET amount_minor = excluded.amount_minor, transaction_id = excluded.transaction_id`);
    });
  });
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Links a transfer into the fund's account to a bill's set-aside month (H5): `amountMinor` of it, or — absent — as much
 * as the month still needs, never more than is free of the transfer. Linked again, the figure is replaced.
 */
export async function linkSetAside(
  database: Database,
  ws: WorkspaceContext,
  input: { billId: string; month: string; transactionId: string; amountMinor?: number; today?: string },
): Promise<number> {
  if (!MONTH.test(input.month)) throw new SetAsideLinkError('BAD_MONTH', `"${input.month}" is not a month`);
  const today = input.today ?? isoDate();
  const fund = await fundOf(database, ws, input.billId, today);
  const transferId = await rootOf(database.db, input.transactionId);
  const live = await liveOf(database.db, transferId);
  const transfer = live ? (await transfersInto(database, ws, fund.accountId, '0000-01-01')).find((row) => row.transferId === transferId) : undefined;
  if (!transfer) throw new SetAsideLinkError('NOT_A_TRANSFER', `Only a transfer into ${fund.accountName} can be linked to its set-aside`);
  const already = transfer.linked.find((link) => link.billId === input.billId && link.month === input.month)?.amountMinor ?? 0;
  const free = transfer.freeMinor + already;
  const month = (await setAsideMonths(database, ws, input.billId, today)).find((row) => row.month === input.month);
  // A month the fund has not begun (a transfer late in the month, already the next workspace month): no more than the
  // fund's figure for that month, never the whole transfer (review fix 5).
  const need = month ? month.leftMinor + already : monthlyAt(sinkingFactsOf(fund), input.month);
  const wanted = input.amountMinor ?? Math.min(free, need);
  if (!Number.isSafeInteger(wanted) || wanted <= 0) throw new SetAsideLinkError(free <= 0 ? 'NOTHING_FREE' : 'BAD_AMOUNT', free <= 0 ? 'All of that transfer is linked already' : 'Link a figure above nothing');
  if (wanted > free) throw new SetAsideLinkError('NOTHING_FREE', 'More than is free of that transfer');
  await writeLink(database, ws, { billId: input.billId, month: input.month, transferId, amountMinor: wanted });
  return wanted;
}

/**
 * Marks a set-aside month "Already in the account" (option c): the money was there, nothing moved. It counts what the
 * month still needs; marked again, what it needs then.
 */
export async function markSetAsideHeld(database: Database, ws: WorkspaceContext, input: { billId: string; month: string; today?: string }): Promise<number> {
  if (!MONTH.test(input.month)) throw new SetAsideLinkError('BAD_MONTH', `"${input.month}" is not a month`);
  const today = input.today ?? isoDate();
  await fundOf(database, ws, input.billId, today);
  const month = (await setAsideMonths(database, ws, input.billId, today)).find((row) => row.month === input.month);
  const already = (await listSetAsideLinks(database, ws)).find((link) => link.billId === input.billId && link.month === input.month && link.transferId === null)?.amountMinor ?? 0;
  const wanted = month ? month.leftMinor + already : 0;
  if (wanted <= 0) throw new SetAsideLinkError('BAD_AMOUNT', 'That month is reserved already');
  await writeLink(database, ws, { billId: input.billId, month: input.month, transferId: null, amountMinor: wanted });
  return wanted;
}

/** Takes a link back: a transfer's (by any row of its chain), or "Already in the account" with `transactionId` null. */
export async function unlinkSetAside(database: Database, ws: WorkspaceContext, input: { billId: string; month: string; transactionId: string | null }): Promise<void> {
  if (!(await setAsideLinksExist(database.db))) return;
  const link = input.transactionId === null ? HELD_LINK : await linkKeyOf(input.billId, await rootOf(database.db, input.transactionId));
  await database.transaction(async (tx) => {
    await withCapture(tx, { entity: 'set_aside_link', id: `${input.billId}|${input.month}|${link}` }, async () => {
      await tx.run(sql`DELETE FROM set_aside_links WHERE template_id = ${input.billId} AND bill_month = ${input.month} AND link = ${link} AND workspace_id = ${ws.workspaceId}`);
    });
  });
}

/** One bill a transfer can reserve for: its fund is kept in the account the transfer went into. */
export interface SetAsideBillChoice {
  billId: string;
  name: string;
  month: string;
  /** What the month still needs, this transfer's part left out. */
  leftMinor: number;
  /** What of this transfer is linked to it. */
  linkedMinor: number;
}

/**
 * From a transfer (H5, the Bill row): the bills saving up in the account it went into, each at the transfer's month (the
 * workspace month of its day), what that month still needs and what of the transfer is linked to it. Null for a
 * transaction that is no transfer into a fund's account.
 */
export async function setAsideChoicesForTransfer(
  database: Database,
  ws: WorkspaceContext,
  transactionId: string,
  today: string = isoDate(),
): Promise<{ transfer: SetAsideTransfer; choices: SetAsideBillChoice[] } | null> {
  const funds = await sinkingFundViews(database, ws, today);
  if (funds.length === 0) return null;
  const transferId = await rootOf(database.db, transactionId);
  for (const accountId of [...new Set(funds.map((fund) => fund.accountId))]) {
    const transfer = (await transfersInto(database, ws, accountId, '0000-01-01')).find((row) => row.transferId === transferId);
    if (!transfer) continue;
    const startDay = await monthStartFor(database, ws);
    const month = periodMonthOf(transfer.occurredOn, startDay);
    const choices: SetAsideBillChoice[] = [];
    for (const fund of funds.filter((row) => row.accountId === accountId)) {
      const months = await setAsideMonths(database, ws, fund.billId, today);
      const linkedMinor = transfer.linked.filter((link) => link.billId === fund.billId && link.month === month).reduce((sum, link) => sum + link.amountMinor, 0);
      const row = months.find((each) => each.month === month);
      choices.push({ billId: fund.billId, name: fund.name, month, leftMinor: row ? Math.max(0, row.amountMinor - (row.reservedMinor - linkedMinor)) : 0, linkedMinor });
    }
    return { transfer, choices: choices.sort((a, b) => a.name.localeCompare(b.name)) };
  }
  return null;
}

/**
 * b1 (owner, 5 Dec 2026): every running fund not stamped yet gets its first month that needs a tick — next month, so
 * every month begun by today counts by itself, as before the update: nothing moves the day it arrives. Run on open
 * (after a pull with the owner's devices linked). Two devices stamping on different days each write a row; the latest
 * wins on every device once the rows have met (review ruling 6). Stamped already: nothing. Answers how many were stamped.
 */
export async function stampSetAsideTicks(database: Database, ws: WorkspaceContext, today: string = isoDate()): Promise<number> {
  if (!(await setAsideLinksExist(database.db))) return 0;
  const funds = await listSinkingFunds(database.db, ws);
  const from = addMonths(today.slice(0, 7), 1);
  let stamped = 0;
  for (const fund of funds) {
    if (await tickFromOf(database.db, ws, fund.billId)) continue;
    await database.transaction((tx) => writeTickMarkTx(tx, ws, { billId: fund.billId, month: from, link: FROM_LINK }));
    stamped += 1;
  }
  return stamped;
}

/** "Not reserved" (b1): a month before the update taken back — it then needs a tick. Taken back again: nothing more. */
export async function untickSetAsideMonth(database: Database, ws: WorkspaceContext, input: { billId: string; month: string }): Promise<void> {
  if (!MONTH.test(input.month)) throw new SetAsideLinkError('BAD_MONTH', `"${input.month}" is not a month`);
  await database.transaction((tx) => writeTickMarkTx(tx, ws, { billId: input.billId, month: input.month, link: UNTICK_LINK }));
}

/** Undoes "Not reserved": the month before the update counts by itself again. */
export async function retickSetAsideMonth(database: Database, ws: WorkspaceContext, input: { billId: string; month: string }): Promise<void> {
  if (!(await setAsideLinksExist(database.db))) return;
  await database.transaction(async (tx) => {
    await withCapture(tx, { entity: 'set_aside_link', id: `${input.billId}|${input.month}|${UNTICK_LINK}` }, async () => {
      await tx.run(sql`DELETE FROM set_aside_links WHERE template_id = ${input.billId} AND bill_month = ${input.month} AND link = ${UNTICK_LINK} AND workspace_id = ${ws.workspaceId}`);
    });
  });
}

/** `stampSetAsideTicks` in every workspace: on open, or after a pull with the owner's devices linked. */
export async function stampSetAsideTicksEverywhere(database: Database, today: string = isoDate()): Promise<number> {
  let stamped = 0;
  for (const workspace of await listWorkspaces(database)) stamped += await stampSetAsideTicks(database, contextOf(workspace), today);
  return stamped;
}

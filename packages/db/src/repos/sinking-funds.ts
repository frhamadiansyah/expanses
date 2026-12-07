import { monthlyAt, type SinkingEntry, type SinkingFundFacts, sinkingProgress, uuidv7 } from '@expanses/core';
import { setAsideTicksOf } from './set-aside-ticks';
import { type SQL, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Db } from '../database';
import { stableId } from '../self/stable-id';
import { withCapture, withCaptureSuspended } from '../sync/capture';

/*
 * `sinking_funds` (0101) and `sinking_fund_entries` (0103): a yearly bill's saving and its history. Read and written by
 * name through raw SQL, like the other side tables, so a database stopped before them loses only the fund and never
 * fails to save a bill. How the entries add up is core's bills/sinking.ts.
 *
 * In a shared workspace both travel (0150, owner 5 Dec 2026, "Family A"): the bill_fund and bill_fund_entry entities.
 * So every write here is captured — the fund's rows first, its entries second, so a receiver never meets an entry before
 * its fund — and the rows the app makes by itself take ids the same on every phone: a paid round's key from the round,
 * the round started again from its start month, Reserved, a plan and a skip from the fund (`entryIdTx`). ＋ Reserve is
 * a fresh id each time: two people reserving are two reserves.
 */

/** Runs a write of one bill's fund (its row under `key`, and every entry of the book) under household capture. */
function captured<T>(db: Db, key: string | null, fn: () => Promise<T>): Promise<T> {
  return withCapture(db, key === null ? [{ entity: 'bill_fund' }] : [{ entity: 'bill_fund', id: key }], () => withCapture(db, { entity: 'bill_fund_entry' }, fn));
}

/**
 * Several writes of funds captured as their net change, once: a round put aside and started again under the same key is
 * one edit of that key (and a new put-aside row), never a delete and a re-make in one change-set — which share one
 * clock, so the delete would win on the other phone.
 */
export function withBillFundsCaptured<T>(db: Db, fn: () => Promise<T>): Promise<T> {
  return withCapture(db, [{ entity: 'bill_fund' }], () => withCapture(db, { entity: 'bill_fund_entry' }, () => withCaptureSuspended(db, fn)));
}

/**
 * The id of an entry the app makes for a fund (Reserved, a plan from a month, a skip): the same on every phone that
 * writes it for the same fund — named by the bill and the fund's own `created_at`, so a round started again gets ids of
 * its own. One already taken by another round's entry (put aside under another key) gives a fresh id instead.
 */
async function entryIdTx(db: Db, ws: WorkspaceContext, billId: string, tag: string): Promise<string> {
  const [fund] = await db.values<[string]>(sql`SELECT created_at FROM sinking_funds WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
  if (!fund) return uuidv7();
  const id = await stableId(billId, `fund-${tag}:${fund[0]}`);
  const [taken] = await db.values<[string]>(sql`SELECT bill_id FROM sinking_fund_entries WHERE id = ${id}`);
  return taken && taken[0] !== billId ? uuidv7() : id;
}

export interface SinkingFundRow extends SinkingFundFacts {
  billId: string;
  accountId: string;
  /** The first plan's monthly figure (same as `monthlyMinor` here; a view overwrites `monthlyMinor` with the current one). */
  baseMonthlyMinor: number;
  /** True when the owner typed the monthly figure (a skip then leaves it alone). */
  custom: boolean;
  /**
   * The figure set aside each month from next month on. (`SinkingFundFacts.monthlyMinor` is the first plan's, in force
   * from the start; this is the latest.)
   */
  currentMonthlyMinor: number;
  /** A fund made under 0101 held its extras as one number on the row; read as one 'extra' entry inside `entries`. */
  legacyExtraMinor: number;
  /**
   * The account's name and money as its holder's phone said them (0150): set on the phone of a shared workspace that
   * does not hold the account (`accountId` is then `private:<member>`); null where the account is held.
   */
  accountLabel: string | null;
  accountCurrency: string | null;
}

const labelSeen = new WeakSet<object>();
/** Whether 0150 has run here: a fund kept in a partner's account keeps that account's name and money. */
export async function sinkingLabelExists(db: Db): Promise<boolean> {
  if (labelSeen.has(db)) return true;
  if (!(await sinkingTableExists(db))) return false;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('sinking_funds') WHERE name = 'account_label'`);
  if (rows.length === 0) return false;
  labelSeen.add(db);
  return true;
}

const seen = new WeakSet<object>();
const seenEntries = new WeakSet<object>();

async function tableExists(db: Db, name: string, cache: WeakSet<object>): Promise<boolean> {
  if (cache.has(db)) return true;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ${name}`);
  if (rows.length === 0) return false;
  cache.add(db);
  return true;
}

export const sinkingTableExists = (db: Db): Promise<boolean> => tableExists(db, 'sinking_funds', seen);

const archiveSeen = new WeakSet<object>();
/** Whether 0141 has run here: a fund a budget took over is put aside (archived), never deleted. */
export async function sinkingArchiveExists(db: Db): Promise<boolean> {
  if (archiveSeen.has(db)) return true;
  if (!(await sinkingTableExists(db))) return false;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('sinking_funds') WHERE name = 'archived_at'`);
  if (rows.length === 0) return false;
  archiveSeen.add(db);
  return true;
}
export const sinkingEntriesTableExists = (db: Db): Promise<boolean> => tableExists(db, 'sinking_fund_entries', seenEntries);

export async function listSinkingFunds(db: Db, ws: WorkspaceContext): Promise<SinkingFundRow[]> {
  if (!(await sinkingTableExists(db))) return [];
  const hasEntries = await sinkingEntriesTableExists(db);
  // A fund put aside (a budget took it over) is no bill's running fund: every reader passes it over.
  const running = (await sinkingArchiveExists(db)) ? sql`AND archived_at IS NULL` : sql``;
  const label = (await sinkingLabelExists(db)) ? sql`account_label, account_currency` : sql`NULL, NULL`;
  const rows = await db.values<[string, string, number, string, number, string, number, string | null, string | null]>(
    hasEntries
      ? sql`SELECT bill_id, account_id, monthly_minor, started_month, extra_minor, created_at, monthly_custom, ${label} FROM sinking_funds WHERE workspace_id = ${ws.workspaceId} ${running} ORDER BY created_at, bill_id`
      : sql`SELECT bill_id, account_id, monthly_minor, started_month, extra_minor, created_at, 0, ${label} FROM sinking_funds WHERE workspace_id = ${ws.workspaceId} ${running} ORDER BY created_at, bill_id`,
  );
  const entries = new Map<string, SinkingEntry[]>();
  if (hasEntries) {
    const list = await db.values<[string, string, string, string | null, number, string]>(
      sql`SELECT id, bill_id, kind, month, amount_minor, occurred_on FROM sinking_fund_entries WHERE workspace_id = ${ws.workspaceId} ORDER BY occurred_on, created_at, id`,
    );
    for (const [id, billId, kind, month, amountMinor, occurredOn] of list) {
      const entry: SinkingEntry = { id, kind: kind as SinkingEntry['kind'], month, amountMinor: Number(amountMinor), occurredOn };
      entries.set(billId, [...(entries.get(billId) ?? []), entry]);
    }
  }
  // What each month really put by (owner, 5 Dec 2026, B + b1; 0151).
  const ticks = await setAsideTicksOf(db, ws);
  return rows.map(([billId, accountId, monthlyMinor, startedMonth, extraMinor, createdAt, custom, accountLabel, accountCurrency]) => {
    const own = entries.get(billId) ?? [];
    const legacy = Number(extraMinor);
    const all: SinkingEntry[] = legacy > 0 ? [{ id: 'legacy-extra', kind: 'extra', month: null, amountMinor: legacy, occurredOn: createdAt.slice(0, 10) }, ...own] : own;
    const tick = ticks.get(billId);
    const facts: SinkingFundFacts = { monthlyMinor: Number(monthlyMinor), startedMonth, entries: all, ...(tick ? { ticks: tick } : {}) };
    return {
      ...facts,
      billId,
      accountId,
      baseMonthlyMinor: Number(monthlyMinor),
      custom: Number(custom) === 1,
      currentMonthlyMinor: monthlyAt(facts, '9999-12'),
      legacyExtraMinor: legacy,
      accountLabel: accountLabel ?? null,
      accountCurrency: accountCurrency ?? null,
    };
  });
}

/**
 * The name and money of a partner's own account a fund is kept in (a `private:` marker, 0150), as the latest fund kept in
 * it here says them; nulls for an account held here, or one no fund names.
 */
export async function partnerAccountFacts(db: Db, accountId: string): Promise<{ label: string | null; currency: string | null }> {
  if (!accountId.startsWith('private:') || !(await sinkingLabelExists(db))) return { label: null, currency: null };
  const [row] = await db.values<[string | null, string | null]>(
    sql`SELECT account_label, account_currency FROM sinking_funds WHERE account_id = ${accountId} AND account_label IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
  );
  return { label: row?.[0] ?? null, currency: row?.[1] ?? null };
}

/**
 * Starts a fund, or changes an existing one's account and first monthly figure; its start and entries stay. `createdAt`
 * names a fund the app starts by itself (a round started again), so every phone that starts it makes the same row.
 */
export async function writeSinkingFund(
  db: Db,
  ws: WorkspaceContext,
  fund: { billId: string; accountId: string; monthlyMinor: number; startedMonth: string; custom?: boolean; createdAt?: string },
): Promise<void> {
  if (!(await sinkingTableExists(db))) return;
  const custom = fund.custom ? 1 : 0;
  const hasEntries = await sinkingEntriesTableExists(db);
  const createdAt = fund.createdAt ?? new Date().toISOString();
  await captured(db, fund.billId, async () => {
    if (await sinkingLabelExists(db)) {
      // A partner's own account (0150) keeps the name and money its holder's phone sent: a round started again here too.
      const partner = await partnerAccountFacts(db, fund.accountId);
      await db.run(
        sql`INSERT INTO sinking_funds (bill_id, workspace_id, account_id, monthly_minor, started_month, extra_minor, created_at, monthly_custom, account_label, account_currency)
            VALUES (${fund.billId}, ${ws.workspaceId}, ${fund.accountId}, ${fund.monthlyMinor}, ${fund.startedMonth}, 0, ${createdAt}, ${custom}, ${partner.label}, ${partner.currency})
            ON CONFLICT (bill_id) DO UPDATE SET account_id = excluded.account_id, monthly_minor = excluded.monthly_minor, monthly_custom = excluded.monthly_custom,
              account_label = excluded.account_label, account_currency = excluded.account_currency`,
      );
      return;
    }
    if (hasEntries) {
      await db.run(
        sql`INSERT INTO sinking_funds (bill_id, workspace_id, account_id, monthly_minor, started_month, extra_minor, created_at, monthly_custom)
            VALUES (${fund.billId}, ${ws.workspaceId}, ${fund.accountId}, ${fund.monthlyMinor}, ${fund.startedMonth}, 0, ${createdAt}, ${custom})
            ON CONFLICT (bill_id) DO UPDATE SET account_id = excluded.account_id, monthly_minor = excluded.monthly_minor, monthly_custom = excluded.monthly_custom`,
      );
      return;
    }
    await db.run(
      sql`INSERT INTO sinking_funds (bill_id, workspace_id, account_id, monthly_minor, started_month, extra_minor, created_at)
          VALUES (${fund.billId}, ${ws.workspaceId}, ${fund.accountId}, ${fund.monthlyMinor}, ${fund.startedMonth}, 0, ${createdAt})
          ON CONFLICT (bill_id) DO UPDATE SET account_id = excluded.account_id, monthly_minor = excluded.monthly_minor`,
    );
  });
}

async function insertEntry(
  db: Db,
  ws: WorkspaceContext,
  billId: string,
  entry: { kind: SinkingEntry['kind']; month: string | null; amountMinor: number; occurredOn: string },
  id: string = uuidv7(),
): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  await captured(db, billId, () => insertEntryRaw(db, ws, billId, entry, id));
}

/** `insertEntry` inside a write that is captured already. */
async function insertEntryRaw(db: Db, ws: WorkspaceContext, billId: string, entry: { kind: SinkingEntry['kind']; month: string | null; amountMinor: number; occurredOn: string }, id: string): Promise<void> {
  await db.run(
    sql`INSERT OR REPLACE INTO sinking_fund_entries (id, bill_id, workspace_id, kind, month, amount_minor, occurred_on, created_at)
        VALUES (${id}, ${billId}, ${ws.workspaceId}, ${entry.kind}, ${entry.month}, ${entry.amountMinor}, ${entry.occurredOn}, ${new Date().toISOString()})`,
  );
}

/** Adds one-off money to a fund, dated. (The free-money check and the recalculation are `putInSinkingExtra`'s.) */
export async function addSinkingExtra(db: Db, ws: WorkspaceContext, billId: string, amountMinor: number, occurredOn: string = new Date().toISOString().slice(0, 10)): Promise<void> {
  if (!(await sinkingTableExists(db))) return;
  if (!(await sinkingEntriesTableExists(db))) {
    await captured(db, billId, () => db.run(sql`UPDATE sinking_funds SET extra_minor = extra_minor + ${amountMinor} WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`));
    return;
  }
  await insertEntry(db, ws, billId, { kind: 'extra', month: null, amountMinor, occurredOn });
}

/** Moves a fund to another account; its start, plans and entries stay. */
export async function moveSinkingFund(db: Db, ws: WorkspaceContext, billId: string, accountId: string): Promise<void> {
  if (!(await sinkingTableExists(db))) return;
  await captured(db, billId, () => db.run(sql`UPDATE sinking_funds SET account_id = ${accountId} WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`));
}

/**
 * Sets 'Already saved' (Reserved): changes the opening entry in place — one opening a fund, whichever phone types it, so
 * two phones typing it offline end with one figure, never the sum; zero or null removes it.
 */
export async function writeSinkingOpening(db: Db, ws: WorkspaceContext, billId: string, amountMinor: number | null, occurredOn: string): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  const [kept] = await db.values<[string]>(sql`SELECT id FROM sinking_fund_entries WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId} AND kind = 'opening' ORDER BY occurred_on, created_at, id LIMIT 1`);
  const id = kept?.[0] ?? (await entryIdTx(db, ws, billId, 'opening'));
  await captured(db, billId, async () => {
    await db.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId} AND kind = 'opening' AND id <> ${id}`);
    if (!(amountMinor && amountMinor > 0)) {
      await db.run(sql`DELETE FROM sinking_fund_entries WHERE id = ${id}`);
      return;
    }
    const [same] = await db.values(sql`SELECT 1 FROM sinking_fund_entries WHERE id = ${id}`);
    if (same) await db.run(sql`UPDATE sinking_fund_entries SET amount_minor = ${amountMinor}, occurred_on = ${occurredOn} WHERE id = ${id}`);
    else await insertEntryRaw(db, ws, billId, { kind: 'opening', month: null, amountMinor, occurredOn }, id);
  });
}

/**
 * The monthly figure from `from` on. Plans from that month or later are replaced; earlier months keep what they added.
 * `id` names the entry when the app writes it by itself (an upkeep every linked device runs makes the same row).
 */
export async function writeSinkingPlan(db: Db, ws: WorkspaceContext, billId: string, from: string, monthlyMinor: number, custom: boolean | null, today: string, id?: string): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  const planId = id ?? (await entryIdTx(db, ws, billId, `plan:${from}`));
  await captured(db, billId, async () => {
    await db.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId} AND kind = 'plan' AND month >= ${from} AND id <> ${planId}`);
    await insertEntryRaw(db, ws, billId, { kind: 'plan', month: from, amountMinor: monthlyMinor, occurredOn: today }, planId);
  });
  if (custom !== null) await setSinkingCustom(db, ws, billId, custom);
}

export async function setSinkingCustom(db: Db, ws: WorkspaceContext, billId: string, custom: boolean): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  await captured(db, billId, () => db.run(sql`UPDATE sinking_funds SET monthly_custom = ${custom ? 1 : 0} WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`));
}

/** Skips a month (adds nothing) or adds it again. */
export async function setSinkingSkip(db: Db, ws: WorkspaceContext, billId: string, month: string, skipped: boolean, today: string): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  const skipId = await entryIdTx(db, ws, billId, `skip:${month}`);
  await captured(db, billId, async () => {
    await db.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId} AND kind = 'skip' AND month = ${month} AND id <> ${skipId}`);
    if (skipped) await insertEntryRaw(db, ws, billId, { kind: 'skip', month, amountMinor: 0, occurredOn: today }, skipId);
    else await db.run(sql`DELETE FROM sinking_fund_entries WHERE id = ${skipId}`);
  });
}

/** Releases a fund: its earmark is dropped, and its entries with it. Nothing when the bill has none. */
export async function dropSinkingFund(db: Db, ws: WorkspaceContext, billId: string): Promise<void> {
  if (!(await sinkingTableExists(db))) return;
  await captured(db, billId, async () => {
    await db.run(sql`DELETE FROM sinking_funds WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
    if (await sinkingEntriesTableExists(db)) await db.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
  });
}

export async function getSinkingFund(db: Db, ws: WorkspaceContext, billId: string): Promise<SinkingFundRow | null> {
  return (await listSinkingFunds(db, ws)).find((fund) => fund.billId === billId) ?? null;
}

/**
 * Puts a bill's fund aside, never deleting it (data safety, owner 27 Nov 2026): its row and entries move to a key of
 * their own ('<bill id>~<when>'), marked with why and, once taken over, the budget amount that did. Why: 'adopted',
 * 'awaiting-budget' and 'ended' as 0141 says, and 'paid' — its bill was paid and let it go (28 Nov 2026), kept so what
 * it reserved in each month can still be read (`savedAndInvestedIn`). Every reader passes
 * it over and the bill's key is free again. Nothing when the bill has no running fund, or before 0141 (it is kept).
 */
export async function archiveSinkingFund(
  db: Db,
  ws: WorkspaceContext,
  billId: string,
  reason: 'adopted' | 'awaiting-budget' | 'ended' | 'paid',
  budgetAmountId: string | null,
  at: string = new Date().toISOString(),
  /** The bill round a payment settled (YYYY-MM): a paid round's key is named by it, the same on both phones of a shared workspace. */
  round?: string,
): Promise<void> {
  if (!(await sinkingArchiveExists(db))) return;
  const [row] = await db.values(sql`SELECT 1 FROM sinking_funds WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId} AND archived_at IS NULL`);
  if (!row) return;
  // Paid: '<bill>~paid~<round>' — two phones recording the same round's payment put the same row aside (0150). The
  // same round paid again here: '~2', '~3'…
  // Any other: '<bill>~<at>', and '~2', '~3'… for a second one put aside in the same instant.
  const base = round ? `${billId}~paid~${round}` : `${billId}~${at}`;
  let key = base;
  for (let n = 2; (await db.values(sql`SELECT 1 FROM sinking_funds WHERE bill_id = ${key}`)).length > 0; n += 1) key = `${base}~${n}`;
  // In this order, each captured on its own (0150): the round put aside under its key, then its entries moved to it, then
  // the bill's key ended. A receiver meets the round while the bill's own fund is still there to read its account from,
  // never an entry under a key it has no fund for, and moves an entry the fund ended under (one not sent yet) to the
  // round too (sync/apply.ts) rather than losing it. Inside one captured change (a payment) only the net change goes.
  const columns = (await db.values<[string]>(sql`SELECT name FROM pragma_table_info('sinking_funds')`)).map(([name]) => name);
  const set: Record<string, SQL> = {
    bill_id: sql`${key}`,
    archived_at: sql`${at}`,
    archived_reason: sql`${reason}`,
    archived_bill_id: sql`${billId}`,
    budget_amount_id: sql`${budgetAmountId}`,
  };
  const picked = sql.join(
    columns.map((column) => set[column] ?? sql.raw(column)),
    sql`, `,
  );
  await captured(db, key, () =>
    db.run(sql`INSERT INTO sinking_funds (${sql.raw(columns.join(', '))}) SELECT ${picked} FROM sinking_funds WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`),
  );
  if (await sinkingEntriesTableExists(db)) {
    await withCapture(db, { entity: 'bill_fund_entry' }, () => db.run(sql`UPDATE sinking_fund_entries SET bill_id = ${key} WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`));
  }
  await captured(db, billId, () => db.run(sql`DELETE FROM sinking_funds WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`));
}

/**
 * The bill rounds its own sinking fund paid, as `billId|billMonth`, each with what the fund held when it paid — never above
 * the bill — in the fund's money (a reader leaves out a fund in another money than its own, review 3): for each fund put aside as paid, the payment that let it go, the first of the bill's round from the fund's
 * start on, recorded between the fund's start and its putting aside (as Cashflow's money flow reads it). The months
 * before set that money aside, so it is no month's to find again; anything above it is.
 */
export async function fundPaidRounds(db: Db, ws: WorkspaceContext): Promise<Map<string, { heldMinor: number; currency: string }>> {
  const out = new Map<string, { heldMinor: number; currency: string }>();
  if (!(await sinkingArchiveExists(db))) return out;
  // A fund kept in a partner's own account (0150) is in the money its holder's phone sent.
  const sentMoney = (await sinkingLabelExists(db)) ? sql`f.account_currency` : sql`NULL`;
  const funds = await db.values<[string, string, number, string, number, string, string, string | null, number]>(sql`
    SELECT f.bill_id, f.archived_bill_id, f.monthly_minor, f.started_month, f.extra_minor, f.created_at, f.archived_at, coalesce(a.currency, ${sentMoney}), f.account_id LIKE 'private:%' FROM sinking_funds f
    LEFT JOIN accounts a ON a.id = f.account_id
    WHERE f.workspace_id = ${ws.workspaceId} AND f.archived_reason = 'paid' AND f.archived_bill_id IS NOT NULL`);
  if (funds.length === 0) return out;
  const billIds = [...new Set(funds.map(([, billId]) => billId))];
  const payments = await db.values<[string, string, string, string]>(sql`
    SELECT p.template_id, p.bill_month, t.occurred_on, t.created_at FROM bill_payments p
    JOIN transactions t ON t.id = p.transaction_id AND t.status = 'posted'
    WHERE p.workspace_id = ${ws.workspaceId} AND p.template_id IN ${billIds}
    ORDER BY t.created_at`);
  const targets = new Map(
    (await db.values<[string, number | null]>(sql`SELECT id, amount_minor FROM expense_templates WHERE workspace_id = ${ws.workspaceId} AND id IN ${billIds}`)).map(([id, amount]) => [id, amount]),
  );
  const entries = new Map<string, SinkingEntry[]>();
  const ticks = await setAsideTicksOf(db, ws);
  if (await sinkingEntriesTableExists(db)) {
    const keys = funds.map(([key]) => key);
    const list = await db.values<[string, string, string, string | null, number, string]>(
      sql`SELECT id, bill_id, kind, month, amount_minor, occurred_on FROM sinking_fund_entries WHERE workspace_id = ${ws.workspaceId} AND bill_id IN ${keys} ORDER BY occurred_on, created_at, id`,
    );
    for (const [id, key, kind, month, amountMinor, occurredOn] of list) {
      entries.set(key, [...(entries.get(key) ?? []), { id, kind: kind as SinkingEntry['kind'], month, amountMinor: Number(amountMinor), occurredOn }]);
    }
  }
  for (const [key, billId, monthlyMinor, startedMonth, extraMinor, createdAt, archivedAt, currency, partners] of funds) {
    // A round put aside since 0150 says its round in its key ('<bill>~paid~<round>'): the payment of that round, on every
    // phone — a payment that arrived from the partner's phone was recorded here later than it was put aside there.
    const round = /~paid~(\d{4}-\d{2})$/.exec(key)?.[1] ?? null;
    const paid = round
      ? payments.find(([id, billMonth]) => id === billId && billMonth.slice(0, 7) === round)
      : (payments.find(([id, billMonth, , recordedAt]) => id === billId && billMonth.slice(0, 7) >= startedMonth && recordedAt >= createdAt && recordedAt <= archivedAt) ??
        // One from before, read on the phone that does not hold its account (sent by R17): by the payment's own day.
        (Number(partners) === 1
          ? payments.find(([id, billMonth, paidOn]) => id === billId && billMonth.slice(0, 7) >= startedMonth && paidOn >= createdAt.slice(0, 10) && paidOn <= archivedAt.slice(0, 10))
          : undefined));
    if (!paid) continue;
    const legacy = Number(extraMinor);
    const own = entries.get(key) ?? [];
    // What the round's months really put by (B + b1): its bill's ticks.
    const tick = ticks.get(billId);
    const facts: SinkingFundFacts = {
      monthlyMinor: Number(monthlyMinor),
      startedMonth,
      entries: legacy > 0 ? [{ id: 'legacy-extra', kind: 'extra', month: null, amountMinor: legacy, occurredOn: createdAt.slice(0, 10) }, ...own] : own,
      ...(tick ? { ticks: tick } : {}),
    };
    const target = targets.get(billId);
    const month = paid[1].slice(0, 7);
    const held = sinkingProgress(facts, target === null || target === undefined ? Number.MAX_SAFE_INTEGER : Number(target), month, paid[2]).savedMinor;
    out.set(`${billId}|${month}`, { heldMinor: held, currency: currency ?? ws.baseCurrency });
  }
  return out;
}

/** A bill's funds put aside while its budget waits to take it over (paid in the meantime): their accounts, newest first. */
export async function awaitingBudgetFunds(db: Db, ws: WorkspaceContext): Promise<{ key: string; billId: string; accountId: string }[]> {
  if (!(await sinkingArchiveExists(db))) return [];
  const rows = await db.values<[string, string, string]>(sql`
    SELECT bill_id, archived_bill_id, account_id FROM sinking_funds WHERE workspace_id = ${ws.workspaceId} AND archived_reason = 'awaiting-budget' ORDER BY archived_at DESC`);
  return rows.map(([key, billId, accountId]) => ({ key, billId, accountId }));
}

/** Marks a fund put aside while its budget waited as taken over by that budget amount. */
export async function markAdopted(db: Db, ws: WorkspaceContext, key: string, budgetAmountId: string): Promise<void> {
  if (!(await sinkingArchiveExists(db))) return;
  await captured(db, key, () => db.run(sql`UPDATE sinking_funds SET archived_reason = 'adopted', budget_amount_id = ${budgetAmountId} WHERE bill_id = ${key} AND workspace_id = ${ws.workspaceId}`));
}

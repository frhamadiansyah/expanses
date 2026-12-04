import { monthlyAt, type SinkingEntry, type SinkingFundFacts, sinkingProgress, uuidv7 } from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Db } from '../database';

/*
 * `sinking_funds` (0101) and `sinking_fund_entries` (0103): a yearly bill's saving and its history. Read and written by
 * name through raw SQL, like the other side tables, so a database stopped before them loses only the fund and never
 * fails to save a bill. Local: it does not sync. How the entries add up is core's bills/sinking.ts.
 */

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
  const rows = await db.values<[string, string, number, string, number, string, number]>(
    hasEntries
      ? sql`SELECT bill_id, account_id, monthly_minor, started_month, extra_minor, created_at, monthly_custom FROM sinking_funds WHERE workspace_id = ${ws.workspaceId} ${running} ORDER BY created_at, bill_id`
      : sql`SELECT bill_id, account_id, monthly_minor, started_month, extra_minor, created_at, 0 FROM sinking_funds WHERE workspace_id = ${ws.workspaceId} ${running} ORDER BY created_at, bill_id`,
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
  return rows.map(([billId, accountId, monthlyMinor, startedMonth, extraMinor, createdAt, custom]) => {
    const own = entries.get(billId) ?? [];
    const legacy = Number(extraMinor);
    const all: SinkingEntry[] = legacy > 0 ? [{ id: 'legacy-extra', kind: 'extra', month: null, amountMinor: legacy, occurredOn: createdAt.slice(0, 10) }, ...own] : own;
    const facts: SinkingFundFacts = { monthlyMinor: Number(monthlyMinor), startedMonth, entries: all };
    return {
      ...facts,
      billId,
      accountId,
      baseMonthlyMinor: Number(monthlyMinor),
      custom: Number(custom) === 1,
      currentMonthlyMinor: monthlyAt(facts, '9999-12'),
      legacyExtraMinor: legacy,
    };
  });
}

/** Starts a fund, or changes an existing one's account and first monthly figure; its start and entries stay. */
export async function writeSinkingFund(
  db: Db,
  ws: WorkspaceContext,
  fund: { billId: string; accountId: string; monthlyMinor: number; startedMonth: string; custom?: boolean },
): Promise<void> {
  if (!(await sinkingTableExists(db))) return;
  const custom = fund.custom ? 1 : 0;
  const hasEntries = await sinkingEntriesTableExists(db);
  if (hasEntries) {
    await db.run(
      sql`INSERT INTO sinking_funds (bill_id, workspace_id, account_id, monthly_minor, started_month, extra_minor, created_at, monthly_custom)
          VALUES (${fund.billId}, ${ws.workspaceId}, ${fund.accountId}, ${fund.monthlyMinor}, ${fund.startedMonth}, 0, ${new Date().toISOString()}, ${custom})
          ON CONFLICT (bill_id) DO UPDATE SET account_id = excluded.account_id, monthly_minor = excluded.monthly_minor, monthly_custom = excluded.monthly_custom`,
    );
    return;
  }
  await db.run(
    sql`INSERT INTO sinking_funds (bill_id, workspace_id, account_id, monthly_minor, started_month, extra_minor, created_at)
        VALUES (${fund.billId}, ${ws.workspaceId}, ${fund.accountId}, ${fund.monthlyMinor}, ${fund.startedMonth}, 0, ${new Date().toISOString()})
        ON CONFLICT (bill_id) DO UPDATE SET account_id = excluded.account_id, monthly_minor = excluded.monthly_minor`,
  );
}

async function insertEntry(
  db: Db,
  ws: WorkspaceContext,
  billId: string,
  entry: { kind: SinkingEntry['kind']; month: string | null; amountMinor: number; occurredOn: string },
  id: string = uuidv7(),
): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  await db.run(
    sql`INSERT OR REPLACE INTO sinking_fund_entries (id, bill_id, workspace_id, kind, month, amount_minor, occurred_on, created_at)
        VALUES (${id}, ${billId}, ${ws.workspaceId}, ${entry.kind}, ${entry.month}, ${entry.amountMinor}, ${entry.occurredOn}, ${new Date().toISOString()})`,
  );
}

/** Adds one-off money to a fund, dated. (The free-money check and the recalculation are `putInSinkingExtra`'s.) */
export async function addSinkingExtra(db: Db, ws: WorkspaceContext, billId: string, amountMinor: number, occurredOn: string = new Date().toISOString().slice(0, 10)): Promise<void> {
  if (!(await sinkingTableExists(db))) return;
  if (!(await sinkingEntriesTableExists(db))) {
    await db.run(sql`UPDATE sinking_funds SET extra_minor = extra_minor + ${amountMinor} WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
    return;
  }
  await insertEntry(db, ws, billId, { kind: 'extra', month: null, amountMinor, occurredOn });
}

/** Moves a fund to another account; its start, plans and entries stay. */
export async function moveSinkingFund(db: Db, ws: WorkspaceContext, billId: string, accountId: string): Promise<void> {
  if (!(await sinkingTableExists(db))) return;
  await db.run(sql`UPDATE sinking_funds SET account_id = ${accountId} WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
}

/** Sets 'Already saved': replaces the opening entry; zero or null removes it. */
export async function writeSinkingOpening(db: Db, ws: WorkspaceContext, billId: string, amountMinor: number | null, occurredOn: string): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  await db.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId} AND kind = 'opening'`);
  if (amountMinor && amountMinor > 0) await insertEntry(db, ws, billId, { kind: 'opening', month: null, amountMinor, occurredOn });
}

/**
 * The monthly figure from `from` on. Plans from that month or later are replaced; earlier months keep what they added.
 * `id` names the entry when the app writes it by itself (an upkeep every linked device runs makes the same row).
 */
export async function writeSinkingPlan(db: Db, ws: WorkspaceContext, billId: string, from: string, monthlyMinor: number, custom: boolean | null, today: string, id?: string): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  await db.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId} AND kind = 'plan' AND month >= ${from}`);
  await insertEntry(db, ws, billId, { kind: 'plan', month: from, amountMinor: monthlyMinor, occurredOn: today }, id);
  if (custom !== null) await setSinkingCustom(db, ws, billId, custom);
}

export async function setSinkingCustom(db: Db, ws: WorkspaceContext, billId: string, custom: boolean): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  await db.run(sql`UPDATE sinking_funds SET monthly_custom = ${custom ? 1 : 0} WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
}

/** Skips a month (adds nothing) or adds it again. */
export async function setSinkingSkip(db: Db, ws: WorkspaceContext, billId: string, month: string, skipped: boolean, today: string): Promise<void> {
  if (!(await sinkingEntriesTableExists(db))) return;
  await db.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId} AND kind = 'skip' AND month = ${month}`);
  if (skipped) await insertEntry(db, ws, billId, { kind: 'skip', month, amountMinor: 0, occurredOn: today });
}

/** Releases a fund: its earmark is dropped, and its entries with it. Nothing when the bill has none. */
export async function dropSinkingFund(db: Db, ws: WorkspaceContext, billId: string): Promise<void> {
  if (!(await sinkingTableExists(db))) return;
  await db.run(sql`DELETE FROM sinking_funds WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
  if (await sinkingEntriesTableExists(db)) await db.run(sql`DELETE FROM sinking_fund_entries WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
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
export async function archiveSinkingFund(db: Db, ws: WorkspaceContext, billId: string, reason: 'adopted' | 'awaiting-budget' | 'ended' | 'paid', budgetAmountId: string | null, at: string = new Date().toISOString()): Promise<void> {
  if (!(await sinkingArchiveExists(db))) return;
  const key = `${billId}~${at}`;
  const [row] = await db.values(sql`SELECT 1 FROM sinking_funds WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId} AND archived_at IS NULL`);
  if (!row) return;
  await db.run(sql`UPDATE sinking_funds SET bill_id = ${key}, archived_at = ${at}, archived_reason = ${reason}, archived_bill_id = ${billId}, budget_amount_id = ${budgetAmountId}
    WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
  if (await sinkingEntriesTableExists(db)) await db.run(sql`UPDATE sinking_fund_entries SET bill_id = ${key} WHERE bill_id = ${billId} AND workspace_id = ${ws.workspaceId}`);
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
  const funds = await db.values<[string, string, number, string, number, string, string, string | null]>(sql`
    SELECT f.bill_id, f.archived_bill_id, f.monthly_minor, f.started_month, f.extra_minor, f.created_at, f.archived_at, a.currency FROM sinking_funds f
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
  if (await sinkingEntriesTableExists(db)) {
    const keys = funds.map(([key]) => key);
    const list = await db.values<[string, string, string, string | null, number, string]>(
      sql`SELECT id, bill_id, kind, month, amount_minor, occurred_on FROM sinking_fund_entries WHERE workspace_id = ${ws.workspaceId} AND bill_id IN ${keys} ORDER BY occurred_on, created_at, id`,
    );
    for (const [id, key, kind, month, amountMinor, occurredOn] of list) {
      entries.set(key, [...(entries.get(key) ?? []), { id, kind: kind as SinkingEntry['kind'], month, amountMinor: Number(amountMinor), occurredOn }]);
    }
  }
  for (const [key, billId, monthlyMinor, startedMonth, extraMinor, createdAt, archivedAt, currency] of funds) {
    const paid = payments.find(([id, billMonth, , recordedAt]) => id === billId && billMonth.slice(0, 7) >= startedMonth && recordedAt >= createdAt && recordedAt <= archivedAt);
    if (!paid) continue;
    const legacy = Number(extraMinor);
    const own = entries.get(key) ?? [];
    const facts: SinkingFundFacts = {
      monthlyMinor: Number(monthlyMinor),
      startedMonth,
      entries: legacy > 0 ? [{ id: 'legacy-extra', kind: 'extra', month: null, amountMinor: legacy, occurredOn: createdAt.slice(0, 10) }, ...own] : own,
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
  await db.run(sql`UPDATE sinking_funds SET archived_reason = 'adopted', budget_amount_id = ${budgetAmountId} WHERE bill_id = ${key} AND workspace_id = ${ws.workspaceId}`);
}

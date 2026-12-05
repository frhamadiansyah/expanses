import { matchBillsToLines, MONTH_START_LAST, monthStartOf, type MonthStartDay } from '@expanses/core';
import { type SQL, sql } from 'drizzle-orm';
import type { Db } from '../database';
import { transactions } from '../schema';

/**
 * Whether migration 0044 has run on this database. Every read and write of bill_windows and bill_payments asks
 * first, so a database stopped at an older version keeps today's calendar-month behaviour. A positive answer is
 * remembered per handle; a negative one is not, since migrate() may run later on the same handle.
 */
const billTables = new WeakMap<Db, boolean>();

export async function billTablesExist(db: Db): Promise<boolean> {
  if (billTables.get(db)) return true;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bill_payments'`);
  const exists = rows.length > 0;
  if (exists) billTables.set(db, true);
  return exists;
}

const pauseTables = new WeakMap<Db, boolean>();

/** Whether migration 0064 has run: without it no bill is ever paused, and pausing is refused. */
export async function billPausesExist(db: Db): Promise<boolean> {
  if (pauseTables.get(db)) return true;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bill_pauses'`);
  const exists = rows.length > 0;
  if (exists) pauseTables.set(db, true);
  return exists;
}

const untilSeen = new WeakSet<object>();

/**
 * Whether migration 0135 has run: bill_pauses.until_on, the day a bill by weeks was resumed. Without it no bill by weeks
 * is paused. Not declared on the drizzle table (a drizzle insert names every declared column, so a database stopped
 * before 0135 could no longer pause a monthly bill): read and written by name, and only where the column is.
 */
export async function billPauseUntilExists(db: Db): Promise<boolean> {
  if (untilSeen.has(db)) return true;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM pragma_table_info('bill_pauses') WHERE name = 'until_on'`);
  if (rows.length === 0) return false;
  untilSeen.add(db);
  return true;
}

export const BILL_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * What `bill_payments.bill_month` may hold: a bill's month (YYYY-MM), or — for a bill that repeats every few weeks
 * (2026-11-25) — the day the payment was made (YYYY-MM-DD). The repos say which a bill takes; the ledger and sync take either.
 */
export const BILL_KEY = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/;

/**
 * The day a transaction counts on in a monthly spending figure. A bill payment made outside the month whose bill it
 * settles counts on that bill's out day in that month (clamped to the month's end); everything else, including a
 * bill paid inside its own month, counts on the day it happened. A purchase linked to a bill's month afterwards (Link a
 * purchase, the receipt, the Add form's Bill row, a partner's link) counts the same as one Pay recorded (owner, 5 Dec
 * 2026: December's school fee paid early on 14 Nov and linked is December's spending — decision A, a bill belongs to
 * the month it comes out). The row read is the payment's own bill's (its template_id) when it has one, else the linked
 * bill out first that month, so this is one row at most and never multiplies the entries it is asked about. One payment
 * that settled bills of different months (0127) stays where it was spent: there is no one month to move it to. So does
 * a weekly bill's payment, keyed by its own day (2026-11-25): it counts on the day it was made.
 */
export const attributedOn = (startDay: MonthStartDay = 1): SQL => {
  // The bill's out day in its bill month, clamped to the month's end.
  const clamped = sql`min(date(bp.bill_month || '-01', '+' || (et.day_of_month - 1) || ' days'), date(bp.bill_month || '-01', '+1 month', '-1 day'))`;
  // With months from the last day, a bill not on the 31st that falls on its month's last day counts the day before:
  // inside the month its bill month counts in (`billCountedOn`, core), not on the first day of the next.
  const outDay =
    monthStartOf(startDay) === MONTH_START_LAST
      ? sql`(CASE WHEN et.day_of_month < 31 AND ${clamped} = date(bp.bill_month || '-01', '+1 month', '-1 day') THEN date(${clamped}, '-1 day') ELSE ${clamped} END)`
      : clamped;
  // Starting on the 1st, the month it was paid in is its calendar month — the test as it always was, word for word.
  // Otherwise ("Month starts on", 0118) the payment and the bill must fall in the same one of the workspace's months.
  const sameMonth =
    monthStartOf(startDay) === 1
      ? sql`bp.bill_month = substr(${transactions.occurredOn}, 1, 7)`
      : sql`${periodMonthSql(outDay, startDay)} = ${periodMonthSql(sql`${transactions.occurredOn}`, startDay)}`;
  return sql`COALESCE((
  SELECT CASE WHEN ${sameMonth} THEN NULL
    ELSE ${outDay} END
  FROM bill_payments bp JOIN expense_templates et ON et.id = bp.template_id
  WHERE bp.transaction_id = ${transactions.id}
    AND length(bp.bill_month) = 7
    AND NOT EXISTS (SELECT 1 FROM bill_payments other WHERE other.transaction_id = bp.transaction_id AND other.bill_month <> bp.bill_month)
  ORDER BY CASE WHEN bp.template_id IS ${transactions.templateId} THEN 0 ELSE 1 END, ${clamped}, bp.template_id
  LIMIT 1
), ${transactions.occurredOn})`;
};

/**
 * SQL for `periodMonthOf` (core, month-start.ts): the YYYY-MM month a date is counted in. From the 2nd to the 28th, the
 * day moved back to the month's start day lands in the month it started in (a month is at least 28 days, so it never
 * passes two), named by it — or by the next one from the 16th on. On the last day, a date is next month's only on its
 * month's last day.
 */
export function periodMonthSql(date: SQL, startDay: MonthStartDay): SQL {
  const day = monthStartOf(startDay);
  if (day === 1) return sql`substr(${date}, 1, 7)`;
  if (day === MONTH_START_LAST) return sql`strftime('%Y-%m', ${date}, '+1 day')`;
  const back = sql.raw(`'-${day - 1} days'`);
  return day >= 16 ? sql`strftime('%Y-%m', ${date}, ${back}, 'start of month', '+1 month')` : sql`strftime('%Y-%m', ${date}, ${back})`;
}

/**
 * For each transaction among these that settles several bills (0127): which of its expense lines pays each, as
 * `${transactionId}|${templateId}|${billMonth}` → the line, or null when no part is left for it. A transaction of one bill
 * is not in it: the bill's own category line, or its first expense line, speaks for it as ever.
 */
export async function billPartsOf<L extends { transactionId: string; accountId: string; amountMinor: number | bigint; kind: string }>(
  db: Db,
  transactionIds: readonly string[],
  lines: readonly L[],
): Promise<Map<string, L | null>> {
  const out = new Map<string, L | null>();
  const ids = [...new Set(transactionIds)];
  if (ids.length === 0 || !(await billTablesExist(db))) return out;
  const links = await db.values<[string, string, string, string, number | null, number]>(sql`
    SELECT bp.transaction_id, bp.template_id, bp.bill_month, et.category_account_id, et.amount_minor, CASE WHEN bp.template_id = t.template_id THEN 1 ELSE 0 END
    FROM bill_payments bp JOIN expense_templates et ON et.id = bp.template_id JOIN transactions t ON t.id = bp.transaction_id
    WHERE bp.transaction_id IN ${ids}
    ORDER BY bp.transaction_id, 6 DESC, bp.bill_month, et.name, bp.template_id`);
  const byTx = new Map<string, typeof links>();
  for (const link of links) byTx.set(link[0], [...(byTx.get(link[0]) ?? []), link]);
  for (const [transactionId, list] of byTx) {
    if (list.length < 2) continue;
    const parts = lines.filter((l) => l.transactionId === transactionId && l.kind === 'expense' && Number(l.amountMinor) > 0);
    const matched = matchBillsToLines(
      list.map(([, , , categoryId, amountMinor]) => ({ categoryId, amountMinor: amountMinor === null ? null : Number(amountMinor) })),
      parts.map((l) => ({ categoryId: l.accountId, amountMinor: Number(l.amountMinor) })),
    );
    list.forEach(([, templateId, billMonth], i) => out.set(`${transactionId}|${templateId}|${billMonth}`, matched[i] === null ? null : parts[matched[i]!]!));
  }
  return out;
}

/**
 * The expense entries of the payments that settle several bills (0127), each with the bill its part pays (`billPartsOf`)
 * or null for a part that pays none: one payment's lines are its bills' own parts, so a reader that asks for some of its
 * bills takes only theirs (review, 4 Dec 2026: a 1.500.000 checkout paying a yearly 1.200.000 and a monthly 300.000).
 * A payment of one bill is not in it.
 */
export async function severalBillEntries(db: Db, workspaceId: string): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (!(await billTablesExist(db))) return out;
  const ids = (
    await db.values<[string]>(sql`SELECT transaction_id FROM bill_payments WHERE workspace_id = ${workspaceId} GROUP BY transaction_id HAVING COUNT(*) >= 2`)
  ).map(([id]) => id);
  if (ids.length === 0) return out;
  const lines = (
    await db.values<[string, string, string, number, string]>(sql`
      SELECT e.id, e.transaction_id, e.account_id, e.amount_minor, a.kind FROM entries e JOIN accounts a ON a.id = e.account_id
      WHERE e.transaction_id IN ${ids} ORDER BY e.rowid`)
  ).map(([id, transactionId, accountId, amountMinor, kind]) => ({ id, transactionId, accountId, amountMinor: Number(amountMinor), kind }));
  for (const line of lines) if (line.kind === 'expense') out.set(line.id, null);
  for (const [key, line] of await billPartsOf(db, ids, lines)) if (line) out.set(line.id, key.split('|')[1]!);
  return out;
}

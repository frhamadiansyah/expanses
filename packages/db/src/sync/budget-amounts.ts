import { type BudgetAmount, type LegacyBudget, legacyOf, sameLegacy } from '@expanses/core';
import { sql } from 'drizzle-orm';
import type { Database, Db, Tx } from '../database';
import { budgetAmountsExist } from '../repos/share-tables';
import { captureConfigOf, type SharedBook, writeChangeSetsTx } from './capture';
import { BUDGET_AMOUNTS_MIN_APP_VERSION, meetsVersion } from './events/version';
import type { Op } from './types';
import { phonesBehindOf } from './weekly-bills';

/*
 * A budget made of several amounts in a shared workspace (0138). Each amount is a budget_amount row, an entity a build
 * before BUDGET_AMOUNTS_MIN_APP_VERSION does not know: held back from the book's log while any other phone there is on
 * such a build (capture.ts, `budgetAmountsWaitTx`), its clocks kept as if sent. Meanwhile that phone reads the columns
 * before, which every save keeps in step (core `legacyOf`): the same single figure it always read, or for several
 * amounts their average month. Two things close the gap:
 *
 * - R13 (repairs.ts): once every other phone says that version or later, this phone sends every amount it changed (at
 *   the clocks it holds them at, so a later word still wins) and every amount it removed. An amount nobody changed is
 *   the one 0138 backfilled, the same row under the same id on every phone, and is not sent.
 * - An older phone that changes a budget writes only the columns before. A phone that applies that change and finds its
 *   amounts no longer match them (`reconcileBudgetAmountsTx`) drops its amounts for that budget, which then reads the
 *   columns before — the figure the older phone set — on every phone alike.
 */

/** The other phones in a shared workspace on a build before `BUDGET_AMOUNTS_MIN_APP_VERSION`: they read the average month. */
export function phonesBehindBudgetAmounts(db: Db, bookId: string): Promise<string[]> {
  return phonesBehindOf(db, bookId, BUDGET_AMOUNTS_MIN_APP_VERSION);
}

type AmountColumns = [number, string | null, number | null, string, number | null, string | null, string | null];

const amountOf = ([amountMinor, basis, bp, frequency, every, startsOn, startsIn]: AmountColumns): BudgetAmount => ({
  amountMinor: Number(amountMinor),
  share: basis && bp ? { basis: basis as 'take-home' | 'parent', bp: Number(bp) } : null,
  frequency: frequency as BudgetAmount['frequency'],
  every: every === null ? null : Number(every),
  startsOn,
  startsIn,
});

/** What the columns before amounts hold for one budget, read as listBudgets reads them (a share wins over a unit). */
export async function legacyColumnsTx(tx: Db, budgetId: string): Promise<LegacyBudget | null> {
  const [budget] = await tx.values<[number]>(sql`SELECT amount_minor FROM budgets WHERE id = ${budgetId}`);
  if (!budget) return null;
  const [share] = await tx.values<[string, number]>(sql`SELECT basis, share_bp FROM budget_shares WHERE budget_id = ${budgetId}`).catch(() => [] as [string, number][]);
  const [unit] = await tx
    .values<[string, number, number | null, string | null]>(sql`SELECT frequency, amount_as_set_minor, every_weeks, starts_on FROM budget_frequencies WHERE budget_id = ${budgetId}`)
    .catch(() => [] as [string, number, number | null, string | null][]);
  return {
    amountMinor: Number(budget[0]),
    unit:
      unit && !share
        ? { frequency: unit[0] as 'daily' | 'weekly' | 'quarterly' | 'yearly', amountAsSetMinor: Number(unit[1]), everyWeeks: unit[2] === null ? null : Number(unit[2]), startsOn: unit[3] }
        : null,
    share: share ? { basis: share[0] as 'take-home' | 'parent', bp: Number(share[1]) } : null,
  };
}

/**
 * After a change from a phone on a build before `BUDGET_AMOUNTS_MIN_APP_VERSION` touched these budgets' columns before
 * amounts: each budget whose amounts no longer come to what those columns hold loses its amounts here, and reads the
 * columns — what the older phone set. Every phone that applies the change does the same, so they agree. Returns how
 * many budgets it dropped amounts for.
 */
export async function reconcileBudgetAmountsTx(tx: Db, budgetIds: Iterable<string>): Promise<number> {
  if (!(await budgetAmountsExist(tx))) return 0;
  let dropped = 0;
  for (const budgetId of new Set(budgetIds)) {
    const legacy = await legacyColumnsTx(tx, budgetId);
    if (!legacy) continue;
    const rows = await tx.values<AmountColumns>(sql`
      SELECT amount_minor, share_basis, share_bp, frequency, every_n, starts_on, starts_in FROM budget_amounts WHERE budget_id = ${budgetId} ORDER BY sort_order, id`);
    if (rows.length === 0 || sameLegacy(legacyOf(rows.map(amountOf)), legacy)) continue;
    await tx.run(sql`DELETE FROM budget_amounts WHERE budget_id = ${budgetId}`);
    dropped += 1;
  }
  return dropped;
}

/** Whether a change-set's author is on a build that knows amounts, by the version it last said in the book. */
export async function authorReadsAmountsTx(tx: Db, bookId: string, deviceId: string): Promise<boolean> {
  const [row] = await tx
    .values<[string | null]>(sql`SELECT app_version FROM book_devices WHERE book_id = ${bookId} AND device_id = ${deviceId}`)
    .catch(() => [] as [string | null][]);
  return meetsVersion(row?.[0] ?? null, BUDGET_AMOUNTS_MIN_APP_VERSION);
}

/**
 * R13's sending: every budget amount of the book this phone has a clock for, its clocked fields at the clocks held (none
 * `changed`, so a later word still wins), a delete for every amount it removed, and one for the row 0138 backfills under
 * a budget's own id wherever this phone has none. Returns how many ops.
 */
export async function resendBudgetAmountsTx(tx: Tx, database: Database, book: SharedBook): Promise<number> {
  const ops: Op[] = [];
  const rows = await tx.values<[string, string, number, number, string | null, number | null, string, number | null, string | null, string | null, string | null]>(sql`
    SELECT a.id, a.budget_id, a.sort_order, a.amount_minor, a.share_basis, a.share_bp, a.frequency, a.every_n, a.starts_on, a.starts_in, a.copied_from_template_id
    FROM budget_amounts a
    WHERE a.budget_id IN (SELECT b.id FROM budgets b JOIN book_categories bc ON bc.category_account_id = b.category_account_id WHERE bc.book_id = ${book.bookId})
    ORDER BY a.budget_id, a.sort_order, a.id`);
  for (const [id, budgetId, sortOrder, amountMinor, shareBasis, shareBp, frequency, every, startsOn, startsIn, copiedFromTemplateId] of rows) {
    const values: Record<string, unknown> = { budgetId, sortOrder, amountMinor, shareBasis, shareBp, frequency, every, startsOn, startsIn, copiedFromTemplateId };
    const clocks = Object.fromEntries(
      await tx.values<[string, string]>(sql`SELECT field, hlc FROM sync_field_clocks WHERE book_id = ${book.bookId} AND entity = 'budget_amount' AND id = ${id}`),
    ) as Record<string, string>;
    const held = Object.fromEntries(Object.entries(clocks).filter(([field]) => field in values));
    if (Object.keys(held).length === 0) continue;
    // Every field travels, so a phone without the row can make it whole; only the clocked ones (none `changed`) can win
    // over a row it holds, each at its own clock — the others are the backfill's, alike everywhere.
    ops.push({ entity: 'budget_amount', id, op: 'upsert', fields: values, changed: [], clocks: held });
  }
  const removed = new Set(
    (await tx.values<[string]>(sql`SELECT id FROM sync_tombstones WHERE book_id = ${book.bookId} AND entity = 'budget_amount' ORDER BY id`)).map(([id]) => id),
  );
  // The row 0138 would backfill on the phone that just updated, under the budget's own id, for a budget this phone holds
  // no such row for: made or remade here while the hold was on. Left, it would sit beside the amounts sent above.
  const backfills = await tx.values<[string]>(sql`
    SELECT b.id FROM budgets b JOIN book_categories bc ON bc.category_account_id = b.category_account_id
    WHERE bc.book_id = ${book.bookId} AND NOT EXISTS (SELECT 1 FROM budget_amounts a WHERE a.id = b.id) ORDER BY b.id`);
  for (const [id] of backfills) removed.add(id);
  for (const id of [...removed].sort()) ops.push({ entity: 'budget_amount', id, op: 'delete' });
  await writeChangeSetsTx(tx, captureConfigOf(database), book, ops);
  return ops.length;
}

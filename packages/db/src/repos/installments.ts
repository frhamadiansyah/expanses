import { type CardInstallment, clampPaidSoFar, INSTALMENT_COUNT_MODES, type InstalmentCountMode, type InstallmentSplit, installmentSplit, roundHalfAwayFromZero, uuidv7 } from '@expanses/core';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts } from '../schema';
import { cardInstallments } from '../schema-loans';
import { captureSpreadingTx, withCapture } from '../sync/capture';
import { hasBooks, personalBookIdTx } from './books';
import { ensureUncategorisedRowTx, uncategorisedIdOf } from './uncategorised';
import { refreshPlanSpreadTx } from './plan-spreads';
import { addedOnOf, paidSoFarColumnExists, paidSoFarWhenAddedTx, refreshPlanOwedTx } from './plan-owed';

export class InstallmentDbError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstallmentDbError';
  }
}

export interface CardInstallmentRow extends CardInstallment {
  id: string;
  cardAccountId: string;
  /** The purchase this plan was converted from, when it is known. */
  transactionId: string | null;
  description: string;
  createdAt: string;
  /**
   * How its spending counts (0120): each instalment as that month's spending on its statement date, the purchase then
   * counting nothing, or the purchase in full on its day. Before 0120 every plan counted at purchase.
   */
  countMode: InstalmentCountMode;
  /**
   * For a plan with no purchase: the category its instalments count in Each month (0122). Null is Uncategorised. A plan
   * tied to a purchase counts in the purchase's categories and never reads this.
   */
  categoryAccountId: string | null;
  /**
   * Tied to an investment bought with the card (a bond, a stock, a fund): never spending, so it always counts At
   * purchase — each instalment a card repayment (`tradeRefusal`).
   */
  linkedToTrade: boolean;
  /**
   * With no purchase: how many of its instalments are paid (0124) — set when it was added, changed by ticking its list.
   * The rest is owed: on the card's balance and statements, and all that counts as spending. 0 for a plan tied to a
   * purchase, whose instalments the card's payments mark paid.
   */
  paidSoFar: number;
  /**
   * The workspace its instalments count in (0147): an At purchase plan's billed instalments are Debt payments there and
   * nowhere else. Null is the owner's Personal workspace (`planBookResolverTx`). Each month plans count by their category instead.
   */
  bookId: string | null;
}

/** Whether a transaction is an investment trade: buying a holding is not spending. */
export async function isTradeTx(db: Db, transactionId: string): Promise<boolean> {
  const rows = await db.values(sql`SELECT 1 FROM investment_trades WHERE transaction_id = ${transactionId} LIMIT 1`).catch(() => []);
  return rows.length > 0;
}

/** A plan tied to an investment cannot count Each month: its instalments pay back the card, never spending. */
async function refuseEachMonthOnTradeTx(db: Db, transactionId: string | null, countMode: InstalmentCountMode): Promise<void> {
  if (countMode === 'each_month' && transactionId && (await isTradeTx(db, transactionId))) {
    throw new InstallmentDbError('An investment is not spending: each instalment pays back the card');
  }
}

const categoryColumn = new WeakMap<Db, boolean>();

/** Whether 0122 is here: before it no plan has a category of its own. */
export async function planCategoryColumnExists(db: Db): Promise<boolean> {
  if (categoryColumn.get(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('card_installments') WHERE name = 'category_account_id'`);
  if (rows.length > 0) categoryColumn.set(db, true);
  return rows.length > 0;
}

/*
 * count_mode (0120) is read and written by name, never through the drizzle table: a database stopped before 0120 has no
 * such column, and every select the schema writes would name it. There every plan counts at purchase, as it did.
 */
const countModeColumn = new WeakMap<Db, boolean>();

export async function countModeColumnExists(db: Db): Promise<boolean> {
  if (countModeColumn.get(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('card_installments') WHERE name = 'count_mode'`);
  if (rows.length > 0) countModeColumn.set(db, true);
  return rows.length > 0;
}

/*
 * book_id (0147) is read and written by name too: a database stopped before 0147 has no such column, and there every
 * plan counts in every workspace, as it did.
 */
const bookColumn = new WeakMap<Db, boolean>();

export async function planBookColumnExists(db: Db): Promise<boolean> {
  if (bookColumn.get(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('card_installments') WHERE name = 'book_id'`);
  if (rows.length > 0) bookColumn.set(db, true);
  return rows.length > 0;
}

/**
 * The workspace a plan counts in: its own while that workspace is open (not archived, not erased), else the owner's
 * Personal one — a plan saved before 0147 included. Null only before workspaces exist.
 */
export async function planBookResolverTx(db: Db, workspaceId: string): Promise<(bookId: string | null) => string | null> {
  if (!(await hasBooks(db))) return () => null;
  const open = new Set((await db.values<[string]>(sql`SELECT id FROM books WHERE workspace_id = ${workspaceId} AND archived_at IS NULL`)).map(([id]) => id));
  const personal = await personalBookIdTx(db, workspaceId);
  return (bookId) => (bookId !== null && open.has(bookId) ? bookId : personal);
}

/**
 * The workspace a plan made from a purchase starts in: the one the purchase is filed in (book_transactions), else, for
 * an investment bought with the card, the one its buy was recorded in (investment_trades, 0145). Null when neither says.
 */
async function purchaseBookTx(db: Db, transactionId: string): Promise<string | null> {
  const [filed] = await db.values<[string]>(sql`SELECT book_id FROM book_transactions WHERE transaction_id = ${transactionId} LIMIT 1`).catch(() => [] as [string][]);
  if (filed?.[0]) return filed[0];
  const [trade] = await db
    .values<[string | null]>(sql`SELECT book_id FROM investment_trades WHERE transaction_id = ${transactionId} AND status = 'active' LIMIT 1`)
    .catch(() => [] as [string | null][]);
  return trade?.[0] ?? null;
}

async function writeBookTx(tx: Db, ws: WorkspaceContext, id: string, bookId: string | null): Promise<void> {
  if (!(await planBookColumnExists(tx))) return;
  if (bookId !== null) {
    const [found] = await tx.values(sql`SELECT 1 FROM books WHERE id = ${bookId} AND workspace_id = ${ws.workspaceId} AND archived_at IS NULL`).catch(() => []);
    if (!found) throw new InstallmentDbError('That workspace is not here');
  }
  await tx.run(sql`UPDATE card_installments SET book_id = ${bookId} WHERE id = ${id} AND workspace_id = ${ws.workspaceId}`);
}

const isCountMode = (value: unknown): value is InstalmentCountMode => INSTALMENT_COUNT_MODES.includes(value as InstalmentCountMode);

export interface SaveInstallmentInput {
  cardAccountId: string;
  description: string;
  totalMinor: number;
  months: number;
  /** First month it appears on a statement, as YYYY-MM. */
  firstBilledMonth: string;
  transactionId?: string | null;
  rateBps?: number;
  conversionFeeMinor?: number;
  /** Many issuers pay no points on a converted purchase. */
  earnsPoints?: boolean;
  /** Each month unless said: the owner's choice for new plans. */
  countMode?: InstalmentCountMode;
  /** With no purchase: the category it counts in; Uncategorised when left out (0122). */
  categoryAccountId?: string | null;
  /**
   * With no purchase: how many of its instalments are paid, as its list was ticked. Left out, every instalment whose
   * payment was due before the day it is added (`paidSoFarOn`). Ignored with a purchase.
   */
  paidSoFar?: number;
  /** When it is added, as an ISO timestamp: now unless said (a test's fixed day). */
  addedAt?: string;
  /** The workspace it counts in (0147). Left out: its purchase's workspace, else the open one, else Personal (null). */
  bookId?: string | null;
}

async function cardAccountTx(tx: Db, ws: WorkspaceContext, accountId: string): Promise<void> {
  const [row] = await tx
    .select({ subtype: accounts.subtype })
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.workspaceId, ws.workspaceId)));
  if (!row) throw new InstallmentDbError('Account not found in this workspace');
  if (row.subtype !== 'credit_card') throw new InstallmentDbError('Only a credit card carries instalment plans');
}

const toRow = (
  row: typeof cardInstallments.$inferSelect,
  countMode: InstalmentCountMode = 'at_purchase',
  categoryAccountId: string | null = null,
  linkedToTrade = false,
  paidSoFar = 0,
  bookId: string | null = null,
): CardInstallmentRow => ({
  id: row.id,
  cardAccountId: row.cardAccountId,
  transactionId: row.transactionId,
  description: row.description,
  totalMinor: row.totalMinor,
  months: row.months,
  monthlyMinor: row.monthlyMinor,
  firstBilledMonth: row.firstBilledMonth,
  rateBps: row.rateBps,
  conversionFeeMinor: row.conversionFeeMinor,
  earnsPoints: row.earnsPoints === 1,
  createdAt: row.createdAt,
  countMode,
  categoryAccountId,
  linkedToTrade,
  paidSoFar: row.transactionId ? 0 : clampPaidSoFar(paidSoFar, row.months),
  bookId,
});

/**
 * Writes how many of a plan's instalments are paid (0124): none with a purchase; with none, `paidSoFar` as given, else
 * what was paid when it was added (`paidSoFarWhenAddedTx`). Then its owed line follows (`refreshPlanOwedTx`).
 */
async function writePaidSoFarTx(tx: Db, ws: WorkspaceContext, id: string, paidSoFar: number | undefined): Promise<void> {
  if (!(await paidSoFarColumnExists(tx))) return;
  const [row] = await tx.values<[string, string | null, number, number, number, string, string]>(sql`
    SELECT card_account_id, transaction_id, total_minor, months, monthly_minor, first_billed_month, created_at FROM card_installments WHERE id = ${id}`);
  if (!row) return;
  const [cardAccountId, transactionId, totalMinor, months, monthlyMinor, firstBilledMonth, createdAt] = row;
  const plan: CardInstallment = { totalMinor: Number(totalMinor), months: Number(months), monthlyMinor: Number(monthlyMinor), firstBilledMonth, rateBps: 0, conversionFeeMinor: 0, earnsPoints: false };
  const paid = transactionId !== null ? 0 : paidSoFar !== undefined ? clampPaidSoFar(paidSoFar, plan.months) : await paidSoFarWhenAddedTx(tx, cardAccountId, plan, addedOnOf(createdAt));
  await tx.run(sql`UPDATE card_installments SET paid_so_far = ${paid} WHERE id = ${id} AND workspace_id = ${ws.workspaceId}`);
  await refreshPlanOwedTx(tx, ws, id);
}

/**
 * A plan with no purchase and no category of its own counts Each month under Uncategorised of the owner's Personal
 * workspace (`spreadLinesIn`): the row is made here when it is not there yet, so the figures have a category to name.
 */
async function ensurePlanCategoryTx(tx: Db, ws: WorkspaceContext, id: string): Promise<void> {
  const [row] = await tx.values<[string | null, string, string | null]>(sql`
    SELECT transaction_id, count_mode, ${(await planCategoryColumnExists(tx)) ? sql`category_account_id` : sql`NULL`} FROM card_installments WHERE id = ${id}`);
  if (!row || row[0] !== null || row[1] !== 'each_month' || row[2] !== null) return;
  const bookId = (await hasBooks(tx)) ? await personalBookIdTx(tx, ws.workspaceId) : null;
  const category = await uncategorisedIdOf(bookId ?? ws.workspaceId, 'expense');
  await withCapture(tx, { entity: 'category', id: category }, () => ensureUncategorisedRowTx(tx, ws.workspaceId, bookId, 'expense'));
}

async function writeCategoryTx(tx: Db, ws: WorkspaceContext, id: string, categoryAccountId: string | null): Promise<void> {
  if (!(await planCategoryColumnExists(tx))) return;
  if (categoryAccountId) {
    const [found] = await tx.values<[string]>(sql`SELECT kind FROM accounts WHERE id = ${categoryAccountId} AND workspace_id = ${ws.workspaceId}`);
    if (found?.[0] !== 'expense') throw new InstallmentDbError('A plan counts in a spending category');
  }
  await tx.run(sql`UPDATE card_installments SET category_account_id = ${categoryAccountId} WHERE id = ${id} AND workspace_id = ${ws.workspaceId}`);
}

/**
 * The purchase a plan is tied to must be a posted transaction on the same card, and no other plan's: two plans spreading
 * one purchase would count it twice.
 */
async function purchaseForPlanTx(tx: Db, ws: WorkspaceContext, cardAccountId: string, transactionId: string, planId: string | null): Promise<void> {
  const [onCard] = await tx.values<[number]>(sql`
    SELECT 1 FROM transactions t JOIN entries e ON e.transaction_id = t.id
    WHERE t.id = ${transactionId} AND t.workspace_id = ${ws.workspaceId} AND t.status = 'posted' AND e.account_id = ${cardAccountId} AND e.amount_minor < 0
    LIMIT 1`);
  if (!onCard) throw new InstallmentDbError('The purchase must be one made on this card');
  const [taken] = await tx.values<[string]>(sql`
    SELECT id FROM card_installments WHERE workspace_id = ${ws.workspaceId} AND transaction_id = ${transactionId} AND id != ${planId ?? ''} LIMIT 1`);
  if (taken) throw new InstallmentDbError('That purchase is already another plan');
}

async function writeCountModeTx(tx: Db, ws: WorkspaceContext, id: string, countMode: InstalmentCountMode): Promise<void> {
  if (!isCountMode(countMode)) throw new InstallmentDbError('Count spending is At purchase or Each month');
  if (!(await countModeColumnExists(tx))) return;
  await tx.run(sql`UPDATE card_installments SET count_mode = ${countMode} WHERE id = ${id} AND workspace_id = ${ws.workspaceId}`);
}

/** Records a purchase the issuer turned into instalments. The purchase itself is left as it was. */
export async function saveInstallment(database: Database, ws: WorkspaceContext, input: SaveInstallmentInput): Promise<string> {
  if (!Number.isInteger(input.months) || input.months < 1) throw new InstallmentDbError('A plan runs for at least one month');
  if (!(input.totalMinor > 0)) throw new InstallmentDbError('A plan needs an amount greater than zero');

  const id = uuidv7();
  await database.transaction(async (tx) => {
    await cardAccountTx(tx, ws, input.cardAccountId);
    if (input.transactionId) await purchaseForPlanTx(tx, ws, input.cardAccountId, input.transactionId, null);
    // Each month unless said — At purchase for an investment, which is never spending.
    const countMode = input.countMode ?? (input.transactionId && (await isTradeTx(tx, input.transactionId)) ? 'at_purchase' : 'each_month');
    await refuseEachMonthOnTradeTx(tx, input.transactionId ?? null, countMode);
    // A shared purchase goes out again with its spread (card instalments C, sync).
    if (input.transactionId) await captureSpreadingTx(tx, input.transactionId);
    await tx.insert(cardInstallments).values({
      id,
      workspaceId: ws.workspaceId,
      cardAccountId: input.cardAccountId,
      transactionId: input.transactionId ?? null,
      description: input.description,
      totalMinor: input.totalMinor,
      months: input.months,
      // The last instalment carries the rounding, so the parts always add back to the total.
      monthlyMinor: roundHalfAwayFromZero(input.totalMinor / input.months),
      firstBilledMonth: input.firstBilledMonth,
      rateBps: input.rateBps ?? 0,
      conversionFeeMinor: input.conversionFeeMinor ?? 0,
      earnsPoints: (input.earnsPoints ?? true) ? 1 : 0,
      createdAt: input.addedAt ?? new Date().toISOString(),
    });
    await writeCountModeTx(tx, ws, id, countMode);
    // Where its instalments count: as said, else where its purchase is, else the open workspace.
    if (await hasBooks(tx)) {
      const bookId = input.bookId !== undefined ? input.bookId : ((input.transactionId ? await purchaseBookTx(tx, input.transactionId) : null) ?? ws.bookId ?? null);
      if (bookId !== null) await writeBookTx(tx, ws, id, bookId);
    }
    if (input.categoryAccountId) await writeCategoryTx(tx, ws, id, input.categoryAccountId);
    if (await countModeColumnExists(tx)) await ensurePlanCategoryTx(tx, ws, id);
    // With no purchase: what is paid, and the rest owed on the card.
    await writePaidSoFarTx(tx, ws, id, input.paidSoFar);
    // With no purchase and Each month, it travels as a plan_spread (0123).
    await refreshPlanSpreadTx(tx, ws, id);
  });
  return id;
}

export interface UpdateInstallmentInput {
  id: string;
  description: string;
  totalMinor: number;
  months: number;
  /** First month it appears on a statement, as YYYY-MM. */
  firstBilledMonth: string;
  earnsPoints: boolean;
  /** Left out, the plan keeps the purchase it has; null unties it. */
  transactionId?: string | null;
  /** Left out, the plan keeps counting as it does. */
  countMode?: InstalmentCountMode;
  /** Left out, the plan keeps its category; null is Uncategorised (0122). */
  categoryAccountId?: string | null;
  /** With no purchase: how many are paid. Left out, it keeps what it has (or, untied from a purchase now, what was paid when it was added). */
  paidSoFar?: number;
}

/**
 * Changes what a plan says about itself. Only the plan row moves: the purchase it came from and the card's balance
 * stay as they were, and the billed, held and ending figures follow from the total, months and first month.
 */
export async function updateInstallment(database: Database, ws: WorkspaceContext, input: UpdateInstallmentInput): Promise<void> {
  if (!Number.isInteger(input.months) || input.months < 1) throw new InstallmentDbError('A plan runs for at least one month');
  if (!Number.isInteger(input.totalMinor) || !(input.totalMinor > 0)) throw new InstallmentDbError('A plan needs a whole amount greater than zero');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.firstBilledMonth)) throw new InstallmentDbError('The first billed month is a year and month');

  await database.transaction(async (tx) => {
    const found = await tx
      .select({ id: cardInstallments.id, cardAccountId: cardInstallments.cardAccountId, transactionId: cardInstallments.transactionId })
      .from(cardInstallments)
      .where(and(eq(cardInstallments.id, input.id), eq(cardInstallments.workspaceId, ws.workspaceId)));
    if (found.length === 0) throw new InstallmentDbError('Plan not found in this workspace');
    const [kept] = (await paidSoFarColumnExists(tx)) ? await tx.values<[number]>(sql`SELECT paid_so_far FROM card_installments WHERE id = ${input.id}`) : [];
    if (input.transactionId) await purchaseForPlanTx(tx, ws, found[0]!.cardAccountId, input.transactionId, input.id);
    {
      const linked = input.transactionId === undefined ? found[0]!.transactionId : input.transactionId;
      const [mode] = await tx.values<[string]>(sql`SELECT count_mode FROM card_installments WHERE id = ${input.id}`).catch(() => [] as [string][]);
      await refuseEachMonthOnTradeTx(tx, linked, input.countMode ?? (isCountMode(mode?.[0]) ? mode[0] : 'at_purchase'));
    }
    // The purchase it spread and the one it spreads now, when shared, go out again with their spreads.
    for (const id of new Set([found[0]!.transactionId, input.transactionId === undefined ? found[0]!.transactionId : input.transactionId])) if (id) await captureSpreadingTx(tx, id);
    await tx
      .update(cardInstallments)
      .set({
        description: input.description,
        totalMinor: input.totalMinor,
        months: input.months,
        // The last instalment carries the rounding, as when the plan was saved.
        monthlyMinor: roundHalfAwayFromZero(input.totalMinor / input.months),
        firstBilledMonth: input.firstBilledMonth,
        earnsPoints: input.earnsPoints ? 1 : 0,
        ...(input.transactionId !== undefined ? { transactionId: input.transactionId } : {}),
      })
      .where(and(eq(cardInstallments.id, input.id), eq(cardInstallments.workspaceId, ws.workspaceId)));
    if (input.countMode !== undefined) await writeCountModeTx(tx, ws, input.id, input.countMode);
    if (input.categoryAccountId !== undefined) await writeCategoryTx(tx, ws, input.id, input.categoryAccountId);
    // Tied to a purchase now (the plan's form, or auto-link) while it has no workspace of its own: the purchase's.
    if (input.transactionId && input.transactionId !== found[0]!.transactionId && (await planBookColumnExists(tx)) && (await hasBooks(tx))) {
      const [own] = await tx.values<[string | null]>(sql`SELECT book_id FROM card_installments WHERE id = ${input.id}`);
      const bookId = own?.[0] ? null : await purchaseBookTx(tx, input.transactionId);
      if (bookId) await writeBookTx(tx, ws, input.id, bookId);
    }
    if (await countModeColumnExists(tx)) await ensurePlanCategoryTx(tx, ws, input.id);
    // What is paid stays as ticked (within its months); a plan untied from its purchase now reads what was paid when added.
    const untied = found[0]!.transactionId !== null && input.transactionId === null;
    await writePaidSoFarTx(tx, ws, input.id, input.paidSoFar ?? (untied || kept === undefined ? undefined : Number(kept[0])));
    await refreshPlanSpreadTx(tx, ws, input.id);
  });
}

/**
 * Sets how a plan's spending counts: At purchase or Each month. Only the reading changes — the purchase, the card's
 * balance and its statements stay exactly as they were.
 */
export async function setInstallmentCountMode(database: Database, ws: WorkspaceContext, id: string, countMode: InstalmentCountMode): Promise<void> {
  await database.transaction(async (tx) => {
    const [found] = await tx
      .select({ id: cardInstallments.id, transactionId: cardInstallments.transactionId })
      .from(cardInstallments)
      .where(and(eq(cardInstallments.id, id), eq(cardInstallments.workspaceId, ws.workspaceId)));
    if (!found) throw new InstallmentDbError('Plan not found in this workspace');
    await refuseEachMonthOnTradeTx(tx, found.transactionId, countMode);
    if (found.transactionId) await captureSpreadingTx(tx, found.transactionId);
    await writeCountModeTx(tx, ws, id, countMode);
    if (await countModeColumnExists(tx)) await ensurePlanCategoryTx(tx, ws, id);
    await refreshPlanSpreadTx(tx, ws, id);
  });
}

export async function listInstallments(database: Database, ws: WorkspaceContext, cardAccountId?: string): Promise<CardInstallmentRow[]> {
  return listInstallmentsTx(database.db, ws, cardAccountId);
}

/** `listInstallments` inside an open transaction. */
export async function listInstallmentsTx(db: Db, ws: WorkspaceContext, cardAccountId?: string): Promise<CardInstallmentRow[]> {
  const where = cardAccountId
    ? and(eq(cardInstallments.workspaceId, ws.workspaceId), eq(cardInstallments.cardAccountId, cardAccountId))
    : eq(cardInstallments.workspaceId, ws.workspaceId);
  const rows = await db.select().from(cardInstallments).where(where).orderBy(asc(cardInstallments.createdAt));
  const linked = rows.some((row) => row.transactionId)
    ? new Set(
        (await db.values<[string]>(sql`SELECT transaction_id FROM investment_trades WHERE transaction_id IN ${rows.flatMap((row) => (row.transactionId ? [row.transactionId] : []))}`).catch(() => [] as [string][])).map(([id]) => id),
      )
    : new Set<string>();
  const onTrade = (row: (typeof rows)[number]) => row.transactionId !== null && linked.has(row.transactionId);
  if (rows.length === 0 || !(await countModeColumnExists(db))) return rows.map((row) => toRow(row, 'at_purchase', null, onTrade(row)));
  const withCategory = await planCategoryColumnExists(db);
  const withPaid = await paidSoFarColumnExists(db);
  const withBook = await planBookColumnExists(db);
  const modes = new Map(
    (
      await db.values<[string, string, string | null, number, string | null]>(
        sql`SELECT id, count_mode, ${withCategory ? sql`category_account_id` : sql`NULL`}, ${withPaid ? sql`paid_so_far` : sql`0`}, ${withBook ? sql`book_id` : sql`NULL`} FROM card_installments WHERE workspace_id = ${ws.workspaceId}`,
      )
    ).map(([id, mode, category, paid, book]) => [id, { mode, category, paid: Number(paid), book }]),
  );
  return rows.map((row) => {
    const read = modes.get(row.id);
    return toRow(row, isCountMode(read?.mode) ? read.mode : 'at_purchase', read?.category ?? null, onTrade(row), read?.paid ?? 0, read?.book ?? null);
  });
}

/**
 * Moves a plan to another workspace (0147): only where its instalments count changes — its card, the card's statements
 * and balance, and net worth stay exactly as they were. Each month plans count by their category, so this changes
 * nothing for them.
 */
export async function setInstallmentBook(database: Database, ws: WorkspaceContext, id: string, bookId: string): Promise<void> {
  await database.transaction(async (tx) => {
    if (!(await planBookColumnExists(tx)) || !(await hasBooks(tx))) throw new InstallmentDbError('This database cannot keep that yet');
    const [found] = await tx.select({ id: cardInstallments.id }).from(cardInstallments).where(and(eq(cardInstallments.id, id), eq(cardInstallments.workspaceId, ws.workspaceId)));
    if (!found) throw new InstallmentDbError('Plan not found in this workspace');
    await writeBookTx(tx, ws, id, bookId);
  });
}

/** Removes a plan. The purchase it came from stays exactly as it was. */
export async function deleteInstallment(database: Database, ws: WorkspaceContext, id: string): Promise<void> {
  await database.transaction(async (tx) => {
    const [found] = await tx.select({ transactionId: cardInstallments.transactionId }).from(cardInstallments).where(and(eq(cardInstallments.id, id), eq(cardInstallments.workspaceId, ws.workspaceId)));
    // A shared purchase it spread goes out again, counting at purchase.
    if (found?.transactionId) await captureSpreadingTx(tx, found.transactionId);
    await tx.delete(cardInstallments).where(and(eq(cardInstallments.id, id), eq(cardInstallments.workspaceId, ws.workspaceId)));
    // Gone here, its owed line goes from the card, and its plan_spread from a shared workspace.
    await refreshPlanOwedTx(tx, ws, id);
    await refreshPlanSpreadTx(tx, ws, id);
  });
}

/** Billed, unbilled and what falls due beyond a year, added up per card on a date. */
export async function installmentTotals(database: Database, ws: WorkspaceContext, onDate: string): Promise<Record<string, InstallmentSplit>> {
  const rows = await listInstallments(database, ws);
  const totals: Record<string, InstallmentSplit> = {};
  for (const row of rows) {
    const split = installmentSplit(row, onDate);
    const running = totals[row.cardAccountId];
    totals[row.cardAccountId] = running
      ? {
          billedMinor: running.billedMinor + split.billedMinor,
          unbilledMinor: running.unbilledMinor + split.unbilledMinor,
          unbilledBeyond12Minor: running.unbilledBeyond12Minor + split.unbilledBeyond12Minor,
          monthsLeft: Math.max(running.monthsLeft, split.monthsLeft),
          lastMonth: running.lastMonth > split.lastMonth ? running.lastMonth : split.lastMonth,
        }
      : split;
  }
  return totals;
}

/** Purchases converted to a plan that earns nothing, so the points engine can refuse them. */
export async function nonEarningInstallmentTransactionIds(database: Database, ws: WorkspaceContext): Promise<Set<string>> {
  const rows = await database.db
    .select({ transactionId: cardInstallments.transactionId, earnsPoints: cardInstallments.earnsPoints })
    .from(cardInstallments)
    .where(eq(cardInstallments.workspaceId, ws.workspaceId));
  return new Set(rows.filter((row) => row.earnsPoints === 0 && row.transactionId !== null).map((row) => row.transactionId!));
}

/**
 * The categories a plan with no purchase can count in (0122, 0123): every workspace's spending categories, each with its
 * workspace's name. The plan counts in that category's workspace; in a shared one it travels as a plan_spread, so the
 * other phone counts it too. Sorted by workspace, then name.
 */
export async function planCategoryChoices(database: Database, ws: WorkspaceContext): Promise<{ id: string; name: string; parentId: string | null; bookName: string | null }[]> {
  const db = database.db;
  const books = await hasBooks(db);
  const rows = await db.values<[string, string, string | null, string | null]>(sql`
    SELECT a.id, a.name, a.parent_id, ${books ? sql`(SELECT b.name FROM book_categories bc JOIN books b ON b.id = bc.book_id WHERE bc.category_account_id = a.id AND b.archived_at IS NULL LIMIT 1)` : sql`NULL`}
    FROM accounts a
    WHERE a.workspace_id = ${ws.workspaceId} AND a.kind = 'expense' AND a.archived_at IS NULL AND (a.system_key IS NULL OR a.system_key <> 'uncategorised')
    ORDER BY a.sort_order, a.name`);
  return rows.filter(([, , , bookName]) => !books || bookName !== null).map(([id, name, parentId, bookName]) => ({ id, name, parentId, bookName }));
}

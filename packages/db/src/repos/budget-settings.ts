import { addMonths, monthPeriod } from '@expanses/core';
import { and, eq, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { bookBudgetSettings, bookIncomeOverrides } from '../schema-books';
import { budgetIncomeOverrides, budgetSettings } from '../schema-budget';
import { BudgetError } from './budgets';
import { hasBooks, personalBookIdTx } from './books';
import { withCapture } from '../sync/capture';
import { periodFlows } from './flows';
import { monthStartFor } from './month-start';

export interface BudgetIncome {
  /** What an ordinary month is expected to bring in. */
  planMinor: number;
  /** What this month expects: the override when there is one, otherwise the plan. */
  amountMinor: number;
  overridden: boolean;
}

export interface SetIncomeOverrideInput {
  month: string;
  amountMinor: number;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function assertMonth(month: string): void {
  if (!MONTH.test(month)) throw new BudgetError('BAD_MONTH', `"${month}" is not a month; write it as YYYY-MM`);
}

function assertAmount(amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor)) throw new BudgetError('NOT_WHOLE', 'An amount must be a whole number of minor units');
  if (amountMinor < 0) throw new BudgetError('AMOUNT_RANGE', 'Income cannot be less than nothing');
}

/**
 * Which book a write naming no book falls back to (Personal), and whether the old, workspace-wide table should be
 * written too. The old table is Personal's — the app read nothing else before books existed — so it is written
 * whenever this write touches Personal: no book was named, or Personal's own id was. A write to another book (say
 * Business) leaves it alone, since it holds a different book's figure. On a database stopped before migration 0042
 * (no books table) there is no book to fall back to, and the old table is all there is.
 */
async function targetsFor(tx: Db, ws: WorkspaceContext): Promise<{ writeOld: boolean; bookId: string | null }> {
  const booksExist = await hasBooks(tx);
  const personalId = booksExist ? await personalBookIdTx(tx, ws.workspaceId) : null;
  return { writeOld: !ws.bookId || ws.bookId === personalId, bookId: ws.bookId ?? personalId };
}

/** What the owner expects to take home. Actual income is read from the ledger, never from here. */
export async function saveExpectedIncome(database: Database, ws: WorkspaceContext, amountMinor: number): Promise<void> {
  assertAmount(amountMinor);
  const now = new Date().toISOString();
  await database.transaction(async (tx) => {
    const { writeOld, bookId } = await targetsFor(tx, ws);

    if (writeOld) {
      const [existing] = await tx.select({ workspaceId: budgetSettings.workspaceId }).from(budgetSettings).where(eq(budgetSettings.workspaceId, ws.workspaceId));
      if (existing) {
        await tx.update(budgetSettings).set({ expectedIncomeMinor: amountMinor, updatedAt: now }).where(eq(budgetSettings.workspaceId, ws.workspaceId));
      } else {
        await tx.insert(budgetSettings).values({ workspaceId: ws.workspaceId, expectedIncomeMinor: amountMinor, updatedAt: now });
      }
    }
    if (bookId) {
      await withCapture(tx, { entity: 'book_income', id: bookId }, () =>
        tx
          .insert(bookBudgetSettings)
          .values({ bookId, workspaceId: ws.workspaceId, expectedIncomeMinor: amountMinor, updatedAt: now })
          .onConflictDoUpdate({ target: bookBudgetSettings.bookId, set: { expectedIncomeMinor: amountMinor, updatedAt: now } }),
      );
    }
  });
}

/** A bonus month expects something different, for that month alone. */
export async function setIncomeOverride(database: Database, ws: WorkspaceContext, input: SetIncomeOverrideInput): Promise<void> {
  assertMonth(input.month);
  assertAmount(input.amountMinor);
  await database.transaction(async (tx) => {
    const { writeOld, bookId } = await targetsFor(tx, ws);

    if (writeOld) {
      const [existing] = await tx
        .select({ month: budgetIncomeOverrides.month })
        .from(budgetIncomeOverrides)
        .where(and(eq(budgetIncomeOverrides.workspaceId, ws.workspaceId), eq(budgetIncomeOverrides.month, input.month)));
      if (existing) {
        await tx
          .update(budgetIncomeOverrides)
          .set({ amountMinor: input.amountMinor })
          .where(and(eq(budgetIncomeOverrides.workspaceId, ws.workspaceId), eq(budgetIncomeOverrides.month, input.month)));
      } else {
        await tx.insert(budgetIncomeOverrides).values({ workspaceId: ws.workspaceId, month: input.month, amountMinor: input.amountMinor });
      }
    }
    if (bookId) {
      await withCapture(tx, { entity: 'book_income_override', id: `${bookId}|${input.month}` }, () =>
        tx
          .insert(bookIncomeOverrides)
          .values({ bookId, workspaceId: ws.workspaceId, month: input.month, amountMinor: input.amountMinor })
          .onConflictDoUpdate({ target: [bookIncomeOverrides.bookId, bookIncomeOverrides.month], set: { amountMinor: input.amountMinor } }),
      );
    }
  });
}

export async function clearIncomeOverride(database: Database, ws: WorkspaceContext, month: string): Promise<void> {
  assertMonth(month);
  await database.transaction(async (tx) => {
    const { writeOld, bookId } = await targetsFor(tx, ws);

    if (writeOld) {
      await tx.delete(budgetIncomeOverrides).where(and(eq(budgetIncomeOverrides.workspaceId, ws.workspaceId), eq(budgetIncomeOverrides.month, month)));
    }
    if (bookId) {
      await withCapture(tx, { entity: 'book_income_override', id: `${bookId}|${month}` }, () =>
        tx.delete(bookIncomeOverrides).where(and(eq(bookIncomeOverrides.bookId, bookId), eq(bookIncomeOverrides.month, month))),
      );
    }
  });
}

/** With a book named, reads that book's own figures; otherwise the old, workspace-wide ones — never a mix of both. */
export async function getBudgetIncome(database: Database, ws: WorkspaceContext, month: string): Promise<BudgetIncome> {
  assertMonth(month);
  if (ws.bookId) {
    const [settings] = await database.db
      .select({ expectedIncomeMinor: bookBudgetSettings.expectedIncomeMinor })
      .from(bookBudgetSettings)
      .where(eq(bookBudgetSettings.bookId, ws.bookId));
    const [override] = await database.db
      .select({ amountMinor: bookIncomeOverrides.amountMinor })
      .from(bookIncomeOverrides)
      .where(and(eq(bookIncomeOverrides.bookId, ws.bookId), eq(bookIncomeOverrides.month, month)));
    const planMinor = settings?.expectedIncomeMinor ?? 0;
    return { planMinor, amountMinor: override?.amountMinor ?? planMinor, overridden: override !== undefined };
  }

  const [settings] = await database.db
    .select({ expectedIncomeMinor: budgetSettings.expectedIncomeMinor })
    .from(budgetSettings)
    .where(eq(budgetSettings.workspaceId, ws.workspaceId));
  const [override] = await database.db
    .select({ amountMinor: budgetIncomeOverrides.amountMinor })
    .from(budgetIncomeOverrides)
    .where(and(eq(budgetIncomeOverrides.workspaceId, ws.workspaceId), eq(budgetIncomeOverrides.month, month)));

  const planMinor = settings?.expectedIncomeMinor ?? 0;
  return { planMinor, amountMinor: override?.amountMinor ?? planMinor, overridden: override !== undefined };
}

/** The take-home a month's plan reads: the one typed, else last month's income (take-home option A, owner 26 Nov 2026). */
export interface BudgetTakeHome extends BudgetIncome {
  /** True when nothing was typed and the figure is last month's income. */
  fromLastMonth: boolean;
}

/**
 * What the month before `month` brought in: the income its Month so far reads ("Take-home received"), in the open
 * workspace's months and money.
 */
export async function lastMonthIncome(database: Database, ws: WorkspaceContext, month: string): Promise<number> {
  assertMonth(month);
  const { from, to } = monthPeriod(addMonths(month, -1), await monthStartFor(database, ws));
  return (await periodFlows(database, ws, { from, to })).incomeMinor;
}

/**
 * The take-home `month` plans with (option A, owner 26 Nov 2026). The one typed — this month's own, or the usual — when
 * there is one; with none typed (nothing kept, or nought), last month's income, so a % budget has something to be a
 * share of. Nothing typed and no income last month either: nought, as before.
 */
export async function budgetTakeHome(database: Database, ws: WorkspaceContext, month: string): Promise<BudgetTakeHome> {
  const income = await getBudgetIncome(database, ws, month);
  if (income.overridden || income.planMinor > 0) return { ...income, fromLastMonth: false };
  const last = await lastMonthIncome(database, ws, month);
  if (last <= 0) return { ...income, fromLastMonth: false };
  return { planMinor: last, amountMinor: last, overridden: false, fromLastMonth: true };
}

/**
 * The yearly income the open workspace expects in a year (the Yearly budget, owner 3 Dec 2026): typed on the Yearly
 * budget's Plan as the take-home is on the monthly one, and kept beside it — the workspace's own row, and for Personal
 * the workspace-wide one too. Nought: none typed. Never changes the monthly take-home.
 */
export async function saveExpectedYearlyIncome(database: Database, ws: WorkspaceContext, amountMinor: number): Promise<void> {
  assertAmount(amountMinor);
  const now = new Date().toISOString();
  await database.transaction(async (tx) => {
    const { writeOld, bookId } = await targetsFor(tx, ws);
    if (writeOld) {
      // A new row's take-home is nought: none typed, which the monthly plan reads as before (last month's income).
      await tx.run(sql`INSERT INTO budget_settings (workspace_id, expected_income_minor, expected_yearly_income_minor, updated_at)
        VALUES (${ws.workspaceId}, 0, ${amountMinor}, ${now})
        ON CONFLICT (workspace_id) DO UPDATE SET expected_yearly_income_minor = excluded.expected_yearly_income_minor, updated_at = excluded.updated_at`);
    }
    if (bookId) {
      await withCapture(tx, { entity: 'book_income', id: bookId }, () =>
        tx.run(sql`INSERT INTO book_budget_settings (book_id, workspace_id, expected_income_minor, expected_yearly_income_minor, updated_at)
          VALUES (${bookId}, ${ws.workspaceId}, 0, ${amountMinor}, ${now})
          ON CONFLICT (book_id) DO UPDATE SET expected_yearly_income_minor = excluded.expected_yearly_income_minor, updated_at = excluded.updated_at`),
      );
    }
  });
}

/** The yearly income typed for the open workspace (its own row when one is named, else the workspace-wide one); 0 for none. */
export async function expectedYearlyIncome(database: Database, ws: WorkspaceContext): Promise<number> {
  const [row] = ws.bookId
    ? await database.db.values<[number]>(sql`SELECT expected_yearly_income_minor FROM book_budget_settings WHERE book_id = ${ws.bookId}`)
    : await database.db.values<[number]>(sql`SELECT expected_yearly_income_minor FROM budget_settings WHERE workspace_id = ${ws.workspaceId}`);
  return Number(row?.[0] ?? 0);
}

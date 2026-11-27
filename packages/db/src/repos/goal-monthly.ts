import { addMonths, convertMinor, monthOf } from '@expanses/core';
import { and, eq, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts } from '../schema';
import { goalContributions } from '../schema-budget';
import { goalDueMonths, goalDues, goals } from '../schema-goals';
import { stableId } from '../self/stable-id';
import { findRate } from './fx';
import { assertGoalTx, assertSetAsideAccountTx, dueDayOn, GoalDueError, LAST_DAY } from './goal-dues';
import { setStandingMonthlyTx } from './goals';
import { adjustSetAsideTx, lowerSetAsideTx } from './set-aside-tx';

/*
 * A goal's Monthly, kept in one account and reserved by itself (owner, 28 Nov 2026, mockup goals batch §14; 0142).
 *
 * On the Monthly's day of every month from the month it was set up, the goal reserves Each month in the Kept in
 * account: its earmark there grows, as the goal's own Reserve does, and nothing is posted. Nothing waits for a tap.
 *
 * One row per goal-month (goal_due_months, keyed goal_id + month) says the month is reserved, so the upkeep finds it
 * there the next time and leaves it. The owner's linked devices each run the upkeep; each makes the same row, the same
 * earmark figure and the same contribution id (`stableId`), so once their change-sets meet the month counts once.
 *
 * The figure is in the goal's currency. In an account of another currency the reserve is what the figure bought: the
 * rate of that month's recorded transfer into the account from the goal's currency (what it received, over what was
 * sent), else the day's rate — switched to the transfer's once one is recorded. Then it stays as it is.
 *
 * Whether the money is really there is not this module's business: an earmark above what the account holds is read
 * as missing (red) by the set-aside views, and as covered again once the money arrives — worked out, never stored.
 */

export type MonthRateFrom = 'same' | 'transfer' | 'day';

/** One recorded transfer into the Kept in account from money in the goal's currency, that month. */
export interface MonthTransfer {
  /** In the goal's currency: what went into the exchange (a fee beside it is left out). */
  sentMinor: number;
  /** In the account's currency: what landed. */
  receivedMinor: number;
}

/**
 * What a month reserves in the account, in the account's money, and how it was found; null when it cannot be told yet
 * (another currency, no transfer that month and no rate stored for the day).
 * `dayRate` is account-currency units per one major unit of the goal's currency.
 */
export function monthReserve(o: {
  goalCurrency: string;
  accountCurrency: string;
  monthlyMinor: number;
  transfers: readonly MonthTransfer[];
  dayRate: number | null;
}): { amountMinor: number; rateFrom: MonthRateFrom } | null {
  if (o.goalCurrency === o.accountCurrency) return { amountMinor: o.monthlyMinor, rateFrom: 'same' };
  const sent = o.transfers.reduce((sum, row) => sum + Math.max(0, row.sentMinor), 0);
  const received = o.transfers.reduce((sum, row) => sum + Math.max(0, row.receivedMinor), 0);
  if (sent > 0 && received > 0) {
    // What the figure bought at the month's own rate: exactly what landed when the whole figure was sent at once.
    const amountMinor = sent === o.monthlyMinor ? received : Math.round((o.monthlyMinor * received) / sent);
    return { amountMinor, rateFrom: 'transfer' };
  }
  if (o.dayRate === null || !(o.dayRate > 0)) return null;
  return { amountMinor: convertMinor(o.monthlyMinor, o.goalCurrency, o.accountCurrency, o.dayRate), rateFrom: 'day' };
}

/** The transfers into `accountId` from money in `goalCurrency` posted in `month`: through the exchange account. */
async function monthTransfersTx(tx: Db, ws: WorkspaceContext, accountId: string, accountCurrency: string, goalCurrency: string, month: string): Promise<MonthTransfer[]> {
  const rows = await tx.values<[number, number]>(sql`
    SELECT
      (SELECT COALESCE(SUM(x.amount_minor), 0) FROM entries x JOIN accounts xa ON xa.id = x.account_id
        WHERE x.transaction_id = t.id AND xa.system_key = 'currency_exchange' AND x.currency = ${goalCurrency} AND x.amount_minor > 0),
      (SELECT COALESCE(SUM(r.amount_minor), 0) FROM entries r WHERE r.transaction_id = t.id AND r.account_id = ${accountId} AND r.currency = ${accountCurrency} AND r.amount_minor > 0)
    FROM transactions t
    WHERE t.workspace_id = ${ws.workspaceId} AND t.status = 'posted' AND substr(t.occurred_on, 1, 7) = ${month}
      AND EXISTS (SELECT 1 FROM entries r WHERE r.transaction_id = t.id AND r.account_id = ${accountId} AND r.amount_minor > 0)
      AND EXISTS (SELECT 1 FROM entries x JOIN accounts xa ON xa.id = x.account_id
        WHERE x.transaction_id = t.id AND xa.system_key = 'currency_exchange' AND x.currency = ${goalCurrency} AND x.amount_minor > 0)
    ORDER BY t.id`);
  return rows.map(([sentMinor, receivedMinor]) => ({ sentMinor: Number(sentMinor), receivedMinor: Number(receivedMinor) })).filter((row) => row.sentMinor > 0 && row.receivedMinor > 0);
}

/** Units of `to` per one major unit of `from` on `date`, from the rates this device has stored (none is fetched). */
async function storedRateTx(database: Database, ws: WorkspaceContext, from: string, to: string, date: string): Promise<number | null> {
  const toBase = async (currency: string): Promise<number | null> => {
    if (currency === ws.baseCurrency) return 1;
    const stored = await findRate(database, currency, ws.baseCurrency, date);
    return stored ? stored.rate : null;
  };
  const fromRate = await toBase(from);
  const toRate = await toBase(to);
  if (fromRate === null || toRate === null || !(toRate > 0)) return null;
  return fromRate / toRate;
}

/** A contribution the upkeep writes: one id on every device, so linked devices hold it once. */
async function contributionTx(tx: Db, ws: WorkspaceContext, goalId: string, accountId: string, deltaMinor: number, occurredOn: string, name: string): Promise<void> {
  if (deltaMinor === 0) return;
  const id = await stableId(goalId, name);
  await tx
    .insert(goalContributions)
    .values({ id, workspaceId: ws.workspaceId, goalId, accountId, deltaMinor, occurredOn, source: 'earmark', createdAt: new Date().toISOString() })
    .onConflictDoNothing();
}

const tablesReady = new WeakMap<Db, boolean>();

/** Whether 0142 has run: a database stopped before it reserves nothing by itself. */
async function keptInExists(db: Db): Promise<boolean> {
  if (tablesReady.get(db)) return true;
  const rows = await db.values(sql`SELECT 1 FROM pragma_table_info('goal_dues') WHERE name = 'kept_in_account_id'`);
  if (rows.length > 0) tablesReady.set(db, true);
  return rows.length > 0;
}

/** What one upkeep did: months reserved, and months moved from the day's rate to their transfer's. */
export interface ReserveRun {
  reserved: number;
  switched: number;
}

/**
 * Reserves every goal's due months that are not reserved yet, up to `today`, and moves a month reserved at the day's
 * rate to its transfer's rate once that transfer is recorded. Writes nothing when there is nothing to do, so it can run
 * on every open and after every save. `goalId` limits it to one goal (the Monthly sheet's save).
 */
export async function reserveGoalMonths(database: Database, ws: WorkspaceContext, today: string, goalId: string | null = null): Promise<ReserveRun> {
  const run: ReserveRun = { reserved: 0, switched: 0 };
  if (!(await keptInExists(database.db))) return run;
  const rows = await database.db
    .select({ due: goalDues, monthlyMinor: goals.standingMonthlyMinor, status: goals.status, currency: goals.currency })
    .from(goalDues)
    .innerJoin(goals, and(eq(goals.id, goalDues.goalId), eq(goals.workspaceId, goalDues.workspaceId)))
    .where(and(eq(goalDues.workspaceId, ws.workspaceId), eq(goalDues.active, 1), ...(goalId ? [eq(goalDues.goalId, goalId)] : [])));
  const current = monthOf(today);
  for (const row of rows) {
    const keptIn = row.due.keptInAccountId;
    if (!keptIn || row.status !== 'active' || !(row.monthlyMinor > 0)) continue;
    const [account] = await database.db
      .select({ currency: accounts.currency, archivedAt: accounts.archivedAt })
      .from(accounts)
      .where(and(eq(accounts.id, keptIn), eq(accounts.workspaceId, ws.workspaceId)));
    if (!account || account.archivedAt) continue;
    const goalCurrency = row.currency ?? ws.baseCurrency;
    const accountCurrency = account.currency ?? ws.baseCurrency;
    const records = await database.db
      .select()
      .from(goalDueMonths)
      .where(and(eq(goalDueMonths.goalId, row.due.goalId), eq(goalDueMonths.workspaceId, ws.workspaceId)));
    const byMonth = new Map(records.map((record) => [record.month, record]));
    for (let month = row.due.startedMonth; month <= current; month = addMonths(month, 1)) {
      const dueOn = dueDayOn(month, row.due.day);
      if (dueOn > today) continue;
      const record = byMonth.get(month);
      // A month already done or skipped — by this upkeep, another device's, or a tap before 0142 — stays as it is,
      // unless it was reserved at the day's rate and its transfer is recorded now.
      if (record && !(record.rateFrom === 'day' && record.state === 'done' && record.accountId)) continue;
      const transfers = goalCurrency === accountCurrency ? [] : await monthTransfersTx(database.db, ws, record?.accountId ?? keptIn, accountCurrency, goalCurrency, month);
      if (record) {
        if (transfers.length === 0) continue;
        const next = monthReserve({ goalCurrency, accountCurrency, monthlyMinor: record.goalAmountMinor ?? row.monthlyMinor, transfers, dayRate: null });
        if (!next) continue;
        let switched = false;
        await database.transaction(async (tx) => {
          // Read again inside: a run a moment ago may have switched it already.
          const [again] = await tx
            .select({ amountMinor: goalDueMonths.amountMinor, rateFrom: goalDueMonths.rateFrom })
            .from(goalDueMonths)
            .where(and(eq(goalDueMonths.goalId, row.due.goalId), eq(goalDueMonths.month, month), eq(goalDueMonths.workspaceId, ws.workspaceId)));
          if (!again || again.rateFrom !== 'day') return;
          const was = again.amountMinor ?? 0;
          const delta = next.amountMinor - was;
          let moved = delta;
          if (delta > 0) await adjustSetAsideTx(tx, ws, row.due.goalId, record.accountId!, delta);
          else if (delta < 0) moved = -(await lowerSetAsideTx(tx, ws, row.due.goalId, record.accountId!, -delta));
          await contributionTx(tx, ws, row.due.goalId, record.accountId!, moved, dueOn, `monthly-reserve:${month}:transfer-rate`);
          await tx
            .update(goalDueMonths)
            .set({ amountMinor: was + moved, rateFrom: 'transfer' })
            .where(and(eq(goalDueMonths.goalId, row.due.goalId), eq(goalDueMonths.month, month), eq(goalDueMonths.workspaceId, ws.workspaceId)));
          switched = true;
        });
        if (switched) run.switched += 1;
        continue;
      }
      // The day's rate, as stored for the month's day — or, a day with none stored before it (an account added since),
      // the latest one stored by today.
      const dayRate =
        goalCurrency === accountCurrency || transfers.length > 0
          ? null
          : ((await storedRateTx(database, ws, goalCurrency, accountCurrency, dueOn)) ?? (await storedRateTx(database, ws, goalCurrency, accountCurrency, today)));
      const reserve = monthReserve({ goalCurrency, accountCurrency, monthlyMinor: row.monthlyMinor, transfers, dayRate });
      // No rate stored for the day yet: the month waits for the next run, which has one.
      if (!reserve || !(reserve.amountMinor > 0)) continue;
      await database.transaction(async (tx) => {
        // Read again inside: another run (or a sync) may have written the month a moment ago.
        const [again] = await tx
          .select({ month: goalDueMonths.month })
          .from(goalDueMonths)
          .where(and(eq(goalDueMonths.goalId, row.due.goalId), eq(goalDueMonths.month, month), eq(goalDueMonths.workspaceId, ws.workspaceId)));
        if (again) return;
        await adjustSetAsideTx(tx, ws, row.due.goalId, keptIn, reserve.amountMinor);
        await contributionTx(tx, ws, row.due.goalId, keptIn, reserve.amountMinor, dueOn, `monthly-reserve:${month}`);
        await tx.insert(goalDueMonths).values({
          goalId: row.due.goalId,
          workspaceId: ws.workspaceId,
          month,
          state: 'done',
          mode: 'set_aside',
          amountMinor: reserve.amountMinor,
          occurredOn: dueOn,
          accountId: keptIn,
          toAccountId: null,
          transactionId: null,
          createdAt: new Date().toISOString(),
          goalAmountMinor: row.monthlyMinor,
          rateFrom: reserve.rateFrom,
        });
        run.reserved += 1;
      });
    }
  }
  return run;
}

/** The Monthly as the goal page reads it: how much, where it waits and on which day. Null with no Kept in. */
export interface GoalKeptIn {
  goalId: string;
  accountId: string;
  day: number;
  monthlyMinor: number;
}

/** Every goal's Kept in, for the buy forms' Goal row and the goal page. */
export async function listGoalKeptIn(database: Database, ws: WorkspaceContext): Promise<GoalKeptIn[]> {
  if (!(await keptInExists(database.db))) return [];
  const rows = await database.db
    .select({ goalId: goalDues.goalId, accountId: goalDues.keptInAccountId, day: goalDues.day, active: goalDues.active, monthlyMinor: goals.standingMonthlyMinor, status: goals.status })
    .from(goalDues)
    .innerJoin(goals, and(eq(goals.id, goalDues.goalId), eq(goals.workspaceId, goalDues.workspaceId)))
    .where(eq(goalDues.workspaceId, ws.workspaceId));
  return rows
    .filter((row) => row.active === 1 && row.accountId && row.status === 'active')
    .map((row) => ({ goalId: row.goalId, accountId: row.accountId!, day: row.day, monthlyMinor: row.monthlyMinor }));
}

export interface SaveGoalMonthlyInput {
  goalId: string;
  /** Each month, in the goal's currency. */
  amountMinor: number;
  /** Kept in: the account the money waits in, or null for None (the figure is a plan figure only). */
  keptInAccountId: string | null;
  /** On the: 1–28, or 31 for Last day. */
  day: number;
}

/**
 * The Monthly sheet's save, as one: Each month, Kept in and On the land together or not at all, and the months already
 * due are reserved at once (from the month it was set up). None keeps the months already reserved and stops the rest.
 * Kept in set for the first time, or again after None, starts in `today`'s month; a change of account or day while set
 * keeps the start — a month already reserved stays where it was.
 */
export async function saveGoalMonthly(database: Database, ws: WorkspaceContext, input: SaveGoalMonthlyInput, today: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new GoalDueError('A date is YYYY-MM-DD');
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0) throw new GoalDueError('Enter an amount each month');
  if (input.keptInAccountId && !(input.amountMinor > 0)) throw new GoalDueError('Enter an amount each month to reserve it');
  if (!Number.isInteger(input.day) || input.day < 1 || input.day > LAST_DAY) throw new GoalDueError('Choose a day of the month');
  await database.transaction(async (tx) => {
    await assertGoalTx(tx, ws, input.goalId);
    await setStandingMonthlyTx(tx, ws, input.goalId, input.amountMinor);
    const [existing] = await tx
      .select()
      .from(goalDues)
      .where(and(eq(goalDues.goalId, input.goalId), eq(goalDues.workspaceId, ws.workspaceId)));
    const now = new Date().toISOString();
    if (!input.keptInAccountId) {
      // None: nothing more is reserved. The months already reserved stay, and so do the old settings.
      if (existing && (existing.active === 1 || existing.keptInAccountId !== null || existing.day !== input.day)) {
        await tx.update(goalDues).set({ active: 0, keptInAccountId: null, day: input.day, updatedAt: now }).where(eq(goalDues.goalId, input.goalId));
      }
      return;
    }
    await assertSetAsideAccountTx(tx, ws, input.keptInAccountId);
    const running = existing?.active === 1 && existing.keptInAccountId !== null;
    if (existing) {
      await tx
        .update(goalDues)
        .set({ active: 1, day: input.day, keptInAccountId: input.keptInAccountId, startedMonth: running ? existing.startedMonth : monthOf(today), updatedAt: now })
        .where(eq(goalDues.goalId, input.goalId));
    } else {
      await tx.insert(goalDues).values({
        goalId: input.goalId,
        workspaceId: ws.workspaceId,
        day: input.day,
        mode: 'set_aside',
        accountId: input.keptInAccountId,
        toAccountId: null,
        startedMonth: monthOf(today),
        active: 1,
        updatedAt: now,
        keptInAccountId: input.keptInAccountId,
      });
    }
  });
  await reserveGoalMonths(database, ws, today, input.goalId);
}

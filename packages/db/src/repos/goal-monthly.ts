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
import { goalPlansFor } from './goal-funding';
import { contextOf, listWorkspaces } from './workspaces';
import { GOAL_KEPT_IN_MIN_APP_VERSION, meetsVersion } from '../sync/events/version';
import { setStandingMonthlyTx } from './goals';
import { adjustSetAsideTx, lowerSetAsideTx } from './set-aside-tx';

/*
 * A goal's Monthly, kept in one account and reserved by itself (owner, 28 Nov 2026, mockup goals batch §14; 0142).
 *
 * On the Monthly's day of every month from the month it was set up, the goal reserves Each month in the Kept in
 * account: its earmark there grows, as the goal's own Reserve does, and nothing is posted. Nothing waits for a tap.
 *
 * One row per goal-month (goal_due_months, keyed goal_id + month) says the month is reserved, so the upkeep finds it
 * there the next time and leaves it. The owner's linked devices each run the upkeep; each makes the same row and the same
 * contribution id (`stableId`), and a month whose contribution is already here is left alone.
 *
 * Linked devices (code review of 22cb56de): the earmark is one absolute figure per goal and account, merged column by
 * column, later clock wins (self/channel.ts rule 1) — so two devices that each move it while apart can end on either
 * figure. The app therefore runs this upkeep, with devices linked, only right after a pull (apps/web lib/goal-upkeep.ts),
 * when this device holds what the others did; and not at all while one of them is on a build before
 * GOAL_KEPT_IN_MIN_APP_VERSION. What is left: a reserve here and a buy or Reserve on another device in the minutes
 * between two pulls still meet as two figures for one earmark (the same as two hand-made Reserves today). Deriving the
 * earmark from its contributions would remove that, but buys, uses, moves and tagged transfers change it without one.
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

/**
 * The transfers into `accountId` from money in `goalCurrency` posted in `month`: through the exchange account. Read by
 * the day range of the month (the index on occurred_on), not by cutting every date.
 */
async function monthTransfersTx(tx: Db, ws: WorkspaceContext, accountId: string, accountCurrency: string, goalCurrency: string, month: string): Promise<MonthTransfer[]> {
  const rows = await tx.values<[number, number]>(sql`
    SELECT
      (SELECT COALESCE(SUM(x.amount_minor), 0) FROM entries x JOIN accounts xa ON xa.id = x.account_id
        WHERE x.transaction_id = t.id AND xa.system_key = 'currency_exchange' AND x.currency = ${goalCurrency} AND x.amount_minor > 0),
      (SELECT COALESCE(SUM(r.amount_minor), 0) FROM entries r WHERE r.transaction_id = t.id AND r.account_id = ${accountId} AND r.currency = ${accountCurrency} AND r.amount_minor > 0)
    FROM transactions t
    WHERE t.workspace_id = ${ws.workspaceId} AND t.status = 'posted' AND t.occurred_on >= ${`${month}-01`} AND t.occurred_on <= ${`${month}-31`}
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

/** Whether a contribution the upkeep writes is here already: written by this device, or arrived from another. */
async function contributionHereTx(tx: Db, goalId: string, name: string): Promise<boolean> {
  const id = await stableId(goalId, name);
  const rows = await tx.values(sql`SELECT 1 FROM goal_contributions WHERE id = ${id} LIMIT 1`);
  return rows.length > 0;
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

/** Whether this install is linked to the owner's other devices (Link my devices): its upkeep then waits for a pull. */
export async function ownDevicesLinked(db: Db): Promise<boolean> {
  const tables = await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'self_group'`);
  if (tables.length === 0) return false;
  const rows = await db.values(sql`SELECT 1 FROM self_group WHERE id = 1 AND state = 'active'`);
  return rows.length > 0;
}

/**
 * The owner's other linked devices on a build before GOAL_KEPT_IN_MIN_APP_VERSION, by name. Empty with no devices
 * linked. A device that has never said its version counts as one of them.
 */
export async function keptInDevicesBehind(db: Db): Promise<string[]> {
  const tables = await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'self_group'`);
  if (tables.length === 0) return [];
  const [group] = await db.values<[string, string]>(sql`SELECT device_id, state FROM self_group WHERE id = 1`);
  if (!group || group[1] !== 'active') return [];
  const rows = await db.values<[string, string, string | null]>(sql`
    SELECT device_id, name, app_version FROM self_devices WHERE removed_at IS NULL ORDER BY name, device_id`);
  return rows.filter(([id, , version]) => id !== group[0] && !meetsVersion(version, GOAL_KEPT_IN_MIN_APP_VERSION)).map(([, name]) => name || 'another device');
}

/** Refused: another of the owner's devices is on a build that cannot read a Monthly kept in an account. */
export class KeptInDevicesBehindError extends GoalDueError {
  readonly code = 'KEPT_IN_DEVICES_BEHIND';
  constructor(readonly devices: string[]) {
    super(`Update cicis on ${devices.join(' and ')} first: an older version cannot reserve a goal's Monthly by itself.`);
    this.name = 'KeptInDevicesBehindError';
  }
}

/** What one upkeep did: months reserved, months moved from the day's rate to their transfer's, and who held it back. */
export interface ReserveRun {
  reserved: number;
  switched: number;
  /** The owner's devices on an older build: while any is, nothing is reserved by itself (GOAL_KEPT_IN_MIN_APP_VERSION). */
  behind: string[];
}

export interface ReserveScope {
  /** Only these goals (the Monthly sheet's save). */
  goalIds?: readonly string[];
  /** Only the goals kept in these accounts (a transfer into one was just saved). */
  accountIds?: readonly string[];
}

/**
 * What each goal still needs to its target, in its own money: the target less what is paid, held and reserved — a
 * reserve the account does not hold yet counts, it is the month's (owner, 28 Nov 2026). Null: no target to stop at.
 */
async function leftToTargets(database: Database, ws: WorkspaceContext, today: string): Promise<Map<string, number | null>> {
  const { plans } = await goalPlansFor(database, ws, today);
  const left = new Map<string, number | null>();
  for (const plan of plans) {
    if (!(plan.allTargetMinor > 0)) {
      left.set(plan.goalId, null);
      continue;
    }
    const missing = plan.links.filter((link) => link.owner === undefined).reduce((sum, link) => sum + Math.max(0, link.shortGoalMinor ?? 0), 0);
    left.set(plan.goalId, Math.max(0, plan.allTargetMinor - plan.paidMinor - plan.currentMinor - missing));
  }
  return left;
}

/**
 * Reserves every goal's due months that are not reserved yet, up to `today`, and moves a month of this month or the
 * last reserved at the day's rate to its transfer's rate once that transfer is recorded. Writes nothing when there is
 * nothing to do. The app runs it on open, on coming back and after a pull from the owner's other devices — with
 * devices linked, only after a pull, so it reserves on rows that already hold what the others did.
 *
 * Never past the target: a month reserves at most what the goal still needs (missed months caught up the same way),
 * and none once it has all of it. Nothing at all while another linked device is on an older build (`behind`).
 * A month whose contribution is here already (another device reserved it, its row on the way) is left alone.
 */
export async function reserveGoalMonths(database: Database, ws: WorkspaceContext, today: string, scope: ReserveScope = {}): Promise<ReserveRun> {
  const run: ReserveRun = { reserved: 0, switched: 0, behind: [] };
  if (!(await keptInExists(database.db))) return run;
  const rows = (
    await database.db
      .select({ due: goalDues, monthlyMinor: goals.standingMonthlyMinor, status: goals.status, currency: goals.currency })
      .from(goalDues)
      .innerJoin(goals, and(eq(goals.id, goalDues.goalId), eq(goals.workspaceId, goalDues.workspaceId)))
      .where(and(eq(goalDues.workspaceId, ws.workspaceId), eq(goalDues.active, 1)))
  ).filter(
    (row) =>
      !!row.due.keptInAccountId &&
      row.status === 'active' &&
      row.monthlyMinor > 0 &&
      (!scope.goalIds || scope.goalIds.includes(row.due.goalId)) &&
      (!scope.accountIds || scope.accountIds.includes(row.due.keptInAccountId)),
  );
  if (rows.length === 0) return run;
  run.behind = await keptInDevicesBehind(database.db);
  if (run.behind.length > 0) return run;
  const current = monthOf(today);
  const lastMonth = addMonths(current, -1);
  let left: Map<string, number | null> | null = null;
  for (const row of rows) {
    const goalId = row.due.goalId;
    const keptIn = row.due.keptInAccountId!;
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
      .where(and(eq(goalDueMonths.goalId, goalId), eq(goalDueMonths.workspaceId, ws.workspaceId)));
    const byMonth = new Map(records.map((record) => [record.month, record]));
    for (let month = row.due.startedMonth; month <= current; month = addMonths(month, 1)) {
      const dueOn = dueDayOn(month, row.due.day);
      if (dueOn > today) continue;
      const record = byMonth.get(month);
      if (record) {
        // A month already done or skipped — by this upkeep, another device's, or a tap before 0142 — stays as it is,
        // unless it was reserved at the day's rate this month or last, and its transfer is recorded now.
        if (!(record.rateFrom === 'day' && record.state === 'done' && record.accountId && month >= lastMonth)) continue;
        if (goalCurrency === accountCurrency) continue;
        const transfers = await monthTransfersTx(database.db, ws, record.accountId, accountCurrency, goalCurrency, month);
        if (transfers.length === 0) continue;
        const next = monthReserve({ goalCurrency, accountCurrency, monthlyMinor: record.goalAmountMinor ?? row.monthlyMinor, transfers, dayRate: null });
        if (!next) continue;
        let switched = false;
        await database.transaction(async (tx) => {
          // Read again inside: a run a moment ago, here or on another device, may have switched it already.
          const [again] = await tx
            .select({ amountMinor: goalDueMonths.amountMinor, rateFrom: goalDueMonths.rateFrom })
            .from(goalDueMonths)
            .where(and(eq(goalDueMonths.goalId, goalId), eq(goalDueMonths.month, month), eq(goalDueMonths.workspaceId, ws.workspaceId)));
          if (!again || again.rateFrom !== 'day') return;
          if (await contributionHereTx(tx, goalId, `monthly-reserve:${month}:transfer-rate`)) return;
          const was = again.amountMinor ?? 0;
          const delta = next.amountMinor - was;
          let moved = delta;
          if (delta > 0) await adjustSetAsideTx(tx, ws, goalId, record.accountId!, delta);
          else if (delta < 0) moved = -(await lowerSetAsideTx(tx, ws, goalId, record.accountId!, -delta));
          await contributionTx(tx, ws, goalId, record.accountId!, moved, dueOn, `monthly-reserve:${month}:transfer-rate`);
          await tx
            .update(goalDueMonths)
            .set({ amountMinor: was + moved, rateFrom: 'transfer' })
            .where(and(eq(goalDueMonths.goalId, goalId), eq(goalDueMonths.month, month), eq(goalDueMonths.workspaceId, ws.workspaceId)));
          switched = true;
        });
        if (switched) run.switched += 1;
        continue;
      }
      if (await contributionHereTx(database.db, goalId, `monthly-reserve:${month}`)) continue;
      // Never past the target: what the goal still needs, worked out once a run and lowered by each month reserved.
      left ??= await leftToTargets(database, ws, today);
      const need = left.has(goalId) ? left.get(goalId)! : null;
      const figure = need === null ? row.monthlyMinor : Math.min(row.monthlyMinor, need);
      if (!(figure > 0)) break;
      const transfers = goalCurrency === accountCurrency ? [] : await monthTransfersTx(database.db, ws, keptIn, accountCurrency, goalCurrency, month);
      // The day's rate, as stored for the month's day — or, a day with none stored before it (an account added since),
      // the latest one stored by today.
      const dayRate =
        goalCurrency === accountCurrency || transfers.length > 0
          ? null
          : ((await storedRateTx(database, ws, goalCurrency, accountCurrency, dueOn)) ?? (await storedRateTx(database, ws, goalCurrency, accountCurrency, today)));
      const reserve = monthReserve({ goalCurrency, accountCurrency, monthlyMinor: figure, transfers, dayRate });
      // No rate stored for the day yet: the month waits for the next run, which has one.
      if (!reserve || !(reserve.amountMinor > 0)) continue;
      let wrote = false;
      await database.transaction(async (tx) => {
        // Read again inside: another run (or a sync) may have written the month a moment ago.
        const [again] = await tx
          .select({ month: goalDueMonths.month })
          .from(goalDueMonths)
          .where(and(eq(goalDueMonths.goalId, goalId), eq(goalDueMonths.month, month), eq(goalDueMonths.workspaceId, ws.workspaceId)));
        if (again || (await contributionHereTx(tx, goalId, `monthly-reserve:${month}`))) return;
        await adjustSetAsideTx(tx, ws, goalId, keptIn, reserve.amountMinor);
        await contributionTx(tx, ws, goalId, keptIn, reserve.amountMinor, dueOn, `monthly-reserve:${month}`);
        await tx.insert(goalDueMonths).values({
          goalId,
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
          goalAmountMinor: figure,
          rateFrom: reserve.rateFrom,
        });
        wrote = true;
      });
      if (wrote) {
        run.reserved += 1;
        if (need !== null) left.set(goalId, need - figure);
      }
    }
  }
  return run;
}

/** Every workspace's goals, for the app's open, coming back and after a pull from the owner's other devices. */
export async function reserveGoalMonthsEverywhere(database: Database, today: string): Promise<ReserveRun> {
  const total: ReserveRun = { reserved: 0, switched: 0, behind: [] };
  for (const workspace of await listWorkspaces(database)) {
    const done = await reserveGoalMonths(database, contextOf(workspace), today);
    total.reserved += done.reserved;
    total.switched += done.switched;
    for (const name of done.behind) if (!total.behind.includes(name)) total.behind.push(name);
  }
  return total;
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
 * keeps the start — a month already reserved stays where it was. Refused with KEPT_IN_DEVICES_BEHIND while another of
 * the owner's linked devices is on a build before GOAL_KEPT_IN_MIN_APP_VERSION.
 */
export async function saveGoalMonthly(
  database: Database,
  ws: WorkspaceContext,
  input: SaveGoalMonthlyInput,
  today: string,
  options: { reserveNow?: boolean } = {},
): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new GoalDueError('A date is YYYY-MM-DD');
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0) throw new GoalDueError('Enter an amount each month');
  if (input.keptInAccountId && !(input.amountMinor > 0)) throw new GoalDueError('Enter an amount each month to reserve it');
  if (!Number.isInteger(input.day) || input.day < 1 || input.day > LAST_DAY) throw new GoalDueError('Choose a day of the month');
  // Kept in is set only while every linked device of the owner reads it (GOAL_KEPT_IN_MIN_APP_VERSION). None stays open.
  if (input.keptInAccountId) {
    const behind = await keptInDevicesBehind(database.db);
    if (behind.length > 0) throw new KeptInDevicesBehindError(behind);
  }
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
  // With devices linked the app reserves after its next pull instead (`reserveNow: false`), on rows that hold theirs.
  if (options.reserveNow !== false) await reserveGoalMonths(database, ws, today, { goalIds: [input.goalId] });
}

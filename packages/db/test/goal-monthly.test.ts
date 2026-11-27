import { exchangeLines, transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AccountRow,
  createAccount,
  createDatabase,
  type Database,
  goalDueOf,
  goalPlansFor,
  listEarmarks,
  listGoalKeptIn,
  monthReserve,
  postTransaction,
  recordTrade,
  reserveGoalMonths,
  saveAssetProfile,
  saveGoal,
  saveGoalDue,
  saveGoalMonthly,
  setAsideGoalMonth,
  setStandingMonthly,
  systemAccountId,
  upsertRate,
  type WorkspaceContext,
} from '../src/index';
import { createNodeExecutor } from '../src/node';
import { dumpForSelf } from '../src/self/dump';
import { setupDb } from './helpers';

vi.setConfig({ testTimeout: 60_000 });

/*
 * A goal's Monthly kept in one account, reserved by itself (owner, 28 Nov 2026; 0142). Invented banks and figures:
 * Bank Uji IDR (where the money comes from), Bank Kirana IDR (on the way), Bank Kirana USD (Kept in), a USD bond.
 */

let database: Database;
let ws: WorkspaceContext;
let source: AccountRow;
let onTheWay: AccountRow;
let usd: AccountRow;
let hajjId: string;

const MONTHLY = 2_300_000;

beforeEach(async () => {
  ({ database, ws } = await setupDb());
  source = await createAccount(database, ws, { name: 'Bank Uji IDR', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 40_000_000, openedOn: '2026-01-01' });
  onTheWay = await createAccount(database, ws, { name: 'Bank Kirana IDR', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  usd = await createAccount(database, ws, { name: 'Bank Kirana USD', kind: 'asset', subtype: 'savings', currency: 'USD' });
  hajjId = await saveGoal(database, ws, {
    name: 'Hajj fund',
    kind: 'hajj',
    growthBps: 400,
    returnBps: 500,
    stages: [{ name: 'Hajj', targetMinor: 84_000_000, targetMonths: null, dueOn: '2029-08-31' }],
  });
  await upsertRate(database, { fromCurrency: 'USD', toCurrency: 'IDR', onDate: '2026-11-01', rate: 16_100, source: 'manual', sourceDate: '2026-11-01' });
});

const reservedIn = async (accountId: string, goalId = hajjId) =>
  (await listEarmarks(database, ws)).find((row) => row.goalId === goalId && row.accountId === accountId)?.amountMinor ?? 0;
const monthRows = () =>
  database.db.values<[string, string, number, number | null, string | null]>(
    sql`SELECT month, state, amount_minor, goal_amount_minor, rate_from FROM goal_due_months WHERE goal_id = ${hajjId} ORDER BY month`,
  );
const contributions = () => database.db.values<[string, number, string]>(sql`SELECT id, delta_minor, occurred_on FROM goal_contributions WHERE goal_id = ${hajjId} ORDER BY occurred_on, id`);

async function convert(occurredOn: string, idr: number, cents: number): Promise<void> {
  await postTransaction(database, ws, {
    occurredOn,
    description: 'Convert to USD',
    lines: exchangeLines({
      fromAccountId: onTheWay.id,
      fromAmountMinor: idr,
      fromCurrency: 'IDR',
      toAccountId: usd.id,
      toAmountMinor: cents,
      toCurrency: 'USD',
      exchangeAccountId: await systemAccountId(database.db, ws, 'currency_exchange'),
    }),
    ratesToBase: { USD: idr / (cents / 100) },
  });
}

async function moveIdr(occurredOn: string, fromId: string, toId: string, amountMinor: number): Promise<void> {
  await postTransaction(database, ws, { occurredOn, description: 'Transfer', lines: transferLines({ fromAccountId: fromId, toAccountId: toId, amountMinor, currency: 'IDR' }) });
}

describe('what a month reserves, worked out', () => {
  it('the figure itself in an account of the goal’s currency', () => {
    expect(monthReserve({ goalCurrency: 'IDR', accountCurrency: 'IDR', monthlyMinor: MONTHLY, transfers: [], dayRate: null })).toEqual({ amountMinor: MONTHLY, rateFrom: 'same' });
  });

  it('what the month’s transfer received, when the whole figure was sent', () => {
    expect(monthReserve({ goalCurrency: 'IDR', accountCurrency: 'USD', monthlyMinor: MONTHLY, transfers: [{ sentMinor: MONTHLY, receivedMinor: 14_375 }], dayRate: 1 / 16_100 })).toEqual({ amountMinor: 14_375, rateFrom: 'transfer' });
  });

  it('the figure at the transfers’ own rate when they sent another amount', () => {
    // 2.300.000 at 1.000.000 → US$62,50: US$143,75.
    expect(monthReserve({ goalCurrency: 'IDR', accountCurrency: 'USD', monthlyMinor: MONTHLY, transfers: [{ sentMinor: 1_000_000, receivedMinor: 6_250 }], dayRate: 1 / 16_100 })).toEqual({ amountMinor: 14_375, rateFrom: 'transfer' });
  });

  it('the day’s rate with no transfer, and nothing without a rate', () => {
    expect(monthReserve({ goalCurrency: 'IDR', accountCurrency: 'USD', monthlyMinor: MONTHLY, transfers: [], dayRate: 1 / 16_100 })).toEqual({ amountMinor: 14_286, rateFrom: 'day' });
    expect(monthReserve({ goalCurrency: 'IDR', accountCurrency: 'USD', monthlyMinor: MONTHLY, transfers: [], dayRate: null })).toBeNull();
  });
});

describe('reserved by itself', () => {
  it('reserves Each month in the Kept in account on its day, from the month it was set up, once', async () => {
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: onTheWay.id, day: 25 }, '2026-11-20');
    // The 25th has not come yet: nothing.
    expect(await reservedIn(onTheWay.id)).toBe(0);
    await reserveGoalMonths(database, ws, '2026-11-25');
    expect(await reservedIn(onTheWay.id)).toBe(MONTHLY);
    // Again the same day, and later the same month: nothing more.
    await reserveGoalMonths(database, ws, '2026-11-25');
    await reserveGoalMonths(database, ws, '2026-11-30');
    expect(await reservedIn(onTheWay.id)).toBe(MONTHLY);
    // December, missed on its day and caught up later: one more month, dated its own day.
    await reserveGoalMonths(database, ws, '2027-01-03');
    expect(await reservedIn(onTheWay.id)).toBe(2 * MONTHLY);
    expect((await monthRows()).map(([month, state, amount, goalAmount, from]) => [month, state, amount, goalAmount, from])).toEqual([
      ['2026-11', 'done', MONTHLY, MONTHLY, 'same'],
      ['2026-12', 'done', MONTHLY, MONTHLY, 'same'],
    ]);
    expect((await contributions()).map(([, delta, on]) => [delta, on])).toEqual([
      [MONTHLY, '2026-11-25'],
      [MONTHLY, '2026-12-25'],
    ]);
  });

  it('extra money in the account stays free: only the figure is reserved', async () => {
    await moveIdr('2026-11-21', source.id, onTheWay.id, 5_000_000);
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: onTheWay.id, day: 1 }, '2026-11-21');
    expect(await reservedIn(onTheWay.id)).toBe(MONTHLY);
  });

  it('None reserves nothing more; the months reserved stay', async () => {
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: onTheWay.id, day: 1 }, '2026-11-21');
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: null, day: 1 }, '2026-11-22');
    await reserveGoalMonths(database, ws, '2027-02-01');
    expect(await reservedIn(onTheWay.id)).toBe(MONTHLY);
    expect(await goalDueOf(database, ws, hajjId)).toMatchObject({ active: false, keptInAccountId: null });
    expect(await listGoalKeptIn(database, ws)).toEqual([]);
  });

  it('a month the account lacks money for still counts; the missing part is red until money arrives', async () => {
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: onTheWay.id, day: 25 }, '2026-11-26');
    const before = (await goalPlansFor(database, ws, '2026-11-26')).plans.find((plan) => plan.goalId === hajjId)!;
    const link = before.links.find((row) => row.accountId === onTheWay.id)!;
    expect(link).toMatchObject({ promisedMinor: MONTHLY, shortMinor: MONTHLY, shortGoalMinor: MONTHLY, valueMinor: 0 });
    await moveIdr('2026-11-27', source.id, onTheWay.id, MONTHLY);
    const after = (await goalPlansFor(database, ws, '2026-11-27')).plans.find((plan) => plan.goalId === hajjId)!;
    expect(after.links.find((row) => row.accountId === onTheWay.id)).toMatchObject({ shortMinor: 0, valueMinor: MONTHLY });
  });
});

describe('two devices, one month', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-25T03:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  async function copyOf(of: Database): Promise<Database> {
    const executor = createNodeExecutor();
    await executor.importBytes(await of.exportBytes());
    return createDatabase(executor);
  }

  it('both reserve the same rows under the same ids, so the month counts once when they meet', async () => {
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: onTheWay.id, day: 25 }, '2026-11-20');
    const mac = await copyOf(database);
    await reserveGoalMonths(database, ws, '2026-11-25');
    await reserveGoalMonths(mac, ws, '2026-11-25');
    const [a, b] = [await dumpForSelf(database), await dumpForSelf(mac)];
    const differing = Object.keys(a).filter((table) => JSON.stringify(a[table]) !== JSON.stringify(b[table]));
    expect(differing).toEqual([]);
    expect(a.goal_contributions?.length).toBe(1);
  });

  it('a device that already holds the other’s month reserves nothing more', async () => {
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: onTheWay.id, day: 25 }, '2026-11-20');
    await reserveGoalMonths(database, ws, '2026-11-25');
    // The other device, a copy taken after the first one's change-set reached it.
    const mac = await copyOf(database);
    expect(await reserveGoalMonths(mac, ws, '2026-11-26')).toEqual({ reserved: 0, switched: 0 });
  });
});

describe('a Kept in account in another currency', () => {
  it('reserves what the month’s recorded transfer received', async () => {
    await moveIdr('2026-11-20', source.id, onTheWay.id, MONTHLY);
    await convert('2026-11-21', MONTHLY, 14_375);
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: usd.id, day: 25 }, '2026-11-22');
    await reserveGoalMonths(database, ws, '2026-11-25');
    expect(await reservedIn(usd.id)).toBe(14_375);
    expect((await monthRows())[0]).toEqual(['2026-11', 'done', 14_375, MONTHLY, 'transfer']);
  });

  it('reserves at the day’s rate with no transfer yet — red — and moves to the transfer’s rate once it is recorded', async () => {
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: usd.id, day: 25 }, '2026-11-22');
    await reserveGoalMonths(database, ws, '2026-11-25');
    // 2.300.000 ÷ 16.100 = US$142,86.
    expect(await reservedIn(usd.id)).toBe(14_286);
    expect((await monthRows())[0]).toEqual(['2026-11', 'done', 14_286, MONTHLY, 'day']);
    const red = (await goalPlansFor(database, ws, '2026-11-25')).plans.find((plan) => plan.goalId === hajjId)!.links.find((row) => row.accountId === usd.id)!;
    expect(red).toMatchObject({ shortMinor: 14_286, valueMinor: 0 });

    await moveIdr('2026-11-26', source.id, onTheWay.id, MONTHLY);
    await convert('2026-11-27', MONTHLY, 14_375);
    expect(await reserveGoalMonths(database, ws, '2026-11-27')).toEqual({ reserved: 0, switched: 1 });
    expect(await reservedIn(usd.id)).toBe(14_375);
    expect((await monthRows())[0]).toEqual(['2026-11', 'done', 14_375, MONTHLY, 'transfer']);
    // Fixed from now on: a second conversion that month changes nothing.
    await convert('2026-11-28', 1_000_000, 6_000);
    expect(await reserveGoalMonths(database, ws, '2026-11-28')).toEqual({ reserved: 0, switched: 0 });
    expect(await reservedIn(usd.id)).toBe(14_375);
    const green = (await goalPlansFor(database, ws, '2026-11-28')).plans.find((plan) => plan.goalId === hajjId)!.links.find((row) => row.accountId === usd.id)!;
    expect(green).toMatchObject({ shortMinor: 0, valueMinor: 14_375 });
  });

  it('waits, reserving nothing, while no rate is stored for the day and no transfer is recorded', async () => {
    const eur = await createAccount(database, ws, { name: 'Bank Kirana EUR', kind: 'asset', subtype: 'savings', currency: 'EUR' });
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: eur.id, day: 25 }, '2026-11-26');
    expect(await reservedIn(eur.id)).toBe(0);
    await upsertRate(database, { fromCurrency: 'EUR', toCurrency: 'IDR', onDate: '2026-11-25', rate: 18_400, source: 'manual', sourceDate: '2026-11-25' });
    await reserveGoalMonths(database, ws, '2026-11-26');
    expect(await reservedIn(eur.id)).toBe(12_500);
  });

  it('a day with no rate stored before it takes the latest one stored by the day it is reserved', async () => {
    const sgd = await createAccount(database, ws, { name: 'Bank Kirana SGD', kind: 'asset', subtype: 'savings', currency: 'SGD' });
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: sgd.id, day: 1 }, '2026-11-26');
    expect(await reservedIn(sgd.id)).toBe(0);
    await upsertRate(database, { fromCurrency: 'SGD', toCurrency: 'IDR', onDate: '2026-11-27', rate: 12_500, source: 'manual', sourceDate: '2026-11-27' });
    await reserveGoalMonths(database, ws, '2026-11-28');
    expect(await reservedIn(sgd.id)).toBe(18_400);
  });
});

describe('buying from the Kept in account', () => {
  it('turns the reserve into the tagged holding: the goal neither jumps nor drops', async () => {
    await moveIdr('2026-11-20', source.id, onTheWay.id, MONTHLY);
    await convert('2026-11-21', MONTHLY, 14_375);
    await saveGoalMonthly(database, ws, { goalId: hajjId, amountMinor: MONTHLY, keptInAccountId: usd.id, day: 25 }, '2026-11-22');
    await reserveGoalMonths(database, ws, '2026-11-25');
    const bond = await createAccount(database, ws, { name: 'USD government bond', kind: 'asset', subtype: 'investment', currency: 'USD' });
    await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
    const before = (await goalPlansFor(database, ws, '2026-11-26')).plans.find((plan) => plan.goalId === hajjId)!.currentMinor;
    await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-11-26', unitsMicro: 14_000, grossMinor: 14_000, feeMinor: 0, taxMinor: 0, cashAccountId: usd.id, goalId: hajjId, ratesToBase: { USD: 16_100 } });
    expect(await reservedIn(usd.id)).toBe(375);
    const after = (await goalPlansFor(database, ws, '2026-11-26')).plans.find((plan) => plan.goalId === hajjId)!;
    expect(after.links.map((link) => link.kind).sort()).toEqual(['earmark', 'tagged']);
    expect(Math.abs(after.currentMinor - before)).toBeLessThan(10_000);
  });
});

describe('Monthly settings from before (0142)', () => {
  it('Reserve mode keeps its In account, Transfer mode its To account, switched off has None', async () => {
    const umrahId = await saveGoal(database, ws, { name: 'Umrah', kind: 'umrah', growthBps: 400, returnBps: 500, stages: [{ name: 'Package', targetMinor: 40_000_000, targetMonths: null, dueOn: '2028-03-31' }] });
    const homeId = await saveGoal(database, ws, { name: 'Home', kind: 'home', growthBps: 400, returnBps: 500, stages: [{ name: 'Deposit', targetMinor: 90_000_000, targetMonths: null, dueOn: '2030-03-31' }] });
    for (const id of [hajjId, umrahId, homeId]) await setStandingMonthly(database, ws, id, 1_000_000);
    await saveGoalDue(database, ws, { goalId: hajjId, on: true, day: 5, mode: 'set_aside', accountId: source.id, toAccountId: null }, '2026-11-02');
    await saveGoalDue(database, ws, { goalId: umrahId, on: true, day: 5, mode: 'transfer', accountId: source.id, toAccountId: onTheWay.id }, '2026-11-02');
    await saveGoalDue(database, ws, { goalId: homeId, on: true, day: 5, mode: 'set_aside', accountId: source.id, toAccountId: null }, '2026-10-02');
    await saveGoalDue(database, ws, { goalId: homeId, on: false, day: 5, mode: 'set_aside', accountId: source.id, toAccountId: null }, '2026-11-02');
    await database.db.run(sql`UPDATE goal_dues SET kept_in_account_id = NULL`);
    // The migration's own statement, run again over the rows as an older build left them.
    const migration = (await import('../migrations/0142_goal_monthly_kept_in.sql?raw')).default as string;
    const update = migration.split('\n').find((line) => line.startsWith('UPDATE goal_dues'))!;
    await database.db.run(sql.raw(update));
    expect((await goalDueOf(database, ws, hajjId))?.keptInAccountId).toBe(source.id);
    expect((await goalDueOf(database, ws, umrahId))?.keptInAccountId).toBe(onTheWay.id);
    expect((await goalDueOf(database, ws, homeId))?.keptInAccountId).toBeNull();
    // Nothing was deleted: the old columns are as they were.
    expect(await goalDueOf(database, ws, umrahId)).toMatchObject({ mode: 'transfer', accountId: source.id, toAccountId: onTheWay.id });
  });

  it('a month tapped before stays as it was; a month left open is reserved as of its day', async () => {
    await setStandingMonthly(database, ws, hajjId, 1_000_000);
    await saveGoalDue(database, ws, { goalId: hajjId, on: true, day: 5, mode: 'set_aside', accountId: source.id, toAccountId: null }, '2026-10-02');
    await setAsideGoalMonth(database, ws, { goalId: hajjId, month: '2026-10', amountMinor: 1_200_000, accountId: source.id, occurredOn: '2026-10-05' });
    await database.db.run(sql`UPDATE goal_dues SET kept_in_account_id = account_id WHERE active = 1`);
    await reserveGoalMonths(database, ws, '2026-11-28');
    expect(await reservedIn(source.id)).toBe(2_200_000);
    expect((await monthRows()).map(([month, , amount, , from]) => [month, amount, from])).toEqual([
      ['2026-10', 1_200_000, null],
      ['2026-11', 1_000_000, 'same'],
    ]);
  });
});

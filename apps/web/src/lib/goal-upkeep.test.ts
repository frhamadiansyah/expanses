import { isoDate } from '@expanses/core';
import { createAccount, createDatabase, createWorkspace, type Database, listEarmarks, migrate, saveGoal, saveGoalMonthly, type WorkspaceContext } from '@expanses/db';
import { createNodeExecutor } from '@expanses/db/node';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { upkeepAfterSave, upkeepWaitsForPull } from './goal-upkeep';

/*
 * Code review of 22cb56de, items 2 and 4: with the owner's devices linked, a save never reserves on its own figures —
 * it asks for a pull, and the run follows it; with none linked, a save runs for the goals it touches only.
 * Invented names and figures.
 */

let database: Database;
let ws: WorkspaceContext;
let kirana: string;
let cempaka: string;
let hajj: string;
let umrah: string;
// The phone's own day, as the upkeep reads it (isoDate): UTC's is still last month just after midnight on the 1st in
// Jakarta, which set the Monthly up a month early and owed two months.
const TODAY = isoDate();

beforeEach(async () => {
  database = createDatabase(createNodeExecutor());
  await migrate(database);
  ws = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  kirana = (await createAccount(database, ws, { name: 'Bank Kirana', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
  cempaka = (await createAccount(database, ws, { name: 'Bank Cempaka', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
  const goal = (name: string) => saveGoal(database, ws, { name, kind: 'other', growthBps: 0, returnBps: 0, stages: [{ name, targetMinor: 90_000_000, targetMonths: null, dueOn: '2030-01-31' }] });
  hajj = await goal('Hajj');
  umrah = await goal('Umrah');
  // Set up, nothing reserved yet: the first of the month has come.
  await saveGoalMonthly(database, ws, { goalId: hajj, amountMinor: 1_000_000, keptInAccountId: kirana, day: 1 }, TODAY, { reserveNow: false });
  await saveGoalMonthly(database, ws, { goalId: umrah, amountMinor: 500_000, keptInAccountId: cempaka, day: 1 }, TODAY, { reserveNow: false });
});

const reserved = async (goalId: string) => (await listEarmarks(database, ws)).filter((row) => row.goalId === goalId).reduce((sum, row) => sum + row.amountMinor, 0);

describe('after a save', () => {
  it('with no devices linked, reserves the goals kept in the account the transfer went into, and only those', async () => {
    expect(await upkeepWaitsForPull(database)).toBe(false);
    expect(await upkeepAfterSave({ database, ws }, { accountIds: [kirana] })).toBe(true);
    expect(await reserved(hajj)).toBe(1_000_000);
    expect(await reserved(umrah)).toBe(0);
  });

  it('with devices linked, reserves nothing itself and asks for a pull instead', async () => {
    await database.db.run(sql`INSERT INTO self_group (id, device_id, relay_book_id, epoch, cursor, state, joined_at) VALUES (1, 'phone-1', 'book-1', 1, 0, 'active', '2026-11-01T00:00:00.000Z')`);
    const syncNow = vi.fn(async () => undefined);
    expect(await upkeepWaitsForPull(database)).toBe(true);
    expect(await upkeepAfterSave({ database, ws, syncNow }, { accountIds: [kirana] })).toBe(false);
    expect(syncNow).toHaveBeenCalledOnce();
    expect(await reserved(hajj)).toBe(0);
  });
});

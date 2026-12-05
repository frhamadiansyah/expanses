import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount, createDatabase, inBook, listBudgetFundMoves, listBudgets, migrate, moveBudgetFundsOnOpen, saveBudgetAmounts, sinkingFundViews } from '../../src/index';
import { createNodeExecutor } from '../../src/node';
import { SyncEngine } from '../../src/sync/engine';
import { generateDevice, requestSignerOf } from '../../src/sync/keys';
import { SelfEngine } from '../../src/self/engine';
import { completeLinkedCopy } from '../../src/self/join';
import { markStandbyDone, offerStandby, standbyOffers, standbyWanted } from '../../src/self/standby';
import { phonesBehindOf } from '../../src/sync/weekly-bills';
import { billFundsWaitTx } from '../../src/sync/capture';
import { devicesBelowTx } from '../../src/repos/shared-event-transfers';
import type { SelfTransport } from '../../src/self/transport';
import { categoryOf, Household, skipsOf } from '../sync/household';

vi.setConfig({ testTimeout: 180_000 });

/*
 * A linked Mac standing by in a shared workspace never syncs that workspace (Link my devices, Drop 5): its device row
 * there keeps the version it had the day it stood by. The owner's phone (the seat) knows the Mac's real version from
 * her own channel (`self_devices`). Before this fix every version gate of the workspace read the row as it stood — so a
 * Mac that stood by on an old build held the move of the workspace's budget funds to their bills forever, silently,
 * though the Mac, her phone and her partner's phone were all on the new build (owner, 5 Dec 2026: Motor vehicle tax
 * never moved on 0.5.22). Invented: Dewi and Budi, Motor vehicle tax 3.120.000 due May, kept in Dewi Tabungan.
 */

const DAY = '2026-12-05';
const NOW = '0.5.22';
const OLD = '0.5.16';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${DAY}T09:00:00Z`));
});
afterEach(() => vi.useRealTimers());

async function standingByOnAnOldBuild() {
  const household = new Household();
  const dewi = await household.device('Dewi', undefined, 'IDR', NOW);
  const budi = await household.device('Budi', undefined, 'IDR', NOW);
  const bookId = await household.share(dewi);
  await household.join(budi, dewi);
  await household.settle([dewi, budi]);

  // She links her Mac while it is on an older build; it stands by in the shared workspace on that build.
  const phoneSelf = new SelfEngine(dewi.database, dewi.transport as SelfTransport, dewi.keys, { name: 'iPhone', kind: 'phone', appVersion: NOW });
  const macDatabase = createDatabase(createNodeExecutor());
  await migrate(macDatabase);
  const macKeys = await generateDevice();
  const macTransport = household.relay.as(requestSignerOf(macKeys));
  let macSelf = new SelfEngine(macDatabase, macTransport, macKeys, { name: 'Mac', kind: 'mac', appVersion: OLD });
  const { sessionId, code } = await phoneSelf.startLinking();
  await macSelf.joinWithCode(code);
  await phoneSelf.checkLinking(sessionId);
  await macSelf.checkJoining(sessionId);
  await phoneSelf.checkLinking(sessionId);
  await phoneSelf.allowLinking(sessionId);
  const plan = await macSelf.acceptLink(sessionId);
  await macDatabase.importBytes(await macSelf.downloadPlanCopy(plan));
  macSelf = await completeLinkedCopy(macDatabase, plan, macTransport, macKeys, { name: 'Mac', kind: 'mac', appVersion: OLD });
  await macSelf.sync();
  await phoneSelf.sync();
  const [wanted] = await standbyWanted(dewi.database, dewi.deviceId);
  const invite = await dewi.engine.linkDevice(bookId, { inviterName: 'Dewi' });
  await offerStandby(dewi.database, wanted!.relayBookId, macKeys.deviceId, invite.code, Date.now());
  await phoneSelf.sync();
  await macSelf.sync();
  const macSync = new SyncEngine(macDatabase, macTransport, macKeys, undefined, { appVersion: OLD });
  for (const offer of await standbyOffers(macDatabase, macKeys.deviceId)) {
    await macSync.claimStandby(offer.code, { deviceName: 'Mac' });
    await markStandbyDone(macDatabase, offer.relayBookId);
  }
  await dewi.engine.syncOnce(bookId);
  await budi.engine.syncOnce(bookId);

  // The Mac updates to the new build and opens: it says so in her own channel — never in the shared workspace's log.
  vi.setSystemTime(new Date(`${DAY}T10:00:00Z`));
  macSelf = new SelfEngine(macDatabase, macTransport, macKeys, { name: 'Mac', kind: 'mac', appVersion: NOW });
  await macSelf.sync();
  await phoneSelf.sync();
  await household.settle([dewi, budi]);
  return { household, dewi, budi, bookId, macKeys };
}

describe('a linked Mac standing by in a shared workspace, updated since', () => {
  it('reads at the version it says in her own channel, not the one its row in the workspace kept', async () => {
    const { dewi, budi, bookId, macKeys } = await standingByOnAnOldBuild();
    // The two readings of the Mac on her phone: her channel's is current, the workspace's row is the day it stood by.
    expect(await dewi.database.db.values(sql`SELECT app_version FROM self_devices WHERE device_id = ${macKeys.deviceId}`)).toEqual([[NOW]]);
    expect(await dewi.database.db.values(sql`SELECT app_version FROM book_devices WHERE book_id = ${bookId} AND device_id = ${macKeys.deviceId}`)).toEqual([[OLD]]);
    // Her phone's gates take the Mac as it is: nothing in the workspace waits for it.
    expect(await phonesBehindOf(dewi.database.db, bookId, NOW)).toEqual([]);
    expect(await billFundsWaitTx(dewi.database.db, bookId, dewi.deviceId)).toBe(false);
    expect(await skipsOf(budi.database)).toEqual([]);
  });

  it('a budget’s old fund in the shared workspace moves on her next open, and Budi’s phone reads the bill fund it moved to', async () => {
    const { household, dewi, budi, bookId } = await standingByOnAnOldBuild();
    const ws = inBook(dewi.ws, bookId);
    const tabungan = (await createAccount(dewi.database, ws, { name: 'Dewi Tabungan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 9_000_000, openedOn: '2026-01-01' })).id;
    const motor = await categoryOf(dewi.database, bookId, 'Groceries');
    // As a build before 4 Dec 2026 saved it: its only amount, 3.120.000 due May, its fund set up on 2 December.
    await saveBudgetAmounts(dewi.database, ws, { categoryAccountId: motor, amounts: [{ amountMinor: 3_120_000, frequency: 'months', every: 12, startsIn: '2027-05', fund: { accountId: tabungan } }] }, '2026-12-02');
    await household.settle([dewi, budi]);

    expect(await moveBudgetFundsOnOpen(dewi.database, ws, DAY)).toEqual({ moved: 1, behind: [] });
    expect(await listBudgetFundMoves(dewi.database.db, ws)).toMatchObject([{ accountId: tabungan, movedTo: 'bill', state: 'done' }]);
    await household.settle([dewi, budi]);
    // Nothing lost or doubled: the budget is a plain limit on both phones, and both read the one bill fund.
    for (const d of [dewi, budi]) {
      const amount = (await listBudgets(d.database, inBook(d.ws, bookId), '2026-12')).find((row) => row.categoryAccountId === motor)!.amounts[0]!;
      expect(amount.fund).toBeNull();
    }
    const fundOf = async (d: typeof dewi) => (await sinkingFundViews(d.database, inBook(d.ws, bookId), DAY)).map((view) => [view.name, view.targetMinor, view.startedMonth, view.dueMonth]);
    expect(await fundOf(dewi)).toEqual([['Groceries', 3_120_000, '2027-01', '2027-05']]);
    expect(await fundOf(budi)).toEqual(await fundOf(dewi));
    expect(await moveBudgetFundsOnOpen(dewi.database, ws, DAY)).toEqual({ moved: 0, behind: [] });
    expect(await skipsOf(budi.database)).toEqual([]);
  });

  it('a Mac unlinked since reads at its row again: its own channel no longer speaks for it', async () => {
    const { dewi, bookId, macKeys } = await standingByOnAnOldBuild();
    await dewi.database.db.run(sql`UPDATE self_devices SET removed_at = ${new Date().toISOString()} WHERE device_id = ${macKeys.deviceId}`);
    expect(await phonesBehindOf(dewi.database.db, bookId, NOW)).toEqual(['Mac']);
    expect(await billFundsWaitTx(dewi.database.db, bookId, dewi.deviceId)).toBe(true);
  });

  it('every other gate of the workspace reads the Mac as it is: trip transfers and joint net worth never name it', async () => {
    const { dewi, bookId, macKeys } = await standingByOnAnOldBuild();
    // A standby that never said a version in the workspace at all: its row says none.
    await dewi.database.db.run(sql`UPDATE book_devices SET app_version = NULL WHERE book_id = ${bookId} AND device_id = ${macKeys.deviceId}`);
    expect(await dewi.database.transaction((tx) => devicesBelowTx(tx, bookId))).toEqual([]);
    expect(await dewi.engine.groupMembersReady(bookId, [dewi.memberId])).toEqual({ ready: true, outdated: [] });
    // Really behind: named by both.
    await dewi.database.db.run(sql`UPDATE self_devices SET app_version = '0.2.0' WHERE device_id = ${macKeys.deviceId}`);
    expect(await dewi.database.transaction((tx) => devicesBelowTx(tx, bookId))).toEqual(['Mac']);
    expect(await dewi.engine.groupMembersReady(bookId, [dewi.memberId])).toMatchObject({ ready: false, outdated: [{ memberId: dewi.memberId, deviceName: 'Mac' }] });
  });

  it('a Mac standing by that is really behind still holds the move, named', async () => {
    const { dewi, bookId, macKeys } = await standingByOnAnOldBuild();
    await dewi.database.db.run(sql`UPDATE self_devices SET app_version = '0.5.20' WHERE device_id = ${macKeys.deviceId}`);
    expect(await phonesBehindOf(dewi.database.db, bookId, '0.5.21')).toEqual(['Mac']);
    expect(await billFundsWaitTx(dewi.database.db, bookId, dewi.deviceId)).toBe(true);
  });
});

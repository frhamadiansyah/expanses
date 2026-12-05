import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as db from '../../src/index';
import { createAccount, createDatabase, inBook, meetsVersion, migrate, NEWEST_GATE_VERSION, runSharedBookRepairs, saveExpenseTemplate, sharingDetail } from '../../src/index';
import { createNodeExecutor } from '../../src/node';
import { SyncEngine } from '../../src/sync/engine';
import { generateDevice, requestSignerOf, type DeviceKeys } from '../../src/sync/keys';
import { SelfEngine } from '../../src/self/engine';
import { completeLinkedCopy } from '../../src/self/join';
import { markStandbyDone, offerStandby, standbyOffers, standbyWanted } from '../../src/self/standby';
import { billFundsWaitTx, putAwayWaitsTx } from '../../src/sync/capture';
import { phonesBehindOf } from '../../src/sync/weekly-bills';
import type { Database } from '../../src/database';
import type { SelfTransport } from '../../src/self/transport';
import type { SyncTransport } from '../../src/sync/types';
import { categoryOf, type Device, Household, projectBook, skipsOf } from '../sync/household';

vi.setConfig({ testTimeout: 180_000 });

/*
 * A linked Mac standing by in a shared workspace never syncs it (Link my devices, Drop 5), so its row in the workspace
 * kept the version it stood by on — and on the PARTNER's phone, which never sees the owner's own channel, every version
 * gate read that frozen row: the partner's bill funds, set-aside links and the rest were held, clocks kept as if sent,
 * for as long as the Mac stood by (fix/standby-version, 5 Dec 2026). The fix: the standby device itself posts its own
 * device row's version into the workspace's log, and nothing else — the same op every device posts on each sync
 * (`syncOwnAppVersion`), so a phone on an older build applies it as it always has. Invented: Dewi (owner, phone + Mac)
 * and Budi (partner), a Car tax bill of 2.400.000 a year saved up in Budi Tabungan.
 */

const DAY = '2026-12-05';
const NOW = '0.5.22';
const OLD = '0.5.16';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${DAY}T09:00:00Z`));
});
afterEach(() => vi.useRealTimers());

interface Standby {
  household: Household;
  dewi: Device;
  budi: Device;
  bookId: string;
  phoneSelf: SelfEngine;
  macDatabase: Database;
  macKeys: DeviceKeys;
  macTransport: SyncTransport & SelfTransport;
  /** The Mac opened on `version`: its own channel says so; its household engine says it in the workspace. */
  open(version: string): Promise<SyncEngine>;
}

/** Dewi shares, Budi joins, and Dewi's Mac — linked on `macVersion` — stands by in the shared workspace on it. */
async function standingBy(macVersion = OLD): Promise<Standby> {
  const household = new Household();
  const dewi = await household.device('Dewi', undefined, 'IDR', NOW);
  const budi = await household.device('Budi', undefined, 'IDR', NOW);
  const bookId = await household.share(dewi);
  await household.join(budi, dewi);
  await household.settle([dewi, budi]);

  const phoneSelf = new SelfEngine(dewi.database, dewi.transport as SelfTransport, dewi.keys, { name: 'iPhone', kind: 'phone', appVersion: NOW });
  const macDatabase = createDatabase(createNodeExecutor());
  await migrate(macDatabase);
  const macKeys = await generateDevice();
  const macTransport = household.relay.as(requestSignerOf(macKeys)) as SyncTransport & SelfTransport;
  let macSelf = new SelfEngine(macDatabase, macTransport, macKeys, { name: 'Mac', kind: 'mac', appVersion: macVersion });
  const { sessionId, code } = await phoneSelf.startLinking();
  await macSelf.joinWithCode(code);
  await phoneSelf.checkLinking(sessionId);
  await macSelf.checkJoining(sessionId);
  await phoneSelf.checkLinking(sessionId);
  await phoneSelf.allowLinking(sessionId);
  const plan = await macSelf.acceptLink(sessionId);
  await macDatabase.importBytes(await macSelf.downloadPlanCopy(plan));
  macSelf = await completeLinkedCopy(macDatabase, plan, macTransport, macKeys, { name: 'Mac', kind: 'mac', appVersion: macVersion });
  await macSelf.sync();
  await phoneSelf.sync();
  const [wanted] = await standbyWanted(dewi.database, dewi.deviceId);
  const invite = await dewi.engine.linkDevice(bookId, { inviterName: 'Dewi' });
  await offerStandby(dewi.database, wanted!.relayBookId, macKeys.deviceId, invite.code, Date.now());
  await phoneSelf.sync();
  await macSelf.sync();
  const macSync = new SyncEngine(macDatabase, macTransport, macKeys, undefined, { appVersion: macVersion });
  for (const offer of await standbyOffers(macDatabase, macKeys.deviceId)) {
    await macSync.claimStandby(offer.code, { deviceName: 'Mac' });
    await markStandbyDone(macDatabase, offer.relayBookId);
  }
  await household.settle([dewi, budi]);
  // The seat's copy of the workspace (the Mac's own row in it included) reaches the Mac through her own channel.
  await phoneSelf.sync();
  await macSelf.sync();

  const open = async (version: string) => {
    vi.setSystemTime(new Date(Date.now() + 60_000));
    const self = new SelfEngine(macDatabase, macTransport, macKeys, { name: 'Mac', kind: 'mac', appVersion: version });
    await self.sync();
    await phoneSelf.sync();
    await self.sync();
    return new SyncEngine(macDatabase, macTransport, macKeys, undefined, { appVersion: version });
  };
  return { household, dewi, budi, bookId, phoneSelf, macDatabase, macKeys, macTransport, open };
}

/** Budi saves up for Car tax in the shared workspace: a bill fund, held while any other device reads below 0.5.21. */
async function budiSavesUp(s: Standby): Promise<void> {
  const ws = inBook(s.budi.ws, s.bookId);
  const tabungan = (await createAccount(s.budi.database, s.budi.ws, { name: 'Budi Tabungan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 5_000_000, openedOn: '2026-01-01' })).id;
  const tax = await categoryOf(s.budi.database, s.bookId, 'Groceries');
  await saveExpenseTemplate(s.budi.database, ws, { name: 'Car tax', categoryAccountId: tax, moneyAccountId: s.budi.bank, amountMinor: 2_400_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 9, fund: { accountId: tabungan } });
}

const fundsOf = async (d: Device, bookId: string) => d.database.db.values(sql`SELECT count(*) FROM sinking_funds f JOIN expense_templates x ON x.id = f.bill_id JOIN book_categories bc ON bc.category_account_id = x.category_account_id WHERE bc.book_id = ${bookId}`);

/** The entries the Mac has put in the workspace's log, opened with Dewi's keys. */
async function macEntries(s: Standby) {
  const [[relayBookId]] = (await s.dewi.database.db.values<[string]>(sql`SELECT relay_book_id FROM shared_books WHERE book_id = ${s.bookId}`)) as [[string]];
  const { entries } = await s.dewi.transport.pull(relayBookId, 0);
  const out = [];
  for (const entry of entries.filter((e) => e.deviceId === s.macKeys.deviceId)) {
    out.push(entry.kind === 'change' ? { kind: entry.kind, epoch: entry.epoch, ops: (await s.dewi.engine.sealer.open(s.bookId, entry)).ops } : { kind: entry.kind });
  }
  return out;
}

const macRowOn = async (d: Device, s: Standby) =>
  (await d.database.db.values<[string | null]>(sql`SELECT app_version FROM book_devices WHERE book_id = ${s.bookId} AND device_id = ${s.macKeys.deviceId}`))[0]?.[0];

describe('a standby Mac says its version in the shared workspace', () => {
  it('updated, it posts its own device row once; the partner’s gates open and his held bill fund goes out; again, nothing changes', async () => {
    const s = await standingBy();
    await budiSavesUp(s);
    await s.household.settle([s.dewi, s.budi]);
    // Before: the partner reads the Mac at the build it stood by on, so his fund is held — and hers never shows it.
    expect(await macRowOn(s.budi, s)).toBe(OLD);
    expect(await billFundsWaitTx(s.budi.database.db, s.bookId, s.budi.deviceId)).toBe(true);
    expect((await runSharedBookRepairs(s.budi.database, s.bookId)).billFunds).toBeNull();
    await s.household.settle([s.dewi, s.budi]);
    expect(await fundsOf(s.dewi, s.bookId)).toEqual([[0]]);
    expect(await fundsOf(s.budi, s.bookId)).toEqual([[1]]);

    // The Mac updates and opens.
    const mac = await s.open(NOW);
    expect(await mac.sayStandbyVersion(s.bookId)).toBe('said');
    // Exactly its own device row's version — the op every device posts on its syncs — and nothing else.
    expect(await macEntries(s)).toEqual([
      { kind: 'change', epoch: 1, ops: [expect.objectContaining({ entity: 'device', id: s.macKeys.deviceId, op: 'upsert' })] }, // its introduction
      { kind: 'change', epoch: 1, ops: [{ entity: 'device', id: s.macKeys.deviceId, op: 'upsert', fields: { appVersion: NOW } }] },
    ]);
    // A standby still: it read and applied nothing of the household's log.
    expect(await s.macDatabase.db.values(sql`SELECT count(*) FROM sync_outbox`)).toEqual([[0]]);

    await s.household.settle([s.dewi, s.budi]);
    expect(await macRowOn(s.budi, s)).toBe(NOW);
    expect(await macRowOn(s.dewi, s)).toBe(NOW);
    expect(await billFundsWaitTx(s.budi.database.db, s.bookId, s.budi.deviceId)).toBe(false);
    expect(await phonesBehindOf(s.budi.database.db, s.bookId, NOW)).toEqual([]);
    // The partner's held fund goes out once his gate opens (R17), and both phones read the same workspace.
    expect((await runSharedBookRepairs(s.budi.database, s.bookId)).billFunds).toBeGreaterThan(0);
    await s.household.settle([s.dewi, s.budi]);
    expect(await fundsOf(s.dewi, s.bookId)).toEqual([[1]]);
    expect(await projectBook(s.dewi.database, s.bookId)).toEqual(await projectBook(s.budi.database, s.bookId));
    expect(await skipsOf(s.dewi.database)).toEqual([]);
    expect(await skipsOf(s.budi.database)).toEqual([]);

    // Everything again: nothing posted, nothing sent, nothing changes.
    const before = await projectBook(s.budi.database, s.bookId);
    await s.phoneSelf.sync();
    expect(await mac.sayStandbyVersion(s.bookId)).toBe('nothing');
    const again = await s.open(NOW);
    expect(await again.sayStandbyVersion(s.bookId)).toBe('nothing');
    expect((await runSharedBookRepairs(s.budi.database, s.bookId)).billFunds).toBeNull();
    await s.household.settle([s.dewi, s.budi]);
    expect((await macEntries(s)).length).toBe(2);
    expect(await projectBook(s.budi.database, s.bookId)).toEqual(before);
    expect(await projectBook(s.dewi.database, s.bookId)).toEqual(before);
  });

  it('said before the seat’s copy reaches the Mac, it is not said twice; an answer lost on the way is posted at the same clock', async () => {
    const s = await standingBy();
    const mac = await s.open(NOW);
    // The relay takes the entry but the answer is lost: the Mac tries again with the very same change-set.
    const append = s.macTransport.append.bind(s.macTransport);
    let lose = true;
    s.macTransport.append = async (bookId, entry) => {
      const seq = await append(bookId, entry);
      if (lose) {
        lose = false;
        throw new Error('network lost');
      }
      return seq;
    };
    await expect(mac.sayStandbyVersion(s.bookId)).rejects.toThrow('network lost');
    expect(await mac.sayStandbyVersion(s.bookId)).toBe('said');
    expect(await mac.sayStandbyVersion(s.bookId)).toBe('nothing');
    expect((await macEntries(s)).length).toBe(2); // the introduction, and one version
    await s.household.settle([s.dewi, s.budi]);
    expect(await macRowOn(s.budi, s)).toBe(NOW);
    expect(await skipsOf(s.budi.database)).toEqual([]);
  });

  it('after a rotation it never saw, it opens the new key sealed for it in the log and posts under it', async () => {
    const s = await standingBy();
    // Sari joins and is taken out again: the workspace rotates to epoch 2, its key sealed for every device left — the Mac too.
    const sari = await s.household.device('Sari', undefined, 'IDR', NOW);
    await s.household.join(sari, s.dewi);
    await s.household.settle([s.dewi, s.budi, sari]);
    await s.dewi.engine.removeDevice(s.bookId, sari.deviceId);
    await s.household.settle([s.dewi, s.budi]);
    await s.phoneSelf.sync();
    expect(await s.dewi.database.db.values(sql`SELECT epoch FROM shared_books WHERE book_id = ${s.bookId}`)).toEqual([[2]]);
    expect(await s.macDatabase.db.values(sql`SELECT epoch FROM book_epoch_keys WHERE book_id = ${s.bookId}`)).toEqual([[1]]);

    const mac = await s.open(NOW);
    expect(await mac.sayStandbyVersion(s.bookId)).toBe('said');
    expect((await macEntries(s)).at(-1)).toEqual({ kind: 'change', epoch: 2, ops: [{ entity: 'device', id: s.macKeys.deviceId, op: 'upsert', fields: { appVersion: NOW } }] });
    await s.household.settle([s.dewi, s.budi]);
    expect(await macRowOn(s.budi, s)).toBe(NOW);
    expect(await skipsOf(s.budi.database)).toEqual([]);
    expect(await skipsOf(s.dewi.database)).toEqual([]);
  });

  /** Sari joins and is taken out again: the workspace rotates to epoch 2 while the Mac stands by. Returns the rotation's seq. */
  async function rotated(s: Standby, before?: () => Promise<void>): Promise<number> {
    const sari = await s.household.device('Sari', undefined, 'IDR', NOW);
    await s.household.join(sari, s.dewi);
    await s.household.settle([s.dewi, s.budi, sari]);
    await before?.();
    await s.dewi.engine.removeDevice(s.bookId, sari.deviceId);
    await s.household.settle([s.dewi, s.budi]);
    await s.phoneSelf.sync();
    const [[relayBookId]] = (await s.dewi.database.db.values<[string]>(sql`SELECT relay_book_id FROM shared_books WHERE book_id = ${s.bookId}`)) as [[string]];
    const { entries } = await s.dewi.transport.pull(relayBookId, 0);
    return entries.find((entry) => entry.kind === 'rotation')!.seq;
  }

  it('a workspace shared again: how far it looked for keys in an earlier log is not used on this one (review)', async () => {
    const s = await standingBy();
    await rotated(s);
    // A position kept for the workspace's earlier log, past where this log's rotation sits.
    await s.macDatabase.db.run(sql`INSERT INTO settings (key, value) VALUES (${`sync.standby-keys.${s.bookId}`}, '9999')`);
    await s.macDatabase.db.run(sql`INSERT INTO settings (key, value) VALUES ('sync.standby-keys.relay-of-the-earlier-share', '9999')`);
    const mac = await s.open(NOW);
    expect(await mac.sayStandbyVersion(s.bookId)).toBe('said');
    expect((await macEntries(s)).at(-1)).toMatchObject({ kind: 'change', epoch: 2 });
  });

  it('a rotation with no key it can open waits there: never read past, never posted under an old key (review)', async () => {
    const s = await standingBy();
    // Her phone seals the new key for the Mac under another device's key: nothing in it opens for the Mac.
    const seq = await rotated(s, async () => {
      await s.dewi.database.db.run(sql`UPDATE book_devices SET agree_jwk = (SELECT agree_jwk FROM book_devices WHERE book_id = ${s.bookId} AND device_id = ${s.budi.deviceId}) WHERE book_id = ${s.bookId} AND device_id = ${s.macKeys.deviceId}`);
    });
    const mac = await s.open(NOW);
    expect(await mac.sayStandbyVersion(s.bookId)).toBe('waiting');
    expect(await mac.sayStandbyVersion(s.bookId)).toBe('waiting');
    expect((await macEntries(s)).length).toBe(1); // its introduction alone
    const kept = await s.macDatabase.db.values<[string]>(sql`SELECT value FROM settings WHERE key LIKE 'sync.standby-keys.%'`);
    for (const [value] of kept) expect(Number(value)).toBeLessThan(seq);
  });

  it('a Mac really behind still holds the gates on both phones: on its old build it says nothing; updated part-way, only what it reads opens', async () => {
    const s = await standingBy();
    await budiSavesUp(s);
    // Opened again on the very build it stood by on: the workspace already says it, nothing goes.
    const same = await s.open(OLD);
    expect(await same.sayStandbyVersion(s.bookId)).toBe('nothing');
    await s.household.settle([s.dewi, s.budi]);
    for (const d of [s.dewi, s.budi]) {
      expect(await billFundsWaitTx(d.database.db, s.bookId, d.deviceId)).toBe(true);
      expect(await putAwayWaitsTx(d.database.db, s.bookId, d.deviceId)).toBe(true);
    }

    // Updated to 0.5.20: it reads put_away (0.5.18) but not bill funds (0.5.21).
    const partWay = await s.open('0.5.20');
    expect(await partWay.sayStandbyVersion(s.bookId)).toBe('said');
    await s.household.settle([s.dewi, s.budi]);
    for (const d of [s.dewi, s.budi]) {
      expect(await macRowOn(d, s)).toBe('0.5.20');
      expect(await billFundsWaitTx(d.database.db, s.bookId, d.deviceId)).toBe(true);
      expect(await putAwayWaitsTx(d.database.db, s.bookId, d.deviceId)).toBe(false);
      expect(await phonesBehindOf(d.database.db, s.bookId, NOW)).toEqual(['Mac']);
    }
    expect((await runSharedBookRepairs(s.budi.database, s.bookId)).billFunds).toBeNull();
    await s.household.settle([s.dewi, s.budi]);
    expect(await fundsOf(s.dewi, s.bookId)).toEqual([[0]]);
    expect(await skipsOf(s.budi.database)).toEqual([]);
  });

  it('never goes back: a Mac whose row says a newer build than it runs says nothing', async () => {
    const s = await standingBy(NOW);
    const older = await s.open('0.5.21');
    expect(await older.sayStandbyVersion(s.bookId)).toBe('nothing');
    expect((await macEntries(s)).length).toBe(1);
  });

  it('the seat itself says nothing this way: its own syncs say its version', async () => {
    const s = await standingBy();
    expect(await s.dewi.engine.sayStandbyVersion(s.bookId)).toBe('nothing');
  });
});

describe('a device that holds changes back is named where the workspace’s devices are listed', () => {
  const macOn = async (d: Device, s: Standby) => {
    const detail = await sharingDetail(d.database, s.bookId, d.deviceId);
    const mac = detail!.members.flatMap((member) => member.devices).find((device) => device.deviceId === s.macKeys.deviceId)!;
    return { version: mac.version, waits: mac.waits };
  };

  it('on both phones, the standby Mac on an older build waits; once it says its update, it no longer does', async () => {
    const s = await standingBy();
    expect(await macOn(s.budi, s)).toEqual({ version: OLD, waits: true });
    expect(await macOn(s.dewi, s)).toEqual({ version: OLD, waits: true });
    const mac = await s.open(NOW);
    // Her phone reads it from her own channel at once; his, once the Mac has said it in the workspace.
    expect(await macOn(s.dewi, s)).toEqual({ version: NOW, waits: false });
    expect(await macOn(s.budi, s)).toEqual({ version: OLD, waits: true });
    await mac.sayStandbyVersion(s.bookId);
    await s.household.settle([s.dewi, s.budi]);
    expect(await macOn(s.budi, s)).toEqual({ version: NOW, waits: false });
    // This device itself is never said to wait.
    const detail = await sharingDetail(s.budi.database, s.bookId, s.budi.deviceId);
    expect(detail!.members.flatMap((member) => member.devices).find((device) => device.mine)).toMatchObject({ version: NOW, waits: false });
  });

  it('one rule: below the newest version gate this build knows — every gate there is meets it', () => {
    const gates = Object.entries(db).filter(([name, value]) => name.endsWith('_MIN_APP_VERSION') && typeof value === 'string') as [string, string][];
    expect(gates.length).toBeGreaterThan(15);
    for (const [, version] of gates) expect(meetsVersion(NEWEST_GATE_VERSION, version)).toBe(true);
    expect(gates.some(([, version]) => version === NEWEST_GATE_VERSION)).toBe(true);
  });
});

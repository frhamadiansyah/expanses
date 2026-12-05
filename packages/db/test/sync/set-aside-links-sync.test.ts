import { expenseLines, transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccount, createBook, inBook, linkSetAside, markSetAsideHeld, MIGRATIONS, personalBook, reservedByBillMonth, retickSetAsideMonth, voidTransaction, postTransaction, runSharedBookRepairs, saveExpenseTemplate, unlinkSetAside, untickSetAsideMonth } from '../../src/index';
import { captureConfigOf, rowUpsertsTx, type SharedBook, writeChangeSetsTx } from '../../src/sync/capture';
import { SyncEngine } from '../../src/sync/engine';
import { categoryOf, type Device, Household, skipsOf } from './household';

/*
 * A bill's set-aside month confirmed (0151) in a Family workspace: the set_aside_link entity travels so both phones read
 * the same Reserved; held while the partner is on a build before 0.5.22, sent by R18 once she updates. Invented names.
 */

const BUILD = '0.5.22';
const OLDER = '0.5.21';

afterEach(() => vi.useRealTimers());

/**
 * A phone without the links table. (0151's P4 columns are kept: this build's own entities name them, which a real 0.5.21
 * build's do not — its apply never writes them.)
 */
async function asOlderSchema(d: Device) {
  await d.database.execScript(`DROP TABLE set_aside_links; DELETE FROM schema_migrations WHERE version = 151;`);
}

/** The update: 0151's links table made again (its P4 columns are there already), 0151 recorded. */
async function updateSchema(d: Device) {
  const script = MIGRATIONS.find((m) => m.version === 151)!.sql.split('/* P4')[0]!;
  await d.database.execScript(`${script}\nINSERT INTO schema_migrations (version, name, applied_at) VALUES (151, 'set_aside_links', '2026-12-05');`);
}

async function household(dewiVersion = BUILD) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T10:00:00'));
  const home = new Household();
  const fandri = await home.device('Fandri', undefined, 'IDR', BUILD, { phoneErrors: true });
  const dewi = await home.device('Dewi', undefined, 'IDR', dewiVersion, { phoneErrors: true });
  if (dewiVersion !== BUILD) await asOlderSchema(dewi);
  const personal = (await personalBook(fandri.database, fandri.ws)).id;
  const family = await createBook(fandri.database, fandri.ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  const bank = (await createAccount(fandri.database, fandri.ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-11-01' })).id;
  const savings = (await createAccount(fandri.database, fandri.ws, { name: 'City Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 1_000_000, openedOn: '2026-11-01' })).id;
  const tax = await categoryOf(fandri.database, family, 'Motor vehicle tax');
  const fam = inBook(fandri.ws, family);
  const bill = await saveExpenseTemplate(fandri.database, fam, { name: 'Car tax', categoryAccountId: tax, moneyAccountId: bank, amountMinor: 2_400_000, dayOfMonth: 10, repeat: 'yearly', repeatMonth: 9, fund: { accountId: savings } });
  const { relayBookId } = await fandri.engine.shareBook(family, { memberId: fandri.memberId, memberName: 'Fandri', deviceName: 'Fandri’s phone' });
  home.bookId = family;
  home.relayBookId = relayBookId;
  await home.join(dewi, fandri);
  await home.settle();
  const transfer = await postTransaction(fandri.database, fandri.ws, {
    occurredOn: '2026-12-03',
    description: 'To savings',
    lines: transferLines({ fromAccountId: bank, toAccountId: savings, amountMinor: 200_000, currency: 'IDR' }),
  });
  return { home, fandri, dewi, family, fam, bill, transfer, bank, tax };
}

const linksOf = async (d: Device) => d.database.db.values(sql`SELECT template_id, bill_month, link, amount_minor FROM set_aside_links ORDER BY bill_month, link`);

describe('set-aside links in a Family workspace', () => {
  it('a transfer linked and a month marked on his phone reach hers; taken back, they leave hers too', async () => {
    const h = await household();
    // The fund's first month that needs a tick (b1), stamped before the workspace was shared, goes once she is there.
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBe(1);
    await h.home.settle();
    await linkSetAside(h.fandri.database, h.fam, { billId: h.bill, month: '2026-12', transactionId: h.transfer, amountMinor: 150_000 });
    await markSetAsideHeld(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' }).catch(() => undefined);
    await h.home.settle();
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
    expect((await linksOf(h.dewi)).some(([, month, , amount]) => month === '2026-12' && Number(amount) === 150_000)).toBe(true);
    await unlinkSetAside(h.fandri.database, h.fam, { billId: h.bill, month: '2026-12', transactionId: h.transfer });
    await h.home.settle();
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
    expect((await linksOf(h.dewi)).some(([, month, link]) => month === '2026-12' && link !== 'from')).toBe(false);
  });

  it('a linked transfer deleted on his phone reserves nothing on hers either (review fix 3)', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    await linkSetAside(h.fandri.database, h.fam, { billId: h.bill, month: '2026-12', transactionId: h.transfer, amountMinor: 200_000 });
    await h.home.settle();
    expect((await reservedByBillMonth(h.dewi.database, inBook(h.dewi.ws, h.family), '2026-12')).get(h.bill)).toBe(200_000);
    await voidTransaction(h.fandri.database, h.fandri.ws, h.transfer);
    await h.home.settle();
    expect((await reservedByBillMonth(h.fandri.database, h.fam, '2026-12')).get(h.bill) ?? 0).toBe(0);
    expect((await reservedByBillMonth(h.dewi.database, inBook(h.dewi.ws, h.family), '2026-12')).get(h.bill) ?? 0).toBe(0);
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
    // Nothing dead goes again.
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
  });

  it('a workspace no longer shared here (left, read-only): his own linked transfer still deletes, its link taken locally (re-review)', async () => {
    const h = await household();
    await linkSetAside(h.fandri.database, h.fam, { billId: h.bill, month: '2026-12', transactionId: h.transfer, amountMinor: 200_000 });
    await h.home.settle();
    // The share left: its copy kept here, read-only (§8.6).
    await h.fandri.database.db.run(sql`UPDATE shared_books SET state = 'unshared' WHERE book_id = ${h.family}`);
    await expect(voidTransaction(h.fandri.database, h.fandri.ws, h.transfer)).resolves.toBeUndefined();
    expect(await h.fandri.database.db.values(sql`SELECT status FROM transactions WHERE id = ${h.transfer}`)).toEqual([['void']]);
    expect((await reservedByBillMonth(h.fandri.database, h.fam, '2026-12')).get(h.bill) ?? 0).toBe(0);
  });

  it('while her phone is on 0.5.21 nothing goes; once she updates, R18 sends every link', async () => {
    const h = await household(OLDER);
    await linkSetAside(h.fandri.database, h.fam, { billId: h.bill, month: '2026-12', transactionId: h.transfer, amountMinor: 200_000 });
    await h.home.settle();
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
    await updateSchema(h.dewi);
    h.dewi.engine = new SyncEngine(h.dewi.database, h.dewi.transport, h.dewi.keys, undefined, { appVersion: BUILD, shareRecords: h.dewi.records });
    await h.home.settle();
    // The link, and the fund's first month that needs a tick (b1).
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBe(2);
    await h.home.settle();
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
    expect((await linksOf(h.dewi)).map(([bill, month, link, amount]) => [bill, month, link === 'from' ? 'from' : 'transfer', Number(amount)]).sort()).toEqual([
      [h.bill, '2026-12', 'from', 0],
      [h.bill, '2026-12', 'transfer', 200_000],
    ]);
    // The transfer is his own: its id never reaches her phone.
    expect(await h.dewi.database.db.values(sql`SELECT transaction_id FROM set_aside_links`)).toEqual([[null], [null]]);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
  });
});

describe('a hold that comes back after the link went out (fix/standby-version)', () => {
  it('a link taken back while another device reads below 0.5.22 leaves her phone too, once that device updates', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    await linkSetAside(h.fandri.database, h.fam, { billId: h.bill, month: '2026-12', transactionId: h.transfer, amountMinor: 150_000 });
    await h.home.settle();
    expect((await reservedByBillMonth(h.dewi.database, inBook(h.dewi.ws, h.family), '2026-12')).get(h.bill)).toBe(150_000);
    // Another device of the workspace reads below 0.5.22 on his phone (a Mac that stood by on an older build): held.
    await h.fandri.database.db.run(sql`UPDATE book_devices SET app_version = ${OLDER} WHERE book_id = ${h.family} AND device_id = ${h.dewi.deviceId}`);
    vi.setSystemTime(new Date('2026-12-05T10:05:00'));
    await unlinkSetAside(h.fandri.database, h.fam, { billId: h.bill, month: '2026-12', transactionId: h.transfer });
    await h.home.settle();
    expect((await reservedByBillMonth(h.fandri.database, h.fam, '2026-12')).get(h.bill) ?? 0).toBe(0);
    expect((await reservedByBillMonth(h.dewi.database, inBook(h.dewi.ws, h.family), '2026-12')).get(h.bill)).toBe(150_000);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();

    // It updates: R18 sends the removal it held, and both phones reserve the same.
    await h.fandri.database.db.run(sql`UPDATE book_devices SET app_version = ${BUILD} WHERE book_id = ${h.family} AND device_id = ${h.dewi.deviceId}`);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    await h.home.settle();
    expect((await reservedByBillMonth(h.dewi.database, inBook(h.dewi.ws, h.family), '2026-12')).get(h.bill) ?? 0).toBe(0);
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
    expect(await skipsOf(h.dewi.database)).toEqual([]);
  });
});

describe('a held removal never beats a later change by anyone (review, fix/standby-version)', () => {
  /** Each phone reads the other below 0.5.22 (a Mac standing by on an older build): both hold their set-aside links. */
  const close = async (h: Awaited<ReturnType<typeof household>>) => {
    await h.fandri.database.db.run(sql`UPDATE book_devices SET app_version = ${OLDER} WHERE book_id = ${h.family} AND device_id = ${h.dewi.deviceId}`);
    await h.dewi.database.db.run(sql`UPDATE book_devices SET app_version = ${OLDER} WHERE book_id = ${h.family} AND device_id = ${h.fandri.deviceId}`);
  };
  const open = async (d: Device, other: Device, family: string) => d.database.db.run(sql`UPDATE book_devices SET app_version = ${BUILD} WHERE book_id = ${family} AND device_id = ${other.deviceId}`);
  const untickOf = async (d: Device) => d.database.db.values(sql`SELECT bill_month, link FROM set_aside_links WHERE link = 'untick' ORDER BY bill_month`);
  const later = (minutes: number) => vi.setSystemTime(new Date(new Date('2026-12-05T10:00:00').getTime() + minutes * 60_000));

  it('he takes November back at T1, she marks it Not reserved again at T2; his gate opens first: her mark stands on both phones', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    // November "Not reserved", on both phones.
    await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await h.home.settle();
    expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);

    await close(h);
    later(1);
    await retickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' }); // T1, held
    later(2);
    const herWs = inBook(h.dewi.ws, h.family);
    await retickSetAsideMonth(h.dewi.database, herWs, { billId: h.bill, month: '2026-11' }); // held
    later(3);
    await untickSetAsideMonth(h.dewi.database, herWs, { billId: h.bill, month: '2026-11' }); // T2 > T1, held
    await h.home.settle();
    expect(await untickOf(h.fandri)).toEqual([]);
    expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);

    // His gate opens first, then hers.
    later(4);
    await open(h.fandri, h.dewi, h.family);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    await h.home.settle();
    expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);
    later(5);
    await open(h.dewi, h.fandri, h.family);
    expect((await runSharedBookRepairs(h.dewi.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    await h.home.settle();
    // Her later word stands on both phones.
    expect(await untickOf(h.fandri)).toEqual([['2026-11', 'untick']]);
    expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));

    // Running the repairs again changes nothing and sends no removal again.
    later(6);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
    expect((await runSharedBookRepairs(h.dewi.database, h.family)).setAsideLinks).toBeNull();
    await h.home.settle();
    expect(await untickOf(h.fandri)).toEqual([['2026-11', 'untick']]);
    expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect(await skipsOf(h.fandri.database)).toEqual([]);
  });

  /** This build: its apply reads a carried clock (RESEND_ROW_CLOCK_MIN_APP_VERSION). */
  const NEW = '0.5.23';
  const openAt = async (d: Device, other: Device, family: string, version: string) =>
    d.database.db.run(sql`UPDATE book_devices SET app_version = ${version} WHERE book_id = ${family} AND device_id = ${other.deviceId}`);
  const tombsOf = async (d: Device) => d.database.db.values(sql`SELECT id, hlc FROM sync_tombstones WHERE entity = 'set_aside_link' ORDER BY id`);
  /** As a build before the held-removals fix left a removal held: its tombstone alone (at `at`, else where it is). */
  const asBeforeTheFix = async (d: Device, at?: string) => {
    // Nothing of it kept, and no sweep run yet (that build had none).
    await d.database.db.run(sql`DELETE FROM settings WHERE key LIKE 'sync.held-removals%'`);
    if (at) await d.database.db.run(sql`UPDATE sync_tombstones SET hlc = ${at} WHERE entity = 'set_aside_link'`);
  };

  for (const first of ['his', 'hers'] as const) {
    it(`a removal dropped by 263's sweep (its change-set's clock already in the log) reaches her phone once both are on 0.5.23; ${first} gate first`, async () => {
      const h = await household();
      await runSharedBookRepairs(h.fandri.database, h.family);
      await h.home.settle();
      await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
      await h.home.settle();
      await close(h);
      later(1);
      await retickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
      // A purchase of his in the workspace goes out meanwhile: its change-set's clock is in the log.
      await postTransaction(h.fandri.database, h.fam, {
        occurredOn: '2026-12-04',
        description: 'Samsat fee',
        lines: expenseLines({ categoryAccountId: h.tax, paymentAccountId: h.bank, amountMinor: 35_000, currency: 'IDR' }),
      });
      const [[posted]] = (await h.fandri.database.db.values<[string]>(sql`SELECT hlc FROM sync_outbox ORDER BY hlc DESC LIMIT 1`)) as [[string]];
      await h.home.settle();
      // The removal held out of that very change-set, only its tombstone kept, at the clock the rest went out at.
      await asBeforeTheFix(h.fandri, posted);

      // Below 0.5.23 it goes at its own clock, as 263 sent it: the relay already has that clock, and it reaches no one.
      later(2);
      await openAt(h.fandri, h.dewi, h.family, BUILD);
      expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeGreaterThan(0);
      await h.home.settle();
      expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);
      expect(await untickOf(h.fandri)).toEqual([]);

      // Both on 0.5.23: swept once more, each removal at the clock it was made at, in a change-set of its own.
      const order = first === 'his' ? [h.fandri, h.dewi] : [h.dewi, h.fandri];
      for (const [i, d] of order.entries()) {
        later(3 + i);
        await openAt(d, d === h.fandri ? h.dewi : h.fandri, h.family, NEW);
        await runSharedBookRepairs(d.database, h.family);
        await h.home.settle();
      }
      expect(await untickOf(h.dewi)).toEqual([]);
      expect(await untickOf(h.fandri)).toEqual([]);
      expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
      // Taken back at the clock it was made at, on both phones: never a fresher one.
      expect(await tombsOf(h.dewi)).toEqual([[expect.any(String), posted]]);
      expect(await tombsOf(h.fandri)).toEqual(await tombsOf(h.dewi));
      // Once: not again.
      later(9);
      expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
      expect((await runSharedBookRepairs(h.dewi.database, h.family)).setAsideLinks).toBeNull();
      expect(await h.fandri.database.db.values(sql`SELECT count(*) FROM sync_outbox`)).toEqual([[0]]);
      expect(await skipsOf(h.dewi.database)).toEqual([]);
      expect(await skipsOf(h.fandri.database)).toEqual([]);
    });

    it(`a removal held before the fix, swept as he marks November again later; ${first} gate first: his later mark stands on both`, async () => {
      const h = await household();
      await runSharedBookRepairs(h.fandri.database, h.family);
      await h.home.settle();
      await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
      await h.home.settle();
      await close(h);
      later(1);
      await retickSetAsideMonth(h.dewi.database, inBook(h.dewi.ws, h.family), { billId: h.bill, month: '2026-11' }); // her removal at T1
      await asBeforeTheFix(h.dewi);
      later(2);
      await retickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' }); // held
      later(3);
      await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' }); // made again at T2 > T1, held
      await h.home.settle();

      const order = first === 'his' ? [h.fandri, h.dewi] : [h.dewi, h.fandri];
      for (const [i, d] of order.entries()) {
        later(4 + i);
        await openAt(d, d === h.fandri ? h.dewi : h.fandri, h.family, NEW);
        await runSharedBookRepairs(d.database, h.family);
        await h.home.settle();
      }
      expect(await untickOf(h.fandri)).toEqual([['2026-11', 'untick']]);
      expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);
      expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
      later(9);
      expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
      expect((await runSharedBookRepairs(h.dewi.database, h.family)).setAsideLinks).toBeNull();
      await h.home.settle();
      expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);
      expect(await skipsOf(h.dewi.database)).toEqual([]);
      expect(await skipsOf(h.fandri.database)).toEqual([]);
    });
  }

  it('a removal 263\'s sweep lost, while a phone is below 0.5.23: her R18 sends his row again at a fresh clock, so the phones agree (never skipped there)', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await h.home.settle();
    await close(h);
    later(1);
    await retickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await postTransaction(h.fandri.database, h.fam, {
      occurredOn: '2026-12-04',
      description: 'Samsat fee',
      lines: expenseLines({ categoryAccountId: h.tax, paymentAccountId: h.bank, amountMinor: 35_000, currency: 'IDR' }),
    });
    const [[posted]] = (await h.fandri.database.db.values<[string]>(sql`SELECT hlc FROM sync_outbox ORDER BY hlc DESC LIMIT 1`)) as [[string]];
    await h.home.settle();
    await asBeforeTheFix(h.fandri, posted);
    later(2);
    await openAt(h.fandri, h.dewi, h.family, BUILD);
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);
    expect(await untickOf(h.fandri)).toEqual([]);
    // Her phone, on its turn below 0.5.23: his row (every clock of it his) goes again at a fresh clock.
    later(3);
    await openAt(h.dewi, h.fandri, h.family, BUILD);
    expect((await runSharedBookRepairs(h.dewi.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    await h.home.settle();
    // November back on his phone too: the removal undone as before this build, but the phones alike.
    expect(await untickOf(h.fandri)).toEqual([['2026-11', 'untick']]);
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect(await skipsOf(h.fandri.database)).toEqual([]);
  });

  it('a removal held before the fix (only its tombstone left): below 0.5.23 once at its own clock, as before; at 0.5.23 once more, carrying it', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await h.home.settle();
    await close(h);
    later(1);
    await retickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await asBeforeTheFix(h.fandri);
    const [[, taken]] = (await tombsOf(h.fandri)) as [[string, string]];
    later(2);
    await openAt(h.fandri, h.dewi, h.family, BUILD);
    await openAt(h.dewi, h.fandri, h.family, BUILD);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    await h.home.settle();
    expect(await untickOf(h.dewi)).toEqual([]);
    expect(await tombsOf(h.dewi)).toEqual([[expect.any(String), taken]]);
    expect(await tombsOf(h.fandri)).toEqual(await tombsOf(h.dewi));
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();

    later(3);
    await openAt(h.fandri, h.dewi, h.family, NEW);
    await openAt(h.dewi, h.fandri, h.family, NEW);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    await h.home.settle();
    expect(await tombsOf(h.dewi)).toEqual([[expect.any(String), taken]]);
    expect(await tombsOf(h.fandri)).toEqual(await tombsOf(h.dewi));
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
    expect(await h.fandri.database.db.values(sql`SELECT count(*) FROM sync_outbox`)).toEqual([[0]]);
    expect(await skipsOf(h.dewi.database)).toEqual([]);
  });
});

describe('a resend is no re-make: a row goes again from the clock it was made at (review, fix/resend-row-clock)', () => {
  /** This build: its apply reads a resent row's own clock (RESEND_ROW_CLOCK_MIN_APP_VERSION). */
  const NEW = '0.5.23';
  const close = async (h: Awaited<ReturnType<typeof household>>) => {
    await h.fandri.database.db.run(sql`UPDATE book_devices SET app_version = ${OLDER} WHERE book_id = ${h.family} AND device_id = ${h.dewi.deviceId}`);
    await h.dewi.database.db.run(sql`UPDATE book_devices SET app_version = ${OLDER} WHERE book_id = ${h.family} AND device_id = ${h.fandri.deviceId}`);
  };
  const open = async (d: Device, other: Device, family: string, version = NEW) =>
    d.database.db.run(sql`UPDATE book_devices SET app_version = ${version} WHERE book_id = ${family} AND device_id = ${other.deviceId}`);
  const untickOf = async (d: Device) => d.database.db.values(sql`SELECT bill_month, link FROM set_aside_links WHERE link = 'untick' ORDER BY bill_month`);
  const later = (minutes: number) => vi.setSystemTime(new Date(new Date('2026-12-05T10:00:00').getTime() + minutes * 60_000));
  /** The set-aside link upserts waiting in a phone's outbox, with the clocks each carries. */
  const linksOut = async (d: Device) =>
    (await d.database.db.values<[string]>(sql`SELECT entry_json FROM sync_outbox ORDER BY hlc`))
      .flatMap(([json]) => (JSON.parse(json) as { ops: { entity: string; id: string; op: string; clocks?: Record<string, string> }[] }).ops)
      .filter((op) => op.entity === 'set_aside_link' && op.op === 'upsert');
  /** Each phone opens its gate in turn and runs its repairs: `first` the one to go first. */
  const openInTurn = async (h: Awaited<ReturnType<typeof household>>, first: 'his' | 'hers', from: number, version = NEW) => {
    const order = first === 'his' ? [h.fandri, h.dewi] : [h.dewi, h.fandri];
    for (const [i, d] of order.entries()) {
      later(from + i);
      await open(d, d === h.fandri ? h.dewi : h.fandri, h.family, version);
      await runSharedBookRepairs(d.database, h.family);
      await h.home.settle();
    }
  };
  const rerunChangesNothing = async (h: Awaited<ReturnType<typeof household>>, at: number) => {
    const before = [await linksOf(h.fandri), await linksOf(h.dewi)];
    later(at);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
    expect((await runSharedBookRepairs(h.dewi.database, h.family)).setAsideLinks).toBeNull();
    await h.home.settle();
    expect([await linksOf(h.fandri), await linksOf(h.dewi)]).toEqual(before);
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect(await skipsOf(h.fandri.database)).toEqual([]);
  };

  for (const first of ['his', 'hers'] as const) {
    it(`his November mark, taken back on her phone while held, he marks October; ${first} gate opens first: November stays taken back on both`, async () => {
      const h = await household();
      await runSharedBookRepairs(h.fandri.database, h.family);
      await h.home.settle();
      await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
      await h.home.settle();
      expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);

      await close(h);
      later(1);
      await retickSetAsideMonth(h.dewi.database, inBook(h.dewi.ws, h.family), { billId: h.bill, month: '2026-11' }); // held at Y1
      later(2);
      await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-10' }); // held
      await h.home.settle();

      // His R18 sends November again, as he still has it — from the clock he made it at, not a fresh one.
      await openInTurn(h, first, 3);
      expect(await untickOf(h.fandri)).toEqual([['2026-10', 'untick']]);
      expect(await untickOf(h.dewi)).toEqual([['2026-10', 'untick']]);
      expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
      await rerunChangesNothing(h, 9);
    });

    it(`he marks November again at T1 while held, she takes it back at T2; ${first} gate opens first: her later removal stands on both`, async () => {
      const h = await household();
      await runSharedBookRepairs(h.fandri.database, h.family);
      await h.home.settle();
      await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
      await h.home.settle();

      await close(h);
      later(1);
      await retickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' }); // removal held
      later(2);
      await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' }); // made again at T1, held
      later(3);
      await retickSetAsideMonth(h.dewi.database, inBook(h.dewi.ws, h.family), { billId: h.bill, month: '2026-11' }); // T2, held
      await h.home.settle();

      await openInTurn(h, first, 4);
      expect(await untickOf(h.fandri)).toEqual([]);
      expect(await untickOf(h.dewi)).toEqual([]);
      expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
      await rerunChangesNothing(h, 9);
    });

    it(`her own November mark, taken back on her phone while held; ${first} gate opens first, both on 0.5.23: his R18 never sends hers again`, async () => {
      const h = await household();
      await runSharedBookRepairs(h.fandri.database, h.family);
      await h.home.settle();
      const herWs = inBook(h.dewi.ws, h.family);
      await untickSetAsideMonth(h.dewi.database, herWs, { billId: h.bill, month: '2026-11' });
      await h.home.settle();
      expect(await untickOf(h.fandri)).toEqual([['2026-11', 'untick']]);

      await close(h);
      later(1);
      await retickSetAsideMonth(h.dewi.database, herWs, { billId: h.bill, month: '2026-11' }); // held at Y1
      later(2);
      await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-10' }); // held
      await h.home.settle();

      // Her row came from the log, every clock of it hers: his phone leaves it be. (Only at 0.5.23: below it, a removal
      // 263's sweep lost may wait on her phone, and his resend at a fresh clock is what keeps the phones alike, review.)
      await openInTurn(h, first, 3);
      expect(await untickOf(h.fandri)).toEqual([['2026-10', 'untick']]);
      expect(await untickOf(h.dewi)).toEqual([['2026-10', 'untick']]);
      expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
      await rerunChangesNothing(h, 9);
    });
  }

  it('her phone on 0.5.22: his own row goes again at a fresh clock, as before this build, and both phones agree', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await h.home.settle();
    await close(h);
    later(1);
    await retickSetAsideMonth(h.dewi.database, inBook(h.dewi.ws, h.family), { billId: h.bill, month: '2026-11' }); // held at Y1
    later(2);
    await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-10' }); // held
    await h.home.settle();

    later(3);
    await open(h.fandri, h.dewi, h.family, BUILD);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    const out = await linksOut(h.fandri);
    expect(out.length).toBeGreaterThan(0);
    expect(out.some((op) => op.clocks?.['@row'] !== undefined)).toBe(false);
    await h.home.settle();
    later(4);
    await open(h.dewi, h.fandri, h.family, BUILD);
    await runSharedBookRepairs(h.dewi.database, h.family);
    await h.home.settle();
    // Read as November made again: back on both phones, as before this build — never one phone apart from the other.
    expect(await untickOf(h.fandri)).toEqual([['2026-10', 'untick'], ['2026-11', 'untick']]);
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
    await rerunChangesNothing(h, 9);
  });

  it('a resend carrying the row clock, sent to a phone that took the row back: applied with no skip, alike on both (checked on b814a62f too)', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await h.home.settle();
    later(1);
    await retickSetAsideMonth(h.dewi.database, inBook(h.dewi.ws, h.family), { billId: h.bill, month: '2026-11' });
    // His phone sends every link as a 0.5.23 resend does — and a clock key no build knows, which every build passes over.
    later(2);
    await h.fandri.database.transaction(async (tx) => {
      const book: SharedBook = { bookId: h.family, memberId: h.fandri.memberId, epoch: 0 };
      const ops = [];
      for (const op of await rowUpsertsTx(tx, book, 'set_aside_link')) {
        if (op.op !== 'upsert') continue;
        const clocks = Object.fromEntries(
          await tx.values<[string, string]>(sql`SELECT field, hlc FROM sync_field_clocks WHERE book_id = ${h.family} AND entity = 'set_aside_link' AND id = ${op.id}`),
        ) as Record<string, string>;
        ops.push({ ...op, changed: [], clocks: { ...clocks, '@later': clocks['@row']! } });
      }
      await writeChangeSetsTx(tx, captureConfigOf(h.fandri.database), book, ops);
    });
    await h.home.settle();
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect(await skipsOf(h.fandri.database)).toEqual([]);
    // November was taken back after his mark: it stays taken back on both.
    expect(await untickOf(h.dewi)).toEqual([]);
    expect(await untickOf(h.fandri)).toEqual([]);
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
  });

  it('a removal carrying the clock it was made at, sent to a phone that made the row again later: applied with no skip, the later row stands on both (checked on b814a62f too)', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await h.home.settle();
    const [[id, made]] = (await h.fandri.database.db.values<[string, string]>(
      sql`SELECT id, hlc FROM sync_field_clocks WHERE entity = 'set_aside_link' AND field = '@row' AND id LIKE '%untick'`,
    )) as [[string, string]];
    // The same row taken back and made again later on hers.
    later(1);
    await retickSetAsideMonth(h.dewi.database, inBook(h.dewi.ws, h.family), { billId: h.bill, month: '2026-11' });
    later(2);
    await untickSetAsideMonth(h.dewi.database, inBook(h.dewi.ws, h.family), { billId: h.bill, month: '2026-11' });
    await h.home.settle();
    // His phone sends its removal as the 0.5.23 sweep does: a change-set of its own, carrying the clock it was made at
    // (here just after his mark) — and a clock key no build knows, which every build passes over.
    later(3);
    await h.fandri.database.transaction(async (tx) => {
      const book: SharedBook = { bookId: h.family, memberId: h.fandri.memberId, epoch: 0 };
      await writeChangeSetsTx(tx, captureConfigOf(h.fandri.database), book, [{ entity: 'set_aside_link', id, op: 'delete', clocks: { '@row': made, '@later': made } }]);
    });
    await h.home.settle();
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect(await skipsOf(h.fandri.database)).toEqual([]);
    expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);
    expect(await untickOf(h.fandri)).toEqual([['2026-11', 'untick']]);
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
  });

  it('every other device on 0.5.23: the resend carries each row at the clock it exists from, and neither phone moves it', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await h.home.settle();
    const rowClock = async (d: Device) => d.database.db.values(sql`SELECT id, hlc FROM sync_field_clocks WHERE entity = 'set_aside_link' AND field = '@row' ORDER BY id`);
    const before = await rowClock(h.fandri);
    expect(await rowClock(h.dewi)).toEqual(before);
    // A phone newly seen (its record of who was sent the links cleared): R18 sends every link again.
    later(1);
    await h.fandri.database.db.run(sql`DELETE FROM settings WHERE key LIKE 'repair.set-aside-links-crossed%'`);
    await open(h.fandri, h.dewi, h.family);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    const out = await linksOut(h.fandri);
    expect(out.length).toBeGreaterThan(0);
    for (const op of out) expect(op.clocks?.['@row']).toBe(before.find(([id]) => id === op.id)?.[1]);
    await h.home.settle();
    expect(await rowClock(h.fandri)).toEqual(before);
    expect(await rowClock(h.dewi)).toEqual(before);
    expect(await skipsOf(h.dewi.database)).toEqual([]);
  });
});

import { expenseLines, transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccount, createBook, inBook, linkSetAside, markSetAsideHeld, MIGRATIONS, personalBook, reservedByBillMonth, retickSetAsideMonth, voidTransaction, postTransaction, runSharedBookRepairs, saveExpenseTemplate, unlinkSetAside, untickSetAsideMonth } from '../../src/index';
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

  it('a removal held before this fix, out of a change-set whose other ops went out, still reaches her phone (review minor)', async () => {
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
    // As a build before this fix left it: the removal held out of that very change-set, only its tombstone kept, at the
    // clock the rest of the change-set went out at.
    await h.fandri.database.db.run(sql`DELETE FROM settings WHERE key LIKE 'sync.held-removals%'`);
    await h.fandri.database.db.run(sql`UPDATE sync_tombstones SET hlc = ${posted} WHERE entity = 'set_aside_link'`);
    expect(await untickOf(h.dewi)).toEqual([['2026-11', 'untick']]);

    later(2);
    await open(h.fandri, h.dewi, h.family);
    await open(h.dewi, h.fandri, h.family);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    await h.home.settle();
    // It reaches her phone: the relay never took it as the entry it already had at that clock.
    expect(await untickOf(h.dewi)).toEqual([]);
    expect(await linksOf(h.dewi)).toEqual(await linksOf(h.fandri));
    const [[hers]] = (await h.dewi.database.db.values<[string]>(sql`SELECT hlc FROM sync_tombstones WHERE entity = 'set_aside_link'`)) as [[string]];
    expect(hers > posted).toBe(true);
    expect(await h.fandri.database.db.values(sql`SELECT hlc FROM sync_tombstones WHERE entity = 'set_aside_link'`)).toEqual([[hers]]);
    // Once: not again.
    later(3);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
    expect(await h.fandri.database.db.values(sql`SELECT count(*) FROM sync_outbox`)).toEqual([[0]]);
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect(await skipsOf(h.fandri.database)).toEqual([]);
  });

  it('a removal held before this fix (only its tombstone left) goes once, at a clock reserved when it goes; both phones keep it there', async () => {
    const h = await household();
    await runSharedBookRepairs(h.fandri.database, h.family);
    await h.home.settle();
    await untickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    await h.home.settle();
    await close(h);
    later(1);
    await retickSetAsideMonth(h.fandri.database, h.fam, { billId: h.bill, month: '2026-11' });
    // As a build before this fix kept it: the tombstone alone, and this build not run on it yet.
    await h.fandri.database.db.run(sql`DELETE FROM settings WHERE key LIKE 'sync.held-removals%'`);
    const [[taken]] = (await h.fandri.database.db.values<[string]>(sql`SELECT hlc FROM sync_tombstones WHERE entity = 'set_aside_link'`)) as [[string]];
    later(2);
    await open(h.fandri, h.dewi, h.family);
    await open(h.dewi, h.fandri, h.family);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeGreaterThan(0);
    await h.home.settle();
    expect(await untickOf(h.dewi)).toEqual([]);
    // Not at the clock it was held at (its change-set's, which may have gone out with other ops: review minor), but at one
    // reserved as it goes — the same on both phones.
    const [[hers]] = (await h.dewi.database.db.values<[string]>(sql`SELECT hlc FROM sync_tombstones WHERE entity = 'set_aside_link'`)) as [[string]];
    expect(hers > taken).toBe(true);
    expect(await h.fandri.database.db.values(sql`SELECT hlc FROM sync_tombstones WHERE entity = 'set_aside_link'`)).toEqual([[hers]]);
    // Once: not again.
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).setAsideLinks).toBeNull();
    expect(await h.fandri.database.db.values(sql`SELECT count(*) FROM sync_outbox`)).toEqual([[0]]);
  });
});

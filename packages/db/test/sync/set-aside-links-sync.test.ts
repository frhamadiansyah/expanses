import { transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccount, createBook, inBook, linkSetAside, markSetAsideHeld, MIGRATIONS, personalBook, reservedByBillMonth, voidTransaction, postTransaction, runSharedBookRepairs, saveExpenseTemplate, unlinkSetAside } from '../../src/index';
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
  return { home, fandri, dewi, family, fam, bill, transfer };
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

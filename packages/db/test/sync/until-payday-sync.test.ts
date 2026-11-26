import { incomeLines } from '@expanses/core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { inBook, listAccounts, PAYDAY_MIN_APP_VERSION, PAYDAY_POT_MIN_APP_VERSION, phonesBehindPayday, phonesBehindPaydayPot, postTransaction, potAdditionIdsOf, runSharedBookRepairs, saveUntilPayday, setPotAddition, untilPaydayFor } from '../../src/index';
import { SyncEngine } from '../../src/sync/engine';
import { Household, skipsOf, type Device } from './household';

/*
 * Until payday in a shared workspace (0136): Sari and Dimas, two phones on one relay, one pot. Invented names and figures.
 */

const BUILD = PAYDAY_MIN_APP_VERSION;
const SETTINGS = { day: 25, weekend: 'before', potMinor: 5_000_000, potSource: 'manual', leaveOutBills: true, leaveOutEvents: true } as const;

async function family(dimasVersion = BUILD) {
  const h = new Household();
  const sari = await h.device('Sari', 'member-Sari', 'IDR', BUILD);
  const dimas = await h.device('Dimas', 'member-Dimas', 'IDR', dimasVersion);
  await h.share(sari);
  await h.join(dimas, sari);
  await h.settle();
  const ws = (d: Device) => inBook(d.ws, h.bookId);
  const read = (d: Device) => untilPaydayFor(d.database, ws(d));
  return { h, sari, dimas, ws, read };
}

function update(d: Device) {
  d.engine = new SyncEngine(d.database, d.transport, d.keys, undefined, { appVersion: BUILD, shareRecords: d.records });
}

/** What a build before 0136 holds once it applied a change: the fields' clocks, and no values. */
async function asOldBuildHeldIt(d: Device) {
  await d.database.execScript(`UPDATE books SET payday_day = NULL, payday_pot_minor = NULL, payday_weekend = 'before', payday_added = '[]'`);
}

/** Migration 0136 on that phone as it updates, its columns already there: the clock drop alone. */
async function migrateTo0136(d: Device) {
  const text = readFileSync(fileURLToPath(new URL('../../migrations/0136_until_payday.sql', import.meta.url)), 'utf8');
  await d.database.execScript(text.replace(/^ALTER TABLE .*$/gm, ''));
}

// 0136's fields only: the pot's source (0137) has its own clock drop and repair, below.
const clocksOf = (d: Device) =>
  d.database.db.values<[string]>(sql`SELECT field FROM sync_field_clocks WHERE entity = 'book' AND field LIKE 'payday%' AND field != 'paydayPotSource' ORDER BY field`);

describe('one pot on both phones', () => {
  it('set up on one phone, the other reads the same settings; changed there, both follow', async () => {
    const f = await family();
    expect((await f.read(f.dimas)).settings).toBeNull();
    await saveUntilPayday(f.sari.database, f.ws(f.sari), SETTINGS);
    await f.h.settle();
    expect((await f.read(f.dimas)).settings).toEqual(SETTINGS);
    await saveUntilPayday(f.dimas.database, f.ws(f.dimas), { ...SETTINGS, potMinor: 4_500_000, leaveOutBills: false });
    await f.h.settle();
    expect((await f.read(f.sari)).settings).toEqual({ ...SETTINGS, potMinor: 4_500_000, leaveOutBills: false });
    expect(await skipsOf(f.sari.database)).toEqual([]);
    expect(await skipsOf(f.dimas.database)).toEqual([]);
  });

  it('side income added on one phone is added on the other, known there by its own row', async () => {
    const f = await family();
    await saveUntilPayday(f.sari.database, f.ws(f.sari), SETTINGS);
    const freelance = (await listAccounts(f.sari.database, f.ws(f.sari))).find((a) => a.systemKey === 'income.freelance')!.id;
    const id = await postTransaction(f.sari.database, f.ws(f.sari), {
      occurredOn: '2026-12-03',
      description: 'Logo job',
      lines: incomeLines({ incomeAccountId: freelance, depositAccountId: f.sari.bank, amountMinor: 800_000, currency: 'IDR' }),
    });
    await f.h.settle();
    // Dimas adds it from his phone, by the row his phone holds.
    const [here] = await f.dimas.database.db.values<[string]>(sql`SELECT id FROM transactions WHERE description = 'Logo job' AND status = 'posted'`);
    await setPotAddition(f.dimas.database, f.ws(f.dimas), { transactionId: here![0], on: '2026-12-03', add: true, periodFrom: '2026-11-25' });
    await f.h.settle();
    const [onSari] = [...(await potAdditionIdsOf(f.sari.database, [id])).values()];
    expect((await f.read(f.sari)).added).toEqual([{ id: onSari, on: '2026-12-03' }]);
    const [onDimas] = [...(await potAdditionIdsOf(f.dimas.database, [here![0]])).values()];
    expect(onDimas).toBe(onSari);
    // Taken out on her phone, it is out on his.
    await setPotAddition(f.sari.database, f.ws(f.sari), { transactionId: id, on: '2026-12-03', add: false, periodFrom: '2026-11-25' });
    await f.h.settle();
    expect((await f.read(f.dimas)).added).toEqual([]);
  });
});

describe('a phone on an older build', () => {
  it('is named while it is behind', async () => {
    const f = await family('0.5.10');
    expect(await phonesBehindPayday(f.sari.database, f.h.bookId)).toEqual(["Dimas's phone"]);
    expect(await phonesBehindPayday(f.dimas.database, f.h.bookId)).toEqual([]);
  });

  it('once updated, gets the values its older build dropped: sent again at their own clocks', async () => {
    const f = await family('0.5.10');
    await saveUntilPayday(f.sari.database, f.ws(f.sari), SETTINGS);
    await runSharedBookRepairs(f.sari.database, f.h.bookId);
    await f.h.settle();
    await asOldBuildHeldIt(f.dimas);
    expect((await f.read(f.dimas)).settings).toBeNull();
    expect((await clocksOf(f.dimas)).length).toBeGreaterThan(0);
    expect((await runSharedBookRepairs(f.sari.database, f.h.bookId)).payday).toBeNull();

    await migrateTo0136(f.dimas);
    expect(await clocksOf(f.dimas)).toEqual([]);
    update(f.dimas);
    await f.h.settle();
    expect((await runSharedBookRepairs(f.dimas.database, f.h.bookId)).payday).toBe(0);
    expect((await runSharedBookRepairs(f.sari.database, f.h.bookId)).payday).toBe(1);
    await f.h.settle();
    expect((await f.read(f.dimas)).settings).toEqual(SETTINGS);
    expect((await runSharedBookRepairs(f.sari.database, f.h.bookId)).payday).toBeNull();
    expect(await skipsOf(f.dimas.database)).toEqual([]);
  });

  it('a later change on the updated phone is not undone by the resend', async () => {
    const f = await family('0.5.10');
    await saveUntilPayday(f.sari.database, f.ws(f.sari), SETTINGS);
    await runSharedBookRepairs(f.sari.database, f.h.bookId);
    await f.h.settle();
    await asOldBuildHeldIt(f.dimas);
    await migrateTo0136(f.dimas);
    update(f.dimas);
    await saveUntilPayday(f.dimas.database, f.ws(f.dimas), { ...SETTINGS, day: 28, potMinor: 3_000_000 });
    await f.h.settle();
    await runSharedBookRepairs(f.sari.database, f.h.bookId);
    await f.h.settle();
    expect((await f.read(f.sari)).settings).toEqual({ ...SETTINGS, day: 28, potMinor: 3_000_000 });
    expect((await f.read(f.dimas)).settings).toEqual({ ...SETTINGS, day: 28, potMinor: 3_000_000 });
  });
});

describe('the pot’s source on both phones (0137)', () => {
  const POT_BUILD = PAYDAY_POT_MIN_APP_VERSION;

  async function potFamily(dimasVersion = POT_BUILD) {
    const h = new Household();
    const sari = await h.device('Sari', 'member-Sari', 'IDR', POT_BUILD);
    const dimas = await h.device('Dimas', 'member-Dimas', 'IDR', dimasVersion);
    await h.share(sari);
    await h.join(dimas, sari);
    await h.settle();
    const ws = (d: Device) => inBook(d.ws, h.bookId);
    return { h, sari, dimas, ws, read: (d: Device) => untilPaydayFor(d.database, ws(d)) };
  }

  const sourceClocks = (d: Device) => d.database.db.values<[string]>(sql`SELECT field FROM sync_field_clocks WHERE entity = 'book' AND field = 'paydayPotSource'`);

  it('Automatic chosen on one phone is Automatic on the other, and back', async () => {
    const f = await potFamily();
    await saveUntilPayday(f.sari.database, f.ws(f.sari), { ...SETTINGS, potSource: 'automatic', potMinor: null });
    await f.h.settle();
    expect((await f.read(f.dimas)).settings).toEqual({ ...SETTINGS, potMinor: 0, potSource: 'automatic' });
    await saveUntilPayday(f.dimas.database, f.ws(f.dimas), { ...SETTINGS, potMinor: 4_000_000 });
    await f.h.settle();
    expect((await f.read(f.sari)).settings).toEqual({ ...SETTINGS, potMinor: 4_000_000 });
    expect(await skipsOf(f.dimas.database)).toEqual([]);
  });

  it('names a phone before 0.5.12, and sends the source again once it updates (R12)', async () => {
    const f = await potFamily(PAYDAY_MIN_APP_VERSION);
    expect(await phonesBehindPaydayPot(f.sari.database, f.h.bookId)).toEqual(["Dimas's phone"]);
    expect(await phonesBehindPayday(f.sari.database, f.h.bookId)).toEqual([]);
    await saveUntilPayday(f.sari.database, f.ws(f.sari), { ...SETTINGS, potSource: 'automatic' });
    await runSharedBookRepairs(f.sari.database, f.h.bookId);
    await f.h.settle();
    // What a 0.5.11 build holds once it applied the change: the field's clock, and the column's default.
    await f.dimas.database.execScript(`UPDATE books SET payday_pot_source = 'manual'`);
    expect((await f.read(f.dimas)).settings?.potSource).toBe('manual');
    expect(await sourceClocks(f.dimas)).toHaveLength(1);
    expect((await runSharedBookRepairs(f.sari.database, f.h.bookId)).paydayPot).toBeNull();

    // Migration 0137 on that phone as it updates, its column already there: the clock drop alone.
    const text = readFileSync(fileURLToPath(new URL('../../migrations/0137_payday_pot_source.sql', import.meta.url)), 'utf8');
    await f.dimas.database.execScript(text.replace(/^ALTER TABLE .*$/gm, ''));
    expect(await sourceClocks(f.dimas)).toEqual([]);
    f.dimas.engine = new SyncEngine(f.dimas.database, f.dimas.transport, f.dimas.keys, undefined, { appVersion: POT_BUILD, shareRecords: f.dimas.records });
    await f.h.settle();
    expect((await runSharedBookRepairs(f.sari.database, f.h.bookId)).paydayPot).toBe(1);
    await f.h.settle();
    expect((await f.read(f.dimas)).settings?.potSource).toBe('automatic');
    expect((await runSharedBookRepairs(f.sari.database, f.h.bookId)).paydayPot).toBeNull();
    expect(await phonesBehindPaydayPot(f.sari.database, f.h.bookId)).toEqual([]);
  });
});

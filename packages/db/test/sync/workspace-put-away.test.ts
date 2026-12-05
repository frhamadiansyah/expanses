import { transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  createAccount,
  createBook,
  deleteTrade,
  inBook,
  listTrades,
  migrate,
  personalBook,
  postTransaction,
  recordTrade,
  refreshAllPutAway,
  replaceTrade,
  runSharedBookRepairs,
  saveAssetProfile,
  savedAndInvestedIn,
} from '../../src/index';
import { SyncEngine } from '../../src/sync/engine';
import { type Device, Household, skipsOf } from './household';

/*
 * Each workspace's chart shows only what was recorded in that workspace (0145, owner 2 Dec 2026). Fandri and Dewi share
 * a Family workspace. Fandri also keeps a private savings account only his phone has. Every name and figure is invented.
 */

const BUILD = '0.5.18';
const OLDER = '0.5.17';
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

async function asOlderSchema(d: Device) {
  await d.database.execScript(`
    DROP TABLE shared_put_away; DROP TABLE book_accounts; DROP INDEX investment_trades_book;
    ALTER TABLE investment_trades DROP COLUMN book_id; ALTER TABLE books DROP COLUMN in_net_worth;
    DELETE FROM schema_migrations WHERE version = 145;`);
}

async function update(d: Device) {
  expect(await migrate(d.database)).toEqual([145]);
  d.engine = new SyncEngine(d.database, d.transport, d.keys, undefined, { appVersion: BUILD, shareRecords: d.records });
}

async function household(options: { dewi?: string } = {}) {
  const home = new Household();
  const fandri = await home.device('Fandri', undefined, 'IDR', BUILD);
  const dewi = await home.device('Dewi', undefined, 'IDR', options.dewi ?? BUILD);
  if (options.dewi === OLDER) await asOlderSchema(dewi);
  const personal = (await personalBook(fandri.database, fandri.ws)).id;
  const family = await createBook(fandri.database, fandri.ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  const { relayBookId } = await fandri.engine.shareBook(family, { memberId: fandri.memberId, memberName: 'Fandri', deviceName: 'Fandri’s phone' });
  home.bookId = family;
  home.relayBookId = relayBookId;
  await home.join(dewi, fandri);
  await home.settle();
  // His own: a private savings account and a bond. Hers: a savings account of her own.
  const vault = await createAccount(fandri.database, fandri.ws, { name: 'Private Tabungan', kind: 'asset', subtype: 'savings', currency: 'IDR' });
  const bond = await createAccount(fandri.database, fandri.ws, { name: 'Retail bond 2029', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(fandri.database, fandri.ws, { accountId: bond.id, assetKind: 'bond' });
  const herPot = await createAccount(dewi.database, dewi.ws, { name: 'Dewi Tabungan', kind: 'asset', subtype: 'savings', currency: 'IDR' });
  const fam = (d: Device) => inBook(d.ws, family);
  const mine = inBook(fandri.ws, personal);
  return { home, fandri, dewi, family, personal, vault: vault.id, bond: bond.id, herPot: herPot.id, fam, mine };
}

type H = Awaited<ReturnType<typeof household>>;

const read = (d: Device, ws: Parameters<typeof savedAndInvestedIn>[1]) => savedAndInvestedIn(d.database, ws, DECEMBER, { today: '2026-12-20' });
const figures = async (d: Device, ws: Parameters<typeof savedAndInvestedIn>[1]) => {
  const saved = await read(d, ws);
  return { savingsMinor: saved.savingsMinor, investmentsMinor: saved.investmentsMinor };
};

/** Money moved, in the workspace given: `file` files it there (the Add form's Transfer with a workspace open). */
const move = (d: Device, ws: Parameters<typeof postTransaction>[1], from: string, to: string, amountMinor: number, file = true) =>
  postTransaction(d.database, ws, { occurredOn: '2026-12-05', description: 'Move to savings', fileTransfer: file, lines: transferLines({ fromAccountId: from, toAccountId: to, amountMinor, currency: 'IDR' }) });

const buy = (h: H, grossMinor: number, bookId: string | undefined) =>
  recordTrade(h.fandri.database, h.fandri.ws, { accountId: h.bond, kind: 'buy', occurredOn: '2026-12-01', unitsMicro: grossMinor, grossMinor, feeMinor: 0, taxMinor: 0, cashAccountId: h.fandri.bank, bookId });

describe('a shared Family workspace on two phones', () => {
  it('his private savings stays in his Personal chart; neither phone counts it in Family', async () => {
    const h = await household();
    await move(h.fandri, h.mine, h.fandri.bank, h.vault, 2_000_000, false);
    await h.home.settle();
    expect(await figures(h.fandri, h.fam(h.fandri))).toEqual({ savingsMinor: 0, investmentsMinor: 0 });
    expect(await figures(h.dewi, h.fam(h.dewi))).toEqual({ savingsMinor: 0, investmentsMinor: 0 });
    expect(await figures(h.fandri, h.mine)).toEqual({ savingsMinor: 2_000_000, investmentsMinor: 0 });
    // Read across every workspace (no workspace open) it is still there, as before.
    expect((await read(h.fandri, h.fandri.ws)).savingsMinor).toBe(2_000_000);
  });

  it('a bond bought in Family and moves into savings recorded there count the same on both phones', async () => {
    const h = await household();
    await buy(h, 10_000_000, h.family);
    await move(h.fandri, h.fam(h.fandri), h.fandri.bank, h.vault, 500_000);
    await move(h.dewi, h.fam(h.dewi), h.dewi.bank, h.herPot, 300_000);
    await move(h.fandri, h.mine, h.fandri.bank, h.vault, 2_000_000, false);
    await h.home.settle();
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect(await skipsOf(h.fandri.database)).toEqual([]);
    const his = await figures(h.fandri, h.fam(h.fandri));
    expect(his).toEqual({ savingsMinor: 800_000, investmentsMinor: 10_000_000 });
    expect(await figures(h.dewi, h.fam(h.dewi))).toEqual(his);
    // His Personal: only the private move; the bond is Family's.
    expect(await figures(h.fandri, h.mine)).toEqual({ savingsMinor: 2_000_000, investmentsMinor: 0 });
    // No account travels: her phone holds none of his ids.
    const rows = await h.dewi.database.db.values<[string]>(sql`SELECT item_id || kind || currency FROM shared_put_away`);
    expect(JSON.stringify(rows)).not.toContain(h.vault);
    expect(JSON.stringify(rows)).not.toContain(h.bond);
  });

  it('an edited buy and a deleted one follow on her phone', async () => {
    const h = await household();
    const { tradeId } = await buy(h, 10_000_000, h.family);
    await h.home.settle();
    const edited = await replaceTrade(h.fandri.database, h.fandri.ws, tradeId, {
      accountId: h.bond,
      kind: 'buy',
      occurredOn: '2026-12-02',
      unitsMicro: 4_000_000,
      grossMinor: 4_000_000,
      feeMinor: 0,
      taxMinor: 0,
      cashAccountId: h.fandri.bank,
    });
    // An edit keeps the trade's workspace.
    expect((await listTrades(h.fandri.database, h.fandri.ws)).map((t) => t.bookId)).toEqual([h.family]);
    await h.home.settle();
    expect((await figures(h.dewi, h.fam(h.dewi))).investmentsMinor).toBe(4_000_000);
    await deleteTrade(h.fandri.database, h.fandri.ws, edited.tradeId);
    await h.home.settle();
    expect((await figures(h.dewi, h.fam(h.dewi))).investmentsMinor).toBe(0);
    expect((await figures(h.fandri, h.fam(h.fandri))).investmentsMinor).toBe(0);
    expect(await skipsOf(h.dewi.database)).toEqual([]);
  });

  it('a buy moved out of Family to Personal leaves her Family chart', async () => {
    const h = await household();
    const { tradeId } = await buy(h, 6_000_000, h.family);
    await h.home.settle();
    await replaceTrade(h.fandri.database, h.fandri.ws, tradeId, {
      accountId: h.bond,
      kind: 'buy',
      occurredOn: '2026-12-01',
      unitsMicro: 6_000_000,
      grossMinor: 6_000_000,
      feeMinor: 0,
      taxMinor: 0,
      cashAccountId: h.fandri.bank,
      bookId: h.personal,
    });
    await h.home.settle();
    expect((await figures(h.dewi, h.fam(h.dewi))).investmentsMinor).toBe(0);
    expect((await figures(h.fandri, h.mine)).investmentsMinor).toBe(6_000_000);
  });
});

describe('on opening the app', () => {
  it('a row this phone missed is written again, and reaches her phone', async () => {
    const h = await household();
    await buy(h, 7_000_000, h.family);
    await move(h.fandri, h.fam(h.fandri), h.fandri.bank, h.vault, 400_000);
    await h.home.settle();
    // As a phone that recorded them while another device kept the workspace in step: no rows here.
    await h.fandri.database.db.run(sql`DELETE FROM shared_put_away`);
    await refreshAllPutAway(h.fandri.database);
    expect(await h.fandri.database.db.values(sql`SELECT kind, amount_minor FROM shared_put_away WHERE void = 0 ORDER BY kind`)).toEqual([
      ['investment', 7_000_000],
      ['savings', 400_000],
    ]);
    await h.home.settle();
    expect(await figures(h.dewi, h.fam(h.dewi))).toEqual({ savingsMinor: 400_000, investmentsMinor: 7_000_000 });
  });
});

describe('while her phone is on 0.5.17', () => {
  it('nothing of it goes into the log and her sync goes on; once she updates, R15 sends it and the phones agree', async () => {
    const h = await household({ dewi: OLDER });
    await buy(h, 10_000_000, h.family);
    await move(h.fandri, h.fam(h.fandri), h.fandri.bank, h.vault, 500_000);
    await h.home.settle();
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).putAway).toBeNull();

    await update(h.dewi);
    await h.home.settle();
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).putAway).toBe(2);
    await h.home.settle();
    expect(await figures(h.dewi, h.fam(h.dewi))).toEqual({ savingsMinor: 500_000, investmentsMinor: 10_000_000 });
    expect(await figures(h.fandri, h.fam(h.fandri))).toEqual({ savingsMinor: 500_000, investmentsMinor: 10_000_000 });
    expect(await skipsOf(h.dewi.database)).toEqual([]);
    // Once per crossing.
    expect((await runSharedBookRepairs(h.fandri.database, h.family)).putAway).toBeNull();
  });
});

describe('R15 sends a row again from the clock it was made at (review, fix/resend-row-clock)', () => {
  const rowClock = async (d: Device) => d.database.db.values(sql`SELECT id, hlc FROM sync_field_clocks WHERE entity = 'put_away' AND field = '@row' ORDER BY id`);
  const putAwayOut = async (d: Device) =>
    (await d.database.db.values<[string]>(sql`SELECT entry_json FROM sync_outbox ORDER BY hlc`))
      .flatMap(([json]) => (JSON.parse(json) as { ops: { entity: string; id: string; op: string; clocks?: Record<string, string> }[] }).ops)
      .filter((op) => op.entity === 'put_away' && op.op === 'upsert');

  for (const [version, carried] of [['0.5.23', true], ['0.5.22', false]] as const) {
    it(`her phone read at ${version}: the clock it exists from ${carried ? 'goes with each row, and neither phone moves it' : 'is not sent: a fresh clock, as before this build'}; both phones agree`, async () => {
      const h = await household();
      await buy(h, 10_000_000, h.family);
      await move(h.fandri, h.fam(h.fandri), h.fandri.bank, h.vault, 500_000);
      await h.home.settle();
      const before = await rowClock(h.fandri);
      expect(before).toHaveLength(2);
      expect(await rowClock(h.dewi)).toEqual(before);

      // A phone newly seen (his record of who was sent the rows cleared): R15 sends his rows again.
      await h.fandri.database.db.run(sql`DELETE FROM settings WHERE key LIKE 'repair.put-away-crossed%'`);
      await h.fandri.database.db.run(sql`UPDATE book_devices SET app_version = ${version} WHERE book_id = ${h.family} AND device_id = ${h.dewi.deviceId}`);
      expect((await runSharedBookRepairs(h.fandri.database, h.family)).putAway).toBe(2);
      const out = await putAwayOut(h.fandri);
      expect(out).toHaveLength(2);
      for (const op of out) expect(op.clocks?.['@row']).toBe(carried ? before.find(([id]) => id === op.id)?.[1] : undefined);
      await h.home.settle();
      if (carried) {
        expect(await rowClock(h.fandri)).toEqual(before);
        expect(await rowClock(h.dewi)).toEqual(before);
      } else {
        expect(await rowClock(h.dewi)).toEqual(await rowClock(h.fandri));
      }
      expect(await figures(h.dewi, h.fam(h.dewi))).toEqual(await figures(h.fandri, h.fam(h.fandri)));
      expect(await skipsOf(h.dewi.database)).toEqual([]);
      // Again: nothing goes.
      expect((await runSharedBookRepairs(h.fandri.database, h.family)).putAway).toBeNull();
    });
  }
});

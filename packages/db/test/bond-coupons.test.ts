import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createAccount, deleteTrade, listBondCoupons, listTrades, recordDueCoupons, recordTrade, removeBondCoupon, saveAssetProfile, saveBondCoupon } from '../src/index';
import { setupDb } from './helpers';

const PAR = (rupiah: number) => rupiah * 1_000_000;

async function bond() {
  const { database, ws } = await setupDb();
  const bank = await createAccount(database, ws, { name: 'Everyday bank', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  const ori = await createAccount(database, ws, { name: 'Retail bond', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: ori.id, assetKind: 'bond' });
  // Rp10.000.000 of par, owned before the app.
  await recordTrade(database, ws, { accountId: ori.id, kind: 'buy', occurredOn: '2026-01-10', unitsMicro: PAR(10_000_000), grossMinor: 10_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: null });
  const terms = { accountId: ori.id, rateBps: 630, perYear: 12 as const, firstOn: '2026-08-15', maturesOn: null, taxBps: 1_000, cashAccountId: bank.id, auto: true };
  return { database, ws, bank, ori, terms };
}

const coupons = async (t: Awaited<ReturnType<typeof bond>>) =>
  (await listTrades(t.database, t.ws, { accountId: t.ori.id })).filter((trade) => trade.kind === 'income').map((trade) => [trade.occurredOn, trade.grossMinor, trade.taxMinor]);

describe('a bond’s coupons (0081)', () => {
  it('records every coupon due, each once, and moves its next payment on', async () => {
    const t = await bond();
    await saveBondCoupon(t.database, t.ws, t.terms);
    expect(await recordDueCoupons(t.database, t.ws, '2026-10-22')).toBe(3);
    expect(await coupons(t)).toEqual([
      ['2026-08-15', 52_500, 5_250],
      ['2026-09-15', 52_500, 5_250],
      ['2026-10-15', 52_500, 5_250],
    ]);
    expect((await listBondCoupons(t.database, t.ws))[t.ori.id]).toMatchObject({ firstOn: '2026-08-15', nextOn: '2026-11-15', recordFrom: '2026-11-15' });
    // Opened again the same day: nothing more is due.
    expect(await recordDueCoupons(t.database, t.ws, '2026-10-22')).toBe(0);
  });

  it('records nothing when switched off, and nothing past maturity', async () => {
    const t = await bond();
    await saveBondCoupon(t.database, t.ws, { ...t.terms, auto: false });
    expect(await recordDueCoupons(t.database, t.ws, '2026-10-22')).toBe(0);
    await saveBondCoupon(t.database, t.ws, { ...t.terms, maturesOn: '2026-09-15' });
    expect(await recordDueCoupons(t.database, t.ws, '2026-12-22')).toBe(2);
  });

  it('pays on the par held that day, and nothing once it was all sold', async () => {
    const t = await bond();
    await recordTrade(t.database, t.ws, { accountId: t.ori.id, kind: 'sell', occurredOn: '2026-09-01', unitsMicro: PAR(4_000_000), grossMinor: 4_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: t.bank.id });
    await recordTrade(t.database, t.ws, { accountId: t.ori.id, kind: 'sell', occurredOn: '2026-10-01', unitsMicro: PAR(6_000_000), grossMinor: 6_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: t.bank.id });
    await saveBondCoupon(t.database, t.ws, t.terms);
    expect(await recordDueCoupons(t.database, t.ws, '2026-10-22')).toBe(2);
    expect(await coupons(t)).toEqual([
      ['2026-08-15', 52_500, 5_250],
      ['2026-09-15', 31_500, 3_150],
    ]);
  });

  it('is only a bond’s, and refuses terms that do not hold', async () => {
    const t = await bond();
    await expect(saveBondCoupon(t.database, t.ws, { ...t.terms, accountId: t.bank.id })).rejects.toThrow(/Only a bond/);
    await expect(saveBondCoupon(t.database, t.ws, { ...t.terms, rateBps: 0 })).rejects.toThrow(/rate/);
    await expect(saveBondCoupon(t.database, t.ws, { ...t.terms, perYear: 3 as never })).rejects.toThrow(/monthly/);
    await expect(saveBondCoupon(t.database, t.ws, { ...t.terms, maturesOn: '2026-01-01' })).rejects.toThrow(/matures/);
    await saveBondCoupon(t.database, t.ws, t.terms);
    await removeBondCoupon(t.database, t.ws, t.ori.id);
    expect(await listBondCoupons(t.database, t.ws)).toEqual({});
  });

  it('keeps its first coupon as it records on, and another row saved keeps where the app stands', async () => {
    const t = await bond();
    await saveBondCoupon(t.database, t.ws, t.terms);
    await recordDueCoupons(t.database, t.ws, '2026-10-22');
    // The rate changed: the first coupon and the walk stay, and nothing is recorded again.
    await saveBondCoupon(t.database, t.ws, { ...t.terms, rateBps: 640 });
    expect((await listBondCoupons(t.database, t.ws))[t.ori.id]).toMatchObject({ firstOn: '2026-08-15', nextOn: '2026-11-15', recordFrom: '2026-11-15', payDay: 15 });
    expect(await recordDueCoupons(t.database, t.ws, '2026-10-22')).toBe(0);
  });

  it('records the ones missing when the first coupon moves earlier, passing over a payment that has its coupon', async () => {
    const t = await bond();
    await saveBondCoupon(t.database, t.ws, { ...t.terms, firstOn: '2026-09-15' });
    // July's recorded by hand, two days late.
    await recordTrade(t.database, t.ws, { accountId: t.ori.id, kind: 'income', occurredOn: '2026-07-17', unitsMicro: 0, grossMinor: 52_500, feeMinor: 0, taxMinor: 5_250, cashAccountId: t.bank.id });
    expect(await recordDueCoupons(t.database, t.ws, '2026-10-22')).toBe(2);
    await saveBondCoupon(t.database, t.ws, { ...t.terms, firstOn: '2026-06-15' });
    // June and August only: July has its own, September and October were recorded.
    expect(await recordDueCoupons(t.database, t.ws, '2026-10-22')).toBe(2);
    expect((await coupons(t)).map(([on]) => on)).toEqual(['2026-06-15', '2026-07-17', '2026-08-15', '2026-09-15', '2026-10-15']);
    expect((await listBondCoupons(t.database, t.ws))[t.ori.id]).toMatchObject({ firstOn: '2026-06-15', nextOn: '2026-11-15', recordFrom: '2026-11-15' });
  });

  it('records nothing twice when a pay day is put right', async () => {
    const t = await bond();
    await saveBondCoupon(t.database, t.ws, t.terms);
    await recordDueCoupons(t.database, t.ws, '2026-10-22');
    await saveBondCoupon(t.database, t.ws, { ...t.terms, firstOn: '2026-08-17' });
    expect(await recordDueCoupons(t.database, t.ws, '2026-10-22')).toBe(0);
    expect((await listBondCoupons(t.database, t.ws))[t.ori.id]).toMatchObject({ payDay: 17, nextOn: '2026-11-17' });
  });

  it('moves the next coupon on for one recorded by hand, and back when it is deleted (Auto-record off)', async () => {
    const t = await bond();
    await saveBondCoupon(t.database, t.ws, { ...t.terms, firstOn: '2026-11-18', cashAccountId: null, auto: false });
    const next = async () => (await listBondCoupons(t.database, t.ws))[t.ori.id]!.nextOn;
    expect(await next()).toBe('2026-11-18');
    expect(await recordDueCoupons(t.database, t.ws, '2026-12-08')).toBe(0);
    const hand = await recordTrade(t.database, t.ws, { accountId: t.ori.id, kind: 'income', occurredOn: '2026-11-18', unitsMicro: 0, grossMinor: 52_500, feeMinor: 0, taxMinor: 5_250, cashAccountId: t.bank.id });
    expect(await next()).toBe('2026-12-18');
    await deleteTrade(t.database, t.ws, hand.tradeId);
    expect(await next()).toBe('2026-11-18');
    // And the first coupon stays where it was set.
    expect((await listBondCoupons(t.database, t.ws))[t.ori.id]!.firstOn).toBe('2026-11-18');
  });

  it('reads terms saved before 0153 from the walk and the coupons already recorded', async () => {
    const t = await bond();
    await saveBondCoupon(t.database, t.ws, t.terms);
    await recordDueCoupons(t.database, t.ws, '2026-10-22');
    // As an older build leaves the row: no first coupon, the walk at November.
    await t.database.db.run(sql`UPDATE bond_coupons SET first_on = NULL`);
    expect((await listBondCoupons(t.database, t.ws))[t.ori.id]).toMatchObject({ firstOn: '2026-08-15', nextOn: '2026-11-15', recordFrom: '2026-11-15' });
    await t.database.db.run(sql`UPDATE bond_coupons SET first_on = NULL, next_on = '2026-12-15'`);
    expect(await recordDueCoupons(t.database, t.ws, '2026-12-20')).toBe(1);
    expect((await coupons(t)).map(([on]) => on)).toEqual(['2026-08-15', '2026-09-15', '2026-10-15', '2026-12-15']);
  });
});


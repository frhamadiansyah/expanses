import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  categoryTotalsBetween,
  checkLedgerIntegrity,
  createAccount,
  createCardAccount,
  deleteTrade,
  incomeInputsFor,
  listTransactions,
  listTrades,
  nativeBalances,
  pairPastIncomeTrades,
  pairPastIncomeTradesEverywhere,
  recordDueCoupons,
  recordTrade,
  replaceTrade,
  saveAssetProfile,
  saveBondCoupon,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * A coupon or a dividend paid into a money account dated before that account's start day leaves the account's balance
 * as it is (owner, 8 Dec 2026): the start day rule transfers follow, posted as a past income's balancing pair. Invented
 * figures throughout: Bank Contoh counted from 1 Oct 2026 at Rp10.000.000, Obligasi Contoh paying Rp240.000 after tax.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const PAR = (rupiah: number) => rupiah * 1_000_000;

async function world() {
  current = await setupDb();
  const { database, ws } = current;
  const bank = await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-10-01' });
  const bond = await createAccount(database, ws, { name: 'Obligasi Contoh', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
  await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-06-15', unitsMicro: PAR(40_000_000), grossMinor: 40_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: null });
  const coupon = (occurredOn: string, cashAccountId: string | null = bank.id) =>
    recordTrade(database, ws, { accountId: bond.id, kind: 'income', occurredOn, unitsMicro: 0, grossMinor: 266_667, feeMinor: 0, taxMinor: 26_667, cashAccountId });
  const balance = async (id = bank.id) => (await nativeBalances(database, ws))[id] ?? 0;
  const postedPairs = async () => (await database.db.values<[number]>(sql`SELECT COUNT(*) FROM transactions WHERE external_ref LIKE 'before-app:%' AND status = 'posted'`))[0]![0];
  return { database, ws, bank, bond, coupon, balance, postedPairs };
}

describe('a coupon dated before its bank’s start day', () => {
  it('keeps the bank still before the start day, and moves it on or after', async () => {
    const w = await world();
    await w.coupon('2026-09-10');
    expect(await w.balance()).toBe(10_000_000);
    expect(await w.postedPairs()).toBe(1);
    await w.coupon('2026-10-01');
    expect(await w.balance()).toBe(10_240_000);
    expect(await w.postedPairs()).toBe(1);
    expect(await checkLedgerIntegrity(w.database, w.ws)).toEqual([]);
  });

  it('the list marks it, and its pair is never a row of its own', async () => {
    const w = await world();
    const { transactionId } = await w.coupon('2026-09-10');
    const rows = await listTransactions(w.database, w.ws, { accountId: w.bank.id });
    const row = rows.find((tx) => tx.id === transactionId)!;
    expect(row.past).toBe(true);
    expect(row.pastAccountIds).toEqual([w.bank.id]);
    expect(rows.filter((tx) => tx.externalRef?.startsWith('before-app:'))).toEqual([]);
  });

  it('an edit decides again by its date and account; a delete takes the pair with it', async () => {
    const w = await world();
    const first = await w.coupon('2026-09-10');
    const input = { accountId: w.bond.id, kind: 'income' as const, unitsMicro: 0, grossMinor: 266_667, feeMinor: 0, taxMinor: 26_667, cashAccountId: w.bank.id };
    // Moved after the start day: the pair goes, the bank takes the coupon.
    const later = await replaceTrade(w.database, w.ws, first.tradeId, { ...input, occurredOn: '2026-10-10' });
    expect(await w.balance()).toBe(10_240_000);
    expect(await w.postedPairs()).toBe(0);
    // Back before it: a pair again.
    const earlier = await replaceTrade(w.database, w.ws, later.tradeId, { ...input, occurredOn: '2026-08-10' });
    expect(await w.balance()).toBe(10_000_000);
    expect(await w.postedPairs()).toBe(1);
    // Into a wallet counted from long before: it moves the wallet, and the bank has nothing of it.
    const wallet = await createAccount(w.database, w.ws, { name: 'Dompet Contoh', kind: 'asset', subtype: 'ewallet', currency: 'IDR', openingBalanceMinor: 500_000, openedOn: '2026-01-01' });
    const moved = await replaceTrade(w.database, w.ws, earlier.tradeId, { ...input, occurredOn: '2026-08-10', cashAccountId: wallet.id });
    expect(await w.balance()).toBe(10_000_000);
    expect(await w.balance(wallet.id)).toBe(740_000);
    expect(await w.postedPairs()).toBe(0);
    // Back into the bank before its start, then deleted: the pair goes with it.
    const back = await replaceTrade(w.database, w.ws, moved.tradeId, { ...input, occurredOn: '2026-08-10' });
    expect(await w.postedPairs()).toBe(1);
    await deleteTrade(w.database, w.ws, back.tradeId);
    expect(await w.postedPairs()).toBe(0);
    expect(await w.balance()).toBe(10_000_000);
    expect(await checkLedgerIntegrity(w.database, w.ws)).toEqual([]);
  });

  it('still counts as income everywhere: income totals, the tax report and the bond’s own payments', async () => {
    const w = await world();
    for (const on of ['2026-07-10', '2026-08-10', '2026-09-10', '2026-10-10', '2026-11-10']) await w.coupon(on);
    expect(await w.balance()).toBe(10_480_000);
    const income = await categoryTotalsBetween(w.database, w.ws, 'income', '2026-01-01', '2026-12-31');
    // Net of the tax withheld (owner, 8 Dec 2026, option A): what reached the bank. The tax report keeps the gross.
    expect(Math.abs(income.reduce((sum, row) => sum + row.amountBaseMinor, 0))).toBe(5 * 240_000);
    const tax = await incomeInputsFor(w.database, w.ws, 2026);
    expect(tax.reduce((sum, row) => sum + row.grossMinor, 0)).toBe(5 * 266_667);
    expect((await listTrades(w.database, w.ws, { accountId: w.bond.id })).filter((trade) => trade.kind === 'income')).toHaveLength(5);
  });

  it('auto-recorded coupons from a past Next coupon date: the ones before the start day keep the bank still', async () => {
    const w = await world();
    await saveBondCoupon(w.database, w.ws, { accountId: w.bond.id, rateBps: 800, perYear: 12, firstOn: '2026-07-10', maturesOn: null, taxBps: 1_000, cashAccountId: w.bank.id, auto: true });
    expect(await recordDueCoupons(w.database, w.ws, '2026-11-20')).toBe(5);
    // Rp40.000.000 at 8% a year, monthly: Rp266.667 before tax, Rp240.000 after. Oct and Nov move the bank.
    expect(await w.balance()).toBe(10_480_000);
    expect(await w.postedPairs()).toBe(3);
  });

  it('a card or a holding never takes the pair', async () => {
    const w = await world();
    const card = await createCardAccount(w.database, w.ws, { name: 'Kartu Contoh', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 0, openedOn: '2026-10-01' });
    const broker = await createAccount(w.database, w.ws, { name: 'RDN Contoh', kind: 'asset', subtype: 'fund', currency: 'IDR', openingBalanceMinor: 1_000_000, openedOn: '2026-10-01' });
    await w.coupon('2026-09-10', card.id);
    await w.coupon('2026-09-10', broker.id);
    expect(await w.postedPairs()).toBe(0);
    expect(await pairPastIncomeTrades(w.database, w.ws)).toBe(0);
    expect(await w.postedPairs()).toBe(0);
  });

  it('a dividend into a bank before its start day keeps the bank still', async () => {
    const w = await world();
    const share = await createAccount(w.database, w.ws, { name: 'Saham Contoh', kind: 'asset', subtype: 'investment', currency: 'IDR' });
    await saveAssetProfile(w.database, w.ws, { accountId: share.id, assetKind: 'stock' });
    await recordTrade(w.database, w.ws, { accountId: share.id, kind: 'buy', occurredOn: '2026-03-02', unitsMicro: 500_000_000, grossMinor: 4_150_000, feeMinor: 0, taxMinor: 0, cashAccountId: null });
    await recordTrade(w.database, w.ws, { accountId: share.id, kind: 'income', occurredOn: '2026-05-21', unitsMicro: 0, grossMinor: 137_500, feeMinor: 0, taxMinor: 13_750, cashAccountId: w.bank.id });
    expect(await w.balance()).toBe(10_000_000);
    await recordTrade(w.database, w.ws, { accountId: share.id, kind: 'income', occurredOn: '2026-11-21', unitsMicro: 0, grossMinor: 137_500, feeMinor: 0, taxMinor: 13_750, cashAccountId: w.bank.id });
    expect(await w.balance()).toBe(10_123_750);
  });
});

describe('coupons recorded before this build', () => {
  /** Takes away every pair, as a build before 8 Dec 2026 never posted one. */
  const asBefore = async (w: Awaited<ReturnType<typeof world>>) => {
    await w.database.db.run(sql`DELETE FROM entries WHERE transaction_id IN (SELECT id FROM transactions WHERE external_ref LIKE 'before-app:%')`);
    await w.database.db.run(sql`DELETE FROM transactions WHERE external_ref LIKE 'before-app:%'`);
  };

  it('get their pair once, however often the open runs', async () => {
    const w = await world();
    for (const on of ['2026-07-10', '2026-08-10', '2026-09-10', '2026-10-10']) await w.coupon(on);
    await asBefore(w);
    expect(await w.balance()).toBe(10_960_000);
    expect(await pairPastIncomeTrades(w.database, w.ws)).toBe(3);
    expect(await w.balance()).toBe(10_240_000);
    expect(await pairPastIncomeTrades(w.database, w.ws)).toBe(0);
    expect(await pairPastIncomeTradesEverywhere(w.database)).toBe(0);
    expect(await w.postedPairs()).toBe(3);
    expect(await w.balance()).toBe(10_240_000);
    // Income still counts as it did.
    const income = await categoryTotalsBetween(w.database, w.ws, 'income', '2026-01-01', '2026-12-31');
    expect(Math.abs(income.reduce((sum, row) => sum + row.amountBaseMinor, 0))).toBe(4 * 240_000);
    expect(await checkLedgerIntegrity(w.database, w.ws)).toEqual([]);
  });

  it('a pair left beside an income no longer posted is taken away', async () => {
    const w = await world();
    const { tradeId, transactionId } = await w.coupon('2026-09-10');
    // Another device deleted the coupon before this one's pair reached it: the rows meet with the coupon void here and
    // its pair still posted.
    await w.database.db.run(sql`UPDATE transactions SET status = 'void' WHERE id = ${transactionId}`);
    await w.database.db.run(sql`UPDATE investment_trades SET status = 'deleted' WHERE id = ${tradeId}`);
    expect(await w.balance()).toBe(9_760_000);
    expect(await pairPastIncomeTrades(w.database, w.ws)).toBe(0);
    expect(await w.balance()).toBe(10_000_000);
    expect(await w.postedPairs()).toBe(0);
  });
});

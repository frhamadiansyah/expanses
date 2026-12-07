import { expenseLines, payTopDown, refundLines, statementCycleFor, transferLines, uuidv7 } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cardCashbackCategory,
  type CardStatement,
  cardStatement,
  createAccount,
  createCardAccount,
  listAccounts,
  nativeBalances,
  payCardPurchases,
  postTransaction,
  replaceTransaction,
  saveCardTerms,
  voidTransaction,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';
import { exchange, linkedPair, sameRows } from './self/devices';

/*
 * The statement's Pay, several purchases ticked, the amount typed (owner, 7 Dec 2026, option A). Less than their total
 * pays them in the statement's order, top down: those it reaches the end of are paid, the one where it runs out is paid
 * in part (0130, how much stored, 0152), the rest stay unpaid. More pays them all and the extra is an ordinary card
 * payment, as with one purchase. Invented card, shops, figures and record times throughout.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 24, 2, 0, 0);
/** An id recorded `minutes` after T0: what decides which purchase a lump payment pays first. */
const at = (minutes: number) => uuidv7(T0 + minutes * MIN);

const NOVEMBER = statementCycleFor('2026-11-20', 20); // 21 Oct – 20 Nov
const DECEMBER = statementCycleFor('2026-12-20', 20); // 21 Nov – 20 Dec
const TODAY = '2026-11-26';

async function card() {
  current = await setupDb();
  const { database, ws } = current;
  const visa = await createCardAccount(database, ws, { name: 'Kartu Contoh', subtype: 'credit_card', currency: 'IDR' });
  await saveCardTerms(database, ws, { accountId: visa.id, statementDay: 20, dueDay: 5, creditLimitMinor: null, annualFeeMinor: null });
  const bank = await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  const shopping = (await listAccounts(database, ws)).find((a) => a.systemKey === 'household.groceries')!.id;
  const cashbackCategory = await cardCashbackCategory(database, ws);
  const buyInput = (occurredOn: string, description: string, amountMinor: number) => ({
    occurredOn,
    description,
    lines: expenseLines({ categoryAccountId: shopping, paymentAccountId: visa.id, amountMinor, currency: 'IDR' }),
  });
  const buy = (occurredOn: string, description: string, amountMinor: number, id?: string) =>
    postTransaction(database, ws, { ...(id ? { id } : {}), ...buyInput(occurredOn, description, amountMinor) });
  const cashback = (occurredOn: string, amountMinor: number) =>
    postTransaction(database, ws, { occurredOn, description: 'Cashback Contoh', lines: refundLines({ categoryAccountId: cashbackCategory, paymentAccountId: visa.id, amountMinor, currency: 'IDR' }) });
  const payInput = (occurredOn: string, amountMinor: number) => ({
    occurredOn,
    description: 'Card payment',
    lines: transferLines({ fromAccountId: bank.id, toAccountId: visa.id, amountMinor, currency: 'IDR' }),
  });
  const lump = (occurredOn: string, amountMinor: number, id?: string) => postTransaction(database, ws, { ...(id ? { id } : {}), ...payInput(occurredOn, amountMinor) });
  const pay = (ids: string[], more: { payMinor?: number; amountsMinor?: Record<string, number> } = {}) =>
    payCardPurchases(database, ws, { cardAccountId: visa.id, fromAccountId: bank.id, occurredOn: TODAY, purchaseTransactionIds: ids, today: TODAY, ...more });
  const statement = (cycle = DECEMBER) => cardStatement(database, ws, visa.id, cycle, TODAY);
  const line = async (id: string, cycle = DECEMBER) => (await statement(cycle)).lines.find((l) => l.transactionId === id && !l.instalment)!;
  const owed = async () => -((await nativeBalances(database, ws))[visa.id] ?? 0) || 0;
  /** Every part a payment paid: a 0130 row (its amount the payment's own, null) or a 0152 row with its amount. */
  const parts = () =>
    database.db.values<[string, string, number | null]>(sql`
      SELECT payment_transaction_id, purchase_transaction_id, NULL FROM card_part_payments
      UNION ALL SELECT payment_transaction_id, purchase_transaction_id, amount_minor FROM card_payment_parts ORDER BY 1, 2`);
  const settled = () => database.db.values<[string, string]>(sql`SELECT purchase_transaction_id, payment_transaction_id FROM card_settlements ORDER BY 1`);
  return { database, ws, visa, bank, cashbackCategory, buy, buyInput, cashback, lump, payInput, pay, statement, line, owed, parts, settled };
}

/**
 * What a statement says was paid of its charges: each settled one whole, and what the card's payments cover of the
 * rest. On a card where every charge and payment is on one statement, that must be exactly what was paid into it.
 */
function accountedFor(s: CardStatement): number {
  const charges = s.lines.filter((l) => l.countedMinor > 0);
  return charges.reduce((sum, l) => sum + (l.paidBy ? l.countedMinor : (s.cover[l.key]?.coveredMinor ?? 0)), 0);
}

/** What the statement still shows to pay: what is left of each charge not settled. */
function shownLeft(s: CardStatement): number {
  return s.lines.filter((l) => l.countedMinor > 0 && !l.paidBy).reduce((sum, l) => sum + (s.cover[l.key]?.leftMinor ?? l.countedMinor), 0);
}

/** The mockup's three purchases, recorded first, and nothing else on the card. */
async function three(c: Awaited<ReturnType<typeof card>>) {
  const sepatu = await c.buy('2026-11-22', 'Toko Sepatu Contoh', 450_000, at(0));
  const kopi = await c.buy('2026-11-23', 'Kedai Kopi Contoh', 85_000, at(1));
  const apotek = await c.buy('2026-11-24', 'Apotek Contoh', 215_000, at(2));
  return { sepatu, kopi, apotek };
}

/**
 * The owner's concern (7 Dec 2026): the three purchases, a Rp 2.000 lump payment recorded after them that covers part of
 * the first, and an older purchase recorded after the lump (so the lump never reached it), not ticked.
 */
async function withLump() {
  const c = await card();
  const t = await three(c);
  const lump = await c.lump('2026-11-24', 2_000, at(10));
  const older = await c.buy('2026-11-21', 'Warung Lama Contoh', 100_000, at(60));
  return { ...c, ...t, lump, older };
}

describe('the owner’s double-count check: a purchase a lump payment covered part of, paid with others', () => {
  it('before paying: the lump covers Rp 2.000 of the first purchase, so Pay opens at Rp 748.000', async () => {
    const c = await withLump();
    const s = await c.statement();
    expect(s.cover[c.sepatu]).toMatchObject({ coveredMinor: 2_000, leftMinor: 448_000, creditKey: c.lump });
    expect(s.cover[c.older]).toMatchObject({ coveredMinor: 0, leftMinor: 100_000 });
    expect(accountedFor(s)).toBe(2_000);
  });

  it('paid at what is left (Rp 748.000): covered sums to what was paid, the older purchase still owed whole', async () => {
    const c = await withLump();
    const payment = await c.pay([c.sepatu, c.kopi, c.apotek], { amountsMinor: { [c.sepatu]: 448_000 } });
    const s = await c.statement();
    // The lump-covered purchase is not settled: the lump's Rp 2.000 stays on it, and this payment pays it the Rp 448.000
    // that left, as a part (never an ordinary credit an older purchase could take).
    expect((await c.line(c.sepatu)).paidBy).toBeNull();
    expect(s.cover[c.sepatu]).toMatchObject({ whole: true, coveredMinor: 450_000 });
    expect(s.cover[c.sepatu]!.creditKeys).toEqual([payment, c.lump]);
    expect(await c.parts()).toEqual([[payment, c.sepatu, 448_000]]);
    expect((await c.line(c.kopi)).paidBy?.transactionId).toBe(payment);
    expect((await c.line(c.apotek)).paidBy?.transactionId).toBe(payment);
    expect(s.cover[c.older]).toMatchObject({ coveredMinor: 0, leftMinor: 100_000 });
    // 748.000 + 2.000 paid in; 750.000 shown paid; the card owes the older purchase and nothing else.
    expect(accountedFor(s)).toBe(750_000);
    expect(await c.owed()).toBe(100_000);
    expect(shownLeft(s)).toBe(100_000);
  });

  it('typed Rp 750.000: the three paid, the Rp 2.000 extra and the Rp 2.000 lump both counted once', async () => {
    const c = await withLump();
    const payment = await c.pay([c.sepatu, c.kopi, c.apotek], { amountsMinor: { [c.sepatu]: 448_000 }, payMinor: 750_000 });
    const s = await c.statement();
    expect(s.cover[c.sepatu]).toMatchObject({ whole: true, coveredMinor: 450_000 });
    expect((await c.line(c.kopi)).paidBy?.transactionId).toBe(payment);
    expect((await c.line(c.apotek)).paidBy?.transactionId).toBe(payment);
    // The extra goes to the card's other purchases: the older one.
    expect(s.cover[c.older]).toMatchObject({ coveredMinor: 2_000, leftMinor: 98_000, creditKey: payment });
    expect(accountedFor(s)).toBe(752_000);
    expect(await c.owed()).toBe(98_000);
    expect(shownLeft(s)).toBe(98_000);
    expect(await c.parts()).toEqual([[payment, c.sepatu, 448_000]]);
  });
});

describe('several purchases, less than their total: top down', () => {
  it('the mockup: Rp 500.000 pays Toko Sepatu, Rp 50.000 of Kedai Kopi, nothing of Apotek', async () => {
    const c = await card();
    const t = await three(c);
    const payment = await c.pay([t.sepatu, t.kopi, t.apotek], { payMinor: 500_000 });
    const s = await c.statement();
    expect((await c.line(t.sepatu)).paidBy?.transactionId).toBe(payment);
    expect((await c.line(t.kopi)).paidBy).toBeNull();
    expect((await c.line(t.apotek)).paidBy).toBeNull();
    expect(s.cover[t.kopi]).toMatchObject({ coveredMinor: 50_000, leftMinor: 35_000, whole: false, creditKey: payment });
    expect(s.cover[t.apotek]).toMatchObject({ coveredMinor: 0, leftMinor: 215_000 });
    expect(await c.settled()).toEqual([[t.sepatu, payment]]);
    expect(await c.parts()).toEqual([[payment, t.kopi, 50_000]]);
    expect(await c.owed()).toBe(250_000);
    expect(shownLeft(s)).toBe(250_000);
    expect(accountedFor(s)).toBe(500_000);
  });

  it('pays the ticked ones in order even with an older purchase not ticked', async () => {
    const c = await card();
    const older = await c.buy('2026-11-21', 'Warung Lama Contoh', 100_000);
    const t = await three(c);
    const payment = await c.pay([t.kopi, t.apotek], { payMinor: 100_000 });
    const s = await c.statement();
    expect((await c.line(t.kopi)).paidBy?.transactionId).toBe(payment);
    expect(s.cover[t.apotek]).toMatchObject({ coveredMinor: 15_000, leftMinor: 200_000 });
    expect(s.cover[older]).toMatchObject({ coveredMinor: 0, leftMinor: 100_000 });
    expect(shownLeft(s)).toBe(await c.owed());
  });

  it('running out exactly at a purchase’s end: no part row, the rest untouched', async () => {
    const c = await card();
    const t = await three(c);
    const payment = await c.pay([t.sepatu, t.kopi, t.apotek], { payMinor: 535_000 });
    expect(await c.settled()).toEqual([[t.kopi, payment], [t.sepatu, payment]].sort());
    expect(await c.parts()).toEqual([]);
    expect((await c.statement()).cover[t.apotek]).toMatchObject({ coveredMinor: 0 });
    expect(await c.owed()).toBe(215_000);
  });

  it('less than the first: the first paid in part, as with one purchase; the amount stored is the whole payment', async () => {
    const c = await card();
    const t = await three(c);
    const payment = await c.pay([t.sepatu, t.kopi, t.apotek], { payMinor: 100_000 });
    expect(await c.settled()).toEqual([]);
    // One purchase's part is the whole payment: stored as before 0152, nothing new written.
    expect(await c.parts()).toEqual([[payment, t.sepatu, null]]);
    expect((await c.statement()).cover[t.sepatu]).toMatchObject({ coveredMinor: 100_000, leftMinor: 350_000 });
  });

  it('with the lump: the lump-covered purchase paid for what was left of it, the money running out on the last', async () => {
    const c = await withLump();
    const payment = await c.pay([c.sepatu, c.kopi, c.apotek], { amountsMinor: { [c.sepatu]: 448_000 }, payMinor: 600_000 });
    const s = await c.statement();
    // Paid whole, but stays covered by payments (the lump's 2.000 and 448.000 of this one), as with one purchase.
    expect((await c.line(c.sepatu)).paidBy).toBeNull();
    expect(s.cover[c.sepatu]).toMatchObject({ whole: true, coveredMinor: 450_000 });
    expect((await c.line(c.kopi)).paidBy?.transactionId).toBe(payment);
    // 600.000 − 448.000 − 85.000 = 67.000 of Apotek.
    expect(s.cover[c.apotek]).toMatchObject({ coveredMinor: 67_000, leftMinor: 148_000, whole: false });
    expect(s.cover[c.older]).toMatchObject({ coveredMinor: 0, leftMinor: 100_000 });
    expect(await c.parts()).toEqual([[payment, c.sepatu, 448_000], [payment, c.apotek, 67_000]].sort((x, y) => String(x[1]).localeCompare(String(y[1]))));
    expect(accountedFor(s)).toBe(602_000);
    expect(await c.owed()).toBe(248_000);
    expect(shownLeft(s)).toBe(248_000);
  });

  it('ticked again later, the part-paid one pays its rest and is settled', async () => {
    const c = await card();
    const t = await three(c);
    await c.pay([t.sepatu, t.kopi, t.apotek], { payMinor: 500_000 });
    const left = (await c.statement()).cover[t.kopi]!.leftMinor;
    const rest = await c.pay([t.kopi, t.apotek], { amountsMinor: { [t.kopi]: left } });
    expect((await c.line(t.kopi)).paidBy?.transactionId).toBe(rest);
    expect((await c.line(t.apotek)).paidBy?.transactionId).toBe(rest);
    expect(await c.owed()).toBe(0);
  });

  it('deleting the payment makes all three owed again', async () => {
    const c = await card();
    const t = await three(c);
    const payment = await c.pay([t.sepatu, t.kopi, t.apotek], { payMinor: 500_000 });
    await voidTransaction(c.database, c.ws, payment);
    const s = await c.statement();
    for (const id of [t.sepatu, t.kopi, t.apotek]) expect(s.lines.find((l) => l.transactionId === id)!.paidBy).toBeNull();
    expect(shownLeft(s)).toBe(750_000);
  });

  it('edited smaller, the part shrinks with it; the settled purchase stays settled, as any statement payment edited', async () => {
    const c = await card();
    const t = await three(c);
    const payment = await c.pay([t.sepatu, t.kopi, t.apotek], { payMinor: 500_000 });
    await replaceTransaction(c.database, c.ws, payment, c.payInput(TODAY, 470_000));
    const s = await c.statement();
    // Never more of Kedai Kopi than the payment has beside what it settled.
    expect(s.cover[t.kopi]).toMatchObject({ coveredMinor: 20_000, leftMinor: 65_000 });
    expect(shownLeft(s)).toBe(await c.owed());
  });
});

describe('several purchases with money back, an amount typed', () => {
  /** A card whose previous bill is still owed: this statement's cashback went to it, so on this statement it stands. */
  async function previousOwed() {
    const c = await card();
    await c.buy('2026-11-05', 'Toko Lama Contoh', 100_000);
    const a = await c.buy('2026-11-22', 'Toko Satu Contoh', 50_000);
    const b = await c.buy('2026-11-23', 'Toko Dua Contoh', 30_000);
    const back = await c.cashback('2026-11-24', 20_000);
    return { ...c, a, b, back };
  }

  it('takes the money back off first, then pays top down: Rp 40.000 pays the first and Rp 10.000 of the second', async () => {
    const c = await previousOwed();
    const payment = await c.pay([c.a, c.b, c.back], { payMinor: 40_000 });
    const s = await c.statement();
    expect((await c.line(c.a)).paidBy?.transactionId).toBe(payment);
    expect((await c.line(c.back)).paidBy?.transactionId).toBe(payment);
    expect((await c.line(c.b)).paidBy).toBeNull();
    expect(s.cover[c.b]).toMatchObject({ coveredMinor: 10_000, leftMinor: 20_000 });
    expect(await c.parts()).toEqual([[payment, c.b, 10_000]]);
    // 100.000 from before + 80.000 − 20.000 − 40.000.
    expect(await c.owed()).toBe(120_000);
  });

  it('more than the purchases less the money back: all settled, the extra an ordinary payment', async () => {
    const c = await previousOwed();
    const payment = await c.pay([c.a, c.b, c.back], { payMinor: 70_000 });
    for (const id of [c.a, c.b, c.back]) expect((await c.line(id)).paidBy?.transactionId).toBe(payment);
    expect(await c.parts()).toEqual([]);
    expect(await c.owed()).toBe(90_000);
  });

  it('one purchase with money back, less: paid in part, the money back used', async () => {
    const c = await previousOwed();
    const payment = await c.pay([c.a, c.back], { payMinor: 10_000 });
    expect((await c.line(c.back)).paidBy?.transactionId).toBe(payment);
    expect((await c.statement()).cover[c.a]).toMatchObject({ coveredMinor: 30_000, leftMinor: 20_000 });
    expect(await c.parts()).toEqual([[payment, c.a, 30_000]]);
  });

  it('the money back it used cannot be cut afterwards: the part paid with it counts as used', async () => {
    const c = await previousOwed();
    await c.pay([c.a, c.b, c.back], { payMinor: 40_000 });
    await expect(voidTransaction(c.database, c.ws, c.back)).rejects.toMatchObject({ code: 'MONEY_BACK_USED' });
    // Rp 15.000 would still cover what the settled purchase lacks (Rp 10.000), but not the Rp 10.000 part beside it.
    const smaller = { occurredOn: '2026-11-24', description: 'Cashback Contoh', lines: refundLines({ categoryAccountId: c.cashbackCategory, paymentAccountId: c.visa.id, amountMinor: 15_000, currency: 'IDR' }) };
    await expect(replaceTransaction(c.database, c.ws, c.back, smaller)).rejects.toMatchObject({ code: 'MONEY_BACK_USED' });
  });
});

describe('what is refused', () => {
  it('nothing, or less than nothing', async () => {
    const c = await card();
    const t = await three(c);
    for (const payMinor of [0, -1, 1.5]) await expect(c.pay([t.sepatu, t.kopi], { payMinor })).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
    expect(await c.owed()).toBe(750_000);
  });

  it('November untouched: the old statement reads as before', async () => {
    const c = await card();
    const t = await three(c);
    await c.pay([t.sepatu, t.kopi, t.apotek], { payMinor: 500_000 });
    expect((await c.statement(NOVEMBER)).lines).toEqual([]);
  });
});

describe('on the owner’s other linked device', () => {
  it('the stored part travels with the payment, and the Mac reads the statement exactly as the phone does', async () => {
    let cardId = '';
    let bankId = '';
    let groceries = '';
    const { phone, mac } = await linkedPair(async (t) => {
      const visa = await createCardAccount(t.database, t.ws, { name: 'Kartu Contoh', subtype: 'credit_card', currency: 'IDR' });
      await saveCardTerms(t.database, t.ws, { accountId: visa.id, statementDay: 20, dueDay: 5, creditLimitMinor: null, annualFeeMinor: null });
      bankId = (await createAccount(t.database, t.ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
      groceries = (await listAccounts(t.database, t.ws)).find((a) => a.systemKey === 'household.groceries')!.id;
      cardId = visa.id;
    });
    const buy = (occurredOn: string, description: string, amountMinor: number) =>
      postTransaction(phone.database, phone.ws, { occurredOn, description, lines: expenseLines({ categoryAccountId: groceries, paymentAccountId: cardId, amountMinor, currency: 'IDR' }) });
    const ids = [await buy('2026-11-22', 'Toko Sepatu Contoh', 450_000), await buy('2026-11-23', 'Kedai Kopi Contoh', 85_000), await buy('2026-11-24', 'Apotek Contoh', 215_000)];
    await payCardPurchases(phone.database, phone.ws, { cardAccountId: cardId, fromAccountId: bankId, occurredOn: TODAY, purchaseTransactionIds: ids, today: TODAY, payMinor: 500_000 });
    const results = await exchange(phone, mac);
    expect(results.every((r) => r.status === 'applied')).toBe(true);
    expect(await sameRows(phone, mac)).toEqual([]);
    const coverOn = async (d: typeof phone) => (await cardStatement(d.database, d.ws, cardId, DECEMBER, TODAY)).cover;
    const [p, m] = [await coverOn(phone), await coverOn(mac)];
    expect(m).toEqual(p);
    expect(p[ids[1]!]).toMatchObject({ coveredMinor: 50_000, leftMinor: 35_000 });
  });
});

describe('a ticked purchase a lump payment covered part of: the screen’s outcome is the statement’s (review, 7 Dec 2026)', () => {
  /** Z unticked and older, recorded after the lump; A and B recorded before it, the lump covering Rp 40.000 of A. */
  async function zab() {
    const c = await card();
    const a = await c.buy('2026-11-22', 'Toko A Contoh', 100_000, at(0));
    const b = await c.buy('2026-11-23', 'Toko B Contoh', 100_000, at(1));
    const lump = await c.lump('2026-11-24', 40_000, at(10));
    const z = await c.buy('2026-11-21', 'Toko Z Contoh', 50_000, at(60));
    return { ...c, a, b, z, lump };
  }

  it('before: the lump covers Rp 40.000 of A, Z untouched', async () => {
    const c = await zab();
    const s = await c.statement();
    expect(s.cover[c.a]).toMatchObject({ coveredMinor: 40_000, leftMinor: 60_000 });
    expect(s.cover[c.z]).toMatchObject({ coveredMinor: 0 });
  });

  for (const [what, payMinor, left] of [
    ['typed less (Rp 100.000): A paid, B Rp 60.000 left', 100_000, { a: 0, b: 60_000, z: 50_000 }],
    ['the exact total (Rp 160.000): A and B paid', undefined, { a: 0, b: 0, z: 50_000 }],
    ['typed more (Rp 180.000): A and B paid, the extra to Z', 180_000, { a: 0, b: 0, z: 30_000 }],
  ] as const) {
    it(what, async () => {
      const c = await zab();
      await c.pay([c.a, c.b], { amountsMinor: { [c.a]: 60_000 }, ...(payMinor === undefined ? {} : { payMinor }) });
      const s = await c.statement();
      const leftOf = (id: string) => (s.lines.find((l) => l.transactionId === id)!.paidBy ? 0 : (s.cover[id]?.leftMinor ?? 0));
      expect({ a: leftOf(c.a), b: leftOf(c.b), z: leftOf(c.z) }).toEqual(left);
      // What the Pay screen said of each ticked purchase (payTopDown, its rule) is what the statement says after.
      for (const share of payTopDown([{ id: c.a, leftMinor: 60_000 }, { id: c.b, leftMinor: 100_000 }], payMinor ?? 160_000).shares) {
        expect(leftOf(share.id)).toBe(share.leftMinor);
      }
      expect(shownLeft(s)).toBe(await c.owed());
    });
  }

  it('on an earlier statement owed: A’s share still goes to A, not to the older bill', async () => {
    const c = await card();
    const old = await c.buy('2026-11-10', 'Toko Lama Contoh', 50_000, at(0));
    const a = await c.buy('2026-11-22', 'Toko A Contoh', 100_000, at(1));
    const b = await c.buy('2026-11-23', 'Toko B Contoh', 100_000, at(2));
    // The lump pays the older bill first, then 40.000 of A.
    await c.lump('2026-11-24', 90_000, at(10));
    expect((await c.statement()).cover[a]).toMatchObject({ coveredMinor: 40_000, leftMinor: 60_000 });
    await c.pay([a, b], { amountsMinor: { [a]: 60_000 }, payMinor: 100_000 });
    const s = await c.statement();
    expect(s.cover[a]).toMatchObject({ whole: true });
    expect(s.cover[b]).toMatchObject({ coveredMinor: 40_000, leftMinor: 60_000 });
    expect((await c.statement(NOVEMBER)).cover[old]).toMatchObject({ whole: true });
    expect(await c.owed()).toBe(60_000);
  });

  it('an older bill recorded after the payment never takes this payment’s share of A, only the lump’s', async () => {
    const c = await card();
    const a = await c.buy('2026-11-22', 'Toko A Contoh', 100_000, at(0));
    const b = await c.buy('2026-11-23', 'Toko B Contoh', 100_000, at(1));
    await c.lump('2026-11-24', 40_000, at(10));
    await c.pay([a, b], { amountsMinor: { [a]: 60_000 }, payMinor: 100_000 });
    // Recorded now, dated on November's statement: a bank clears the older bill first, from the ordinary credit (the
    // lump). This payment's Rp 60.000 stays on A, its Rp 40.000 on B.
    const old = await c.buy('2026-11-10', 'Toko Lama Contoh', 50_000);
    const s = await c.statement();
    expect(s.cover[a]).toMatchObject({ coveredMinor: 60_000, leftMinor: 40_000 });
    expect(s.cover[b]).toMatchObject({ coveredMinor: 40_000, leftMinor: 60_000 });
    expect((await c.statement(NOVEMBER)).cover[old]).toMatchObject({ coveredMinor: 40_000, leftMinor: 10_000 });
    // 250.000 charged, 140.000 paid: 10.000 + 40.000 + 60.000 shown.
    expect(await c.owed()).toBe(110_000);
  });
});

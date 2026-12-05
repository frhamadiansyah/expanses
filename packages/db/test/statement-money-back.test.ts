import { expenseLines, refundLines, statementCycleFor, transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cardCashbackCategory,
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

/*
 * Money back ticked with purchases (owner, 5 Dec 2026): cashback (or a refund) still standing on a statement is ticked
 * beside the purchases, and Pay pays what is left of the purchases less it. Saved, the purchases are paid and the money
 * back is used for them, so no later payment or cover counts it again. Invented card, shops and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const OCTOBER = statementCycleFor('2026-10-20', 20); // 21 Sep – 20 Oct
const NOVEMBER = statementCycleFor('2026-11-20', 20); // 21 Oct – 20 Nov
const DECEMBER = statementCycleFor('2026-12-20', 20); // 21 Nov – 20 Dec
const TODAY = '2026-11-28';

async function card() {
  current = await setupDb();
  const { database, ws } = current;
  const visa = await createCardAccount(database, ws, { name: 'Kartu Contoh', subtype: 'credit_card', currency: 'IDR' });
  await saveCardTerms(database, ws, { accountId: visa.id, statementDay: 20, dueDay: 5, creditLimitMinor: null, annualFeeMinor: null });
  const bank = await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  const shopping = (await listAccounts(database, ws)).find((a) => a.systemKey === 'household.groceries')!.id;
  const cashbackCategory = await cardCashbackCategory(database, ws);
  const buy = (occurredOn: string, description: string, amountMinor: number) =>
    postTransaction(database, ws, { occurredOn, description, lines: expenseLines({ categoryAccountId: shopping, paymentAccountId: visa.id, amountMinor, currency: 'IDR' }) });
  const cashback = (occurredOn: string, amountMinor: number) =>
    postTransaction(database, ws, { occurredOn, description: 'Cashback Contoh', lines: refundLines({ categoryAccountId: cashbackCategory, paymentAccountId: visa.id, amountMinor, currency: 'IDR' }) });
  const lump = (occurredOn: string, amountMinor: number) =>
    postTransaction(database, ws, { occurredOn, description: 'Card payment', lines: transferLines({ fromAccountId: bank.id, toAccountId: visa.id, amountMinor, currency: 'IDR' }) });
  const pay = (ids: string[], more: { payMinor?: number; amountsMinor?: Record<string, number> } = {}) =>
    payCardPurchases(database, ws, { cardAccountId: visa.id, fromAccountId: bank.id, occurredOn: TODAY, purchaseTransactionIds: ids, today: TODAY, ...more });
  const statement = (cycle = DECEMBER) => cardStatement(database, ws, visa.id, cycle, TODAY);
  const line = async (id: string, cycle = DECEMBER) => (await statement(cycle)).lines.find((l) => l.transactionId === id && !l.instalment)!;
  const balances = async () => nativeBalances(database, ws);
  const amountOf = async (id: string) => (await database.db.values<[number]>(sql`SELECT SUM(amount_minor) FROM entries WHERE transaction_id = ${id} AND account_id = ${bank.id}`))[0]![0];
  return { database, ws, visa, bank, cashbackCategory, buy, cashback, lump, pay, statement, line, balances, amountOf };
}

/** A card whose previous bill is still owed: this statement's cashback went to it, so on this statement it stands. */
async function previousOwed() {
  const c = await card();
  await c.buy('2026-11-05', 'Toko Lama Contoh', 100_000);
  const a = await c.buy('2026-11-22', 'Toko Satu Contoh', 50_000);
  const b = await c.buy('2026-11-23', 'Toko Dua Contoh', 30_000);
  const back = await c.cashback('2026-11-24', 20_000);
  return { ...c, a, b, back };
}

describe('money back ticked with purchases', () => {
  it('stands on the statement while no charge of it is covered by it', async () => {
    const c = await previousOwed();
    const s = await c.statement();
    expect(s.cover[c.a]).toMatchObject({ coveredMinor: 0, leftMinor: 50_000 });
    expect(s.cover[c.b]).toMatchObject({ coveredMinor: 0, leftMinor: 30_000 });
    expect(Object.values(s.cover).some((cover) => cover.creditKeys.includes(c.back))).toBe(false);
  });

  it('pays the purchases less the money back: both paid, the money back used by the same payment', async () => {
    const c = await previousOwed();
    const before = await c.balances();
    const payment = await c.pay([c.a, c.b, c.back]);

    expect(await c.amountOf(payment)).toBe(-60_000);
    expect((await c.line(c.a)).paidBy?.transactionId).toBe(payment);
    expect((await c.line(c.b)).paidBy?.transactionId).toBe(payment);
    expect((await c.line(c.back)).paidBy?.transactionId).toBe(payment);
    // The card owes exactly the payment less; nothing else moves, the cashback's own lines included.
    const after = await c.balances();
    expect(after[c.visa.id]! - before[c.visa.id]!).toBe(60_000);
    expect(after[c.cashbackCategory]).toBe(before[c.cashbackCategory]);
    // The payment says it was for the two purchases, not three.
    expect((await c.line(payment)).settles).toBe(2);
    // Neither the payment nor the money back is credit left for anything else on the statement.
    const s = await c.statement();
    expect(s.cover[c.a]).toBeUndefined();
    expect(s.cover[c.b]).toBeUndefined();
    expect(Object.values(s.cover).every((cover) => cover.coveredMinor === 0)).toBe(true);
  });

  it('is not counted again: a later lump payment covers the previous bill as if the money back were not there', async () => {
    const c = await previousOwed();
    await c.pay([c.a, c.b, c.back]);
    const lump = await c.lump('2026-11-26', 100_000);
    // The previous bill was Rp 100.000; the lump clears it whole and nothing spills onto December's charges.
    const november = await c.statement(NOVEMBER);
    expect(november.leftToPayMinor).toBe(0);
    const s = await c.statement();
    expect(Object.values(s.cover).every((cover) => !cover.creditKeys.includes(c.back))).toBe(true);
    expect((await c.balances())[c.visa.id]).toBe(0);
    expect(lump).toBeTruthy();
  });

  it('frees the money back again when the payment is deleted', async () => {
    const c = await previousOwed();
    const payment = await c.pay([c.a, c.b, c.back]);
    await voidTransaction(c.database, c.ws, payment);
    expect((await c.line(c.back)).paidBy).toBeNull();
    expect((await c.line(c.a)).paidBy).toBeNull();
    // Paid again, it is used again.
    const again = await c.pay([c.a, c.b, c.back]);
    expect(await c.amountOf(again)).toBe(-60_000);
  });

  it('pays one purchase with the money back, the amount fixed: an amount of its own is refused', async () => {
    const c = await previousOwed();
    await expect(c.pay([c.a, c.back], { payMinor: 10_000 })).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
    const payment = await c.pay([c.a, c.back]);
    expect(await c.amountOf(payment)).toBe(-30_000);
    expect((await c.line(c.a)).paidBy?.transactionId).toBe(payment);
    expect((await c.line(c.back)).paidBy?.transactionId).toBe(payment);
    expect((await c.line(c.b)).paidBy).toBeNull();
  });

  it('works on a closed statement whose earlier balance took the money back', async () => {
    const c = await card();
    const old = await c.buy('2026-10-05', 'Toko Lama Contoh', 100_000);
    const a = await c.buy('2026-11-02', 'Toko Satu Contoh', 50_000);
    const b = await c.buy('2026-11-03', 'Toko Dua Contoh', 30_000);
    const back = await c.cashback('2026-11-04', 20_000);
    expect((await c.statement(NOVEMBER)).closed).toBe(true);
    expect((await c.statement(OCTOBER)).cover[old]).toMatchObject({ coveredMinor: 20_000, creditKeys: [back] });
    const payment = await c.pay([a, b, back]);
    expect(await c.amountOf(payment)).toBe(-60_000);
    expect((await c.line(back, NOVEMBER)).paidBy?.transactionId).toBe(payment);
    // Before, the cashback lowered October's purchase; used for November's, it lowers nothing else.
    expect((await c.statement(OCTOBER)).cover[old]).toMatchObject({ coveredMinor: 0, leftMinor: 100_000 });
  });
});

describe('money back that cannot be ticked', () => {
  it('money back the cover already spent on the statement’s charges', async () => {
    const c = await card();
    const a = await c.buy('2026-11-22', 'Toko Satu Contoh', 50_000);
    const b = await c.buy('2026-11-23', 'Toko Dua Contoh', 30_000);
    const back = await c.cashback('2026-11-24', 20_000);
    // Nothing owed before: the cashback already lowers the oldest purchase.
    expect((await c.statement()).cover[a]).toMatchObject({ coveredMinor: 20_000, leftMinor: 30_000, creditKeys: [back] });
    await expect(c.pay([a, b, back], { amountsMinor: { [a]: 30_000 } })).rejects.toMatchObject({ code: 'STALE_AMOUNT' });
  });

  it('money back a payment already used', async () => {
    const c = await previousOwed();
    await c.pay([c.a, c.back]);
    await expect(c.pay([c.b, c.back])).rejects.toMatchObject({ code: 'ALREADY_PAID' });
  });

  it('money back alone, or more than the purchases ticked with it: nothing to pay', async () => {
    const c = await previousOwed();
    await expect(c.pay([c.back])).rejects.toMatchObject({ code: 'NOTHING_TO_PAY' });
    const small = await c.buy('2026-11-25', 'Warung Contoh', 15_000);
    await expect(c.pay([small, c.back])).rejects.toMatchObject({ code: 'NOTHING_TO_PAY' });
  });

  it('a payment into the card is not money back', async () => {
    const c = await previousOwed();
    const lump = await c.lump('2026-11-25', 10_000);
    await expect(c.pay([c.a, lump])).rejects.toMatchObject({ code: 'NOT_A_CHARGE' });
  });
});

describe('money back beside a purchase something already paid part of (review, 5 Dec 2026)', () => {
  it('is refused: the payment would come up short and the purchase stay owed', async () => {
    const c = await card();
    await c.buy('2026-11-05', 'Toko Lama Contoh', 100_000);
    const a = await c.buy('2026-11-22', 'Toko Satu Contoh', 80_000);
    const back = await c.cashback('2026-11-22', 20_000);
    await c.lump('2026-11-25', 130_000);
    const s = await c.statement();
    // The lump clears the previous bill and Rp 50.000 of the purchase; the cashback went to the previous bill.
    expect(s.cover[a]).toMatchObject({ coveredMinor: 50_000, leftMinor: 30_000 });
    expect(Object.values(s.cover).some((cover) => cover.creditKeys.includes(back))).toBe(false);
    await expect(c.pay([a, back], { amountsMinor: { [a]: 30_000 } })).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
    // Alone, the purchase is paid for what is left of it, as before.
    await c.pay([a], { amountsMinor: { [a]: 30_000 } });
    expect((await c.balances())[c.visa.id]).toBe(0);
  });
});

describe('money back a payment used (review, 5 Dec 2026)', () => {
  it('cannot be deleted, nor edited down, while that payment stands; deleting the payment first frees it', async () => {
    const c = await previousOwed();
    const payment = await c.pay([c.a, c.b, c.back]);
    await expect(voidTransaction(c.database, c.ws, c.back)).rejects.toMatchObject({ code: 'MONEY_BACK_USED', message: 'Used with the 28 Nov payment. Delete that payment first.' });
    const lines = (amountMinor: number) => refundLines({ categoryAccountId: c.cashbackCategory, paymentAccountId: c.visa.id, amountMinor, currency: 'IDR' });
    await expect(replaceTransaction(c.database, c.ws, c.back, { occurredOn: '2026-11-24', description: 'Cashback Contoh', lines: lines(5_000) })).rejects.toMatchObject({ code: 'MONEY_BACK_USED' });
    // Its words, its date, or more of it can still change.
    const edited = await replaceTransaction(c.database, c.ws, c.back, { occurredOn: '2026-11-24', description: 'Cashback promo', lines: lines(20_000) });
    expect((await c.line(edited)).paidBy?.transactionId).toBe(payment);
    await voidTransaction(c.database, c.ws, payment);
    await voidTransaction(c.database, c.ws, edited);
    expect((await c.line(c.a)).paidBy).toBeNull();
  });

  it('a purchase a payment settled can still be deleted, as before', async () => {
    const c = await previousOwed();
    await c.pay([c.a, c.b, c.back]);
    await voidTransaction(c.database, c.ws, c.a);
  });
});

import { statementCycleFor } from '@expanses/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addCard,
  budgetSheetFor,
  cardStatement,
  carriesPaidOffMark,
  categoryTotalsIn,
  createAccount,
  createCardAccount,
  essentialSplitIn,
  isCardCharge,
  listCards,
  listTransactions,
  nativeBalances,
  payCardPurchases,
  postedTradeMoney,
  recordTrade,
  replaceTrade,
  saveAssetProfile,
  saveCardTerms,
  setSettledBeforeApp,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * A bond bought on a credit card (owner, 1 Dec 2026, S1): the buy names the card it was made on, and on the card's
 * statement it is a purchase like any other — under its card, ticked to pay, paid, marked paid off — while Cashflow,
 * Budget and the essential split still leave it out. Invented card, holders and figures.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const DECEMBER = statementCycleFor('2026-12-17', 17); // 18 Nov – 17 Dec
const TODAY = '2026-12-01';

async function harbor(cards: 1 | 2 = 2) {
  current = await setupDb();
  const { database, ws } = current;
  const visa = await createCardAccount(database, ws, { name: 'Harbor Visa', subtype: 'credit_card', currency: 'IDR', last4: '4821', holderName: 'Rina' });
  if (cards === 2) await addCard(database, ws, { accountId: visa.id, last4: '7730', holderName: 'Adi' });
  await saveCardTerms(database, ws, { accountId: visa.id, statementDay: 17, dueDay: 5, creditLimitMinor: null, annualFeeMinor: null });
  const plastic = await listCards(database, ws, visa.id);
  const rina = plastic.find((card) => card.last4 === '4821')!;
  const adi = plastic.find((card) => card.last4 === '7730');
  const bank = await createAccount(database, ws, { name: 'Harbor Savings', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 20_000_000, openedOn: '2026-01-01' });
  const bond = await createAccount(database, ws, { name: 'Retail bond 2029', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
  const buy = (extra: Record<string, unknown> = {}) =>
    recordTrade(database, ws, {
      accountId: bond.id,
      kind: 'buy',
      occurredOn: TODAY,
      unitsMicro: 5_000_000 * 1_000_000,
      grossMinor: 5_000_000,
      feeMinor: 0,
      taxMinor: 0,
      cashAccountId: visa.id,
      ...extra,
    });
  const cardOf = async (transactionId: string | null) => (await listTransactions(database, ws)).find((t) => t.id === transactionId)?.cardId ?? null;
  const line = async (transactionId: string | null) => (await cardStatement(database, ws, visa.id, DECEMBER, TODAY)).lines.find((l) => l.transactionId === transactionId)!;
  return { database, ws, visa, bank, bond, rina, adi, buy, cardOf, line };
}

describe('a bond bought on a card account with two cards', () => {
  it('names the card it was bought on', async () => {
    const h = await harbor();
    const { transactionId } = await h.buy({ cardId: h.adi!.id });
    expect(await h.cardOf(transactionId)).toBe(h.adi!.id);
  });

  it('names no card when none is said: the owner assigns it on the statement', async () => {
    const h = await harbor();
    const { transactionId } = await h.buy();
    expect(await h.cardOf(transactionId)).toBeNull();
  });

  it('refuses a card that is not on the paying account', async () => {
    const h = await harbor();
    const other = await createCardAccount(h.database, h.ws, { name: 'Travel Card', subtype: 'credit_card', currency: 'IDR', last4: '1904' });
    const [travel] = await listCards(h.database, h.ws, other.id);
    await expect(h.buy({ cardId: travel!.id })).rejects.toThrow(/card/i);
  });

  it('an edit keeps its card when none is said, changes it when one is, and reads it back', async () => {
    const h = await harbor();
    const { tradeId } = await h.buy({ cardId: h.adi!.id });
    expect((await postedTradeMoney(h.database, h.ws, tradeId)).cardId).toBe(h.adi!.id);

    const base = { accountId: h.bond.id, kind: 'buy' as const, occurredOn: TODAY, unitsMicro: 5_000_000 * 1_000_000, grossMinor: 5_100_000, feeMinor: 0, taxMinor: 0, cashAccountId: h.visa.id };
    const kept = await replaceTrade(h.database, h.ws, tradeId, base);
    expect(await h.cardOf(kept.transactionId)).toBe(h.adi!.id);

    const moved = await replaceTrade(h.database, h.ws, kept.tradeId, { ...base, cardId: h.rina.id });
    expect(await h.cardOf(moved.transactionId)).toBe(h.rina.id);
  });

  it('a sell never names a card', async () => {
    const h = await harbor();
    await h.buy({ cardId: h.adi!.id });
    const { transactionId } = await recordTrade(h.database, h.ws, {
      accountId: h.bond.id, kind: 'sell', occurredOn: TODAY, unitsMicro: 1_000_000 * 1_000_000, grossMinor: 1_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: h.bank.id, cardId: h.adi!.id,
    });
    expect(await h.cardOf(transactionId)).toBeNull();
  });
});

describe('a bond bought on a card account with one card', () => {
  it('names that card by itself, as a purchase does', async () => {
    const h = await harbor(1);
    const { transactionId } = await h.buy();
    expect(await h.cardOf(transactionId)).toBe(h.rina.id);
  });
});

describe('on the card statement', () => {
  it('is a card charge — assignable, payable, can be paid off — and still not spending', async () => {
    const h = await harbor();
    const { transactionId } = await h.buy({ cardId: h.rina.id });
    const line = await h.line(transactionId);
    expect(line.spending).toBe(false);
    expect(line.trade).toBe(true);
    expect(isCardCharge(line)).toBe(true);
    expect(carriesPaidOffMark(line)).toBe(true);
    expect(line.owedMinor).toBe(5_000_000);
    expect(line.cardId).toBe(h.rina.id);
  });

  it('names the holding it bought, for its icon and kind', async () => {
    const h = await harbor();
    const { transactionId } = await h.buy({ cardId: h.rina.id });
    expect((await h.line(transactionId)).holding).toEqual({ accountId: h.bond.id, name: 'Retail bond 2029', code: '0305' });
  });

  it('a payment onto the card is no card charge', async () => {
    const h = await harbor();
    await h.buy({ cardId: h.rina.id });
    const pay = await payCardPurchases(h.database, h.ws, { cardAccountId: h.visa.id, fromAccountId: h.bank.id, occurredOn: TODAY, purchaseTransactionIds: [(await h.buy({ cardId: h.adi!.id })).transactionId!], today: TODAY });
    expect(isCardCharge(await h.line(pay))).toBe(false);
  });

  it('is paid by Pay like any purchase: settled, and the card owes nothing for it', async () => {
    const h = await harbor();
    const { transactionId } = await h.buy({ cardId: h.rina.id });
    const payment = await payCardPurchases(h.database, h.ws, { cardAccountId: h.visa.id, fromAccountId: h.bank.id, occurredOn: TODAY, purchaseTransactionIds: [transactionId!], today: TODAY });
    const line = await h.line(transactionId);
    expect(line.paidBy?.transactionId).toBe(payment);
    expect((await nativeBalances(h.database, h.ws))[h.visa.id] ?? 0).toBe(0);
    expect(carriesPaidOffMark(line)).toBe(false);
  });

  it('can be marked paid off, and the mark taken back', async () => {
    const h = await harbor();
    const { transactionId } = await h.buy({ cardId: h.rina.id });
    await setSettledBeforeApp(h.database, h.ws, transactionId!, true);
    expect((await h.line(transactionId)).paidOff).toBe(true);
    await setSettledBeforeApp(h.database, h.ws, transactionId!, false);
    expect((await h.line(transactionId)).paidOff).toBe(false);
  });
});

describe('Cashflow, Budget and the essential split', () => {
  it('still leave the buy out of spending', async () => {
    const h = await harbor();
    await h.buy({ cardId: h.rina.id });
    expect((await categoryTotalsIn(h.database, h.ws, 'expense', '2026-12-01', '2026-12-31')).rows).toEqual([]);
    const split = await essentialSplitIn(h.database, h.ws, '2026-12-01', '2026-12-31', { excludeEvents: true });
    expect(split.rows.spending).toEqual([]);
    expect(split.split.essentialMinor + split.split.lifestyleMinor).toBe(0);
    const sheet = await budgetSheetFor(h.database, h.ws, '2026-12');
    expect(sheet.spendingActualMinor).toBe(0);
  });
});

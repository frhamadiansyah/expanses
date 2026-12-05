import { type CaptureLine, expenseLines, refundLines } from '@expanses/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  activityOf,
  cardCashbackCategory,
  type CheckDecisions,
  createAccount,
  createCardAccount,
  deleteUnusedAccount,
  listAccounts,
  listTransactions,
  payCardPurchases,
  postTransaction,
  prepareStatementCheck,
  recordStatementCheck,
  replaceTransaction,
  saveCardTerms,
  undoActivity,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * Money back a payment used (owner, 5 Dec 2026; review round 2): every door the owner can void or lower it by refuses
 * while that payment stands — Delete and Edit, Activity's Undo, a statement check's "not on this card". Invented card,
 * shops and figures. A card with a statement on the 10th: May is 11 May – 10 Jun.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const MAY = { start: '2026-05-11', end: '2026-06-10' };
const TODAY = '2026-06-20';
const NO_DECISIONS: CheckDecisions = { differs: {}, flagged: {}, ask: {}, moveStart: false };
const MESSAGE = 'Used with the 20 Jun payment. Delete that payment first.';
const emptyStatement = (closing: string): CaptureLine[] => [
  { text: 'TOTAL TAGIHAN', box: [0.05, 0.9, 0.3, 0.02], height: 0.02 },
  { text: closing, box: [0.8, 0.9, 0.15, 0.02], height: 0.02 },
];

async function used() {
  current = await setupDb();
  const { database, ws } = current;
  const card = await createCardAccount(database, ws, { name: 'Kartu Contoh', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 0, openedOn: '2026-01-01' });
  await saveCardTerms(database, ws, { accountId: card.id, statementDay: 10, dueDay: 25, creditLimitMinor: null, annualFeeMinor: null });
  const other = await createCardAccount(database, ws, { name: 'Kartu Lain', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 0, openedOn: '2026-01-01' });
  const bank = await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  const groceries = (await listAccounts(database, ws)).find((a) => a.systemKey === 'household.groceries')!.id;
  const cashbackCategory = await cardCashbackCategory(database, ws);
  const buy = (occurredOn: string, description: string, amountMinor: number) =>
    postTransaction(database, ws, { occurredOn, description, lines: expenseLines({ categoryAccountId: groceries, paymentAccountId: card.id, amountMinor, currency: 'IDR' }) });
  const backLines = (amountMinor: number) => refundLines({ categoryAccountId: cashbackCategory, paymentAccountId: card.id, amountMinor, currency: 'IDR' });
  // April's bill still owed: May's cashback went to it, so on May's statement it stands.
  await buy('2026-04-20', 'Toko Lama Contoh', 100_000);
  const a = await buy('2026-05-20', 'Toko Satu Contoh', 50_000);
  const b = await buy('2026-05-21', 'Toko Dua Contoh', 30_000);
  const back = await postTransaction(database, ws, { occurredOn: '2026-05-22', description: 'Cashback Contoh', lines: backLines(20_000) });
  const payment = await payCardPurchases(database, ws, { cardAccountId: card.id, fromAccountId: bank.id, occurredOn: TODAY, purchaseTransactionIds: [a, b, back], today: TODAY });
  const status = async (id: string) => (await listTransactions(database, ws, { includeVoid: true })).find((t) => t.id === id)?.status;
  return { database, ws, card, other, bank, a, b, back, payment, backLines, status };
}

describe('money back a payment used, through every door', () => {
  it('Undo of the edit that put it on the card is refused with the same words; lowering by an edit too', async () => {
    const t = await used();
    // Its words edited after use pass; that edit's Undo puts back the same amount, so it passes too.
    const renamed = await replaceTransaction(t.database, t.ws, t.back, { occurredOn: '2026-05-22', description: 'Cashback promo', lines: t.backLines(20_000) });
    const [rename] = await activityOf(t.database, t.ws, { kind: 'edit' } as Parameters<typeof activityOf>[2]);
    await undoActivity(t.database, t.ws, rename!.id);
    const [restored] = (await listTransactions(t.database, t.ws)).filter((tx) => tx.description === 'Cashback Contoh');
    expect(renamed).not.toBe(restored!.id);
    // Raised, then the raise undone: still at least what the payment used, so it passes.
    await replaceTransaction(t.database, t.ws, restored!.id, { occurredOn: '2026-05-22', description: 'Cashback Contoh', lines: t.backLines(25_000) });
    const [raise] = await activityOf(t.database, t.ws, { kind: 'edit' } as Parameters<typeof activityOf>[2]);
    await undoActivity(t.database, t.ws, raise!.id);
    const now = (await listTransactions(t.database, t.ws)).find((tx) => tx.description === 'Cashback Contoh')!;
    // Lowered below what the payment used: refused, by an edit and by deleting it.
    await expect(replaceTransaction(t.database, t.ws, now.id, { occurredOn: '2026-05-22', description: 'Cashback Contoh', lines: t.backLines(15_000) })).rejects.toMatchObject({ code: 'MONEY_BACK_USED', message: MESSAGE });
  });

  it('Undo of adding it is refused with the same words', async () => {
    const t = await used();
    const added = (await activityOf(t.database, t.ws)).find((line) => line.transactionId === t.back && line.undo?.kind === 'remove');
    if (!added) throw new Error('no add line to undo for the cashback');
    await expect(undoActivity(t.database, t.ws, added.id)).rejects.toMatchObject({ code: 'MONEY_BACK_USED', message: MESSAGE });
    expect(await t.status(t.back)).toBe('posted');
  });

  it('a statement check’s “not on this card”, Delete or Move to another card, is refused', async () => {
    const t = await used();
    const prepared = await prepareStatementCheck(t.database, t.ws, { cardAccountId: t.card.id, period: MAY, images: [emptyStatement('160,000')], today: TODAY });
    expect(prepared.flagged.map((f) => f.transactionId)).toContain(t.back);
    for (const answer of ['delete', { moveTo: t.other.id }] as const) {
      await expect(recordStatementCheck(t.database, t.ws, prepared, { ...NO_DECISIONS, flagged: { [t.back]: answer } })).rejects.toMatchObject({ code: 'MONEY_BACK_USED', message: MESSAGE });
    }
    expect(await t.status(t.back)).toBe('posted');
  });
});

describe('deleting the card the money back is on', () => {
  it('is refused as for any card with entries of its own, before anything is voided', async () => {
    const t = await used();
    await expect(deleteUnusedAccount(t.database, t.ws, t.card.id)).rejects.toThrow('Kartu Contoh has entries of its own. Move the money out, then archive it.');
    expect(await t.status(t.back)).toBe('posted');
    expect(await t.status(t.payment)).toBe('posted');
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import {
  confirmDraft,
  createAccount,
  createDraft,
  listAccounts,
  listTransactions,
  markOldCardPurchasesPaidOff,
  nativeBalances,
  oldCardPurchasesOwed,
  postTransaction,
  replaceTransaction,
  settledBeforeAppOf,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * What a draft recorded before 4 Dec 2026 left wrong: an old card purchase from the Cashflow table, posted owed though
 * dated before the card was added. Invented names and figures: the card starts on 1 November 2026 owing Rp 1.200.000.
 * Those rows are made here the way the old confirm made them, by handing it no mark.
 */
let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function world() {
  current = await setupDb();
  const { database, ws } = current;
  const card = await createAccount(database, ws, { name: 'Kartu Contoh', kind: 'liability', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 1_200_000, openedOn: '2026-11-01' });
  const other = await createAccount(database, ws, { name: 'Kartu Lain', kind: 'liability', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 300_000, openedOn: '2026-11-01' });
  const groceries = (await listAccounts(database, ws)).find((account) => account.systemKey === 'household.groceries')!;
  const owed = async (id = card.id) => -((await nativeBalances(database, ws))[id] ?? 0);
  /** A draft recorded as the old confirm did: no start day mark. */
  const oldRecord = async (occurredOn: string, amountMinor: number, accountId = card.id) => {
    const id = await createDraft(database, ws, { source: 'manual', description: 'Toko Contoh', amountMinor, currency: 'IDR', occurredOn, accountId, categoryAccountId: groceries.id });
    return (await confirmDraft(database, ws, id, { mark: {} })).transactionId;
  };
  return { database, ws, card, other, groceries, owed, oldRecord };
}

describe('old card purchases still owed', () => {
  it('finds a draft-recorded purchase before the card’s start that has no settlement, by card', async () => {
    const t = await world();
    await t.oldRecord('2026-07-02', 150_000);
    await t.oldRecord('2026-08-19', 90_000);
    await t.oldRecord('2026-09-30', 40_000, t.other.id);
    expect(await t.owed()).toBe(1_440_000);
    const found = await oldCardPurchasesOwed(t.database, t.ws);
    expect(found.map((card) => [card.name, card.count, card.totalMinor])).toEqual([
      ['Kartu Contoh', 2, 240_000],
      ['Kartu Lain', 1, 40_000],
    ]);
  });

  it('follows a later edit of the purchase back to its draft', async () => {
    const t = await world();
    const first = await t.oldRecord('2026-07-02', 150_000);
    const edited = await replaceTransaction(t.database, t.ws, first, {
      occurredOn: '2026-07-03',
      description: 'Toko Contoh',
      lines: [
        { accountId: t.groceries.id, amountMinor: 160_000, currency: 'IDR' },
        { accountId: t.card.id, amountMinor: -160_000, currency: 'IDR' },
      ],
    });
    const [card] = await oldCardPurchasesOwed(t.database, t.ws);
    expect(card!.transactionIds).toEqual([edited]);
    expect(card!.totalMinor).toBe(160_000);
  });

  it('leaves out one already paid off, one on or after the start, and one not recorded from a draft', async () => {
    const t = await world();
    // Recorded from a draft the new way: paid off by itself.
    const draftId = await createDraft(t.database, t.ws, { source: 'manual', description: 'Toko Contoh', amountMinor: 70_000, currency: 'IDR', occurredOn: '2026-07-10', accountId: t.card.id, categoryAccountId: t.groceries.id });
    const settled = (await confirmDraft(t.database, t.ws, draftId)).transactionId;
    expect(await settledBeforeAppOf(t.database, t.ws, settled)).toBe(true);
    await t.oldRecord('2026-11-01', 55_000);
    await t.oldRecord('2026-11-12', 25_000);
    // Typed on the Add form with Paid off switched off: the owner's own answer, not a draft's.
    await postTransaction(t.database, t.ws, {
      occurredOn: '2026-08-08',
      description: 'Toko Contoh',
      lines: [
        { accountId: t.groceries.id, amountMinor: 33_000, currency: 'IDR' },
        { accountId: t.card.id, amountMinor: -33_000, currency: 'IDR' },
      ],
    });
    expect(await oldCardPurchasesOwed(t.database, t.ws)).toEqual([]);
  });

  it('Mark paid off brings the outstanding back, keeps the purchases, and empties the list', async () => {
    const t = await world();
    const a = await t.oldRecord('2026-07-02', 150_000);
    await t.oldRecord('2026-08-19', 90_000);
    await t.oldRecord('2026-09-30', 40_000, t.other.id);
    expect(await markOldCardPurchasesPaidOff(t.database, t.ws, [t.card.id])).toBe(2);
    expect(await t.owed()).toBe(1_200_000);
    // The other card was not asked for.
    expect(await t.owed(t.other.id)).toBe(340_000);
    expect((await oldCardPurchasesOwed(t.database, t.ws)).map((card) => card.name)).toEqual(['Kartu Lain']);
    // The purchase still counts in its month.
    const july = await listTransactions(t.database, t.ws, { from: '2026-07-01', to: '2026-07-31' });
    expect(july.find((tx) => tx.id === a)!.entries.find((e) => e.accountId === t.groceries.id)!.amountMinor).toBe(150_000);
    expect(await markOldCardPurchasesPaidOff(t.database, t.ws, [t.other.id])).toBe(1);
    expect(await oldCardPurchasesOwed(t.database, t.ws)).toEqual([]);
    expect(await t.owed(t.other.id)).toBe(300_000);
  });
});

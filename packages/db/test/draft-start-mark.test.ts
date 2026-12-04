import { afterEach, describe, expect, it } from 'vitest';
import {
  confirmDraft,
  createAccount,
  createDraft,
  listAccounts,
  nativeBalances,
  pastPurchaseOf,
  settledBeforeAppOf,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * A draft recorded from the Cashflow table, Review or a capture posts with the mark the Add form would give it (owner,
 * 4 Dec 2026): dated before its account's start day, a card's purchase is paid off and a money account's is a past
 * purchase; a transfer follows the start day rule. Invented names and figures: everything starts on 1 November 2026.
 */
let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function world() {
  current = await setupDb();
  const { database, ws } = current;
  const card = await createAccount(database, ws, { name: 'Kartu Contoh', kind: 'liability', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 1_500_000, openedOn: '2026-11-01' });
  const bank = await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 4_000_000, openedOn: '2026-11-01' });
  const groceries = (await listAccounts(database, ws)).find((account) => account.systemKey === 'household.groceries')!;
  const balance = async (id: string) => (await nativeBalances(database, ws))[id] ?? 0;
  const owed = async () => -(await balance(card.id));
  const record = async (over: { occurredOn: string; accountId: string; kind?: 'expense' | 'income' | 'transfer'; toAccountId?: string; amountMinor?: number }) => {
    const id = await createDraft(database, ws, {
      source: 'manual',
      description: 'Toko Contoh',
      amountMinor: over.amountMinor ?? 210_000,
      currency: 'IDR',
      categoryAccountId: over.kind === 'transfer' ? null : groceries.id,
      ...over,
    });
    return (await confirmDraft(database, ws, id)).transactionId;
  };
  return { database, ws, card, bank, groceries, balance, owed, record };
}

describe('confirming a draft dated before its account was added', () => {
  it('a card purchase before the card’s start is paid off: the card owes what it did', async () => {
    const t = await world();
    const id = await t.record({ occurredOn: '2026-07-14', accountId: t.card.id });
    expect(await settledBeforeAppOf(t.database, t.ws, id)).toBe(true);
    expect(await t.owed()).toBe(1_500_000);
  });

  it('a card purchase on or after the start is owed, as before', async () => {
    const t = await world();
    const onDay = await t.record({ occurredOn: '2026-11-01', accountId: t.card.id, amountMinor: 100_000 });
    const after = await t.record({ occurredOn: '2026-11-20', accountId: t.card.id, amountMinor: 210_000 });
    expect(await settledBeforeAppOf(t.database, t.ws, onDay)).toBe(false);
    expect(await settledBeforeAppOf(t.database, t.ws, after)).toBe(false);
    expect(await t.owed()).toBe(1_810_000);
  });

  it('a money account purchase before its start is a past purchase: the balance stays', async () => {
    const t = await world();
    const id = await t.record({ occurredOn: '2026-08-03', accountId: t.bank.id });
    expect(await pastPurchaseOf(t.database, t.ws, id)).toBe(true);
    expect(await t.balance(t.bank.id)).toBe(4_000_000);
    const later = await t.record({ occurredOn: '2026-11-03', accountId: t.bank.id });
    expect(await pastPurchaseOf(t.database, t.ws, later)).toBe(false);
    expect(await t.balance(t.bank.id)).toBe(3_790_000);
  });

  it('a card payment before both starts keeps the bank, and the card owes less, as the Add form’s transfer does', async () => {
    const t = await world();
    const id = await t.record({ occurredOn: '2026-09-25', accountId: t.bank.id, kind: 'transfer', toAccountId: t.card.id, amountMinor: 500_000 });
    expect(await settledBeforeAppOf(t.database, t.ws, id)).toBe(true);
    expect(await t.balance(t.bank.id)).toBe(4_000_000);
    expect(await t.owed()).toBe(1_000_000);
  });

  it('a transfer after the start moves both sides', async () => {
    const t = await world();
    const id = await t.record({ occurredOn: '2026-11-25', accountId: t.bank.id, kind: 'transfer', toAccountId: t.card.id, amountMinor: 500_000 });
    expect(await settledBeforeAppOf(t.database, t.ws, id)).toBe(false);
    expect(await t.balance(t.bank.id)).toBe(3_500_000);
    expect(await t.owed()).toBe(1_000_000);
  });

  it('the caller’s own mark wins: a form that switched Paid off off posts the purchase owed', async () => {
    const t = await world();
    const draftId = await createDraft(t.database, t.ws, { source: 'manual', description: 'Toko Contoh', amountMinor: 210_000, currency: 'IDR', occurredOn: '2026-07-14', accountId: t.card.id, categoryAccountId: t.groceries.id });
    const { transactionId } = await confirmDraft(t.database, t.ws, draftId, { mark: { settledBeforeApp: false } });
    expect(await settledBeforeAppOf(t.database, t.ws, transactionId)).toBe(false);
    expect(await t.owed()).toBe(1_710_000);
  });
});

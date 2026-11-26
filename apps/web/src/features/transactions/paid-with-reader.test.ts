import type { AccountRow, CardRow, TransactionView } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { buildRows, paidWithLook, paidWithReader } from './list-model';

/*
 * The Review queue names what paid exactly as a Cashflow row does (owner, 26 Nov 2026): a card by its digits, a bank
 * account or wallet with a number on record by that number, a transfer by each side's digits. Both read one helper.
 */

const account = (id: string, kind: AccountRow['kind'], subtype: AccountRow['subtype'], name: string, extra: Partial<AccountRow> = {}): AccountRow => ({
  id, workspaceId: 'ws', parentId: null, kind, subtype, name, icon: null, currency: kind === 'expense' ? null : 'IDR', valuationMode: 'derived', systemKey: null, sortOrder: 0, archivedAt: null, createdAt: '2026-09-01T00:00:00Z',
  ...extra,
});

const accounts = [
  account('arus', 'asset', 'bank', 'Bank Arus Harian'),
  account('arus-usd', 'asset', 'bank', 'Bank Arus Harian · USD', { parentId: 'arus', currency: 'USD' }),
  account('kilau', 'liability', 'credit_card', 'Kilau Infinite'),
  account('dompet', 'asset', 'ewallet', 'Dompetku'),
  account('laci', 'asset', 'cash', 'Laci'),
  account('food', 'expense', 'category', 'Food'),
];
const cards: CardRow[] = [
  { id: 'kilau-1', accountId: 'kilau', last4: '6203', holderName: null, isPrimary: true },
  { id: 'kilau-2', accountId: 'kilau', last4: '5148', holderName: 'Dewi', isPrimary: false },
];
// A bank's own number and a wallet's phone, as `useRowDigits` merges them.
const digits = { arus: '3092', dompet: '7716' };
const reader = paidWithReader(accounts, cards, digits);
const byId = new Map(accounts.map((a) => [a.id, a]));

let seq = 0;
function tx(lines: [string, number][], cardId: string | null = null): TransactionView {
  seq += 1;
  return {
    id: `t${seq}`, occurredOn: '2026-11-20', description: 'Warung', source: 'manual', status: 'posted', externalRef: null, originalCurrency: null, originalAmountMinor: null, mcc: null, cardId, goalId: null,
    createdAt: '2026-11-20T00:00:00Z',
    entries: lines.map(([accountId, amountMinor], i) => ({
      id: `t${seq}e${i}`, accountId, accountName: byId.get(accountId)!.name, accountKind: byId.get(accountId)!.kind, accountSubtype: byId.get(accountId)!.subtype, amountMinor, currency: byId.get(accountId)!.currency ?? 'IDR', fxRateToBase: 1, amountBaseMinor: amountMinor, memo: null, spendCategoryId: null,
    })),
  } as TransactionView;
}
const cashflow = (t: TransactionView) => paidWithLook(buildRows([t], [], accounts, cards, digits)[0]!);

describe('paidWithReader: one account', () => {
  it('names a credit card by the named card’s digits, else its primary card’s', () => {
    expect(paidWithLook(reader.one('kilau', 'kilau-2'))).toEqual({ name: '', last4: '5148' });
    expect(paidWithLook(reader.one('kilau', null))).toEqual({ name: '', last4: '6203' });
  });

  it('names a bank account and a wallet by their own numbers, and an account without one by its name', () => {
    expect(paidWithLook(reader.one('arus', null))).toEqual({ name: '', last4: '3092' });
    expect(paidWithLook(reader.one('dompet', null))).toEqual({ name: '', last4: '7716' });
    expect(paidWithLook(reader.one('laci', null))).toEqual({ name: 'Laci', last4: null });
  });

  it('names a bank pocket by its currency and the bank’s number', () => {
    expect(paidWithLook(reader.one('arus-usd', null))).toEqual({ name: 'USD', last4: '3092' });
  });

  it('reads exactly what the Cashflow row for the same purchase reads', () => {
    for (const [money, cardId] of [['kilau', 'kilau-2'], ['kilau', null], ['arus', null], ['dompet', null], ['laci', null], ['arus-usd', null]] as const) {
      expect(paidWithLook(reader.one(money, cardId))).toEqual(cashflow(tx([['food', 41_000], [money, -41_000]], cardId)));
    }
  });
});

describe('paidWithReader: a transfer', () => {
  it('names each side by its digits, or its name without them, in the order the money moved', () => {
    const sides = [reader.sideText('arus', 'Bank Arus Harian', null), reader.sideText('laci', 'Laci', null)];
    expect(sides).toEqual(['3092', 'Laci']);
    const row = buildRows([tx([['arus', -200_000], ['laci', 200_000]])], [], accounts, cards, digits)[0]!;
    expect(paidWithLook(row)).toEqual({ name: sides.join(' → '), last4: null });
  });

  it('builds the same fields Cashflow builds for two sides', () => {
    const fields = reader.fields([{ id: 'arus', name: 'Bank Arus Harian' }, { id: 'dompet', name: 'Dompetku' }], ['arus', 'dompet'], null);
    expect(fields).toMatchObject({ accountLabel: '3092 → 7716', last4: null, sidesLast4: ['3092', '7716'] });
  });
});

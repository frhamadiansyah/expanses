import type { TransactionView } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { buyableExpense, chargeOfParam, chargeParam } from './charge-buy';

const entry = (accountId: string, accountKind: string, amountMinor: number, accountSubtype: string | null = null) =>
  ({ accountId, accountKind, accountSubtype, amountMinor, currency: 'IDR', amountBaseMinor: amountMinor }) as unknown as TransactionView['entries'][number];
const tx = (entries: TransactionView['entries'], over: Partial<TransactionView> = {}) => ({ status: 'posted', entries, ...over }) as TransactionView;

describe('which charge may become a buy', () => {
  it('an expense on one card or bank', () => {
    expect(buyableExpense(tx([entry('visa', 'liability', -12_000_000, 'credit_card'), entry('shop', 'expense', 12_000_000)]))).toBe(true);
    expect(buyableExpense(tx([entry('bank', 'asset', -500_000, 'bank'), entry('shop', 'expense', 500_000)]))).toBe(true);
  });

  it('never money in, a transfer, a void, a past purchase or one split across workspaces', () => {
    expect(buyableExpense(tx([entry('bank', 'asset', 500_000, 'bank'), entry('salary', 'income', -500_000)]))).toBe(false);
    expect(buyableExpense(tx([entry('bank', 'asset', -500_000, 'bank'), entry('visa', 'liability', 500_000, 'credit_card')]))).toBe(false);
    const spent = [entry('visa', 'liability', -12_000_000, 'credit_card'), entry('shop', 'expense', 12_000_000)];
    expect(buyableExpense(tx(spent, { status: 'void' }))).toBe(false);
    expect(buyableExpense(tx(spent, { past: true }))).toBe(false);
    expect(buyableExpense(tx(spent, { splitBooks: [{}, {}] as unknown as TransactionView['splitBooks'] }))).toBe(false);
  });
});

describe('the charge in Add asset’s address', () => {
  it('goes there and back', () => {
    expect(chargeOfParam(chargeParam({ draftId: 'd1' }))).toEqual({ draftId: 'd1' });
    expect(chargeOfParam(chargeParam({ transactionId: 't1' }))).toEqual({ transactionId: 't1' });
    expect(chargeOfParam('x:1')).toBeNull();
    expect(chargeOfParam('draft:')).toBeNull();
    expect(chargeOfParam(3)).toBeNull();
  });
});

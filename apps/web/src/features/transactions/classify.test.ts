import type { TransactionView } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { classify } from './classify';
import { isEditable } from './draft';
import { buildRows } from './list-model';

const against = (systemKey: string, amountMinor: number): TransactionView => ({
  id: systemKey,
  occurredOn: '2026-09-30',
  description: 'Balance adjusted',
  source: 'manual',
  status: 'posted',
  externalRef: null,
  originalCurrency: null,
  originalAmountMinor: null,
  mcc: null,
  cardId: null,
  goalId: null,
  createdAt: '2026-09-30T00:00:00Z',
  entries: [
    { id: 'a', accountId: 'bca', accountName: 'BCA', accountKind: 'asset', amountMinor, currency: 'IDR', fxRateToBase: 1, amountBaseMinor: amountMinor, memo: null, spendCategoryId: null },
    { id: 'b', accountId: 'eq', accountName: 'Equity', accountKind: 'equity', accountSystemKey: systemKey, amountMinor: -amountMinor, currency: 'IDR', fxRateToBase: 1, amountBaseMinor: -amountMinor, memo: null, spendCategoryId: null },
  ],
});

describe('a balance correction', () => {
  it('is told from an opening balance by its equity account, and neither is edited by a form', () => {
    expect(classify(against('balance_correction', -20_000)).type).toBe('correction');
    expect(classify(against('opening_balance', 500_000)).type).toBe('opening');
    expect(isEditable(against('balance_correction', -20_000))).toBe(false);
  });

  it('is neither spending nor income in the list', () => {
    const [row] = buildRows([against('balance_correction', -20_000)], [], [], []);
    expect(row).toMatchObject({ type: 'correction', amountMinor: 20_000, spentMinor: 0, earnedMinor: 0, baseMinor: 0 });
  });
});

describe('a reimbursement (0.5.16)', () => {
  it('is a transfer from the workspace’s Reimbursement account, never an opening balance, spending or income', () => {
    const paid = against('reimbursement:book-office', 3_000_000_00);
    expect(classify(paid)).toMatchObject({ type: 'transfer', amountMinor: 3_000_000_00, currency: 'IDR', categoryIds: [] });
    const [row] = buildRows([paid], [], [], []);
    expect(row).toMatchObject({ type: 'transfer', spentMinor: 0, earnedMinor: 0, baseMinor: 0 });
  });
});

describe('an exchange with its gain or loss (withdrawal rate R8)', () => {
  it('is still a transfer, out of the pocket and into the bank', () => {
    const entry = (id: string, accountKind: 'asset' | 'expense' | 'equity', amountMinor: number, currency: string, accountSystemKey: string | null = null, accountName = id) => ({
      id,
      accountId: id,
      accountName,
      accountKind,
      accountSystemKey,
      amountMinor,
      currency,
      fxRateToBase: 1,
      amountBaseMinor: amountMinor,
      memo: null,
      spendCategoryId: null,
    });
    const tx: TransactionView = {
      id: 'back',
      occurredOn: '2026-11-20',
      description: 'Back to rupiah',
      source: 'manual',
      status: 'posted',
      externalRef: null,
      originalCurrency: null,
      originalAmountMinor: null,
      mcc: null,
      cardId: null,
      goalId: null,
      createdAt: '2026-11-20T00:00:00Z',
      entries: [
        entry('lira', 'asset', -50_000, 'TRY', null, 'Lira cash'),
        entry('fx', 'equity', 50_000, 'TRY', 'currency_exchange'),
        entry('bank', 'asset', 250_000, 'IDR', null, 'Rupiah current'),
        entry('fx', 'equity', -250_000, 'IDR', 'currency_exchange'),
        entry('loss', 'expense', 12_500, 'IDR', 'expense.exchange_loss', 'Exchange loss'),
        entry('fx', 'equity', -12_500, 'IDR', 'currency_exchange'),
      ],
    };
    expect(classify(tx)).toMatchObject({ type: 'transfer', amountMinor: 250_000, currency: 'IDR', categoryIds: [], moneyAccountNames: ['Lira cash', 'Rupiah current'] });
  });
});

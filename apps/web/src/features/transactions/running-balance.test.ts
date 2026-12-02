import { describe, expect, it } from 'vitest';
import { balancesAfter, moveOf } from '../accounts/account-desk-model';
import { accountBalancesAfter, balanceAccountOf, balanceKey } from './running-balance';

// Invented accounts and figures.
describe('the Balance column', () => {
  it('reads a row on its first money account, never a category', () => {
    const kinds: Record<string, string> = { groceries: 'expense', bank: 'asset', card: 'liability' };
    expect(balanceAccountOf(['groceries', 'card', 'bank'], (id) => kinds[id])).toBe('card');
    expect(balanceAccountOf(['groceries'], (id) => kinds[id])).toBeNull();
  });
});

describe('the Balance column agrees with the account page', () => {
  it('walks two rows of one day in the account page’s own order, so each row’s balance is the page’s', () => {
    // The ledger's list order: newest day first, and within a day the row placed last first (as the account page reads it).
    const rows = [
      { id: 'coffee', date: '2026-12-04', type: 'expense' as const, tx: { id: 'coffee', entries: [{ accountId: 'bank', amountMinor: -36_000 }, { accountId: 'cafe', amountMinor: 36_000 }] } },
      { id: 'lunch', date: '2026-12-04', type: 'expense' as const, tx: { id: 'lunch', entries: [{ accountId: 'bank', amountMinor: -58_000 }, { accountId: 'food', amountMinor: 58_000 }] } },
      { id: 'salary', date: '2026-12-01', type: 'income' as const, tx: { id: 'salary', entries: [{ accountId: 'bank', amountMinor: 9_000_000 }, { accountId: 'pay', amountMinor: -9_000_000 }] } },
    ];
    const ours = accountBalancesAfter(rows, ['bank'], { bank: 12_000_000 });
    const page = balancesAfter(
      rows.map((row) => ({ id: row.id, on: row.date, minor: moveOf(row.tx, new Set(['bank'])), type: row.type })),
      12_000_000,
    );
    for (const row of rows) expect(ours.get(balanceKey(row.tx.id, 'bank'))).toBe(page.get(row.id));
    expect(ours.get(balanceKey('coffee', 'bank'))).toBe(12_000_000);
    expect(ours.get(balanceKey('lunch', 'bank'))).toBe(12_036_000);
    expect(ours.get(balanceKey('salary', 'bank'))).toBe(12_094_000);
  });

  it('walks back from today: money in raises the balance after it, a card owed reads below zero', () => {
    const rows = [
      { date: '2026-12-10', type: 'income' as const, tx: { id: 'salary', entries: [{ accountId: 'bank', amountMinor: 9_000_000 }] } },
      { date: '2026-12-08', type: 'expense' as const, tx: { id: 'card-buy', entries: [{ accountId: 'card', amountMinor: -264_000 }] } },
      { date: '2026-12-05', type: 'expense' as const, tx: { id: 'rent', entries: [{ accountId: 'bank', amountMinor: -3_000_000 }, { accountId: 'bank', amountMinor: -6_500 }] } },
    ];
    const after = accountBalancesAfter(rows, ['bank', 'card'], { bank: 12_000_000, card: -264_000 });
    expect(after.get(balanceKey('salary', 'bank'))).toBe(12_000_000);
    expect(after.get(balanceKey('rent', 'bank'))).toBe(3_000_000);
    expect(after.get(balanceKey('card-buy', 'card'))).toBe(-264_000);
  });

  it('skips a row that moved the account by nothing, as the account page does', () => {
    const rows = [
      { id: 'a', date: '2026-12-04', type: 'expense' as const, tx: { id: 'a', entries: [{ accountId: 'bank', amountMinor: -10_000 }] } },
      { id: 'b', date: '2026-12-03', type: 'transfer' as const, tx: { id: 'b', entries: [{ accountId: 'wallet', amountMinor: 5_000 }] } },
    ];
    const ours = accountBalancesAfter(rows, ['bank', 'wallet'], { bank: 90_000, wallet: 5_000 });
    expect(ours.get(balanceKey('a', 'bank'))).toBe(90_000);
    expect(ours.has(balanceKey('b', 'bank'))).toBe(false);
    expect(ours.get(balanceKey('b', 'wallet'))).toBe(5_000);
  });
});

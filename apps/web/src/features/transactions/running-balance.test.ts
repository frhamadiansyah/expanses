import { describe, expect, it } from 'vitest';
import { balanceAccountOf, balanceKey, movesOn, runningBalances } from './running-balance';

// Invented accounts and figures.
describe('the Balance column', () => {
  it('walks each account back from today, newest row first', () => {
    // Bank Harapan holds 18.088.000 today; the newest row took 412.500 out, the one before 200.000 out.
    const moves = [
      { txId: 't3', accountId: 'bank', minor: -412_500 },
      { txId: 't2', accountId: 'wallet', minor: -36_000 },
      { txId: 't1', accountId: 'bank', minor: -200_000 },
    ];
    const after = runningBalances(moves, { bank: 18_088_000, wallet: 714_000 });
    expect(after.get(balanceKey('t3', 'bank'))).toBe(18_088_000);
    expect(after.get(balanceKey('t1', 'bank'))).toBe(18_500_500);
    expect(after.get(balanceKey('t2', 'wallet'))).toBe(714_000);
  });

  it('counts money in as raising the balance after it, and a card owed as below zero', () => {
    const after = runningBalances(
      [
        { txId: 'salary', accountId: 'bank', minor: 9_000_000 },
        { txId: 'card-buy', accountId: 'card', minor: -264_000 },
        { txId: 'rent', accountId: 'bank', minor: -3_000_000 },
      ],
      { bank: 12_000_000, card: -264_000 },
    );
    expect(after.get(balanceKey('salary', 'bank'))).toBe(12_000_000);
    expect(after.get(balanceKey('rent', 'bank'))).toBe(3_000_000);
    expect(after.get(balanceKey('card-buy', 'card'))).toBe(-264_000);
  });

  it('sums a row’s lines on one account, and leaves out accounts not asked about', () => {
    const moves = movesOn(
      [
        {
          id: 't1',
          entries: [
            { accountId: 'bank', amountMinor: -100_000 },
            { accountId: 'bank', amountMinor: -6_500 },
            { accountId: 'groceries', amountMinor: 106_500 },
          ],
        },
      ],
      new Set(['bank']),
    );
    expect(moves).toEqual([{ txId: 't1', accountId: 'bank', minor: -106_500 }]);
  });

  it('reads a row on its first money account, never a category', () => {
    const kinds: Record<string, string> = { groceries: 'expense', bank: 'asset', card: 'liability' };
    expect(balanceAccountOf(['groceries', 'card', 'bank'], (id) => kinds[id])).toBe('card');
    expect(balanceAccountOf(['groceries'], (id) => kinds[id])).toBeNull();
  });
});

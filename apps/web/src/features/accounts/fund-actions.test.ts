import { describe, expect, it } from 'vitest';
import { actionsFor } from './AccountPage';

/* A broker's cash account (subtype fund) has Adjust beside Top up and Withdraw (owner, 8 Dec 2026). Invented account. */
describe('a broker cash account’s buttons', () => {
  it('are Top up, Withdraw and Adjust', () => {
    const account = { id: 'rdn', kind: 'asset', subtype: 'fund', name: 'RDN Contoh', currency: 'IDR' } as unknown as Parameters<typeof actionsFor>[0];
    const open = { newTx: () => {}, moneyIn: () => {}, adjust: () => {} };
    expect(actionsFor(account, null, 'IDR', open).map((action) => action.key)).toEqual(['top-up', 'withdraw', 'adjust']);
  });
});

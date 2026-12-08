import { describe, expect, it } from 'vitest';
import { actionsFor } from './AccountPage';

/*
 * A broker's cash account (subtype fund) has Adjust beside Top up and Withdraw (owner, 8 Dec 2026), and Broker last,
 * opening the broker's page. Invented accounts.
 */
describe('a broker cash account’s buttons', () => {
  const open = { newTx: () => {}, moneyIn: () => {}, adjust: () => {} };
  const fund = (id: string, parentId: string | null = null) =>
    ({ id, kind: 'asset', subtype: 'fund', name: 'RDN Contoh', currency: 'IDR', parentId }) as unknown as Parameters<typeof actionsFor>[0];

  it('are Top up, Withdraw, Adjust and Broker', () => {
    expect(actionsFor(fund('rdn'), null, 'IDR', open).map((action) => action.key)).toEqual(['top-up', 'withdraw', 'adjust', 'broker']);
  });

  it('Broker opens the broker page keyed on the cash account', () => {
    const broker = actionsFor(fund('rdn'), null, 'IDR', open).find((action) => action.key === 'broker')!;
    expect(broker.to).toBe('/net-worth/investments/broker/$accountId');
    expect(broker.params).toEqual({ accountId: 'rdn' });
  });

  it('a pocket’s Broker opens its parent’s broker page, the account its holdings name', () => {
    const broker = actionsFor(fund('rdn-usd', 'rdn'), null, 'IDR', open).find((action) => action.key === 'broker')!;
    expect(broker.params).toEqual({ accountId: 'rdn' });
  });

  it('Top up and Withdraw are transfers into and out of the cash account', () => {
    const drafts: unknown[] = [];
    const actions = actionsFor(fund('rdn'), null, 'IDR', { ...open, newTx: (draft) => drafts.push(draft) });
    actions.find((a) => a.key === 'top-up')!.run!();
    actions.find((a) => a.key === 'withdraw')!.run!();
    expect(drafts).toEqual([{ mode: 'transfer', to: 'rdn' }, { mode: 'transfer', account: 'rdn' }]);
  });

  it('a broker cash account with pockets keeps the same four, moving the pocket in the workspace’s currency', () => {
    const fx = { ...fund('rdn-usd', 'rdn'), currency: 'USD' } as Parameters<typeof actionsFor>[0];
    const pockets = [fx, fund('rdn-idr', 'rdn')];
    const drafts: unknown[] = [];
    let adjusted = 0;
    const actions = actionsFor(fund('rdn'), pockets, 'IDR', { ...open, newTx: (draft) => drafts.push(draft), adjust: () => (adjusted += 1) });
    expect(actions.map((action) => action.key)).toEqual(['top-up', 'withdraw', 'adjust', 'broker']);
    actions.find((a) => a.key === 'top-up')!.run!();
    actions.find((a) => a.key === 'withdraw')!.run!();
    actions.find((a) => a.key === 'adjust')!.run!();
    expect(drafts).toEqual([{ mode: 'transfer', to: 'rdn-idr' }, { mode: 'transfer', account: 'rdn-idr' }]);
    // Adjust is the page's own: it asks which pocket when there are two.
    expect(adjusted).toBe(1);
    expect(actions.find((a) => a.key === 'broker')!.params).toEqual({ accountId: 'rdn' });
  });
});

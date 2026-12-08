import { createDatabase, createWorkspace, listAccounts, listTransactions, migrate, nativeBalances, openPocketedAccount, pastSidesOf, postTransaction, replaceTransaction } from '@expanses/db';
import { createNodeExecutor } from '@expanses/db/node';
import { afterEach, describe, expect, it } from 'vitest';
import { formToPost } from '../transactions/tx-form';
import { moveDraft, pocketMoveInput } from './pockets';

/*
 * Move between pockets follows the Transfer tab's start day rule (owner, 8 Dec 2026): a pocket dated before its start
 * day keeps its balance, in any pair of currencies; on or after it, both move. Invented figures: Valas Contoh opened on
 * 1 Nov 2026 with Rp20.000.000 and S$1.500.
 */
let close: (() => void) | undefined;
afterEach(() => {
  close?.();
  close = undefined;
});

async function world() {
  const executor = createNodeExecutor();
  close = () => executor.close();
  const database = createDatabase(executor);
  await migrate(database);
  const ws = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  const { pockets } = await openPocketedAccount(database, ws, {
    item: 'savings',
    name: 'Valas Contoh',
    openedOn: '2026-11-01',
    pockets: [
      { currency: 'IDR', openingBalanceMinor: 20_000_000 },
      { currency: 'SGD', openingBalanceMinor: 150_000, openingRateToBase: 12_410 },
    ],
  });
  const [idr, sgd] = pockets as [(typeof pockets)[number], (typeof pockets)[number]];
  const accounts = await listAccounts(database, ws);
  /** What the page saves: the Transfer tab's posting for the two figures, with the rule. */
  const move = async (occurredOn: string) => {
    const post = formToPost({ ...moveDraft(ws.bookId ?? '', idr, sgd, occurredOn), occurredOn, amount: '1240000', toAmount: '100' }, accounts);
    if (post.kind !== 'post') throw new Error('not a plain transfer');
    return postTransaction(database, ws, pocketMoveInput(post.input, { ratesToBase: { SGD: 12_400 } }));
  };
  /** A move saved before 272: the same posting without the rule. */
  const oldMove = async (occurredOn: string) => {
    const post = formToPost({ ...moveDraft(ws.bookId ?? '', idr, sgd, occurredOn), occurredOn, amount: '1240000', toAmount: '100' }, accounts);
    if (post.kind !== 'post') throw new Error('not a plain transfer');
    return { id: await postTransaction(database, ws, { ...post.input, ratesToBase: { SGD: 12_400 } }), input: post.input };
  };
  const balances = async () => {
    const all = await nativeBalances(database, ws);
    return [all[idr.id], all[sgd.id]];
  };
  return { database, ws, idr, sgd, move, oldMove, balances };
}

describe('Move between pockets and the start day', () => {
  it('a rupiah to dollar move dated before the pockets’ start day keeps both balances', async () => {
    const w = await world();
    expect(await pastSidesOf(w.database, w.ws, [w.idr.id, w.sgd.id], '2026-10-20')).toEqual([w.idr.id, w.sgd.id]);
    const id = await w.move('2026-10-20');
    expect(await w.balances()).toEqual([20_000_000, 150_000]);
    const [row] = await listTransactions(w.database, w.ws, { id });
    expect(row?.past).toBe(true);
    expect(new Set(row?.pastAccountIds)).toEqual(new Set([w.idr.id, w.sgd.id]));
  });

  it('one on or after the start day moves both', async () => {
    const w = await world();
    expect(await pastSidesOf(w.database, w.ws, [w.idr.id, w.sgd.id], '2026-11-05')).toEqual([]);
    await w.move('2026-11-05');
    expect(await w.balances()).toEqual([18_760_000, 160_000]);
  });

  it('an old move saved before the rule is fixed by Save on the edit screen, nothing changed (owner, 8 Dec 2026)', async () => {
    const w = await world();
    const { id, input } = await w.oldMove('2026-10-20');
    expect(await w.balances()).toEqual([20_000_000 - 1_240_000, 150_000 + 10_000]);
    // What the edit screen's Save sends for a transfer: the same lines, with the rule.
    await replaceTransaction(w.database, w.ws, id, { ...input, ratesToBase: { SGD: 12_400 }, beforeStart: true });
    expect(await w.balances()).toEqual([20_000_000, 150_000]);
  });
});

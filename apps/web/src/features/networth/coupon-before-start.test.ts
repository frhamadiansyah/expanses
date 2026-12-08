import { createAccount, createDatabase, createWorkspace, listAccounts, listTransactions, migrate, nativeBalances, pastSidesOf, recordTrade, saveAssetProfile } from '@expanses/db';
import { createNodeExecutor } from '@expanses/db/node';
import { afterEach, describe, expect, it } from 'vitest';
import { buildRows, keptHere } from '../transactions/list-model';
import { emptyTradeDraft, draftToInput } from './trade-form';

/*
 * The Coupon (or Dividend) form's save, and what the bank's Recent then draws (owner, 8 Dec 2026): a coupon dated before
 * the bank's start day leaves the bank still, its row wears the ✓ and a grey figure on the bank's own list only, and the
 * form's Deposit method ✓ reads the same rule (`pastSidesOf`). Invented figures: Bank Contoh counted from 1 Oct 2026.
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
  const bank = await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-10-01' });
  const wallet = await createAccount(database, ws, { name: 'Dompet Contoh', kind: 'asset', subtype: 'ewallet', currency: 'IDR', openingBalanceMinor: 100_000, openedOn: '2026-01-01' });
  const bond = await createAccount(database, ws, { name: 'Obligasi Contoh', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
  await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-06-15', unitsMicro: 40_000_000 * 1_000_000, grossMinor: 40_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: null });
  const coupon = (occurredOn: string, cashAccountId = bank.id) =>
    recordTrade(
      database,
      ws,
      draftToInput({ ...emptyTradeDraft(bond.id, cashAccountId, '2026-12-08'), kind: 'income', occurredOn, gross: '266.667', tax: '26.667' }, 'IDR', '2026-12-08'),
    );
  return { database, ws, bank, wallet, coupon };
}

describe('a coupon recorded before its bank’s start day', () => {
  it('the form’s ✓ follows the date and the account', async () => {
    const w = await world();
    expect(await pastSidesOf(w.database, w.ws, [w.bank.id], '2026-09-10')).toEqual([w.bank.id]);
    expect(await pastSidesOf(w.database, w.ws, [w.bank.id], '2026-10-01')).toEqual([]);
    expect(await pastSidesOf(w.database, w.ws, [w.wallet.id], '2026-09-10')).toEqual([]);
  });

  it('keeps the bank still, and its row on the bank’s list wears the ✓', async () => {
    const w = await world();
    const before = await w.coupon('2026-09-10');
    const after = await w.coupon('2026-10-10');
    expect((await nativeBalances(w.database, w.ws))[w.bank.id]).toBe(10_240_000);
    const accounts = await listAccounts(w.database, w.ws);
    const ids = [after.transactionId, before.transactionId];
    const rows = buildRows(await listTransactions(w.database, w.ws, { accountIds: [w.bank.id] }), [], accounts, []).filter((row) => ids.includes(row.id));
    expect(rows.map((row) => [row.date, keptHere(row, [w.bank.id])])).toEqual([
      ['2026-10-10', false],
      ['2026-09-10', true],
    ]);
    // Seen from another account's list it is not that account's to keep.
    expect(rows.map((row) => keptHere(row, [w.wallet.id]))).toEqual([false, false]);
    expect(rows.map((row) => keptHere(row, undefined))).toEqual([false, false]);
  });
});

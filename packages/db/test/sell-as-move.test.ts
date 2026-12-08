import { afterEach, describe, expect, it } from 'vitest';
import {
  categoryIdsByKey,
  categoryLinesIn,
  categoryTotalsBetween,
  categoryTotalsIn,
  createAccount,
  dailyTotalsIn,
  listTransactions,
  periodFlows,
  postTransaction,
  recordSwitch,
  recordTrade,
  saveAssetProfile,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * A sell is a move, like a buy (owner, 8 Dec 2026, option A): money goes from the holding to the bank. Its realized gain
 * or loss and the tax withheld on it count nowhere in Cashflow — no income, no spending, no category, no daily bar — while
 * the trade keeps its figures for the holding, the Income page and the tax report. Invented figures: Contoh Tbk, 500
 * shares bought for 2.500.000, sold for 3.000.000 with 3.000 tax, 2.997.000 into Bank Contoh.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const NOV = { from: '2026-11-01', to: '2026-11-30' };
const units = (n: number) => n * 1_000_000;

async function world() {
  current = await setupDb();
  const { database, ws } = current;
  const bank = await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 50_000_000, openedOn: '2026-01-01' });
  const shares = await createAccount(database, ws, { name: 'Contoh Tbk', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: shares.id, assetKind: 'stock' });
  await recordTrade(database, ws, { accountId: shares.id, kind: 'buy', occurredOn: '2026-02-10', unitsMicro: units(500), grossMinor: 2_500_000, feeMinor: 0, taxMinor: 0, cashAccountId: bank.id });
  const sell = (grossMinor: number, taxMinor: number, feeMinor = 0) =>
    recordTrade(database, ws, { accountId: shares.id, kind: 'sell', occurredOn: '2026-11-18', unitsMicro: units(500), grossMinor, feeMinor, taxMinor, cashAccountId: bank.id });
  const categories = await categoryIdsByKey(database, ws);
  return { database, ws, bank, shares, sell, categories };
}

async function countsNowhere(w: Awaited<ReturnType<typeof world>>) {
  expect(await periodFlows(w.database, w.ws, NOV)).toMatchObject({ incomeMinor: 0, spendingMinor: 0 });
  for (const kind of ['expense', 'income'] as const) {
    expect(await categoryTotalsBetween(w.database, w.ws, kind, NOV.from, NOV.to)).toEqual([]);
    expect((await categoryTotalsIn(w.database, w.ws, kind, NOV.from, NOV.to, { billMonths: true })).rows).toEqual([]);
    expect((await categoryLinesIn(w.database, w.ws, kind, NOV.from, NOV.to)).lines).toEqual([]);
    expect((await dailyTotalsIn(w.database, w.ws, kind, NOV.from, NOV.to)).days).toEqual([]);
  }
}

describe('a sell with a gain and tax withheld', () => {
  it('counts nowhere in Cashflow: no income, no spending, no category, no day', async () => {
    const w = await world();
    await w.sell(3_000_000, 3_000);
    await countsNowhere(w);
  });

  it('tells the list its holding and the figures the trade keeps', async () => {
    const w = await world();
    const { transactionId } = await w.sell(3_000_000, 3_000);
    const view = (await listTransactions(w.database, w.ws)).find((tx) => tx.id === transactionId)!;
    expect(view.trade).toEqual({
      kind: 'sell',
      holdingAccountId: w.shares.id,
      holdingName: 'Contoh Tbk',
      assetKind: 'stock',
      grossMinor: 3_000_000,
      feeMinor: 0,
      taxMinor: 3_000,
    });
    // The ledger is unchanged: 2.997.000 reaches the bank, the holding gives up 2.500.000.
    const amounts = Object.fromEntries(view.entries.map((e) => [e.accountId, e.amountMinor]));
    expect(amounts[w.bank.id]).toBe(2_997_000);
    expect(amounts[w.shares.id]).toBe(-2_500_000);
  });

  it('leaves other spending and income as they were', async () => {
    const w = await world();
    await w.sell(3_000_000, 3_000);
    await postTransaction(w.database, w.ws, {
      occurredOn: '2026-11-03',
      description: 'Groceries',
      lines: [
        { accountId: w.categories['household.groceries']!, amountMinor: 85_000, currency: 'IDR' },
        { accountId: w.bank.id, amountMinor: -85_000, currency: 'IDR' },
      ],
    });
    expect(await periodFlows(w.database, w.ws, NOV)).toMatchObject({ incomeMinor: 0, spendingMinor: 85_000 });
    expect(await categoryTotalsBetween(w.database, w.ws, 'expense', NOV.from, NOV.to)).toEqual([
      { accountId: w.categories['household.groceries']!, amountBaseMinor: 85_000, transactions: 1 },
    ]);
  });

  it('a final tax paid on its own is still that category’s spending', async () => {
    const w = await world();
    await w.sell(3_000_000, 3_000);
    await postTransaction(w.database, w.ws, {
      occurredOn: '2026-11-15',
      description: 'Tax paid',
      lines: [
        { accountId: w.categories['government_taxes.estimated_tax']!, amountMinor: 700_000, currency: 'IDR' },
        { accountId: w.bank.id, amountMinor: -700_000, currency: 'IDR' },
      ],
    });
    expect(await categoryTotalsBetween(w.database, w.ws, 'expense', NOV.from, NOV.to)).toEqual([
      { accountId: w.categories['government_taxes.estimated_tax']!, amountBaseMinor: 700_000, transactions: 1 },
    ]);
  });
});

describe('a sell at a loss', () => {
  it('is no spending: the loss counts nowhere, nor its tax', async () => {
    const w = await world();
    const { transactionId } = await w.sell(2_000_000, 2_000);
    await countsNowhere(w);
    const view = (await listTransactions(w.database, w.ws)).find((tx) => tx.id === transactionId)!;
    expect(view.trade).toMatchObject({ kind: 'sell', grossMinor: 2_000_000, taxMinor: 2_000 });
  });
});

describe('a sell with no tax', () => {
  it('counts nowhere either', async () => {
    const w = await world();
    await w.sell(3_000_000, 0);
    await countsNowhere(w);
  });

  it('with a fee, still nowhere', async () => {
    const w = await world();
    const { transactionId } = await w.sell(3_000_000, 0, 15_000);
    await countsNowhere(w);
    const view = (await listTransactions(w.database, w.ws)).find((tx) => tx.id === transactionId)!;
    expect(view.trade).toMatchObject({ kind: 'sell', grossMinor: 3_000_000, feeMinor: 15_000, taxMinor: 0 });
  });
});

describe('a switch between two funds', () => {
  it('is a move too: two trades on one transaction, named by neither, counted nowhere', async () => {
    const w = await world();
    const fundA = await createAccount(w.database, w.ws, { name: 'Reksa Contoh A', kind: 'asset', subtype: 'investment', currency: 'IDR' });
    const fundB = await createAccount(w.database, w.ws, { name: 'Reksa Contoh B', kind: 'asset', subtype: 'investment', currency: 'IDR' });
    await saveAssetProfile(w.database, w.ws, { accountId: fundA.id, assetKind: 'fund' });
    await saveAssetProfile(w.database, w.ws, { accountId: fundB.id, assetKind: 'fund' });
    await recordTrade(w.database, w.ws, { accountId: fundA.id, kind: 'buy', occurredOn: '2026-02-01', unitsMicro: 0, grossMinor: 4_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: w.bank.id });
    const { switchId } = await recordSwitch(w.database, w.ws, { fromAccountId: fundA.id, to: { accountId: fundB.id }, occurredOn: '2026-11-05', amountMinor: 1_500_000, feeMinor: 0 });
    await countsNowhere(w);
    const view = (await listTransactions(w.database, w.ws)).find((tx) => tx.id === switchId)!;
    expect(view.trade).toBeUndefined();
    expect(view.entries.every((e) => e.accountKind === 'asset')).toBe(true);
  });
});

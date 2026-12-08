import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  categoryIdsByKey,
  categoryTotalsBetween,
  createAccount,
  dailyTotalsIn,
  incomeInputsFor,
  listTransactions,
  periodFlows,
  postTransaction,
  recordSwitch,
  recordTrade,
  saveAssetProfile,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * A coupon or a dividend with tax withheld counts net (owner, 8 Dec 2026, option A — "because in bank account is also
 * net"): Cashflow's income is what reached the bank, the tax withheld counts nowhere, and the tax report still reads the
 * gross and the tax. Invented figures: Bond A 2029 pays 266.667 gross, 26.667 tax, 240.000 into Bank Contoh; Saham Contoh
 * pays a dividend of 500.000, 50.000 tax, 450.000 in.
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
  const bond = await createAccount(database, ws, { name: 'Bond A 2029', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  const shares = await createAccount(database, ws, { name: 'Saham Contoh', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
  await saveAssetProfile(database, ws, { accountId: shares.id, assetKind: 'stock' });
  await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-01-10', unitsMicro: units(40_000_000), grossMinor: 40_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: bank.id });
  await recordTrade(database, ws, { accountId: shares.id, kind: 'buy', occurredOn: '2026-01-10', unitsMicro: units(1_000), grossMinor: 5_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: bank.id });
  const income = (accountId: string, occurredOn: string, grossMinor: number, taxMinor: number) =>
    recordTrade(database, ws, { accountId, kind: 'income', occurredOn, unitsMicro: 0, grossMinor, feeMinor: 0, taxMinor, cashAccountId: bank.id });
  const categories = await categoryIdsByKey(database, ws);
  return { database, ws, bank, bond, shares, income, categories };
}

describe('a coupon with tax withheld', () => {
  it('counts the net in Cashflow’s income, and the tax as no spending', async () => {
    const w = await world();
    await w.income(w.bond.id, '2026-11-10', 266_667, 26_667);
    const flows = await periodFlows(w.database, w.ws, NOV);
    expect(flows.incomeMinor).toBe(240_000);
    expect(flows.spendingMinor).toBe(0);
    expect(flows.byMonth.find((month) => month.month === '2026-11')).toMatchObject({ incomeMinor: 240_000, spendingMinor: 0 });
  });

  it('leaves the left over what reached the bank less what was spent', async () => {
    const w = await world();
    await w.income(w.bond.id, '2026-11-10', 266_667, 26_667);
    await postTransaction(w.database, w.ws, {
      occurredOn: '2026-11-03',
      description: 'Groceries',
      lines: [
        { accountId: w.categories['household.groceries']!, amountMinor: 85_000, currency: 'IDR' },
        { accountId: w.bank.id, amountMinor: -85_000, currency: 'IDR' },
      ],
    });
    const flows = await periodFlows(w.database, w.ws, NOV);
    expect(flows.incomeMinor - flows.spendingMinor).toBe(155_000);
  });

  it('is in no category’s spending, and its income category holds the net', async () => {
    const w = await world();
    await w.income(w.bond.id, '2026-11-10', 266_667, 26_667);
    const spending = await categoryTotalsBetween(w.database, w.ws, 'expense', NOV.from, NOV.to);
    expect(spending).toEqual([]);
    const income = await categoryTotalsBetween(w.database, w.ws, 'income', NOV.from, NOV.to);
    expect(income).toEqual([{ accountId: w.categories['income.investment']!, amountBaseMinor: 240_000, transactions: 1 }]);
  });

  it('puts the net on its day’s income bar', async () => {
    const w = await world();
    await w.income(w.bond.id, '2026-11-10', 266_667, 26_667);
    const income = await dailyTotalsIn(w.database, w.ws, 'income', NOV.from, NOV.to);
    expect(income.days.map((day) => [day.date, day.amountMinor])).toEqual([['2026-11-10', 240_000]]);
    const spending = await dailyTotalsIn(w.database, w.ws, 'expense', NOV.from, NOV.to);
    expect(spending.days).toEqual([]);
  });

  it('tells the list which holding paid it', async () => {
    const w = await world();
    const { transactionId } = await w.income(w.bond.id, '2026-11-10', 266_667, 26_667);
    const view = (await listTransactions(w.database, w.ws)).find((tx) => tx.id === transactionId)!;
    expect(view.trade).toEqual({ kind: 'income', holdingAccountId: w.bond.id, holdingName: 'Bond A 2029', assetKind: 'bond' });
  });

  it('keeps the gross and the tax in the tax report', async () => {
    const w = await world();
    await w.income(w.bond.id, '2026-11-10', 266_667, 26_667);
    const rows = await incomeInputsFor(w.database, w.ws, 2026);
    expect(rows.find((row) => row.name === 'Bond A 2029')).toMatchObject({ kind: 'coupon', grossMinor: 266_667, taxMinor: 26_667 });
  });
});

describe('a dividend with tax withheld', () => {
  it('counts the same way: net income, no spending, named after its holding', async () => {
    const w = await world();
    const { transactionId } = await w.income(w.shares.id, '2026-11-20', 500_000, 50_000);
    const flows = await periodFlows(w.database, w.ws, NOV);
    expect(flows).toMatchObject({ incomeMinor: 450_000, spendingMinor: 0 });
    expect(await categoryTotalsBetween(w.database, w.ws, 'expense', NOV.from, NOV.to)).toEqual([]);
    const view = (await listTransactions(w.database, w.ws)).find((tx) => tx.id === transactionId)!;
    expect(view.trade).toMatchObject({ kind: 'income', holdingName: 'Saham Contoh', assetKind: 'stock' });
    const rows = await incomeInputsFor(w.database, w.ws, 2026);
    expect(rows.find((row) => row.name === 'Saham Contoh')).toMatchObject({ kind: 'dividend', grossMinor: 500_000, taxMinor: 50_000 });
  });
});

describe('what stays as it was', () => {
  it('a coupon with no tax counts its whole amount', async () => {
    const w = await world();
    await w.income(w.bond.id, '2026-11-10', 300_000, 0);
    expect(await periodFlows(w.database, w.ws, NOV)).toMatchObject({ incomeMinor: 300_000, spendingMinor: 0 });
    expect(await categoryTotalsBetween(w.database, w.ws, 'income', NOV.from, NOV.to)).toEqual([
      { accountId: w.categories['income.investment']!, amountBaseMinor: 300_000, transactions: 1 },
    ]);
  });

  it('a final tax paid on its own is still that category’s spending', async () => {
    const w = await world();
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
    expect(await categoryTotalsBetween(w.database, w.ws, 'income', NOV.from, NOV.to)).toEqual([]);
  });

  it('a sell reads as on main while the owner decides: its tax is that category’s spending, its gain income', async () => {
    const w = await world();
    const { transactionId } = await recordTrade(w.database, w.ws, {
      accountId: w.shares.id,
      kind: 'sell',
      occurredOn: '2026-11-25',
      unitsMicro: units(500),
      grossMinor: 3_000_000,
      feeMinor: 0,
      taxMinor: 3_000,
      cashAccountId: w.bank.id,
    });
    expect(await categoryTotalsBetween(w.database, w.ws, 'expense', NOV.from, NOV.to)).toEqual([
      { accountId: w.categories['government_taxes.estimated_tax']!, amountBaseMinor: 3_000, transactions: 1 },
    ]);
    expect(await categoryTotalsBetween(w.database, w.ws, 'income', NOV.from, NOV.to)).toEqual([
      { accountId: w.categories['income.realized_gains']!, amountBaseMinor: 500_000, transactions: 1 },
    ]);
    // Cashflow never counted a sell's gain or its final tax, and still does not.
    expect(await periodFlows(w.database, w.ws, NOV)).toMatchObject({ incomeMinor: 0, spendingMinor: 0 });
    const view = (await listTransactions(w.database, w.ws)).find((tx) => tx.id === transactionId)!;
    expect(view.trade).toMatchObject({ kind: 'sell', holdingName: 'Saham Contoh' });
  });

  it('a switch between two funds is two trades on one transaction, and is named by neither', async () => {
    const w = await world();
    const fundA = await createAccount(w.database, w.ws, { name: 'Reksa Contoh A', kind: 'asset', subtype: 'investment', currency: 'IDR' });
    const fundB = await createAccount(w.database, w.ws, { name: 'Reksa Contoh B', kind: 'asset', subtype: 'investment', currency: 'IDR' });
    await saveAssetProfile(w.database, w.ws, { accountId: fundA.id, assetKind: 'fund' });
    await saveAssetProfile(w.database, w.ws, { accountId: fundB.id, assetKind: 'fund' });
    await recordTrade(w.database, w.ws, { accountId: fundA.id, kind: 'buy', occurredOn: '2026-02-01', unitsMicro: 0, grossMinor: 4_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: w.bank.id });
    const { switchId: transactionId } = await recordSwitch(w.database, w.ws, { fromAccountId: fundA.id, to: { accountId: fundB.id }, occurredOn: '2026-11-05', amountMinor: 1_000_000, feeMinor: 0 });
    const view = (await listTransactions(w.database, w.ws)).find((tx) => tx.id === transactionId)!;
    expect(view.trade).toBeUndefined();
  });
});

describe('a coupon whose income line is left out of the report', () => {
  it('leaves its tax out with it: no spending, and no lone minus on the income side', async () => {
    const w = await world();
    const { transactionId } = await w.income(w.bond.id, '2026-11-10', 266_667, 26_667);
    await w.database.db.run(
      sql`INSERT INTO transaction_line_excluded (transaction_id, workspace_id, account_id) VALUES (${transactionId}, ${w.ws.workspaceId}, ${w.categories['income.investment']!})`,
    );
    expect(await categoryTotalsBetween(w.database, w.ws, 'expense', NOV.from, NOV.to)).toEqual([]);
    expect(await categoryTotalsBetween(w.database, w.ws, 'income', NOV.from, NOV.to)).toEqual([]);
    expect((await dailyTotalsIn(w.database, w.ws, 'income', NOV.from, NOV.to)).days).toEqual([]);
    expect(await periodFlows(w.database, w.ws, NOV)).toMatchObject({ incomeMinor: 0, spendingMinor: 0 });
  });
});

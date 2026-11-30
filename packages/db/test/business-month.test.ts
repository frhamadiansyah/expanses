import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { applyCategoryStart, businessMonth, createAccount, createBook, inBook, postTransaction, recordReimbursement } from '../src/index';
import { setupDb, type TestDb } from './helpers';

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function world() {
  current = await setupDb();
  const { database, ws } = current;
  const shop = await createBook(database, ws, { name: 'Warung Contoh', kind: 'business', baseCurrency: 'IDR' });
  await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
  const rows = await database.db.values<[string, string]>(sql`
    SELECT a.system_key, a.id FROM accounts a JOIN book_categories b ON b.category_account_id = a.id WHERE b.book_id = ${shop} AND a.system_key IS NOT NULL`);
  const ids = new Map(rows);
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
  const at = inBook(ws, shop);
  const spend = (key: string, minor: number, on: string) =>
    postTransaction(database, at, { occurredOn: on, description: key, lines: [{ accountId: ids.get(key)!, amountMinor: minor, currency: 'IDR' }, { accountId: bank, amountMinor: -minor, currency: 'IDR' }] });
  const earn = (key: string, minor: number, on: string) =>
    postTransaction(database, at, { occurredOn: on, description: key, lines: [{ accountId: bank, amountMinor: minor, currency: 'IDR' }, { accountId: ids.get(key)!, amountMinor: -minor, currency: 'IDR' }] });
  return { database, ws, shop, bank, ids, spend, earn };
}

describe('businessMonth', () => {
  it('sums income, costs by group with Counts as, reimbursed, and keeps client money apart', async () => {
    const w = await world();
    await w.earn('income.biz_sales', 4_000_000, '2026-11-03');
    await w.earn('income.biz_service_fees', 1_000_000, '2026-11-05');
    await w.spend('biz.product_cost.goods_bought', 2_000_000, '2026-11-06');
    await w.spend('biz.marketing.online_ads', 900_000, '2026-11-07');
    await w.spend('biz.place_running.rent', 600_000, '2026-11-08');
    await w.spend('biz.taxes.income_tax', 25_000, '2026-11-09');
    await w.spend('biz.marketing.printing', 50_000, '2026-10-30');
    await w.spend('biz.client_purchases.client_items', 5_000_000, '2026-11-10');
    await w.earn('income.biz_client_payments', 4_800_000, '2026-10-20');
    await recordReimbursement(w.database, w.ws, { bookId: w.shop, intoAccountId: w.bank, amountMinor: 300_000, date: '2026-11-12' });

    const m = await businessMonth(w.database, w.ws, w.shop, '2026-11');
    const income = Object.fromEntries(m.income.map((row) => [row.name, row]));
    expect(Object.keys(income).sort()).toEqual(['Sales', 'Service fees']);
    expect(income.Sales).toMatchObject({ minor: 4_000_000, colourKey: 'income.biz_sales', countsAs: null });
    expect(income['Service fees']!.minor).toBe(1_000_000);
    const costs = m.expenses.map((row) => [row.groupName, row.name, row.minor, row.countsAs]).sort();
    expect(costs).toEqual([
      ['Marketing', 'Online ads', 900_000, 'opex'],
      ['Place & running', 'Rent', 600_000, 'opex'],
      ['Product cost', 'Goods bought', 2_000_000, 'cogs'],
      ['Taxes', 'Income tax', 25_000, 'tax'],
    ]);
    expect(m.expenses.every((row) => row.groupId !== row.categoryId)).toBe(true);
    expect(m.reimbursedMinor).toBe(300_000);
    expect(m.reimbursable).toBe(true);
    expect(m.clientMoney).toEqual({ inMinor: 4_800_000, outMinor: 5_000_000 });

    // Any stretch reads the same way: 30 Oct to 7 Nov holds the October printing, the stock and the ads, not the rent.
    const stretch = await businessMonth(w.database, w.ws, w.shop, { from: '2026-10-30', to: '2026-11-07' });
    expect(stretch.expenses.map((row) => [row.name, row.minor]).sort()).toEqual([
      ['Goods bought', 2_000_000],
      ['Online ads', 900_000],
      ['Printing', 50_000],
    ]);
    expect(stretch.reimbursedMinor).toBe(0);
  });

  it('an empty month is all zero', async () => {
    const w = await world();
    expect(await businessMonth(w.database, w.ws, w.shop, '2026-11')).toEqual({ income: [], reimbursedMinor: 0, reimbursable: true, expenses: [], clientMoney: { inMinor: 0, outMinor: 0 } });
  });

  it('a workspace in another currency than the owner’s shows no reimbursement (final review I1)', async () => {
    const w = await world();
    await w.spend('biz.marketing.online_ads', 900_000, '2026-11-07');
    await recordReimbursement(w.database, w.ws, { bookId: w.shop, intoAccountId: w.bank, amountMinor: 300_000, date: '2026-11-12' });
    await w.database.db.run(sql`UPDATE books SET base_currency = 'USD' WHERE id = ${w.shop}`);
    const m = await businessMonth(w.database, w.ws, w.shop, '2026-11');
    expect([m.reimbursedMinor, m.reimbursable]).toEqual([0, false]);
  });
});

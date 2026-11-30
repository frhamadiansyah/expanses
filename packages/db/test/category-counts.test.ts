import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  applyCategoryStart,
  clearCountsAs,
  countsAsOf,
  createAccount,
  createBook,
  createDatabase,
  type Database,
  inBook,
  personalBook,
  REIMBURSEMENT_MIN_APP_VERSION,
  ReimbursementDevicesBehindError,
  saveCountsAs,
} from '../src/index';
import { createNodeExecutor } from '../src/node';
import { setupDb } from './helpers';

async function keyed(database: Database, bookId: string): Promise<Map<string, string>> {
  const rows = await database.db.values<[string, string]>(sql`
    SELECT a.system_key, a.id FROM accounts a JOIN book_categories b ON b.category_account_id = a.id
     WHERE b.book_id = ${bookId} AND a.system_key IS NOT NULL AND a.archived_at IS NULL`);
  return new Map(rows);
}

async function shopWithGroups() {
  const { database, ws } = await setupDb();
  const shop = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR' });
  await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
  return { database, ws, shop, ids: await keyed(database, shop) };
}

describe('Counts as', () => {
  it('starts from the list: Income tax is tax, Cancelled orders opex under a pass-through group', async () => {
    const { database, ws, ids } = await shopWithGroups();
    const tax = ids.get('biz.taxes.income_tax')!;
    const cancelled = ids.get('biz.client_purchases.cancelled_orders')!;
    const client = ids.get('biz.client_purchases')!;
    const sales = ids.get('income.biz_sales')!;
    const got = await countsAsOf(database, ws, [tax, cancelled, client, sales]);
    expect(got.get(tax)).toBe('tax');
    expect(got.get(cancelled)).toBe('opex');
    expect(got.get(client)).toBe('pass_through');
    expect(got.get(sales)).toBeNull();
  });

  it('a saved choice wins over the default, and a child with none follows its parent’s saved one', async () => {
    const { database, ws, ids } = await shopWithGroups();
    const marketing = ids.get('biz.marketing')!;
    const ads = ids.get('biz.marketing.online_ads')!;
    const tax = ids.get('biz.taxes.income_tax')!;
    await saveCountsAs(database, ws, { categoryId: marketing, countsAs: 'cogs' });
    await saveCountsAs(database, ws, { categoryId: tax, countsAs: 'opex' });
    const got = await countsAsOf(database, ws, [marketing, ads, tax]);
    expect([got.get(marketing), got.get(ads), got.get(tax)]).toEqual(['cogs', 'cogs', 'opex']);
    // Saved again, it is replaced.
    await saveCountsAs(database, ws, { categoryId: tax, countsAs: 'tax' });
    expect((await countsAsOf(database, ws, [tax])).get(tax)).toBe('tax');
  });

  it('an expense the owner made in a Business workspace is opex; under a keyed group it follows the group; elsewhere none', async () => {
    const { database, ws, shop, ids } = await shopWithGroups();
    const own = await createAccount(database, inBook(ws, shop), { name: 'Stall fees', kind: 'expense', subtype: 'category', currency: null });
    const under = await createAccount(database, inBook(ws, shop), { name: 'Bubble wrap', kind: 'expense', subtype: 'category', currency: null, parentId: ids.get('biz.product_cost')! });
    const personal = await personalBook(database, ws);
    const home = await createAccount(database, inBook(ws, personal.id), { name: 'Garden', kind: 'expense', subtype: 'category', currency: null });
    const got = await countsAsOf(database, ws, [own.id, under.id, home.id, 'nope']);
    expect([got.get(own.id), got.get(under.id), got.get(home.id), got.get('nope')]).toEqual(['opex', 'cogs', null, null]);
  });

  it('a cleared choice goes back to the default; an income with Pass-through cleared counts as nothing', async () => {
    const { database, ws, ids } = await shopWithGroups();
    const tax = ids.get('biz.taxes.income_tax')!;
    const sales = ids.get('income.biz_sales')!;
    await saveCountsAs(database, ws, { categoryId: tax, countsAs: 'opex' });
    await saveCountsAs(database, ws, { categoryId: sales, countsAs: 'pass_through' });
    expect((await countsAsOf(database, ws, [tax, sales])).get(sales)).toBe('pass_through');
    await clearCountsAs(database, ws, tax);
    await clearCountsAs(database, ws, sales);
    await clearCountsAs(database, ws, sales);
    const after = await countsAsOf(database, ws, [tax, sales]);
    expect([after.get(tax), after.get(sales)]).toEqual(['tax', null]);
    await expect(clearCountsAs(database, ws, 'nope')).rejects.toThrow();
  });

  it('None on Client payments stays none, past its Pass-through default, after a reload too; an expense cannot be none', async () => {
    const { database, ws, ids } = await shopWithGroups();
    const client = ids.get('income.biz_client_payments')!;
    expect((await countsAsOf(database, ws, [client])).get(client)).toBe('pass_through');
    await saveCountsAs(database, ws, { categoryId: client, countsAs: 'none' });
    expect((await countsAsOf(database, ws, [client])).get(client)).toBeNull();
    const executor = createNodeExecutor();
    await executor.importBytes(await database.exportBytes());
    const reloaded = createDatabase(executor);
    expect((await countsAsOf(reloaded, ws, [client])).get(client)).toBeNull();
    await saveCountsAs(database, ws, { categoryId: client, countsAs: 'pass_through' });
    expect((await countsAsOf(database, ws, [client])).get(client)).toBe('pass_through');
    await expect(saveCountsAs(database, ws, { categoryId: ids.get('biz.marketing')!, countsAs: 'none' })).rejects.toThrow();
  });

  it('refuses a choice it does not know, and a category that is not here', async () => {
    const { database, ws, ids } = await shopWithGroups();
    await expect(saveCountsAs(database, ws, { categoryId: ids.get('biz.marketing')!, countsAs: 'nope' as never })).rejects.toThrow();
    await expect(saveCountsAs(database, ws, { categoryId: 'nope', countsAs: 'opex' })).rejects.toThrow();
  });

  it('is refused while a linked device is on an older build', async () => {
    const { database, ws, ids } = await shopWithGroups();
    const at = '2026-11-01T00:00:00.000Z';
    await database.db.run(sql`INSERT INTO self_group (id, device_id, relay_book_id, epoch, cursor, state, joined_at) VALUES (1, 'phone-1', 'book-1', 1, 0, 'active', ${at})`);
    for (const [id, name, version] of [['phone-1', 'iPhone', REIMBURSEMENT_MIN_APP_VERSION], ['mac-1', 'Mac', '0.5.15']] as const) {
      await database.db.run(sql`INSERT INTO self_devices (device_id, name, kind, sign_jwk, agree_jwk, app_version, added_at) VALUES (${id}, ${name}, 'other', '{}', '{}', ${version}, ${at})`);
    }
    const marketing = ids.get('biz.marketing')!;
    const refused = await saveCountsAs(database, ws, { categoryId: marketing, countsAs: 'cogs' }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ReimbursementDevicesBehindError);
    expect(refused).toMatchObject({ code: 'REIMBURSEMENT_DEVICES_BEHIND', devices: ['Mac'] });
    expect((await countsAsOf(database, ws, [marketing])).get(marketing)).toBe('opex');
    await expect(clearCountsAs(database, ws, marketing)).rejects.toMatchObject({ code: 'REIMBURSEMENT_DEVICES_BEHIND' });
  });
});

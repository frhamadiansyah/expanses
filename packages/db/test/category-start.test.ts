import { BUSINESS_GROUPS, businessGroupsFor, uuidv7, WORK_GROUPS } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  applyCategoryStart,
  archiveAccount,
  CategoryDeleteError,
  categoryUsage,
  createAccount,
  createBook,
  createDatabase,
  defaultCategoryIdOf,
  deleteCategory,
  ensureCategoryKeys,
  inBook,
  personalBook,
  postTransaction,
  REIMBURSEMENT_MIN_APP_VERSION,
  renameAccount,
  saveBudget,
  uncategorisedIdOf,
} from '../src/index';
import { createNodeExecutor } from '../src/node';
import { setupDb } from './helpers';

type Row = { id: string; key: string | null; name: string; kind: string; parent: string | null; archived: string | null };
type Db = Awaited<ReturnType<typeof setupDb>>['database'];

async function rowsOf(database: Db, bookId: string): Promise<Row[]> {
  const rows = await database.db.values<[string, string | null, string, string, string | null, string | null]>(sql`
    SELECT a.id, a.system_key, a.name, a.kind, a.parent_id, a.archived_at FROM accounts a
      JOIN book_categories b ON b.category_account_id = a.id WHERE b.book_id = ${bookId} AND a.subtype = 'category'
     ORDER BY a.id`);
  return rows.map(([id, key, name, kind, parent, archived]) => ({ id, key, name, kind, parent, archived }));
}
const childrenOf = (rows: Row[], parentId: string) => rows.filter((row) => row.parent === parentId && !row.archived);
const open = (rows: Row[]) => rows.filter((row) => !row.archived);
const byName = (rows: Row[], name: string) => rows.find((row) => row.name === name && !row.archived);

async function businessCopy() {
  const { database, ws } = await setupDb();
  const personal = await personalBook(database, ws);
  const shop = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
  return { database, ws, personal, shop };
}

async function spend(database: Db, ws: Parameters<typeof postTransaction>[1], categoryId: string) {
  const bank = await createAccount(database, ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  await postTransaction(database, ws, {
    occurredOn: '2026-08-15',
    description: 'Rice',
    lines: [
      { accountId: categoryId, amountMinor: 50_000, currency: 'IDR' },
      { accountId: bank.id, amountMinor: -50_000, currency: 'IDR' },
    ],
  });
}

describe('applyCategoryStart', () => {
  it('adds every business name to that book only', async () => {
    const { database, ws, personal, shop } = await businessCopy();
    const before = await rowsOf(database, personal.id);
    const done = await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
    // Personal's own "Other income" is kept (the app posts into it), so the list does not add a second.
    const groups = BUSINESS_GROUPS.filter((c) => c.name !== 'Other income');
    expect(done.added).toEqual(groups.flatMap((group) => [group.name, ...group.children.map((child) => child.name)]));
    const now = open(await rowsOf(database, shop));
    for (const spec of groups) {
      const row = now.find((r) => r.key === spec.key)!;
      expect([row.name, row.kind, row.parent, row.id]).toEqual([spec.name, spec.kind, null, await defaultCategoryIdOf(shop, spec.key)]);
      expect(childrenOf(now, row.id).map((child) => child.key).sort()).toEqual(spec.children.map((child) => child.key).sort());
    }
    expect(now.filter((r) => r.name.toLowerCase() === 'other income')).toHaveLength(1);
    expect(await rowsOf(database, personal.id)).toEqual(before);
    expect(byName(before, 'Sales')).toBeUndefined();
  });

  it('archives untouched unused defaults, never one with a transaction or budget, nor one renamed', async () => {
    const { database, ws, shop } = await businessCopy();
    const groceries = byName(await rowsOf(database, shop), 'Groceries')!;
    await spend(database, ws, groceries.id);
    const movies = byName(await rowsOf(database, shop), 'Movies')!;
    await saveBudget(database, inBook(ws, shop), { categoryAccountId: movies.id, amountMinor: 100_000 });
    const games = byName(await rowsOf(database, shop), 'Games')!;
    await renameAccount(database, ws, games.id, 'My games');

    await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
    const rows = await rowsOf(database, shop);
    const state = (id: string) => rows.find((r) => r.id === id)!.archived;
    expect(state(groceries.id)).toBeNull();
    expect(state(movies.id)).toBeNull();
    expect(state(games.id)).toBeNull();
    // Their parents hold an open child, so they stay.
    expect(open(rows).some((r) => r.key === 'household')).toBe(true);
    expect(open(rows).some((r) => r.key === 'entertainment')).toBe(true);
    // An untouched, unused default goes, a whole family at once.
    expect(rows.find((r) => r.key === 'utilities.electricity')!.archived).not.toBeNull();
    expect(rows.find((r) => r.key === 'utilities')!.archived).not.toBeNull();
    expect(byName(rows, 'Restaurants')).toBeUndefined();
    // The ones the app posts into itself stay open.
    expect(open(rows).some((r) => r.key === 'miscellaneous.fees_charges')).toBe(true);
  });

  it('skips a name the book already has, case-insensitively', async () => {
    const { database, ws, shop } = await businessCopy();
    await createAccount(database, inBook(ws, shop), { name: 'sales', kind: 'income', subtype: 'category', currency: null });
    const done = await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
    expect(done.added).not.toContain('Sales');
    expect(open(await rowsOf(database, shop)).filter((r) => r.name.toLowerCase() === 'sales')).toHaveLength(1);
  });

  it('is idempotent', async () => {
    const { database, ws, shop } = await businessCopy();
    await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
    const first = await rowsOf(database, shop);
    expect(await applyCategoryStart(database, ws, { bookId: shop, start: 'business' })).toEqual({ added: [], archived: [] });
    expect(await rowsOf(database, shop)).toEqual(first);
  });

  it('personal changes nothing', async () => {
    const { database, ws, shop } = await businessCopy();
    const before = await rowsOf(database, shop);
    expect(await applyCategoryStart(database, ws, { bookId: shop, start: 'personal' })).toEqual({ added: [], archived: [] });
    expect(await rowsOf(database, shop)).toEqual(before);
  });

  it('empty archives unused categories only, keeping the ones in use', async () => {
    const { database, ws, shop } = await businessCopy();
    const groceries = byName(await rowsOf(database, shop), 'Groceries')!;
    await spend(database, ws, groceries.id);
    await applyCategoryStart(database, ws, { bookId: shop, start: 'empty' });
    const left = open(await rowsOf(database, shop)).map((r) => r.name);
    expect(left).toContain('Groceries');
    expect(left).toContain('Household');
    expect(left).not.toContain('Restaurants');
    expect(left).not.toContain('Sales');
  });

  it('is atomic: a failure part-way leaves the book as it was', async () => {
    const { database, ws, shop } = await businessCopy();
    const before = await rowsOf(database, shop);
    await database.execScript(`CREATE TRIGGER boom BEFORE INSERT ON book_categories WHEN NEW.book_id = '${shop}' BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    await expect(applyCategoryStart(database, ws, { bookId: shop, start: 'business' })).rejects.toThrow();
    expect(await rowsOf(database, shop)).toEqual(before);
  });

  it('refuses a workspace that is shared, and an unknown one', async () => {
    const { database, ws } = await setupDb();
    const joint = await createBook(database, ws, { name: 'Joint', kind: 'shared', baseCurrency: 'IDR' });
    await expect(applyCategoryStart(database, ws, { bookId: joint, start: 'business' })).rejects.toMatchObject({ code: 'SHARED' });
    await expect(applyCategoryStart(database, ws, { bookId: 'nope', start: 'business' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('services: Service cost with its seven children under it, and no Product cost', async () => {
    const { database, ws, shop } = await businessCopy();
    await applyCategoryStart(database, ws, { bookId: shop, start: 'business', businessKind: 'services' });
    const rows = open(await rowsOf(database, shop));
    const service = rows.find((r) => r.key === 'biz.service_cost')!;
    expect(service.parent).toBeNull();
    expect(childrenOf(rows, service.id).map((r) => r.name).sort()).toEqual(
      ['Parts & materials', 'Helpers & subcontractors', 'Client travel', 'Delivery & pickup', 'Rental upkeep', 'Venue hire', 'Equipment hire'].sort(),
    );
    expect(rows.some((r) => r.key === 'biz.product_cost')).toBe(false);
    expect(rows.some((r) => r.key === 'income.biz_sales')).toBe(false);
    for (const group of businessGroupsFor('services')) expect(rows.some((r) => r.key === group.key || (r.kind === group.kind && r.name === group.name))).toBe(true);
  });

  it('work: the five Work groups with their children, and again changes nothing', async () => {
    const { database, ws, personal } = await businessCopy();
    const job = await createBook(database, ws, { name: 'Job', kind: 'work', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    await applyCategoryStart(database, ws, { bookId: job, start: 'work' });
    const first = await rowsOf(database, job);
    const rows = open(first);
    expect(WORK_GROUPS).toHaveLength(5);
    for (const group of WORK_GROUPS) {
      const row = rows.find((r) => r.key === group.key)!;
      expect([row.name, row.parent]).toEqual([group.name, null]);
      expect(childrenOf(rows, row.id).map((r) => r.name).sort()).toEqual(group.children.map((c) => c.name).sort());
    }
    // Every child wears its group's icon, so none draws a "?".
    const icons = new Map(await database.db.values<[string, string | null]>(sql`SELECT id, icon FROM accounts WHERE id IN (${sql.join(rows.map((r) => sql`${r.id}`), sql`, `)})`));
    for (const group of WORK_GROUPS) {
      const row = rows.find((r) => r.key === group.key)!;
      expect(icons.get(row.id)).toBe(group.icon);
      for (const child of childrenOf(rows, row.id)) expect([child.name, icons.get(child.id)]).toEqual([child.name, group.icon]);
    }
    expect(await applyCategoryStart(database, ws, { bookId: job, start: 'work' })).toEqual({ added: [], archived: [] });
    expect(await rowsOf(database, job)).toEqual(first);
  });
});

/** The flat list a Business workspace started with before the groups (the starter of 2026-11 and before). */
const OLD_FLAT: [key: string, name: string, kind: 'expense' | 'income'][] = [
  ['income.biz_sales', 'Sales', 'income'],
  ['income.biz_services', 'Services', 'income'],
  ['income.biz_interest', 'Interest', 'income'],
  ['income.biz_other', 'Other income', 'income'],
  ['biz.supplies', 'Supplies', 'expense'],
  ['biz.equipment', 'Equipment', 'expense'],
  ['biz.software', 'Software', 'expense'],
  ['biz.marketing', 'Marketing', 'expense'],
  ['biz.rent', 'Rent', 'expense'],
  ['biz.utilities', 'Utilities', 'expense'],
  ['biz.salaries', 'Salaries', 'expense'],
  ['biz.contractors', 'Contractors', 'expense'],
  ['biz.travel', 'Travel', 'expense'],
  ['biz.professional_fees', 'Professional fees', 'expense'],
  ['biz.insurance', 'Insurance', 'expense'],
  ['biz.taxes', 'Taxes', 'expense'],
  ['biz.bank_charges', 'Bank charges', 'expense'],
  ['biz.other', 'Other', 'expense'],
];

/** A Business workspace with nothing but the old flat list in it, as the earlier app left one. */
async function oldFlatShop(database: Db, ws: Parameters<typeof postTransaction>[1]): Promise<string> {
  const shop = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR' });
  const at = '2026-11-01T00:00:00.000Z';
  let order = 0;
  for (const [key, name, kind] of OLD_FLAT) {
    const id = uuidv7();
    await database.db.run(sql`INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, icon, currency, valuation_mode, system_key, sort_order, archived_at, created_at)
      VALUES (${id}, ${ws.workspaceId}, NULL, ${kind}, 'category', ${name}, NULL, NULL, 'derived', ${key}, ${order++}, NULL, ${at})`);
    await database.db.run(sql`INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES (${id}, ${ws.workspaceId}, ${shop})`);
  }
  return shop;
}

/** The transactions' category lines, by category id. */
async function linesOn(database: Db, categoryId: string): Promise<number> {
  const [[n]] = (await database.db.values<[number]>(sql`SELECT count(*) FROM entries WHERE account_id = ${categoryId} OR spend_category_id = ${categoryId}`)) as [[number]];
  return Number(n);
}

async function earn(database: Db, ws: Parameters<typeof postTransaction>[1], categoryId: string) {
  const bank = await createAccount(database, ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  await postTransaction(database, ws, {
    occurredOn: '2026-08-16',
    description: 'Client fee',
    lines: [
      { accountId: categoryId, amountMinor: -75_000, currency: 'IDR' },
      { accountId: bank.id, amountMinor: 75_000, currency: 'IDR' },
    ],
  });
}

describe('an existing Business workspace gets the grouped list on open', () => {
  it('adds the groups, deletes every old one, and hangs children on Marketing', async () => {
    const { database, ws } = await setupDb();
    const shop = await oldFlatShop(database, ws);
    const before = await rowsOf(database, shop);
    const supplies = before.find((r) => r.key === 'biz.supplies')!;
    await renameAccount(database, ws, supplies.id, 'Bahan');
    const equipment = before.find((r) => r.key === 'biz.equipment')!;
    await archiveAccount(database, ws, equipment.id);
    const marketing = before.find((r) => r.key === 'biz.marketing')!;

    await ensureCategoryKeys(database, ws);
    const rows = await rowsOf(database, shop);
    const product = rows.find((r) => r.key === 'biz.product_cost')!;
    expect(product.archived).toBeNull();
    expect(product.id).toBe(await defaultCategoryIdOf(shop, 'biz.product_cost'));
    expect(childrenOf(rows, product.id)).toHaveLength(6);
    // Renamed, archived or untouched: every old one nothing uses is gone, row and all.
    for (const key of ['biz.supplies', 'biz.equipment', 'biz.software', 'biz.rent', 'income.biz_services']) expect(rows.some((r) => r.key === key)).toBe(false);
    expect(rows.some((r) => r.id === supplies.id || r.id === equipment.id)).toBe(false);
    const marketingNow = rows.find((r) => r.key === 'biz.marketing')!;
    expect([marketingNow.id, marketingNow.archived]).toEqual([marketing.id, null]);
    expect(childrenOf(rows, marketing.id)).toHaveLength(6);
    // The old income rows of the same keys are reused, not made twice.
    for (const key of ['income.biz_sales', 'income.biz_interest', 'income.biz_other']) {
      expect(rows.filter((r) => r.key === key).map((r) => r.id)).toEqual([before.find((r) => r.key === key)!.id]);
    }
    expect(open(rows).some((r) => r.key === 'income.biz_service_fees')).toBe(true);
    expect(rows.find((r) => r.key === 'biz.taxes')!.id).toBe(before.find((r) => r.key === 'biz.taxes')!.id);
    expect(childrenOf(rows, rows.find((r) => r.key === 'biz.taxes')!.id).map((r) => r.name).sort()).toEqual(['Income tax', 'Other taxes']);

    // Run again: nothing changes.
    await ensureCategoryKeys(database, ws);
    expect(await rowsOf(database, shop)).toEqual(rows);
  });

  it('a used old one goes too: its spending into Uncategorised, its budget removed, its income into Other income', async () => {
    const { database, ws } = await setupDb();
    const shop = await oldFlatShop(database, ws);
    const before = await rowsOf(database, shop);
    const software = before.find((r) => r.key === 'biz.software')!;
    await spend(database, ws, software.id);
    await spend(database, ws, software.id);
    await saveBudget(database, inBook(ws, shop), { categoryAccountId: software.id, amountMinor: 100_000 });
    const services = before.find((r) => r.key === 'income.biz_services')!;
    await earn(database, ws, services.id);
    const otherIncome = before.find((r) => r.key === 'income.biz_other')!;

    await ensureCategoryKeys(database, ws);
    const rows = await rowsOf(database, shop);
    expect(rows.some((r) => r.id === software.id || r.id === services.id)).toBe(false);
    const uncategorised = await uncategorisedIdOf(shop, 'expense');
    expect(rows.find((r) => r.id === uncategorised)?.key).toBe('uncategorised');
    expect(await linesOn(database, uncategorised)).toBe(2);
    expect(await linesOn(database, otherIncome.id)).toBe(1);
    const [[budgets]] = (await database.db.values<[number]>(sql`SELECT count(*) FROM budgets WHERE category_account_id = ${software.id}`)) as [[number]];
    expect(Number(budgets)).toBe(0);

    await ensureCategoryKeys(database, ws);
    expect(await rowsOf(database, shop)).toEqual(rows);
  });

  it('waits while a linked device is behind 0.5.16: nothing moved, deleted or added; runs once every device is current', async () => {
    const { database, ws } = await setupDb();
    const shop = await oldFlatShop(database, ws);
    const software = (await rowsOf(database, shop)).find((r) => r.key === 'biz.software')!;
    await spend(database, ws, software.id);
    const at = '2026-11-01T00:00:00.000Z';
    await database.db.run(sql`INSERT INTO self_group (id, device_id, relay_book_id, epoch, cursor, state, joined_at) VALUES (1, 'phone-1', 'book-1', 1, 0, 'active', ${at})`);
    for (const [id, name, version] of [['phone-1', 'iPhone', REIMBURSEMENT_MIN_APP_VERSION], ['mac-1', 'Mac', '0.5.15']] as const) {
      await database.db.run(sql`INSERT INTO self_devices (device_id, name, kind, sign_jwk, agree_jwk, app_version, added_at) VALUES (${id}, ${name}, 'other', '{}', '{}', ${version}, ${at})`);
    }
    const business = async () => (await rowsOf(database, shop)).filter((r) => r.key?.startsWith('biz.') || r.key?.startsWith('income.biz_') || r.key === 'uncategorised');
    const before = await business();

    await ensureCategoryKeys(database, ws);
    expect(await business()).toEqual(before);
    expect(await linesOn(database, software.id)).toBe(1);

    await database.db.run(sql`UPDATE self_devices SET app_version = ${REIMBURSEMENT_MIN_APP_VERSION} WHERE device_id = 'mac-1'`);
    await ensureCategoryKeys(database, ws);
    const rows = await rowsOf(database, shop);
    expect(rows.some((r) => r.id === software.id)).toBe(false);
    expect(rows.some((r) => r.key === 'biz.product_cost')).toBe(true);
    expect(await linesOn(database, await uncategorisedIdOf(shop, 'expense'))).toBe(1);
  });

  it('leaves a Business workspace without the old list alone', async () => {
    const { database, ws } = await setupDb();
    const bare = await createBook(database, ws, { name: 'Bare', kind: 'business', baseCurrency: 'IDR' });
    await ensureCategoryKeys(database, ws);
    expect((await rowsOf(database, bare)).filter((r) => r.key?.startsWith('biz.') || r.key?.startsWith('income.biz_'))).toEqual([]);
  });

  it('two copies of one database make the same rows under the same ids', async () => {
    const { database: phone, ws } = await setupDb();
    const shop = await oldFlatShop(phone, ws);
    await spend(phone, ws, (await rowsOf(phone, shop)).find((r) => r.key === 'biz.software')!.id);
    const executor = createNodeExecutor();
    await executor.importBytes(await phone.exportBytes());
    const mac = createDatabase(executor);
    await ensureCategoryKeys(phone, ws);
    await ensureCategoryKeys(mac, ws);
    const shape = (rows: Row[]) => rows.map((r) => [r.id, r.key, r.parent, r.archived !== null]);
    expect(shape(await rowsOf(mac, shop))).toEqual(shape(await rowsOf(phone, shop)));
    const lines = (database: Db) => database.db.values(sql`SELECT id, account_id, spend_category_id FROM entries ORDER BY id`);
    expect(await lines(mac)).toEqual(await lines(phone));
    expect((await rowsOf(phone, shop)).length).toBeGreaterThan(OLD_FLAT.length);
  });
});

describe('deleting an old flat Business category by hand', () => {
  it('deletes an unused old Software, refuses a used one, and still refuses a current starter', async () => {
    const { database, ws } = await setupDb();
    const shop = await oldFlatShop(database, ws);
    const rows = await rowsOf(database, shop);
    const software = rows.find((r) => r.key === 'biz.software')!.id;
    const rent = rows.find((r) => r.key === 'biz.rent')!.id;
    await spend(database, ws, rent);
    await expect(deleteCategory(database, ws, rent)).rejects.toMatchObject({ code: 'IN_USE' });
    expect((await categoryUsage(database, ws, software)).canDelete).toBe(true);
    expect((await categoryUsage(database, ws, rent)).builtIn).toBe(false);
    await deleteCategory(database, ws, software);
    expect((await rowsOf(database, shop)).some((r) => r.id === software)).toBe(false);

    await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
    const product = (await rowsOf(database, shop)).find((r) => r.key === 'biz.product_cost')!;
    const refused = await deleteCategory(database, ws, product.id).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(CategoryDeleteError);
    expect((refused as CategoryDeleteError).code).toBe('BUILT_IN');
  });
});

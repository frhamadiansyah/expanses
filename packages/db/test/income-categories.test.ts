import { categoryVisual, DEFAULT_CATEGORIES } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyCategoryStart,
  createBook,
  createDatabase,
  createWorkspace,
  type Database,
  ensureCategoryKeys,
  migrate,
  MIGRATIONS,
  personalBook,
  type WorkspaceContext,
} from '../src/index';
import { defaultCategoryIdOf } from '../src/repos/categories';
import { createNodeExecutor, type NodeExecutor } from '../src/node';
import { setupDb } from './helpers';

/*
 * Income categories (owner, 16 Nov 2026): Salary, Bonus and Gifts Received get clearer names, by migration 0117 and only
 * where the owner kept the app's name; "Side business & selling" is new, built in for a new workspace and added on
 * open to every book of an existing one that still holds the personal income list, before Other income.
 *
 * Freelance & consulting and Affiliate commission (owner, 25 Nov 2026) are new the same way, each a main income category
 * with a year total of its own for the tax report, and go in before Side business & selling.
 *
 * Income names (owner, 30 Nov 2026): Salary, Gifts and Side business are renamed "Salary & wages", "Gifts & grants" and
 * "Business earnings" by migration 0144, only where the owner kept the app's name. "Profit payout" (buying for others
 * now and then) and "Personal sales" (own things sold) are new the same way as Freelance & consulting, right after
 * Business earnings, with Other income last.
 */

const SIDE = 'income.side_business';
const FREELANCE = 'income.freelance';
const AFFILIATE = 'income.affiliate';
const PROFIT = 'income.profit_payout';
const PERSONAL = 'income.personal_sales';
const ADDED = [SIDE, FREELANCE, AFFILIATE, PROFIT, PERSONAL];
const ARCHIVED = "'2026-11-01T00:00:00.000Z'";

let executor: NodeExecutor | undefined;
afterEach(() => {
  executor?.close();
  executor = undefined;
});

type Row = { id: string; key: string | null; name: string; sort: number; archived: string | null };

/** The top-level income categories of one book, in the order the app lists them. */
async function incomeOf(database: Database, bookId: string): Promise<Row[]> {
  const rows = await database.db.values<[string, string | null, string, number, string | null]>(sql`
    SELECT a.id, a.system_key, a.name, a.sort_order, a.archived_at
      FROM accounts a JOIN book_categories b ON b.category_account_id = a.id
     WHERE b.book_id = ${bookId} AND a.subtype = 'category' AND a.kind = 'income' AND a.parent_id IS NULL
     ORDER BY a.sort_order, a.id`);
  return rows.map(([id, key, name, sort, archived]) => ({ id, key, name, sort: Number(sort), archived }));
}

const open = (rows: Row[]) => rows.filter((row) => row.archived === null).map((row) => row.name);

/** Takes the given defaults out of every book, as a build from before them never made them. Not captured. */
async function without(database: Database, keys: readonly string[]): Promise<void> {
  const list = keys.map((key) => `'${key}'`).join(', ');
  await database.execScript(`
    DELETE FROM book_categories WHERE category_account_id IN (SELECT id FROM accounts WHERE system_key IN (${list}));
    DELETE FROM accounts WHERE system_key IN (${list});`);
}

/** A workspace as an older build left it: the old three names, none of the added five, and 0117 not run yet. Not captured. */
async function asBeforeTheUpgrade(database: Database): Promise<void> {
  await database.execScript(`
    UPDATE accounts SET name = 'Salary' WHERE system_key = 'income.salary';
    UPDATE accounts SET name = 'Bonus' WHERE system_key = 'income.bonus';
    UPDATE accounts SET name = 'Gifts Received' WHERE system_key = 'income.gifts';
    DELETE FROM schema_migrations WHERE version IN (117, 133, 144);`);
  await without(database, ADDED);
}

/** A workspace as the build with Side business left it: everything but Freelance & consulting and Affiliate commission. */
const asBeforeFreelance = (database: Database) => without(database, [FREELANCE, AFFILIATE]);

/** A workspace as the build before 30 Nov 2026 left it: the three names before 0144, no Profit payout or Personal sales. */
async function asBeforeProfitPayout(database: Database): Promise<void> {
  await database.execScript(`
    UPDATE accounts SET name = 'Salary, wage, or pay' WHERE system_key = 'income.salary';
    UPDATE accounts SET name = 'Gifts, awards, or grants' WHERE system_key = 'income.gifts';
    UPDATE accounts SET name = 'Side business & selling' WHERE system_key = '${SIDE}';
    DELETE FROM schema_migrations WHERE version = 144;`);
  await without(database, [PROFIT, PERSONAL]);
}

const OLD_LIST = ['Salary', 'Bonus', 'Investment income', 'Realized gains', 'Cashback & rewards', 'Gifts Received', 'Other income'];
const NEW_LIST = [
  'Salary & wages', 'Bonus & benefits', 'Investment income', 'Realized gains', 'Cashback & rewards', 'Gifts & grants',
  'Freelance & consulting', 'Affiliate commission', 'Business earnings', 'Profit payout', 'Personal sales', 'Other income',
];
const ADDED_NAMES = ['Freelance & consulting', 'Affiliate commission', 'Business earnings', 'Profit payout', 'Personal sales'];
/** The list as the build before 30 Nov 2026 left it. */
const BEFORE_PROFIT_LIST = [
  'Salary, wage, or pay', 'Bonus & benefits', 'Investment income', 'Realized gains', 'Cashback & rewards', 'Gifts, awards, or grants',
  'Freelance & consulting', 'Affiliate commission', 'Side business & selling', 'Other income',
];

describe('the built-in income list', () => {
  it('is the owner-approved twelve, in order, keys unchanged', () => {
    expect(DEFAULT_CATEGORIES.filter((category) => category.kind === 'income').map((category) => [category.key, category.name])).toEqual([
      ['income.salary', 'Salary & wages'],
      ['income.bonus', 'Bonus & benefits'],
      ['income.investment', 'Investment income'],
      ['income.realized_gains', 'Realized gains'],
      ['income.cashback', 'Cashback & rewards'],
      ['income.gifts', 'Gifts & grants'],
      [FREELANCE, 'Freelance & consulting'],
      [AFFILIATE, 'Affiliate commission'],
      [SIDE, 'Business earnings'],
      [PROFIT, 'Profit payout'],
      [PERSONAL, 'Personal sales'],
      ['income.other', 'Other income'],
    ]);
  });

  it('draws Side business with the store icon in the income colour', () => {
    expect(categoryVisual(SIDE, SIDE)).toEqual({ icon: 'store', colour: categoryVisual('income.salary', 'income.salary').colour });
  });

  it('draws Freelance & consulting with a laptop and Affiliate commission with a link, in the income colour', () => {
    const colour = categoryVisual('income.salary', 'income.salary').colour;
    expect(categoryVisual(FREELANCE, FREELANCE)).toEqual({ icon: 'laptop', colour });
    expect(categoryVisual(AFFILIATE, AFFILIATE)).toEqual({ icon: 'link', colour });
  });

  it('draws Profit payout with a shopping bag and Personal sales with a tag', () => {
    expect(categoryVisual(PROFIT, PROFIT).icon).toBe('shopping-bag');
    expect(categoryVisual(PERSONAL, PERSONAL).icon).toBe('tag');
  });

  it('is what a new workspace starts with, and its first open adds nothing', async () => {
    const db = await setupDb();
    executor = db.executor;
    const book = await personalBook(db.database, db.ws);
    expect(open(await incomeOf(db.database, book.id))).toEqual(NEW_LIST);
    expect(await ensureCategoryKeys(db.database, db.ws)).toEqual({ keyed: [], created: [] });
  });
});

describe('migration 0117 (income category names)', () => {
  async function before0117(): Promise<{ database: Database; ws: WorkspaceContext }> {
    executor = createNodeExecutor();
    const database = createDatabase(executor);
    await migrate(database, MIGRATIONS.filter((m) => m.version < 117));
    const ws = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
    await asBeforeTheUpgrade(database);
    return { database, ws };
  }

  it('is version 117 and named income_category_names', () => {
    expect(MIGRATIONS.find((m) => m.version === 117)).toMatchObject({ name: 'income_category_names' });
  });

  it('renames the three in every book where the app’s name is kept, and keeps ids and keys', async () => {
    const { database, ws } = await before0117();
    const personal = await personalBook(database, ws);
    const business = await createBook(database, ws, { name: 'Side shop', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    const before = { personal: await incomeOf(database, personal.id), business: await incomeOf(database, business) };
    expect(open(before.personal)).toEqual(OLD_LIST);

    expect(await migrate(database)).toEqual(MIGRATIONS.map((m) => m.version).filter((v) => v >= 117));

    for (const [bookId, rows] of [[personal.id, before.personal], [business, before.business]] as const) {
      const after = await incomeOf(database, bookId);
      expect(after.map((row) => [row.id, row.key])).toEqual(rows.map((row) => [row.id, row.key]));
      expect(open(after)).toEqual(NEW_LIST.filter((name) => !ADDED_NAMES.includes(name)));
    }
  });

  it('never overwrites a name the owner changed, even by case, nor an unkeyed category of the same name', async () => {
    const { database, ws } = await before0117();
    const personal = await personalBook(database, ws);
    await database.execScript(`
      UPDATE accounts SET name = 'Gaji pokok' WHERE system_key = 'income.salary';
      UPDATE accounts SET name = 'bonus' WHERE system_key = 'income.bonus';
      INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, valuation_mode, sort_order, created_at)
        VALUES ('own-gifts', '${ws.workspaceId}', NULL, 'income', 'category', 'Gifts Received', 'derived', 40, '2026-09-01T00:00:00Z');
      INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES ('own-gifts', '${ws.workspaceId}', '${personal.id}');
      UPDATE accounts SET system_key = NULL WHERE system_key = 'income.gifts';`);

    await migrate(database);

    const rows = await incomeOf(database, personal.id);
    expect(rows.find((row) => row.key === 'income.salary')?.name).toBe('Gaji pokok');
    expect(rows.find((row) => row.key === 'income.bonus')?.name).toBe('bonus');
    expect(rows.filter((row) => row.name === 'Gifts Received')).toHaveLength(2);
    expect(rows.filter((row) => row.key === 'income.gifts')).toEqual([]);
  });

  it('moves a kept name with its row, so a share coming back does not take the rename for a change made while down', async () => {
    const { database, ws } = await before0117();
    const personal = await personalBook(database, ws);
    const rows = await incomeOf(database, personal.id);
    const salary = rows.find((row) => row.key === 'income.salary')!.id;
    const bonus = rows.find((row) => row.key === 'income.bonus')!.id;
    await database.execScript(`
      UPDATE accounts SET name = 'Tunjangan' WHERE id = '${bonus}';
      INSERT INTO sync_kept_clocks (book_id, entity, id, field, hlc, value_json) VALUES
        ('${personal.id}', 'category', '${salary}', 'name', 'h1', '"Salary"'),
        ('${personal.id}', 'category', '${salary}', 'icon', 'h1', 'null'),
        ('${personal.id}', 'category', '${bonus}', 'name', 'h1', '"Bonus"');`);

    await migrate(database);

    const kept = await database.db.values<[string, string, string]>(sql`SELECT id, field, value_json FROM sync_kept_clocks ORDER BY id, field`);
    expect(kept).toEqual(
      [
        [salary, 'icon', 'null'],
        [salary, 'name', '"Salary & wages"'],
        // Renamed by hand while the share was down: that change is still told apart, and still goes out.
        [bonus, 'name', '"Bonus"'],
      ].sort((a, b) => (a[0]! + a[1]! < b[0]! + b[1]! ? -1 : 1)),
    );
  });

  it('writes nothing to send', async () => {
    const { database } = await before0117();
    await migrate(database);
    expect(await database.db.values(sql`SELECT * FROM sync_outbox`)).toEqual([]);
  });
});

describe('Side business & selling on open', () => {
  it('is added once to every book of an existing workspace, before Other income, under the id worked out from the book', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    const second = await createBook(database, ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    await asBeforeTheUpgrade(database);
    await migrate(database);

    const result = await ensureCategoryKeys(database, ws);
    expect(result).toEqual({ keyed: [], created: [...ADDED, ...ADDED] });
    for (const bookId of [personal.id, second]) {
      const rows = await incomeOf(database, bookId);
      expect(open(rows)).toEqual(NEW_LIST);
      expect(rows.find((row) => row.key === SIDE)?.id).toBe(await defaultCategoryIdOf(bookId, SIDE));
    }

    const once = await incomeOf(database, personal.id);
    expect(await ensureCategoryKeys(database, ws)).toEqual({ keyed: [], created: [] });
    expect(await incomeOf(database, personal.id)).toEqual(once);
  });

  it('goes before Other income with the owner’s own income categories left where they were', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeTheUpgrade(database);
    await database.execScript(`
      INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, valuation_mode, sort_order, created_at)
        VALUES ('own-rent', '${ws.workspaceId}', NULL, 'income', 'category', 'Kos rental', 'derived', 30, '2026-09-01T00:00:00Z');
      INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES ('own-rent', '${ws.workspaceId}', '${personal.id}');`);

    await ensureCategoryKeys(database, ws);
    expect(open(await incomeOf(database, personal.id)).slice(-7)).toEqual([...ADDED_NAMES, 'Kos rental', 'Other income']);
  });

  it('takes over an unkeyed top-level income category of the same name instead of making a second', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeTheUpgrade(database);
    await database.execScript(`
      INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, valuation_mode, sort_order, created_at)
        VALUES ('own-side', '${ws.workspaceId}', NULL, 'income', 'category', 'side business and selling', 'derived', 30, '2026-09-01T00:00:00Z');
      INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES ('own-side', '${ws.workspaceId}', '${personal.id}');`);

    const result = await ensureCategoryKeys(database, ws);
    expect(result).toEqual({ keyed: [SIDE], created: [FREELANCE, AFFILIATE, PROFIT, PERSONAL] });
    const side = (await incomeOf(database, personal.id)).filter((row) => row.name.toLowerCase() === 'side business and selling');
    expect(side.map((row) => [row.id, row.key, row.name])).toEqual([['own-side', SIDE, 'side business and selling']]);
  });

  it('is not added to a book whose personal income list was put away (an empty or business start)', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    const empty = await createBook(database, ws, { name: 'Blank', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    const shop = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    await applyCategoryStart(database, ws, { bookId: empty, start: 'empty' });
    await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
    await asBeforeTheUpgrade(database);
    await migrate(database);

    expect((await ensureCategoryKeys(database, ws)).created).toEqual(ADDED);
    expect((await incomeOf(database, empty)).filter((row) => row.key === SIDE)).toEqual([]);
    expect((await incomeOf(database, shop)).filter((row) => row.key === SIDE)).toEqual([]);
    expect((await incomeOf(database, personal.id)).filter((row) => row.key === SIDE)).toHaveLength(1);
  });

  it('is not added where Salary was archived by hand, and is once it is back', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeTheUpgrade(database);
    await database.execScript(`UPDATE accounts SET archived_at = ${ARCHIVED} WHERE system_key = 'income.salary'`);
    expect((await ensureCategoryKeys(database, ws)).created).toEqual([]);
    await database.execScript(`UPDATE accounts SET archived_at = NULL WHERE system_key = 'income.salary'`);
    expect((await ensureCategoryKeys(database, ws)).created).toEqual(ADDED);
    expect((await incomeOf(database, personal.id)).filter((row) => row.key === SIDE)).toHaveLength(1);
  });
});

describe('Freelance & consulting and Affiliate commission on open', () => {
  it('are added once to every book that already has Side business, before it and in order, under ids worked out from the book', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    const second = await createBook(database, ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    await asBeforeFreelance(database);
    expect(open(await incomeOf(database, personal.id))).toEqual(NEW_LIST.filter((name) => name !== 'Freelance & consulting' && name !== 'Affiliate commission'));

    expect(await ensureCategoryKeys(database, ws)).toEqual({ keyed: [], created: [FREELANCE, AFFILIATE, FREELANCE, AFFILIATE] });
    for (const bookId of [personal.id, second]) {
      const rows = await incomeOf(database, bookId);
      expect(open(rows)).toEqual(NEW_LIST);
      expect(rows.find((row) => row.key === FREELANCE)?.id).toBe(await defaultCategoryIdOf(bookId, FREELANCE));
      expect(rows.find((row) => row.key === AFFILIATE)?.id).toBe(await defaultCategoryIdOf(bookId, AFFILIATE));
      // Each its own place: no two rows share a sort value, so the order never rests on ids.
      expect(new Set(rows.map((row) => row.sort)).size).toBe(rows.length);
    }

    const once = await incomeOf(database, personal.id);
    expect(await ensureCategoryKeys(database, ws)).toEqual({ keyed: [], created: [] });
    expect(await incomeOf(database, personal.id)).toEqual(once);
  });

  it('go in before Side business with the owner’s own income categories kept in their order', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeFreelance(database);
    await database.execScript(`
      INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, valuation_mode, sort_order, created_at)
        VALUES ('own-rent', '${ws.workspaceId}', NULL, 'income', 'category', 'Kos rental', 'derived', 30, '2026-09-01T00:00:00Z'),
               ('own-early', '${ws.workspaceId}', NULL, 'income', 'category', 'Tunjangan', 'derived', 1, '2026-09-01T00:00:00Z');
      INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES
        ('own-rent', '${ws.workspaceId}', '${personal.id}'), ('own-early', '${ws.workspaceId}', '${personal.id}');
      UPDATE accounts SET sort_order = 31 WHERE system_key = 'income.other';`);
    const before = open(await incomeOf(database, personal.id));

    await ensureCategoryKeys(database, ws);
    const after = open(await incomeOf(database, personal.id));
    expect(after.slice(-7)).toEqual([...ADDED_NAMES, 'Kos rental', 'Other income']);
    expect(after.filter((name) => name !== 'Freelance & consulting' && name !== 'Affiliate commission')).toEqual(before);
  });

  it('go in before Other income where Side business is no longer a main category', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeFreelance(database);
    // The owner put Side business under Salary: it keeps its key there, and is not made again at the top.
    await database.execScript(`
      UPDATE accounts SET parent_id = (SELECT id FROM accounts WHERE system_key = 'income.salary') WHERE system_key = '${SIDE}';`);

    expect((await ensureCategoryKeys(database, ws)).created).toEqual([FREELANCE, AFFILIATE]);
    expect(open(await incomeOf(database, personal.id)).slice(-3)).toEqual(['Freelance & consulting', 'Affiliate commission', 'Other income']);
  });

  it('take over unkeyed top-level income categories of the same name, any case, instead of making second ones', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeFreelance(database);
    await database.execScript(`
      INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, valuation_mode, sort_order, created_at)
        VALUES ('own-freelance', '${ws.workspaceId}', NULL, 'income', 'category', 'freelance & CONSULTING', 'derived', 30, '2026-09-01T00:00:00Z'),
               ('own-affiliate', '${ws.workspaceId}', NULL, 'income', 'category', 'Affiliate commission', 'derived', 31, '2026-09-01T00:00:00Z');
      INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES
        ('own-freelance', '${ws.workspaceId}', '${personal.id}'), ('own-affiliate', '${ws.workspaceId}', '${personal.id}');`);
    const before = await incomeOf(database, personal.id);

    const result = await ensureCategoryKeys(database, ws);
    expect(result.created).toEqual([]);
    expect(result.keyed.sort()).toEqual([AFFILIATE, FREELANCE]);
    const rows = await incomeOf(database, personal.id);
    expect(rows.filter((row) => row.key === FREELANCE || row.key === AFFILIATE).map((row) => [row.id, row.key, row.name])).toEqual([
      ['own-freelance', FREELANCE, 'freelance & CONSULTING'],
      ['own-affiliate', AFFILIATE, 'Affiliate commission'],
    ]);
    // Keyed where they stand: nothing else moved.
    expect(rows.map((row) => [row.id, row.sort])).toEqual(before.map((row) => [row.id, row.sort]));
  });

  it('are not added to a book whose personal income list was put away, nor where Salary is archived', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    const empty = await createBook(database, ws, { name: 'Blank', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    const shop = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    await applyCategoryStart(database, ws, { bookId: empty, start: 'empty' });
    await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
    await asBeforeFreelance(database);
    const personalSalary = `system_key = 'income.salary' AND id IN (SELECT category_account_id FROM book_categories WHERE book_id = '${personal.id}')`;
    await database.execScript(`UPDATE accounts SET archived_at = ${ARCHIVED} WHERE ${personalSalary}`);

    expect((await ensureCategoryKeys(database, ws)).created).toEqual([]);
    await database.execScript(`UPDATE accounts SET archived_at = NULL WHERE ${personalSalary}`);
    // Salary back in Personal; the empty and business books' was archived by their start and stays so.
    expect((await ensureCategoryKeys(database, ws)).created).toEqual([FREELANCE, AFFILIATE]);
    for (const bookId of [empty, shop]) {
      expect((await incomeOf(database, bookId)).filter((row) => row.key === FREELANCE || row.key === AFFILIATE)).toEqual([]);
    }
    expect(open(await incomeOf(database, personal.id))).toEqual(NEW_LIST);
  });
});

describe('keying a workspace from before keys', () => {
  it('still keys an unkeyed Salary, Bonus and Gifts Received by the names they had, and keeps those names', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeTheUpgrade(database);
    await migrate(database);
    await database.execScript(`
      UPDATE accounts SET name = 'Salary' WHERE system_key = 'income.salary';
      UPDATE accounts SET system_key = NULL WHERE system_key IN ('income.salary', 'income.bonus', 'income.gifts');
      UPDATE accounts SET name = 'Bonus' WHERE kind = 'income' AND name = 'Bonus & benefits';`);

    const result = await ensureCategoryKeys(database, ws);
    expect(result.keyed.sort()).toEqual(['income.bonus', 'income.gifts', 'income.salary']);
    const rows = await incomeOf(database, personal.id);
    expect(rows.filter((row) => ['income.salary', 'income.bonus', 'income.gifts'].includes(row.key ?? '')).map((row) => [row.key, row.name])).toEqual([
      ['income.salary', 'Salary'],
      ['income.bonus', 'Bonus'],
      ['income.gifts', 'Gifts & grants'],
    ]);
  });
});

describe('migration 0144 (income names)', () => {
  it('is version 144 and named income_names', () => {
    expect(MIGRATIONS.find((m) => m.version === 144)).toMatchObject({ name: 'income_names' });
  });

  it('renames the three in every book where the app’s name is kept, from any name it had, and keeps ids and keys', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    const family = await createBook(database, ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    await asBeforeProfitPayout(database);
    // The Family book's copies on the names before 0133, as a phone that skipped a build left them.
    await database.execScript(`
      UPDATE accounts SET name = 'Gifts, awards, and grants'
       WHERE system_key = 'income.gifts' AND id IN (SELECT category_account_id FROM book_categories WHERE book_id = '${family}');
      UPDATE accounts SET name = 'Side business and selling'
       WHERE system_key = '${SIDE}' AND id IN (SELECT category_account_id FROM book_categories WHERE book_id = '${family}');`);
    const before = { personal: await incomeOf(database, personal.id), family: await incomeOf(database, family) };

    await migrate(database);

    for (const [bookId, rows] of [[personal.id, before.personal], [family, before.family]] as const) {
      const after = await incomeOf(database, bookId);
      expect(after.map((row) => [row.id, row.key, row.sort])).toEqual(rows.map((row) => [row.id, row.key, row.sort]));
      expect(open(after)).toEqual(NEW_LIST.filter((name) => name !== 'Profit payout' && name !== 'Personal sales'));
    }
  });

  it('never overwrites a name the owner changed, even by case, nor an unkeyed category of an old name', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeProfitPayout(database);
    await database.execScript(`
      UPDATE accounts SET name = 'Gaji pokok' WHERE system_key = 'income.salary';
      UPDATE accounts SET name = 'gifts, awards, or grants' WHERE system_key = 'income.gifts';
      UPDATE accounts SET system_key = NULL WHERE system_key = '${SIDE}';`);

    await migrate(database);

    const rows = await incomeOf(database, personal.id);
    expect(rows.find((row) => row.key === 'income.salary')?.name).toBe('Gaji pokok');
    expect(rows.find((row) => row.key === 'income.gifts')?.name).toBe('gifts, awards, or grants');
    expect(rows.filter((row) => row.name === 'Side business & selling').map((row) => row.key)).toEqual([null]);
  });

  it('moves a kept name with its row, so a share coming back does not take the rename for a change made while down', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeProfitPayout(database);
    const rows = await incomeOf(database, personal.id);
    const salary = rows.find((row) => row.key === 'income.salary')!.id;
    const gifts = rows.find((row) => row.key === 'income.gifts')!.id;
    await database.execScript(`
      UPDATE accounts SET name = 'Hadiah' WHERE id = '${gifts}';
      INSERT INTO sync_kept_clocks (book_id, entity, id, field, hlc, value_json) VALUES
        ('${personal.id}', 'category', '${salary}', 'name', 'h1', '"Salary, wage, or pay"'),
        ('${personal.id}', 'category', '${gifts}', 'name', 'h1', '"Gifts, awards, or grants"');`);

    await migrate(database);

    const kept = await database.db.values<[string, string]>(sql`SELECT id, value_json FROM sync_kept_clocks WHERE field = 'name'`);
    expect(new Map(kept)).toEqual(
      new Map([
        [salary, '"Salary & wages"'],
        // Renamed by hand while the share was down: that change is still told apart, and still goes out.
        [gifts, '"Gifts, awards, or grants"'],
      ]),
    );
  });

  it('writes nothing to send', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database } = db;
    await asBeforeProfitPayout(database);
    const sent = await database.db.values(sql`SELECT count(*) FROM sync_outbox`);
    await migrate(database);
    expect(await database.db.values(sql`SELECT count(*) FROM sync_outbox`)).toEqual(sent);
  });
});

describe('Profit payout and Personal sales on open', () => {
  it('are added once to every book, right after Business earnings and in order, under ids worked out from the book', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    const second = await createBook(database, ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    await asBeforeProfitPayout(database);
    await migrate(database);
    expect(open(await incomeOf(database, personal.id))).toEqual(NEW_LIST.filter((name) => name !== 'Profit payout' && name !== 'Personal sales'));

    expect(await ensureCategoryKeys(database, ws)).toEqual({ keyed: [], created: [PROFIT, PERSONAL, PROFIT, PERSONAL] });
    for (const bookId of [personal.id, second]) {
      const rows = await incomeOf(database, bookId);
      expect(open(rows)).toEqual(NEW_LIST);
      expect(rows.find((row) => row.key === PROFIT)?.id).toBe(await defaultCategoryIdOf(bookId, PROFIT));
      expect(rows.find((row) => row.key === PERSONAL)?.id).toBe(await defaultCategoryIdOf(bookId, PERSONAL));
      expect(new Set(rows.map((row) => row.sort)).size).toBe(rows.length);
    }

    const once = await incomeOf(database, personal.id);
    expect(await ensureCategoryKeys(database, ws)).toEqual({ keyed: [], created: [] });
    expect(await incomeOf(database, personal.id)).toEqual(once);
  });

  it('go in right after Business earnings, the owner’s own income categories after it kept in their order', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeProfitPayout(database);
    await migrate(database);
    await database.execScript(`
      INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, valuation_mode, sort_order, created_at)
        VALUES ('own-rent', '${ws.workspaceId}', NULL, 'income', 'category', 'Kos rental', 'derived', 30, '2026-09-01T00:00:00Z'),
               ('own-early', '${ws.workspaceId}', NULL, 'income', 'category', 'Tunjangan', 'derived', 1, '2026-09-01T00:00:00Z');
      INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES
        ('own-rent', '${ws.workspaceId}', '${personal.id}'), ('own-early', '${ws.workspaceId}', '${personal.id}');
      UPDATE accounts SET sort_order = 31 WHERE system_key = 'income.other';`);
    const before = open(await incomeOf(database, personal.id));

    await ensureCategoryKeys(database, ws);
    const after = open(await incomeOf(database, personal.id));
    expect(after.slice(-5)).toEqual(['Business earnings', 'Profit payout', 'Personal sales', 'Kos rental', 'Other income']);
    expect(after.filter((name) => name !== 'Profit payout' && name !== 'Personal sales')).toEqual(before);
  });

  it('go in before Other income where Business earnings is no longer a main category', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeProfitPayout(database);
    await migrate(database);
    await database.execScript(`
      UPDATE accounts SET parent_id = (SELECT id FROM accounts WHERE system_key = 'income.salary') WHERE system_key = '${SIDE}';`);

    expect((await ensureCategoryKeys(database, ws)).created).toEqual([PROFIT, PERSONAL]);
    expect(open(await incomeOf(database, personal.id)).slice(-4)).toEqual(['Affiliate commission', 'Profit payout', 'Personal sales', 'Other income']);
  });

  it('take over unkeyed top-level income categories of the same name, any case, instead of making second ones', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    await asBeforeProfitPayout(database);
    await migrate(database);
    await database.execScript(`
      INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, valuation_mode, sort_order, created_at)
        VALUES ('own-profit', '${ws.workspaceId}', NULL, 'income', 'category', 'PROFIT payout', 'derived', 30, '2026-09-01T00:00:00Z'),
               ('own-sales', '${ws.workspaceId}', NULL, 'income', 'category', 'Personal sales', 'derived', 31, '2026-09-01T00:00:00Z');
      INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES
        ('own-profit', '${ws.workspaceId}', '${personal.id}'), ('own-sales', '${ws.workspaceId}', '${personal.id}');`);
    const before = await incomeOf(database, personal.id);

    const result = await ensureCategoryKeys(database, ws);
    expect(result.created).toEqual([]);
    expect(result.keyed.sort()).toEqual([PERSONAL, PROFIT]);
    const rows = await incomeOf(database, personal.id);
    expect(rows.filter((row) => row.key === PROFIT || row.key === PERSONAL).map((row) => [row.id, row.key, row.name])).toEqual([
      ['own-profit', PROFIT, 'PROFIT payout'],
      ['own-sales', PERSONAL, 'Personal sales'],
    ]);
    expect(rows.map((row) => [row.id, row.sort])).toEqual(before.map((row) => [row.id, row.sort]));
  });

  it('are not added to a book whose personal income list was put away, nor where Salary is archived', async () => {
    const db = await setupDb();
    executor = db.executor;
    const { database, ws } = db;
    const personal = await personalBook(database, ws);
    const empty = await createBook(database, ws, { name: 'Blank', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    const shop = await createBook(database, ws, { name: 'Shop', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    await applyCategoryStart(database, ws, { bookId: empty, start: 'empty' });
    await applyCategoryStart(database, ws, { bookId: shop, start: 'business' });
    await asBeforeProfitPayout(database);
    await migrate(database);
    const personalSalary = `system_key = 'income.salary' AND id IN (SELECT category_account_id FROM book_categories WHERE book_id = '${personal.id}')`;
    await database.execScript(`UPDATE accounts SET archived_at = ${ARCHIVED} WHERE ${personalSalary}`);

    expect((await ensureCategoryKeys(database, ws)).created).toEqual([]);
    await database.execScript(`UPDATE accounts SET archived_at = NULL WHERE ${personalSalary}`);
    expect((await ensureCategoryKeys(database, ws)).created).toEqual([PROFIT, PERSONAL]);
    for (const bookId of [empty, shop]) {
      expect((await incomeOf(database, bookId)).filter((row) => row.key === PROFIT || row.key === PERSONAL)).toEqual([]);
    }
    expect(open(await incomeOf(database, personal.id))).toEqual(NEW_LIST);
  });
});

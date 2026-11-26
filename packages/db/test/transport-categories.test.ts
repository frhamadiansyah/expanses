import { expenseLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createAccount,
  createBook,
  type Database,
  ensureCategoryKeys,
  migrate,
  personalBook,
  postTransaction,
  renameAccount,
  saveBudget,
  saveCategoryMcc,
  saveCategoryNeed,
  saveExpenseTemplate,
  type WorkspaceContext,
} from '../src/index';
import { defaultCategoryIdOf } from '../src/repos/categories';
import { setupDb, type TestDb } from './helpers';

/*
 * Transportation (owner, 26 Nov 2026): Vehicle maintenance and Auto repair are one category, "Maintenance & repair",
 * which keeps Vehicle maintenance's key; Auto care (car wash, detailing, accessories) is new, right after it.
 *
 * A new workspace is built with the new list. An existing book has Vehicle maintenance renamed by migration 0132 where
 * the app's name is still on it, gets Auto care on open under an id worked out from the book, and in that same step
 * loses Auto repair — deleted as the editor's Delete deletes — only where it is the app's own and nothing names it.
 */

const CARE = 'transportation.auto_care';
const REPAIR = 'transportation.auto_repair';
const NEW_LIST = ['Maintenance & repair', 'Auto care', 'Fuel cost', 'Parking & tolls', 'Ride hailing', 'Public transport'];

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

type Row = { id: string; key: string | null; name: string; archived: string | null };

/** Transportation's children in one book, in the order the app lists them, archived ones too. */
async function transportOf(database: Database, bookId: string): Promise<Row[]> {
  const rows = await database.db.values<[string, string | null, string, string | null]>(sql`
    SELECT a.id, a.system_key, a.name, a.archived_at
      FROM accounts a JOIN book_categories b ON b.category_account_id = a.id JOIN accounts p ON p.id = a.parent_id
     WHERE b.book_id = ${bookId} AND a.subtype = 'category' AND p.system_key = 'transportation'
     ORDER BY a.sort_order, a.id`);
  return rows.map(([id, key, name, archived]) => ({ id, key, name, archived }));
}

const names = async (database: Database, bookId: string) => (await transportOf(database, bookId)).map((row) => row.name);
const withKey = async (database: Database, key: string) => (await database.db.values<[string]>(sql`SELECT id FROM accounts WHERE system_key = ${key}`)).map(([id]) => id);

/**
 * The book as the build before this one left it: Vehicle maintenance under its old name, Auto repair last, no Auto
 * care, and 0132 not run. Not captured. Answers Auto repair's id.
 */
async function asBeforeTheUpgrade(database: Database, ws: WorkspaceContext, bookId: string): Promise<string> {
  await database.execScript(`
    DELETE FROM book_categories WHERE category_account_id IN (SELECT id FROM accounts WHERE system_key = '${CARE}');
    DELETE FROM accounts WHERE system_key = '${CARE}';
    UPDATE accounts SET name = 'Vehicle maintenance' WHERE system_key = 'transportation.vehicle_maintenance';
    DELETE FROM schema_migrations WHERE version = 132;`);
  const [[parentId, sort]] = (await database.db.values<[string, number]>(sql`
    SELECT p.id, (SELECT max(c.sort_order) + 1 FROM accounts c WHERE c.parent_id = p.id)
      FROM accounts p JOIN book_categories b ON b.category_account_id = p.id
     WHERE b.book_id = ${bookId} AND p.system_key = 'transportation'`)) as [[string, number]];
  const id = `0190aaaa-0000-7000-8000-${bookId.replace(/-/g, '').slice(0, 12)}`;
  await database.db.run(sql`
    INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, icon, currency, valuation_mode, system_key, sort_order, archived_at, created_at)
    VALUES (${id}, ${ws.workspaceId}, ${parentId}, 'expense', 'category', 'Auto repair', NULL, NULL, 'derived', ${REPAIR}, ${sort}, NULL, '2026-09-14T00:00:00.000Z')`);
  await database.db.run(sql`INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES (${id}, ${ws.workspaceId}, ${bookId})`);
  return id;
}

/** The app's open on the new build: its migrations, then the built-in categories. */
async function upgrade(database: Database, ws: WorkspaceContext) {
  await migrate(database);
  return ensureCategoryKeys(database, ws);
}

async function before() {
  current = await setupDb();
  const { database, ws } = current;
  const book = await personalBook(database, ws);
  const repair = await asBeforeTheUpgrade(database, ws, book.id);
  expect(await names(database, book.id)).toEqual(['Vehicle maintenance', 'Fuel cost', 'Parking & tolls', 'Ride hailing', 'Public transport', 'Auto repair']);
  const bank = (await createAccount(database, ws, { name: 'Contoh Bank', kind: 'asset', subtype: 'bank', currency: 'IDR' })).id;
  return { database, ws, bookId: book.id, repair, bank };
}

describe('Transportation for a new workspace', () => {
  it('is Maintenance & repair, Auto care, then the rest, with no Auto repair, and opening changes nothing', async () => {
    current = await setupDb();
    const { database, ws } = current;
    const book = await personalBook(database, ws);
    expect(await names(database, book.id)).toEqual(NEW_LIST);
    expect((await transportOf(database, book.id))[0]!.key).toBe('transportation.vehicle_maintenance');
    expect(await withKey(database, REPAIR)).toEqual([]);
    expect(await ensureCategoryKeys(database, ws)).toEqual({ keyed: [], created: [] });
    expect(await names(database, book.id)).toEqual(NEW_LIST);
  });
});

describe('Transportation in an existing book', () => {
  it('renames Vehicle maintenance, adds Auto care after it under the book’s own id, and deletes the unused Auto repair', async () => {
    const { database, ws, bookId, repair } = await before();
    const maintenanceId = (await transportOf(database, bookId))[0]!.id;

    expect(await upgrade(database, ws)).toEqual({ keyed: [], created: [CARE] });
    const rows = await transportOf(database, bookId);
    expect(rows.map((row) => row.name)).toEqual(NEW_LIST);
    // The same row, its key kept: every transaction filed there stays.
    expect(rows[0]).toMatchObject({ id: maintenanceId, key: 'transportation.vehicle_maintenance' });
    expect(rows[1]!.id).toBe(await defaultCategoryIdOf(bookId, CARE));
    // Gone for good, its book tag with it; an entry in the audit says so.
    expect(await withKey(database, REPAIR)).toEqual([]);
    expect(await database.db.values(sql`SELECT 1 FROM book_categories WHERE category_account_id = ${repair}`)).toEqual([]);
    expect(await database.db.values(sql`SELECT action FROM audit_log WHERE entity_id = ${repair}`)).toEqual([['delete']]);

    // The app opens every day: nothing more is made, and Auto repair never comes back.
    for (let open = 0; open < 2; open++) expect(await upgrade(database, ws)).toEqual({ keyed: [], created: [] });
    expect(await names(database, bookId)).toEqual(NEW_LIST);
    expect(await withKey(database, REPAIR)).toEqual([]);
  });

  it('never keys an Auto repair the owner makes again by hand, once the built-in one is gone', async () => {
    const { database, ws, bookId } = await before();
    await upgrade(database, ws);
    const transportation = (await database.db.values<[string]>(sql`SELECT id FROM accounts WHERE system_key = 'transportation'`))[0]![0];
    const own = (await createAccount(database, ws, { name: 'Auto repair', kind: 'expense', subtype: 'category', currency: null, parentId: transportation })).id;

    expect(await ensureCategoryKeys(database, ws)).toEqual({ keyed: [], created: [] });
    expect((await transportOf(database, bookId)).find((row) => row.id === own)).toMatchObject({ key: null, name: 'Auto repair', archived: null });
    expect(await withKey(database, REPAIR)).toEqual([]);
  });

  type Use = [what: string, use: (t: Awaited<ReturnType<typeof before>>) => Promise<unknown>];
  const USES: Use[] = [
    ['a transaction', (t) => postTransaction(t.database, t.ws, { occurredOn: '2026-10-03', description: 'Bengkel', lines: expenseLines({ categoryAccountId: t.repair, paymentAccountId: t.bank, amountMinor: 450_000, currency: 'IDR' }) })],
    ['a budget', (t) => saveBudget(t.database, t.ws, { categoryAccountId: t.repair, amountMinor: 300_000 })],
    ['a recurring bill', (t) => saveExpenseTemplate(t.database, t.ws, { name: 'Servis', categoryAccountId: t.repair, moneyAccountId: t.bank, amountMinor: 650_000, dayOfMonth: 9 })],
    ['its own Essential or Lifestyle mark', (t) => saveCategoryNeed(t.database, t.ws, t.repair, 'lifestyle')],
    ['an MCC of its own', (t) => saveCategoryMcc(t.database, t.ws, t.repair, '7538')],
    [
      'a subcategory',
      (t) => createAccount(t.database, t.ws, { name: 'Ban', kind: 'expense', subtype: 'category', currency: null, parentId: t.repair }),
    ],
  ];

  for (const [what, use] of USES) {
    it(`leaves Auto repair as it is, with everything on it, when ${what} names it`, async () => {
      const t = await before();
      await use(t);
      const references = async () => Number((await t.database.db.values<[number]>(sql`
        SELECT (SELECT count(*) FROM entries WHERE account_id = ${t.repair}) + (SELECT count(*) FROM budgets WHERE category_account_id = ${t.repair})
             + (SELECT count(*) FROM expense_templates WHERE category_account_id = ${t.repair}) + (SELECT count(*) FROM category_needs WHERE category_account_id = ${t.repair})
             + (SELECT count(*) FROM category_mccs WHERE category_id = ${t.repair}) + (SELECT count(*) FROM accounts WHERE parent_id = ${t.repair})`))[0]![0]);
      const was = await references();
      expect(was).toBeGreaterThan(0);

      expect((await upgrade(t.database, t.ws)).created).toEqual([CARE]);
      expect(await names(t.database, t.bookId)).toEqual([...NEW_LIST, 'Auto repair']);
      expect((await transportOf(t.database, t.bookId)).find((row) => row.id === t.repair)).toMatchObject({ key: REPAIR, archived: null });
      expect(await references()).toBe(was);

      // Asked once: Auto care is in the book now, so a later open leaves Auto repair alone too.
      expect(await upgrade(t.database, t.ws)).toEqual({ keyed: [], created: [] });
      expect(await withKey(t.database, REPAIR)).toEqual([t.repair]);
    });
  }

  it('leaves an Auto repair the owner renamed, and a Vehicle maintenance the owner renamed keeps its name', async () => {
    const { database, ws, bookId, repair } = await before();
    const maintenanceId = (await transportOf(database, bookId))[0]!.id;
    await renameAccount(database, ws, repair, 'Auto Repair');
    await renameAccount(database, ws, maintenanceId, 'Bengkel');

    expect((await upgrade(database, ws)).created).toEqual([CARE]);
    expect(await names(database, bookId)).toEqual(['Bengkel', 'Auto care', 'Fuel cost', 'Parking & tolls', 'Ride hailing', 'Public transport', 'Auto Repair']);
  });

  it('adds nothing and deletes nothing under a Transportation that was put away', async () => {
    const { database, ws, bookId, repair } = await before();
    await database.execScript(`UPDATE accounts SET archived_at = '2026-10-01T00:00:00.000Z' WHERE system_key = 'transportation'`);

    expect((await upgrade(database, ws)).created).toEqual([]);
    expect(await names(database, bookId)).toEqual(['Maintenance & repair', 'Fuel cost', 'Parking & tolls', 'Ride hailing', 'Public transport', 'Auto repair']);
    expect(await withKey(database, REPAIR)).toEqual([repair]);
  });

  it('keeps Auto repair where Maintenance & repair, which it went into, is put away', async () => {
    const { database, ws, bookId, repair } = await before();
    await database.execScript(`UPDATE accounts SET archived_at = '2026-10-01T00:00:00.000Z' WHERE system_key = 'transportation.vehicle_maintenance'`);

    expect((await upgrade(database, ws)).created).toEqual([CARE]);
    expect((await transportOf(database, bookId)).find((row) => row.id === repair)).toMatchObject({ archived: null });
  });

  it('does it in every own book: a second workspace gets its own Auto care, and its own unused Auto repair goes', async () => {
    const { database, ws, bookId } = await before();
    const second = await createBook(database, ws, { name: 'Rumah', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: bookId });
    // The copy carries the list as the older build left it, Auto repair included.
    const secondRepair = (await transportOf(database, second)).find((row) => row.key === REPAIR)!.id;

    await upgrade(database, ws);
    expect(await names(database, bookId)).toEqual(NEW_LIST);
    expect(await names(database, second)).toEqual(NEW_LIST);
    expect((await transportOf(database, second))[1]!.id).toBe(await defaultCategoryIdOf(second, CARE));
    expect(await withKey(database, REPAIR)).not.toContain(secondRepair);
  });
});

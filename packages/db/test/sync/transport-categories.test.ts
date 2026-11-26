import { expenseLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { ensureCategoryKeys, migrate, postTransaction } from '../../src/index';
import { defaultCategoryIdOf } from '../../src/repos/categories';
import { Household, skipsOf, type Device } from './household';

/*
 * Transportation's merge (owner, 26 Nov 2026) in a shared book, each phone upgrading on its own day. The rename of
 * Vehicle maintenance is each phone's own (migration 0132), so nothing is sent for it. Auto care and the delete of an
 * unused Auto repair are made once, by the owner's phone, and reach the joined phone by sync; the joined phone never
 * does either in the book itself. Where the partner has filed something under Auto repair, it stays on both phones.
 */

const CARE = 'transportation.auto_care';
const REPAIR = 'transportation.auto_repair';
const NEW_LIST = ['Maintenance & repair', 'Auto care', 'Fuel cost', 'Parking & tolls', 'Ride hailing', 'Public transport'];
const OLD_LIST = ['Vehicle maintenance', 'Fuel cost', 'Parking & tolls', 'Ride hailing', 'Public transport', 'Auto repair'];
const REPAIR_ID = '0190aaaa-0000-7000-8000-00000000a001';

/** One phone as the older build left it: old name, Auto repair last, no Auto care, 0132 not run. Not captured. */
async function asBeforeTheUpgrade(d: Device): Promise<void> {
  await d.database.execScript(`
    DELETE FROM book_categories WHERE category_account_id IN (SELECT id FROM accounts WHERE system_key = '${CARE}');
    DELETE FROM accounts WHERE system_key = '${CARE}';
    UPDATE accounts SET name = 'Vehicle maintenance' WHERE system_key = 'transportation.vehicle_maintenance';
    DELETE FROM schema_migrations WHERE version = 132;`);
  const [[parentId, bookId, sort]] = (await d.database.db.values<[string, string, number]>(sql`
    SELECT p.id, b.book_id, (SELECT max(c.sort_order) + 1 FROM accounts c WHERE c.parent_id = p.id)
      FROM accounts p JOIN book_categories b ON b.category_account_id = p.id WHERE p.system_key = 'transportation'`)) as [[string, string, number]];
  // Each phone's own row under its own id, as each phone's own older build made it.
  const id = `${REPAIR_ID.slice(0, -4)}${d.name === 'Fandri' ? 'a001' : 'b001'}`;
  await d.database.db.run(sql`
    INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, icon, currency, valuation_mode, system_key, sort_order, archived_at, created_at)
    VALUES (${id}, ${d.ws.workspaceId}, ${parentId}, 'expense', 'category', 'Auto repair', NULL, NULL, 'derived', ${REPAIR}, ${sort}, NULL, '2026-09-14T00:00:00.000Z')`);
  await d.database.db.run(sql`INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES (${id}, ${d.ws.workspaceId}, ${bookId})`);
}

async function upgrade(d: Device): Promise<void> {
  await migrate(d.database);
  await ensureCategoryKeys(d.database, d.ws);
}

/** Transportation's open children in the book as one phone lists them: key, id and name. */
const transportIn = async (d: Device, bookId: string) =>
  d.database.db.values<[string | null, string, string]>(sql`
    SELECT a.system_key, a.id, a.name FROM accounts a JOIN book_categories b ON b.category_account_id = a.id JOIN accounts p ON p.id = a.parent_id
     WHERE b.book_id = ${bookId} AND a.subtype = 'category' AND p.system_key = 'transportation' AND a.archived_at IS NULL
     ORDER BY a.sort_order, a.id`);
const names = async (d: Device, bookId: string) => (await transportIn(d, bookId)).map(([, , name]) => name);
/** Every Transportation row of the book with its sort value, archived ones too: what both phones must hold alike. */
const sorted = async (d: Device, bookId: string) =>
  d.database.db.values<[string, string, number]>(sql`
    SELECT a.id, a.name, a.sort_order FROM accounts a JOIN book_categories b ON b.category_account_id = a.id JOIN accounts p ON p.id = a.parent_id
     WHERE b.book_id = ${bookId} AND p.system_key = 'transportation' ORDER BY a.id`);
const outbox = async (d: Device) => (await d.database.db.values<[number]>(sql`SELECT count(*) FROM sync_outbox`))[0]![0];

async function sharedBeforeTheUpgrade() {
  const home = new Household();
  const fandri = await home.device('Fandri');
  const dewi = await home.device('Dewi');
  await asBeforeTheUpgrade(fandri);
  await asBeforeTheUpgrade(dewi);
  const bookId = await home.share(fandri);
  await home.join(dewi, fandri);
  await home.settle();
  expect(await names(dewi, bookId)).toEqual(OLD_LIST);
  const repairId = (await transportIn(fandri, bookId)).find(([key]) => key === REPAIR)![1];
  return { home, fandri, dewi, bookId, repairId };
}

describe('Transportation in a shared book', () => {
  it('owner first: the joined phone gets Auto care and loses Auto repair by sync, keeps its old name until it upgrades, then agrees', async () => {
    const { home, fandri, dewi, bookId, repairId } = await sharedBeforeTheUpgrade();

    const sentBefore = await outbox(fandri);
    await migrate(fandri.database);
    // The rename is each phone's own: nothing goes out for it.
    expect(await outbox(fandri)).toBe(sentBefore);
    await ensureCategoryKeys(fandri.database, fandri.ws);
    await home.settle();

    expect(await names(fandri, bookId)).toEqual(NEW_LIST);
    // Dewi's phone, still on the older build: the old name, Auto care from the owner's phone, Auto repair gone.
    expect(await names(dewi, bookId)).toEqual(['Vehicle maintenance', 'Auto care', 'Fuel cost', 'Parking & tolls', 'Ride hailing', 'Public transport']);
    expect(await dewi.database.db.values(sql`SELECT 1 FROM accounts WHERE id = ${repairId}`)).toEqual([]);

    await upgrade(dewi);
    await home.settle();
    expect(await transportIn(dewi, bookId)).toEqual(await transportIn(fandri, bookId));
    expect(await sorted(dewi, bookId)).toEqual(await sorted(fandri, bookId));
    expect((await transportIn(dewi, bookId)).filter(([key]) => key === CARE).map(([, id]) => id)).toEqual([await defaultCategoryIdOf(bookId, CARE)]);
    expect(await skipsOf(dewi.database)).toEqual([]);
    expect(await skipsOf(fandri.database)).toEqual([]);
  });

  it('joined phone first: it renames its own copy, adds and deletes nothing in the book, and the two agree once the owner upgrades', async () => {
    const { home, fandri, dewi, bookId, repairId } = await sharedBeforeTheUpgrade();

    await upgrade(dewi);
    await home.settle();
    expect(await names(dewi, bookId)).toEqual(['Maintenance & repair', 'Fuel cost', 'Parking & tolls', 'Ride hailing', 'Public transport', 'Auto repair']);
    expect(await names(fandri, bookId)).toEqual(OLD_LIST);

    await upgrade(fandri);
    await home.settle();
    await upgrade(dewi);
    await home.settle();
    expect(await names(fandri, bookId)).toEqual(NEW_LIST);
    expect(await transportIn(dewi, bookId)).toEqual(await transportIn(fandri, bookId));
    expect(await sorted(dewi, bookId)).toEqual(await sorted(fandri, bookId));
    for (const d of [fandri, dewi]) expect(await d.database.db.values(sql`SELECT 1 FROM accounts WHERE id = ${repairId}`)).toEqual([]);
    expect(await skipsOf(dewi.database)).toEqual([]);
    expect(await skipsOf(fandri.database)).toEqual([]);
  });

  it('keeps Auto repair on both phones, with the partner’s purchase on it, when the partner filed one there', async () => {
    const { home, fandri, dewi, bookId, repairId } = await sharedBeforeTheUpgrade();
    await postTransaction(dewi.database, dewi.ws, { occurredOn: '2026-11-04', description: 'Bengkel', lines: expenseLines({ categoryAccountId: repairId, paymentAccountId: dewi.bank, amountMinor: 380_000, currency: 'IDR' }) });
    await home.settle();

    await upgrade(fandri);
    await home.settle();
    await upgrade(dewi);
    await home.settle();
    for (const d of [fandri, dewi]) {
      expect(await names(d, bookId)).toEqual([...NEW_LIST, 'Auto repair']);
      const [[count]] = (await d.database.db.values<[number]>(sql`SELECT count(*) FROM entries e JOIN transactions t ON t.id = e.transaction_id WHERE e.account_id = ${repairId} AND t.status = 'posted'`)) as [[number]];
      expect(Number(count), d.name).toBe(1);
    }
    expect(await sorted(dewi, bookId)).toEqual(await sorted(fandri, bookId));
    expect(await skipsOf(dewi.database)).toEqual([]);
    expect(await skipsOf(fandri.database)).toEqual([]);
  });

  it('a phone that joins after the owner upgraded gets the new list, the old name renamed on open with nothing sent', async () => {
    const home = new Household();
    const fandri = await home.device('Fandri');
    const dewi = await home.device('Dewi');
    await asBeforeTheUpgrade(fandri);
    const bookId = await home.share(fandri);
    await home.settle();
    await upgrade(fandri);
    await home.settle();

    // The book's log still holds the name from before the owner's upgrade.
    await home.join(dewi, fandri);
    await home.settle();
    const sentBefore = await outbox(dewi);
    await ensureCategoryKeys(dewi.database, dewi.ws);
    expect(await outbox(dewi)).toBe(sentBefore);
    await home.settle();
    expect(await names(dewi, bookId)).toEqual(NEW_LIST);
    expect(await transportIn(dewi, bookId)).toEqual(await transportIn(fandri, bookId));
    expect(await skipsOf(dewi.database)).toEqual([]);
  });
});

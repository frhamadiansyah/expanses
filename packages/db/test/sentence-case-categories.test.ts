import { CARD_CASHBACK } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { cardCashbackCategory, type Database, ensureCategoryKeys, migrate } from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * Built-in names in sentence case (owner, 26 Nov 2026), and three income names shortened with "&" or "or". Migration
 * 0133 renames a row only where it still carries its key and the app's old name, on each phone's own copy; a name the
 * owner chose, and an unkeyed row, stay. Bonus and Gifts had a name before 0117 too: a row on either old name ends on
 * the newest.
 */

const RENAMES: [key: string, kind: 'expense' | 'income', old: string, now: string][] = [
  ['business', 'expense', 'Business & Invoices', 'Business & invoices'],
  ['income.investment', 'income', 'Investment Income', 'Investment income'],
  ['income.realized_gains', 'income', 'Realized Gains', 'Realized gains'],
  ['income.cashback', 'income', 'Cashback & Rewards', 'Cashback & rewards'],
  ['income.other', 'income', 'Other Income', 'Other income'],
  ['income.bonus', 'income', 'Bonus and benefits', 'Bonus & benefits'],
  ['income.gifts', 'income', 'Gifts, awards, and grants', 'Gifts, awards, or grants'],
  ['income.side_business', 'income', 'Side business and selling', 'Side business & selling'],
  [CARD_CASHBACK.key, 'expense', 'Cashback & Rewards', 'Cashback & rewards'],
];

/** Gifts and Side business were renamed again by 0144 (owner, 30 Nov 2026): what a new workspace has now. */
const NEWEST: Readonly<Record<string, string>> = { 'income.gifts': 'Gifts & grants', 'income.side_business': 'Business earnings' };

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const nameOf = async (database: Database, key: string) =>
  (await database.db.values<[string]>(sql`SELECT name FROM accounts WHERE system_key = ${key} AND subtype = 'category'`)).map(([name]) => name);

async function setup() {
  current = await setupDb();
  await cardCashbackCategory(current.database, current.ws);
  return current;
}

describe('sentence-case category names', () => {
  it('are what a new workspace is built with', async () => {
    const { database } = await setup();
    for (const [key, , , now] of RENAMES) expect(await nameOf(database, key), key).toEqual([NEWEST[key] ?? now]);
  });

  it('replace the app’s old names on an existing copy, and nothing else', async () => {
    const { database, ws } = await setup();
    for (const [key, , old] of RENAMES) await database.db.run(sql`UPDATE accounts SET name = ${old} WHERE system_key = ${key}`);
    // The owner's own names: one renamed by hand, one only a letter's case away, and an unkeyed row with an old name.
    await database.db.run(sql`UPDATE accounts SET name = 'Lain-lain' WHERE system_key = 'income.other'`);
    await database.db.run(sql`UPDATE accounts SET name = 'REALIZED GAINS' WHERE system_key = 'income.realized_gains'`);
    await database.db.run(sql`UPDATE accounts SET system_key = NULL, name = 'Investment Income' WHERE system_key = 'income.investment'`);
    await database.execScript('DELETE FROM schema_migrations WHERE version = 133;');

    await migrate(database);
    for (const [key, , , now] of RENAMES) {
      if (['income.other', 'income.realized_gains', 'income.investment'].includes(key)) continue;
      expect(await nameOf(database, key), key).toEqual([now]);
    }
    expect(await nameOf(database, 'income.other')).toEqual(['Lain-lain']);
    expect(await nameOf(database, 'income.realized_gains')).toEqual(['REALIZED GAINS']);
    expect(await database.db.values(sql`SELECT name FROM accounts WHERE subtype = 'category' AND system_key IS NULL AND name LIKE 'Investment%'`)).toEqual([['Investment Income']]);

    // Keying a row from before keys still finds it by its old name; it keeps that name, as 0117's keying did.
    expect((await ensureCategoryKeys(database, ws)).keyed).toEqual(['income.investment']);
    expect(await nameOf(database, 'income.investment')).toEqual(['Investment Income']);
  });

  it('take Bonus and Gifts from their names before 0117 to the newest in one run', async () => {
    const { database } = await setup();
    await database.db.run(sql`UPDATE accounts SET name = 'Bonus' WHERE system_key = 'income.bonus'`);
    await database.db.run(sql`UPDATE accounts SET name = 'Gifts Received' WHERE system_key = 'income.gifts'`);
    await database.execScript('DELETE FROM schema_migrations WHERE version IN (117, 133, 144);');

    await migrate(database);
    expect(await nameOf(database, 'income.bonus')).toEqual(['Bonus & benefits']);
    expect(await nameOf(database, 'income.gifts')).toEqual(['Gifts & grants']);
  });

  it('give Food and beverage its "&" (0134): new workspaces have it, an untouched old copy is renamed, an own name stays', async () => {
    const { database } = await setup();
    expect(await nameOf(database, 'food_beverage')).toEqual(['Food & beverage']);
    await database.db.run(sql`UPDATE accounts SET name = 'Food and beverage' WHERE system_key = 'food_beverage'`);
    await database.execScript('DELETE FROM schema_migrations WHERE version = 134;');
    await migrate(database);
    expect(await nameOf(database, 'food_beverage')).toEqual(['Food & beverage']);

    await database.db.run(sql`UPDATE accounts SET name = 'Makan' WHERE system_key = 'food_beverage'`);
    await database.execScript('DELETE FROM schema_migrations WHERE version = 134;');
    await migrate(database);
    expect(await nameOf(database, 'food_beverage')).toEqual(['Makan']);
  });
  it('write Courses or lessons with "or" (0139): new workspaces have it, an untouched old copy is renamed, an own name stays', async () => {
    const { database } = await setup();
    expect(await nameOf(database, 'education.courses_lessons')).toEqual(['Courses or lessons']);
    await database.db.run(sql`UPDATE accounts SET name = 'Courses/lessons' WHERE system_key = 'education.courses_lessons'`);
    await database.execScript('DELETE FROM schema_migrations WHERE version = 139;');
    await migrate(database);
    expect(await nameOf(database, 'education.courses_lessons')).toEqual(['Courses or lessons']);

    await database.db.run(sql`UPDATE accounts SET name = 'Les privat' WHERE system_key = 'education.courses_lessons'`);
    await database.execScript('DELETE FROM schema_migrations WHERE version = 139;');
    await migrate(database);
    expect(await nameOf(database, 'education.courses_lessons')).toEqual(['Les privat']);
  });
});

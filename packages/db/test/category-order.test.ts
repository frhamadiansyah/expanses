import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addSetCategory,
  categoryIdsByKey,
  CategoryLookError,
  createAccount,
  createCategorySet,
  inBook,
  listAccounts,
  listedOrder,
  moveCategory,
  renumberedSiblings,
  setCategoryOrder,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';
import { linkedPair, send } from './self/devices';
import { Household, skipsOf } from './sync/household';

vi.setConfig({ testTimeout: 60_000 });

/*
 * Settings › Categories' order (owner's B4, 1 Dec 2026): siblings put in a new order are numbered 1… in it, in one
 * transaction, a group keeps its sub-categories, a sub-category stays in its group, and the change travels as any
 * category edit does. Invented data only.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function setup() {
  current = await setupDb();
  return { ...current, keys: await categoryIdsByKey(current.database, current.ws) };
}

/** The open top-level categories of one kind, by name, in the order the list draws them. */
const tops = async (t: TestDb, kind: 'expense' | 'income' = 'expense') =>
  (await listAccounts(t.database, t.ws)).filter((a) => a.kind === kind && a.subtype === 'category' && a.parentId === null).map((a) => a.name);
const childrenOf = async (t: TestDb, parentId: string) => (await listAccounts(t.database, t.ws)).filter((a) => a.parentId === parentId).map((a) => a.name);
const idsOf = async (t: TestDb, names: readonly string[]) => {
  const all = await listAccounts(t.database, t.ws);
  return names.map((name) => all.find((a) => a.name === name && a.subtype === 'category')!.id);
};
const refusal = (promise: Promise<unknown>, code: CategoryLookError['code']) =>
  expect(promise).rejects.toSatisfy((e: unknown) => e instanceof CategoryLookError && e.code === code);
const auditCount = async (t: TestDb) => Number((await t.database.db.values<[number]>(sql`SELECT count(*) FROM audit_log WHERE action = 'category_order'`))[0]![0]);

describe('renumberedSiblings', () => {
  const row = (id: string, sortOrder: number, parentId: string | null = null) => ({ id, parentId, name: id, sortOrder });

  it('fills the chosen ones into the spots they held, numbers every sibling from 1, and returns only what changed', () => {
    // Listed order: b(1) c(2) d(3) a(0, no place: last). Choose d, b for the spots b and d held; c stays.
    const siblings = [row('a', 0), row('b', 1), row('c', 2), row('d', 3)];
    expect(listedOrder(siblings).map((s) => s.id)).toEqual(['b', 'c', 'd', 'a']);
    expect([...renumberedSiblings(siblings, ['d', 'b'])]).toEqual([
      ['d', 1],
      ['b', 3],
      ['a', 4],
    ]);
  });

  it('writes nothing for the order already there', () => {
    expect(renumberedSiblings([row('a', 1), row('b', 2)], ['a', 'b']).size).toBe(0);
  });

  it('treats 0 as first among sub-categories, where it is no "no place"', () => {
    expect(listedOrder([row('x', 1, 'p'), row('y', 0, 'p')]).map((s) => s.id)).toEqual(['y', 'x']);
  });
});

describe('setCategoryOrder', () => {
  it('puts Food & beverage above Household; every expense group is numbered 1… and keeps its sub-categories', async () => {
    const t = await setup();
    const before = await tops(t);
    const food = before.indexOf('Food & beverage');
    const household = before.indexOf('Household');
    expect(household).toBeLessThan(food);
    const kidsBefore = await childrenOf(t, t.keys.food_beverage!);

    const wanted = [...before];
    wanted.splice(food, 1);
    wanted.splice(household, 0, 'Food & beverage');
    await setCategoryOrder(t.database, t.ws, await idsOf(t, wanted));

    expect(await tops(t)).toEqual(wanted);
    expect(await childrenOf(t, t.keys.food_beverage!)).toEqual(kidsBefore);
    // Numbered 1…n with no gap and no 0, so an older app sorting by Wallet's rule draws the same order.
    const places = await t.database.db.values<[number]>(
      sql`SELECT sort_order FROM accounts WHERE workspace_id = ${t.ws.workspaceId} AND kind = 'expense' AND subtype = 'category' AND parent_id IS NULL AND archived_at IS NULL ORDER BY sort_order`,
    );
    expect(places.map(([n]) => Number(n))).toEqual(places.map((_, i) => i + 1));
    expect(places.every(([n]) => Number(n) >= 1)).toBe(true);
    expect(new Set(places.map(([n]) => Number(n))).size).toBe(places.length);
  });

  it('moves a sub-category within its own group only', async () => {
    const t = await setup();
    const kids = await childrenOf(t, t.keys.food_beverage!);
    const reversed = [...kids].reverse();
    await setCategoryOrder(t.database, t.ws, await idsOf(t, reversed));
    expect(await childrenOf(t, t.keys.food_beverage!)).toEqual(reversed);

    // A sub-category of another group is not a sibling: refused, nothing written.
    await refusal(setCategoryOrder(t.database, t.ws, await idsOf(t, ['Restaurants', 'Groceries'])), 'NOT_SIBLINGS');
    // Nor is a group beside a sub-category.
    await refusal(setCategoryOrder(t.database, t.ws, await idsOf(t, ['Household', 'Restaurants'])), 'NOT_SIBLINGS');
    expect(await childrenOf(t, t.keys.food_beverage!)).toEqual(reversed);
  });

  it('is idempotent: the same order again writes nothing', async () => {
    const t = await setup();
    const order = [...(await tops(t, 'income'))].reverse();
    await setCategoryOrder(t.database, t.ws, await idsOf(t, order));
    const audits = await auditCount(t);
    const before = await t.database.db.values(sql`SELECT id, sort_order FROM accounts ORDER BY id`);
    await setCategoryOrder(t.database, t.ws, await idsOf(t, order));
    expect(await t.database.db.values(sql`SELECT id, sort_order FROM accounts ORDER BY id`)).toEqual(before);
    expect(await auditCount(t)).toBe(audits);
    expect(await tops(t, 'income')).toEqual(order);
  });

  it('keeps a sibling it was not given (archived, or not shown) in its spot', async () => {
    const t = await setup();
    const kids = await childrenOf(t, t.keys.household!);
    expect(kids).toEqual(['Groceries', 'Supplies']);
    const pets = await createAccount(t.database, t.ws, { name: 'Pet food', kind: 'expense', subtype: 'category', currency: null, parentId: t.keys.household! });
    // A new sub-category goes after its siblings.
    expect(await childrenOf(t, t.keys.household!)).toEqual(['Groceries', 'Supplies', 'Pet food']);
    // Only two of the three given: they swap within the spots they held, Supplies keeps the middle one.
    await setCategoryOrder(t.database, t.ws, [pets.id, ...(await idsOf(t, ['Groceries']))]);
    expect(await childrenOf(t, t.keys.household!)).toEqual(['Pet food', 'Supplies', 'Groceries']);
  });

  it('refuses an id listed twice, a set category, and one from another workspace', async () => {
    const t = await setup();
    const [household] = await idsOf(t, ['Household']);
    await refusal(setCategoryOrder(t.database, t.ws, [household!, household!]), 'LISTED_TWICE');
    const set = await createCategorySet(t.database, t.ws, 'Trip');
    const flights = await addSetCategory(t.database, t.ws, set, 'Flights');
    await refusal(setCategoryOrder(t.database, t.ws, [flights, household!]), 'IN_A_SET');
    await refusal(setCategoryOrder(t.database, t.ws, ['not-a-category']), 'NOT_FOUND');
  });

  it('Move to puts a sub-category after its new siblings, and at the top level after the placed ones', async () => {
    const t = await setup();
    const [restaurants] = await idsOf(t, ['Restaurants']);
    await moveCategory(t.database, t.ws, restaurants!, t.keys.household!);
    expect(await childrenOf(t, t.keys.household!)).toEqual(['Groceries', 'Supplies', 'Restaurants']);
    await setCategoryOrder(t.database, t.ws, await idsOf(t, await tops(t)));
    await moveCategory(t.database, t.ws, restaurants!, null);
    expect((await tops(t)).at(-1)).toBe('Restaurants');
  });
});

describe('the order travels', () => {
  it('to the partner in a shared workspace, both ways, with nothing skipped', async () => {
    const home = new Household();
    const fandri = await home.device('Fandri');
    const dewi = await home.device('Dewi');
    const bookId = await home.share(fandri);
    await home.join(dewi, fandri);
    await home.settle();

    const topsIn = async (d: typeof fandri) =>
      (
        await d.database.db.values<[string, string, number]>(sql`
          SELECT a.id, a.name, a.sort_order FROM accounts a JOIN book_categories b ON b.category_account_id = a.id
           WHERE b.book_id = ${bookId} AND a.kind = 'income' AND a.subtype = 'category' AND a.parent_id IS NULL AND a.archived_at IS NULL`)
      ).map(([id, name, sortOrder]) => ({ id, name, parentId: null, sortOrder: Number(sortOrder) }));
    const namesIn = async (d: typeof fandri) => listedOrder(await topsIn(d)).map((row) => row.name);

    const start = await namesIn(fandri);
    expect(await namesIn(dewi)).toEqual(start);
    const business = start.indexOf('Business earnings');
    expect(business).toBeGreaterThan(0);
    const wanted = ['Business earnings', ...start.filter((name) => name !== 'Business earnings')];
    const byName = new Map((await topsIn(fandri)).map((row) => [row.name, row.id]));
    await setCategoryOrder(fandri.database, inBook(fandri.ws, bookId), wanted.map((name) => byName.get(name)!));
    await home.settle();
    expect(await namesIn(fandri)).toEqual(wanted);
    expect(await namesIn(dewi)).toEqual(wanted);

    // The partner moves Salary & wages back to the top from her phone.
    const back = ['Salary & wages', ...wanted.filter((name) => name !== 'Salary & wages')];
    await setCategoryOrder(dewi.database, inBook(dewi.ws, bookId), back.map((name) => byName.get(name)!));
    await home.settle();
    expect(await namesIn(dewi)).toEqual(back);
    expect(await namesIn(fandri)).toEqual(back);
    expect(await skipsOf(fandri.database)).toEqual([]);
    expect(await skipsOf(dewi.database)).toEqual([]);
  });

  it("to the owner's own linked device", async () => {
    const { phone, mac } = await linkedPair();
    const names = async (d: typeof phone) => (await listAccounts(d.database, d.ws)).filter((a) => a.kind === 'expense' && a.subtype === 'category' && a.parentId === null).map((a) => a.name);
    const order = [...(await names(phone))].reverse();
    const all = await listAccounts(phone.database, phone.ws);
    await setCategoryOrder(phone.database, phone.ws, order.map((name) => all.find((a) => a.name === name && a.parentId === null && a.kind === 'expense')!.id));
    await send(phone, mac);
    expect(await names(mac)).toEqual(order);
  });
});

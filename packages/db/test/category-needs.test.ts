import { afterEach, describe, expect, it } from 'vitest';
import {
  categoryIdsByKey,
  clearCategoryNeed,
  createAccount,
  createBook,
  createDatabase,
  createWorkspace,
  inBook,
  listAccounts,
  listBooks,
  listCategoryNeeds,
  migrate,
  MIGRATIONS,
  renameAccount,
  resolvedCategoryNeeds,
  saveCategoryNeed,
} from '../src/index';
import { createNodeExecutor, type NodeExecutor } from '../src/node';
import { setupDb } from './helpers';

let executor: NodeExecutor | undefined;
afterEach(() => {
  executor?.close();
  executor = undefined;
});

describe('marking a category', () => {
  it('passes a parent’s mark to every child that has none of its own', async () => {
    const { database, ws } = await setupDb();
    const keys = await categoryIdsByKey(database, ws);
    await saveCategoryNeed(database, ws, keys['food_beverage']!, 'lifestyle');

    const resolved = await resolvedCategoryNeeds(database.db, ws);
    expect(resolved[keys['food_beverage.restaurants']!]).toBe('lifestyle');
    expect(resolved[keys['household.groceries']!]).toBe('essential');
    expect(await listCategoryNeeds(database, ws)).toEqual({ [keys['food_beverage']!]: 'lifestyle' });
  });

  it('lets a child keep its own mark, and clearing it hands it back to the parent', async () => {
    const { database, ws } = await setupDb();
    const keys = await categoryIdsByKey(database, ws);
    await saveCategoryNeed(database, ws, keys['food_beverage']!, 'lifestyle');
    await saveCategoryNeed(database, ws, keys['food_beverage.school_catering']!, 'essential');
    expect((await resolvedCategoryNeeds(database.db, ws))[keys['food_beverage.school_catering']!]).toBe('essential');

    await clearCategoryNeed(database, ws, keys['food_beverage.school_catering']!);
    expect((await resolvedCategoryNeeds(database.db, ws))[keys['food_beverage.school_catering']!]).toBe('lifestyle');
  });

  it('reads the built-in marks by key with nothing stored, and the owner’s mark wins over them', async () => {
    const { database, ws } = await setupDb();
    const keys = await categoryIdsByKey(database, ws);
    const resolved = await resolvedCategoryNeeds(database.db, ws);
    expect(resolved[keys['shopping.clothing']!]).toBe('lifestyle');
    expect(resolved[keys['food_beverage.cafe_dessert']!]).toBe('lifestyle');
    expect(resolved[keys['food_beverage.home_catering']!]).toBe('essential');
    // Insurance starts as Essential (owner, 28 Nov 2026).
    expect(resolved[keys['protection.health_insurance']!]).toBe('essential');
    expect(resolved[keys['donation']!]).toBe('debts_savings');
    expect(resolved[keys['miscellaneous.interest']!]).toBe('debts_savings');
    expect(resolved[keys['miscellaneous.fees_charges']!]).toBe('essential');
    // Nothing is written for a default.
    expect(await listCategoryNeeds(database, ws)).toEqual({});

    await saveCategoryNeed(database, ws, keys['shopping']!, 'essential');
    await saveCategoryNeed(database, ws, keys['miscellaneous.fees_charges']!, 'debts_savings');
    const after = await resolvedCategoryNeeds(database.db, ws);
    expect(after[keys['shopping.clothing']!]).toBe('essential');
    expect(after[keys['miscellaneous.fees_charges']!]).toBe('debts_savings');
    // An own category under a built-in Lifestyle one follows its key's default.
    const own = await createAccount(database, ws, { name: 'Sneakers', kind: 'expense', subtype: 'category', currency: null, parentId: keys['entertainment']! });
    expect((await resolvedCategoryNeeds(database.db, ws))[own.id]).toBe('lifestyle');
    // Renamed, a built-in category keeps its key and so its default.
    await renameAccount(database, ws, keys['donation']!, 'Zakat & sedekah');
    expect((await resolvedCategoryNeeds(database.db, ws))[keys['donation']!]).toBe('debts_savings');
  });

  it('refuses what is not a spending category', async () => {
    const { database, ws } = await setupDb();
    const keys = await categoryIdsByKey(database, ws);
    const bank = await createAccount(database, ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' });
    await expect(saveCategoryNeed(database, ws, keys['income.salary']!, 'essential')).rejects.toMatchObject({ code: 'NOT_A_CATEGORY' });
    await expect(saveCategoryNeed(database, ws, bank.id, 'essential')).rejects.toMatchObject({ code: 'NOT_A_CATEGORY' });
    await expect(saveCategoryNeed(database, ws, 'nope', 'essential')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(saveCategoryNeed(database, ws, keys['food_beverage']!, 'luxury' as never)).rejects.toMatchObject({ code: 'BAD_NEED' });
  });

  it('refuses a category of another workspace’s book', async () => {
    const { database, ws } = await setupDb();
    const personal = (await listBooks(database, ws)).find((book) => book.kind === 'personal')!;
    const businessId = await createBook(database, ws, { name: 'Business', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    const businessRestaurants = (await categoryIdsByKey(database, inBook(ws, businessId)))['food_beverage.restaurants']!;

    await expect(saveCategoryNeed(database, inBook(ws, personal.id), businessRestaurants, 'lifestyle')).rejects.toMatchObject({ code: 'OTHER_BOOK' });
  });

  it('clearCategoryNeed refuses what is not a spending category, or belongs to another workspace’s book', async () => {
    const { database, ws } = await setupDb();
    const keys = await categoryIdsByKey(database, ws);
    const bank = await createAccount(database, ws, { name: 'BCA', kind: 'asset', subtype: 'bank', currency: 'IDR' });
    await expect(clearCategoryNeed(database, ws, keys['income.salary']!)).rejects.toMatchObject({ code: 'NOT_A_CATEGORY' });
    await expect(clearCategoryNeed(database, ws, bank.id)).rejects.toMatchObject({ code: 'NOT_A_CATEGORY' });

    const personal = (await listBooks(database, ws)).find((book) => book.kind === 'personal')!;
    const businessId = await createBook(database, ws, { name: 'Business', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    const businessRestaurants = (await categoryIdsByKey(database, inBook(ws, businessId)))['food_beverage.restaurants']!;
    await expect(clearCategoryNeed(database, inBook(ws, personal.id), businessRestaurants)).rejects.toMatchObject({ code: 'OTHER_BOOK' });
  });

  it('keeps another workspace’s marks out of listCategoryNeeds', async () => {
    const { database, ws } = await setupDb();
    const keys = await categoryIdsByKey(database, ws);
    await saveCategoryNeed(database, ws, keys['food_beverage']!, 'lifestyle');

    const other = await createWorkspace(database, { name: 'Other household', type: 'personal', baseCurrency: 'IDR' });
    expect(await listCategoryNeeds(database, ws)).toEqual({ [keys['food_beverage']!]: 'lifestyle' });
    expect(await listCategoryNeeds(database, other)).toEqual({});
  });

  it('travels with a copied tree, onto the copy’s own ids', async () => {
    const { database, ws } = await setupDb();
    const personal = (await listBooks(database, ws)).find((book) => book.kind === 'personal')!;
    const personalKeys = await categoryIdsByKey(database, inBook(ws, personal.id));
    await saveCategoryNeed(database, inBook(ws, personal.id), personalKeys['food_beverage']!, 'lifestyle');

    const businessId = await createBook(database, ws, { name: 'Business', kind: 'business', baseCurrency: 'IDR', copyCategoriesFrom: personal.id });
    const businessKeys = await categoryIdsByKey(database, inBook(ws, businessId));
    expect(businessKeys['food_beverage']).not.toBe(personalKeys['food_beverage']);
    expect((await listCategoryNeeds(database, ws))[businessKeys['food_beverage']!]).toBe('lifestyle');
  });

  it('marks nothing on a database stopped before 0053, and refuses to write', async () => {
    executor = createNodeExecutor();
    const database = createDatabase(executor);
    await migrate(database, MIGRATIONS.filter((m) => m.version <= 49));
    const ws = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
    const groceries = (await listAccounts(database, ws)).find((a) => a.systemKey === 'household.groceries')!.id;

    expect(await listCategoryNeeds(database, ws)).toEqual({});
    expect((await resolvedCategoryNeeds(database.db, ws))[groceries]).toBe('essential');
    await expect(saveCategoryNeed(database, ws, groceries, 'lifestyle')).rejects.toMatchObject({ code: 'NO_TABLES' });
  });
});

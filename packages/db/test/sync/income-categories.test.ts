import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { ensureCategoryKeys, migrate, renameAccount } from '../../src/index';
import { defaultCategoryIdOf } from '../../src/repos/categories';
import { Household, skipsOf, type Device } from './household';

/*
 * The income renames (migration 0117) and Side business and selling in a shared book, each phone upgrading on its own
 * day. Each phone renames its own copy, so nothing is sent and the book agrees once both have upgraded; a phone still
 * on the older build keeps the old names meanwhile, and gets Side business from the owner's phone by sync. A rename made
 * by hand travels as ever, and the migration never overwrites it.
 *
 * Freelance & consulting and Affiliate commission (25 Nov 2026) come the same way as Side business: made once in the
 * book by the owner's phone, before Side business, and handed to the joined phone by sync.
 */

const SIDE = 'income.side_business';
const FREELANCE = 'income.freelance';
const AFFILIATE = 'income.affiliate';

/** Takes the given defaults out of every book on one phone, as a build from before them never made them. Not captured. */
async function without(d: Device, keys: readonly string[]): Promise<void> {
  const list = keys.map((key) => `'${key}'`).join(', ');
  await d.database.execScript(`
    DELETE FROM book_categories WHERE category_account_id IN (SELECT id FROM accounts WHERE system_key IN (${list}));
    DELETE FROM accounts WHERE system_key IN (${list});`);
}

/** One phone as an older build left it: old names, none of the added three, 0117 not run. Not captured. */
async function asBeforeTheUpgrade(d: Device): Promise<void> {
  await d.database.execScript(`
    UPDATE accounts SET name = 'Salary' WHERE system_key = 'income.salary';
    UPDATE accounts SET name = 'Bonus' WHERE system_key = 'income.bonus';
    UPDATE accounts SET name = 'Gifts Received' WHERE system_key = 'income.gifts';
    DELETE FROM schema_migrations WHERE version = 117;`);
  await without(d, [SIDE, FREELANCE, AFFILIATE]);
}

/** The app's open on the new build: its migrations, then the built-in categories. */
async function upgrade(d: Device): Promise<void> {
  await migrate(d.database);
  await ensureCategoryKeys(d.database, d.ws);
}

/** The book's top-level income categories as one phone lists them: key, id and name. */
const incomeIn = async (d: Device, bookId: string) =>
  d.database.db.values<[string | null, string, string]>(sql`
    SELECT a.system_key, a.id, a.name FROM accounts a JOIN book_categories b ON b.category_account_id = a.id
     WHERE b.book_id = ${bookId} AND a.kind = 'income' AND a.subtype = 'category' AND a.parent_id IS NULL AND a.archived_at IS NULL
     ORDER BY a.sort_order, a.id`);

const names = async (d: Device, bookId: string) => (await incomeIn(d, bookId)).map(([, , name]) => name);
const outbox = async (d: Device) => (await d.database.db.values<[number]>(sql`SELECT count(*) FROM sync_outbox`))[0]![0];

const OLD = ['Salary', 'Bonus', 'Investment Income', 'Realized Gains', 'Cashback & Rewards', 'Gifts Received', 'Other Income'];
const NEW = [
  'Salary, wage, or pay', 'Bonus and benefits', 'Investment Income', 'Realized Gains', 'Cashback & Rewards', 'Gifts, awards, and grants',
  'Freelance & consulting', 'Affiliate commission', 'Side business and selling', 'Other Income',
];
/** The list as the build with Side business left it. */
const WITH_SIDE = NEW.filter((name) => name !== 'Freelance & consulting' && name !== 'Affiliate commission');

async function sharedBeforeTheUpgrade() {
  const home = new Household();
  const fandri = await home.device('Fandri');
  const dewi = await home.device('Dewi');
  await asBeforeTheUpgrade(fandri);
  await asBeforeTheUpgrade(dewi);
  const bookId = await home.share(fandri);
  await home.join(dewi, fandri);
  await home.settle();
  expect(await names(dewi, bookId)).toEqual(OLD);
  return { home, fandri, dewi, bookId };
}

describe('income categories in a shared book', () => {
  it('owner first: the older phone keeps the old names, gets Side business by sync, and agrees once it upgrades', async () => {
    const { home, fandri, dewi, bookId } = await sharedBeforeTheUpgrade();

    const sentBefore = await outbox(fandri);
    await migrate(fandri.database);
    // The renames are each phone's own: nothing goes out for them.
    expect(await outbox(fandri)).toBe(sentBefore);
    await ensureCategoryKeys(fandri.database, fandri.ws);
    await home.settle();

    expect(await names(fandri, bookId)).toEqual(NEW);
    // Dewi's phone, still on the older build: the old three names, and the new category from the owner's phone.
    expect(await names(dewi, bookId)).toEqual([
      'Salary', 'Bonus', 'Investment Income', 'Realized Gains', 'Cashback & Rewards', 'Gifts Received',
      'Freelance & consulting', 'Affiliate commission', 'Side business and selling', 'Other Income',
    ]);

    await upgrade(dewi);
    await home.settle();
    expect(await incomeIn(dewi, bookId)).toEqual(await incomeIn(fandri, bookId));
    expect(await names(dewi, bookId)).toEqual(NEW);
    const side = (await incomeIn(dewi, bookId)).filter(([key]) => key === SIDE);
    expect(side.map(([, id]) => id)).toEqual([await defaultCategoryIdOf(bookId, SIDE)]);
    expect(await skipsOf(dewi.database)).toEqual([]);
    expect(await skipsOf(fandri.database)).toEqual([]);
  });

  it('joined phone first: it renames its own copy, makes no Side business of its own in the book, and the two agree', async () => {
    const { home, fandri, dewi, bookId } = await sharedBeforeTheUpgrade();

    await upgrade(dewi);
    await home.settle();
    expect((await incomeIn(dewi, bookId)).filter(([key]) => key === SIDE)).toEqual([]);
    expect(await names(fandri, bookId)).toEqual(OLD);

    await upgrade(fandri);
    await home.settle();
    await upgrade(dewi);
    await home.settle();
    expect(await names(fandri, bookId)).toEqual(NEW);
    expect(await incomeIn(dewi, bookId)).toEqual(await incomeIn(fandri, bookId));
    expect(await skipsOf(dewi.database)).toEqual([]);
  });

  it('keeps a rename made by hand on the older phone’s side, through the other phone’s upgrade', async () => {
    const { home, fandri, dewi, bookId } = await sharedBeforeTheUpgrade();
    const [, bonusId] = (await incomeIn(fandri, bookId)).find(([key]) => key === 'income.bonus')!;

    // The owner, still on the older build, renames Bonus; Dewi's phone upgrades before that arrives.
    await renameAccount(fandri.database, fandri.ws, bonusId, 'Tunjangan kantor');
    await upgrade(dewi);
    await home.settle();
    expect((await incomeIn(dewi, bookId)).find(([key]) => key === 'income.bonus')?.[2]).toBe('Tunjangan kantor');

    await upgrade(fandri);
    await home.settle();
    for (const d of [fandri, dewi]) {
      expect((await incomeIn(d, bookId)).find(([key]) => key === 'income.bonus')?.[2]).toBe('Tunjangan kantor');
      expect((await incomeIn(d, bookId)).find(([key]) => key === 'income.salary')?.[2]).toBe('Salary, wage, or pay');
    }
  });

  it('a phone that joins after the owner upgraded is given the new names too, with nothing sent for them', async () => {
    const home = new Household();
    const fandri = await home.device('Fandri');
    const dewi = await home.device('Dewi');
    await asBeforeTheUpgrade(fandri);
    const bookId = await home.share(fandri);
    await home.settle();
    await upgrade(fandri);
    await home.settle();

    // Dewi's phone, on the new build, joins now: the book's log still holds the names from before the upgrade.
    await home.join(dewi, fandri);
    await home.settle();
    const sentBefore = await outbox(dewi);
    await ensureCategoryKeys(dewi.database, dewi.ws);
    expect(await outbox(dewi)).toBe(sentBefore);
    await home.settle();
    expect(await names(dewi, bookId)).toEqual(NEW);
    expect(await incomeIn(dewi, bookId)).toEqual(await incomeIn(fandri, bookId));
    expect(await skipsOf(dewi.database)).toEqual([]);
  });

  it('keeps an old name typed again by hand, on a phone that joins later', async () => {
    const home = new Household();
    const fandri = await home.device('Fandri');
    const dewi = await home.device('Dewi');
    await asBeforeTheUpgrade(fandri);
    const bookId = await home.share(fandri);
    await home.settle();
    await upgrade(fandri);
    const [, salaryId] = (await incomeIn(fandri, bookId)).find(([key]) => key === 'income.salary')!;
    await renameAccount(fandri.database, fandri.ws, salaryId, 'Salary');
    await home.settle();

    await home.join(dewi, fandri);
    await home.settle();
    await ensureCategoryKeys(dewi.database, dewi.ws);
    await ensureCategoryKeys(fandri.database, fandri.ws);
    await home.settle();
    for (const d of [fandri, dewi]) expect((await incomeIn(d, bookId)).find(([key]) => key === 'income.salary')?.[2]).toBe('Salary');
  });
});

describe('Freelance & consulting and Affiliate commission in a shared book', () => {
  /** Both phones on the build with Side business, the book shared and settled. */
  async function sharedWithSideBusiness() {
    const home = new Household();
    const fandri = await home.device('Fandri');
    const dewi = await home.device('Dewi');
    await without(fandri, [FREELANCE, AFFILIATE]);
    await without(dewi, [FREELANCE, AFFILIATE]);
    const bookId = await home.share(fandri);
    await home.join(dewi, fandri);
    await home.settle();
    expect(await names(dewi, bookId)).toEqual(WITH_SIDE);
    return { home, fandri, dewi, bookId };
  }

  /** Every top-level income row of the book with its sort value, archived ones too: what both phones must hold alike. */
  const sorted = async (d: Device, bookId: string) =>
    d.database.db.values<[string, number]>(sql`
      SELECT a.id, a.sort_order FROM accounts a JOIN book_categories b ON b.category_account_id = a.id
       WHERE b.book_id = ${bookId} AND a.kind = 'income' AND a.subtype = 'category' AND a.parent_id IS NULL ORDER BY a.id`);
  const added = async (d: Device, bookId: string) => (await incomeIn(d, bookId)).filter(([key]) => key === FREELANCE || key === AFFILIATE);

  it('owner first: the joined phone gets both by sync, in order, and the two agree', async () => {
    const { home, fandri, dewi, bookId } = await sharedWithSideBusiness();

    await upgrade(fandri);
    await home.settle();
    expect(await names(fandri, bookId)).toEqual(NEW);
    // Side business and Other Income moved down on the owner's phone, and the joined phone took the same values.
    expect(await names(dewi, bookId)).toEqual(NEW);
    expect(await sorted(dewi, bookId)).toEqual(await sorted(fandri, bookId));

    await upgrade(dewi);
    await home.settle();
    expect(await incomeIn(dewi, bookId)).toEqual(await incomeIn(fandri, bookId));
    expect((await added(dewi, bookId)).map(([key, id]) => [key, id])).toEqual([
      [FREELANCE, await defaultCategoryIdOf(bookId, FREELANCE)],
      [AFFILIATE, await defaultCategoryIdOf(bookId, AFFILIATE)],
    ]);
    expect(await skipsOf(dewi.database)).toEqual([]);
    expect(await skipsOf(fandri.database)).toEqual([]);
  });

  it('joined phone first: it makes neither in the book, and gets both once the owner’s phone upgrades', async () => {
    const { home, fandri, dewi, bookId } = await sharedWithSideBusiness();

    await upgrade(dewi);
    await home.settle();
    expect(await added(dewi, bookId)).toEqual([]);
    expect(await names(fandri, bookId)).toEqual(WITH_SIDE);

    await upgrade(fandri);
    await home.settle();
    await upgrade(dewi);
    await home.settle();
    expect(await names(fandri, bookId)).toEqual(NEW);
    expect(await incomeIn(dewi, bookId)).toEqual(await incomeIn(fandri, bookId));
    expect(await sorted(dewi, bookId)).toEqual(await sorted(fandri, bookId));
    expect(await skipsOf(dewi.database)).toEqual([]);
  });
});

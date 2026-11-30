import { CARD_CASHBACK, CARD_CASHBACK_FORMER_NAMES, DEFAULT_CATEGORIES, FORMER_DEFAULT_NAMES, RETIRED_DEFAULT_CATEGORIES, UNCATEGORISED, uuidv7 } from '@expanses/core';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts } from '../schema';
import { bookCategories, books } from '../schema-books';
import { NOT_IN_A_SET } from '../schema-category-sets';
import { hasBooks, isJoinedBookTx, personalBookIdTx } from './books';
import { withCapture, withCaptureSuspended } from '../sync/capture';
import { createAccountTx } from './accounts';
import { categoryUsesTx, removeUnusedCategoryTx } from './category-delete';
import { uncategorisedIdOf } from './uncategorised';
import { namespaceOf, uuidv5 } from '../sync/uuidv5';
import { ensureBusinessGroups } from './business-groups';

type AccountRow = typeof accounts.$inferSelect;

/** Defaults added with the card catalogue. Any other default missing from a workspace was renamed or deleted by the user. */
/** Defaults added with the card catalogue. Any other default missing from a workspace was renamed or deleted by the user. */
const ADDED_WITH_CATALOGUE = new Set(['personal_care.sports_fitness', 'utilities.gas_energy', 'property.real_estate', 'gift_giving', 'donation.charity', 'donation.obligation', 'government_taxes', 'business']);

/** Defaults added with the asset and trade work: investment gains and the tax they are taxed under. */
const ADDED_WITH_ASSETS = new Set(['income.realized_gains', 'government_taxes.estimated_tax']);
/**
 * Gives default categories their stable keys in workspaces created before keys existed, and creates the defaults added
 * with the catalogue. Idempotent; runs on app open. A default is keyed only when its seed name sits under its keyed
 * parent, so renamed categories stay unkeyed and are never recreated. Archived rows count as existing. Children added to
 * a default parent later (`ADDED_CHILDREN`) go into every book that holds the parent, not only Personal.
 */
export async function ensureCategoryKeys(database: Database, ws: WorkspaceContext): Promise<{ keyed: string[]; created: string[] }> {
  const result = await ensurePersonalKeys(database, ws);
  // After that has committed, each book in a transaction of its own: one that fails is skipped until the next open,
  // and neither the keys above nor the other books are lost with it. Run whatever Personal turned out to be — a joined
  // book standing in for Personal must not keep this device's own books from theirs.
  const added = await ensureAddedChildren(database, ws);
  // A Business workspace still on the old flat starter list gets the grouped one (its own transaction per book).
  await ensureBusinessGroups(database, ws);
  try {
    await database.transaction((tx) => withCaptureSuspended(tx, () => renameSyncedFormerDefaultsTx(tx, ws.workspaceId)));
  } catch (error) {
    console.warn('The built-in category names could not be updated; trying again at the next open', error);
  }
  return { keyed: [...result.keyed, ...added.keyed], created: [...result.created, ...added.created] };
}

/**
 * Migrations 0117's, 0132's and 0133's renames, for a row that reached this phone by sync after the migration ran: a phone that joins a
 * book (or is handed it again) gets the rows as the book's log holds them, and a log written before the owner's phone
 * upgraded still says "Salary". Each phone renames its own copy as the migration does — nothing sent, no clock moved —
 * and only where the name was never written after the row was made: its clock is no later than the row's `kind`,
 * which never changes. A name anyone typed, "Salary" again included, has a later clock and stays. Only actively shared
 * books: one whose share is down compares its kept values when it comes back, and the migration saw the rest.
 */
async function renameSyncedFormerDefaultsTx(tx: Db, workspaceId: string): Promise<void> {
  if ((await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shared_books'`)).length === 0) return;
  const renamed: [key: string, name: string, kind: 'expense' | 'income', former: readonly string[]][] = [
    ...Object.entries(FORMER_DEFAULT_NAMES).map(([key, former]) => [key, DEFAULT_BY_KEY.get(key)!.name, DEFAULT_BY_KEY.get(key)!.kind, former] as [string, string, 'expense' | 'income', readonly string[]]),
    // Card cashback is made on first need, not a default, but was renamed with them (0133).
    [CARD_CASHBACK.key, CARD_CASHBACK.name, CARD_CASHBACK.kind, CARD_CASHBACK_FORMER_NAMES],
  ];
  for (const [key, name, kind, former] of renamed) {
    await tx.run(sql`
      UPDATE accounts SET name = ${name}
       WHERE workspace_id = ${workspaceId} AND subtype = 'category' AND kind = ${kind} AND system_key = ${key}
         AND name IN (${sql.join(former.map((old) => sql`${old}`), sql`, `)})
         AND EXISTS (
           SELECT 1 FROM sync_field_clocks n
             JOIN sync_field_clocks k ON k.book_id = n.book_id AND k.entity = n.entity AND k.id = n.id AND k.field = 'kind'
             JOIN shared_books s ON s.book_id = n.book_id AND s.state = 'active'
            WHERE n.entity = 'category' AND n.id = accounts.id AND n.field = 'name' AND n.hlc <= k.hlc)`);
  }
}

async function ensurePersonalKeys(database: Database, ws: WorkspaceContext): Promise<{ keyed: string[]; created: string[] }> {
  return database.transaction((tx) => withCapture(tx, { entity: 'category' }, async () => {
    const all: AccountRow[] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, ws.workspaceId), eq(accounts.subtype, 'category'), NOT_IN_A_SET));
    // The default tree is Personal's. Once another workspace holds copies of the same keys, a workspace-wide
    // lookup would answer with whichever copy came last — keying, parenting and counting siblings against
    // another workspace's rows, and hanging a category Personal is missing under Business's parent.
    const personalBookId = (await hasBooks(tx)) ? await personalBookIdTx(tx, ws.workspaceId) : null;
    // Household sync's rule-4 Uncategorised was made with no key before "Choose later" gave it one: key it, so pickers,
    // budgets and the rows' "?" know it, in every book of the workspace — joined ones included.
    const keyedUncategorised = await keyUncategorisedRowsTx(tx, ws.workspaceId);
    // A book joined from someone else's share gets its defaults by sync, under the owner's ids (household sharing).
    if (personalBookId && (await isJoinedBookTx(tx, personalBookId))) return { keyed: keyedUncategorised, created: [] };
    const personalCategories = personalBookId
      ? new Set(
          (
            await tx
              .select({ id: bookCategories.categoryAccountId })
              .from(bookCategories)
              .where(and(eq(bookCategories.workspaceId, ws.workspaceId), eq(bookCategories.bookId, personalBookId)))
          ).map((row) => row.id),
        )
      : null;
    const rows = personalCategories ? all.filter((row) => personalCategories.has(row.id)) : all;
    const byKey = new Map(rows.flatMap((row) => (row.systemKey ? [[row.systemKey, row] as const] : [])));
    const keyed: string[] = [...keyedUncategorised];
    const created: string[] = [];
    const now = new Date().toISOString();

    const ensure = async (key: string, name: string, kind: 'expense' | 'income', parentId: string | null, canCreate: boolean) => {
      const existing = byKey.get(key);
      if (existing) return existing;
      // A seed name from before a default was renamed counts as that default's, so an old row is still keyed.
      const names = [name, ...(FORMER_DEFAULT_NAMES[key] ?? [])];
      const seeded = rows.find((row) => row.systemKey === null && names.includes(row.name) && row.parentId === parentId && row.kind === kind);
      if (seeded) {
        await tx.update(accounts).set({ systemKey: key }).where(eq(accounts.id, seeded.id));
        seeded.systemKey = key;
        byKey.set(key, seeded);
        keyed.push(key);
        return seeded;
      }
      if (!canCreate || !(ADDED_WITH_CATALOGUE.has(key) || ADDED_WITH_ASSETS.has(key))) return null;
      const siblings = rows.filter((row) => row.parentId === parentId);
      const row: AccountRow = {
        id: uuidv7(),
        workspaceId: ws.workspaceId,
        parentId,
        kind,
        subtype: 'category',
        name,
        icon: null,
        currency: null,
        valuationMode: 'derived',
        systemKey: key,
        sortOrder: Math.max(-1, ...siblings.map((sibling) => sibling.sortOrder)) + 1,
        archivedAt: null,
        createdAt: now,
      };
      await tx.insert(accounts).values(row);
      // A default recreated on open joins the Personal book, where the rest of the default tree lives.
      if (personalBookId) {
        await tx.insert(bookCategories).values({ categoryAccountId: row.id, workspaceId: ws.workspaceId, bookId: personalBookId });
        personalCategories?.add(row.id);
      }
      rows.push(row);
      byKey.set(key, row);
      created.push(key);
      return row;
    };

    for (const category of DEFAULT_CATEGORIES) {
      const parent = await ensure(category.key, category.name, category.kind, null, true);
      if (!parent) continue;
      for (const child of category.children ?? []) {
        await ensure(child.key, child.name, category.kind, parent.id, parent.archivedAt === null);
      }
    }
    return { keyed, created };
  }));
}

/**
 * Children a default parent gained after workspaces already held it, in the order they are added. Every book whose
 * own keyed parent is open gets them — not only Personal — because they belong wherever their siblings are.
 *
 * Top-ups was made on first need (a card's top-up of a wallet, `ensureCategoryByKeyTx`) before it became an ordinary
 * child of Miscellaneous: a book that already holds it under that key, made that way, keeps its own and gets no second.
 */
const ADDED_CHILDREN: readonly string[] = [
  'travel.transport', 'travel.souvenirs', 'travel.meals', 'travel.others', 'miscellaneous.top_ups', 'miscellaneous.platform_fee', 'education.early_childhood', 'education.development_fees',
  // Car wash, detailing and accessories (owner, 26 Nov 2026), right after Maintenance & repair.
  'transportation.auto_care',
];

/**
 * Top-level defaults added after workspaces already held the list, each with the default that stands in for a parent:
 * a book gets the new one only where that default is open at the top level, so a book started empty or as a business
 * (whose untouched personal income was archived) is left as it was. Added as `ADDED_CHILDREN` are, in the same pass.
 */
const ADDED_TOP_LEVEL: Readonly<Record<string, string>> = {
  'income.side_business': 'income.salary',
  // Freelance & consulting and Affiliate commission (owner, 25 Nov 2026), each a year total of its own on the tax
  // report. After Side business in this table, so a book that has none yet gets it first and they go in before it.
  'income.freelance': 'income.salary',
  'income.affiliate': 'income.salary',
  // Profit payout and Personal sales (owner, 30 Nov 2026), right after Business earnings: last here, so a book that has
  // none of these yet gets Business earnings first.
  'income.profit_payout': 'income.salary',
  'income.personal_sales': 'income.salary',
};

/**
 * A child that belongs before a sibling an earlier build already added, where appending it would put it after. It takes
 * that sibling's place and the sibling moves to the end; both values follow from the book's own rows, so phones agree.
 */
const PLACED_BEFORE: Readonly<Record<string, string>> = { 'travel.meals': 'travel.others', 'income.side_business': 'income.other' };

/**
 * A default that goes in just before a sibling that is not the last one: the first of the listed siblings the book holds.
 * It takes that sibling's place, and that sibling and every one after it move down one, keeping their order, so two
 * added in one pass before the same sibling keep their own order and Other income stays last. Every value follows from
 * the book's own rows, so phones agree. (`PLACED_BEFORE`, from before, sends its one sibling to the end instead.)
 */
const INSERTED_BEFORE: Readonly<Record<string, readonly string[]>> = {
  'income.freelance': ['income.side_business', 'income.other'],
  'income.affiliate': ['income.side_business', 'income.other'],
  // Where Business earnings is not a main category (`INSERTED_AFTER` finds nothing), just before Other income.
  'income.profit_payout': ['income.other'],
  'income.personal_sales': ['income.other'],
  'transportation.auto_care': ['transportation.fuel_cost', 'transportation.parking_tolls', 'transportation.ride_hailing', 'transportation.public_transport', 'transportation.auto_repair'],
};

/**
 * A default that goes in just after a sibling: the first of the listed siblings the book holds. It takes the place after
 * that sibling, and every sibling from there on moves down one, keeping their order, so the owner's own categories
 * after it stay after the new one. Tried before `INSERTED_BEFORE`, which is the fallback.
 */
const INSERTED_AFTER: Readonly<Record<string, readonly string[]>> = {
  'income.profit_payout': ['income.side_business'],
  'income.personal_sales': ['income.profit_payout', 'income.side_business'],
};

/**
 * Retired defaults that go when the default replacing them arrives in a book (`ADDED_CHILDREN`): Auto repair, merged
 * into Maintenance & repair, goes when Auto care comes in. Deleted, as Delete in the editor deletes, in the same
 * transaction just before, and only where it is the app's own and nothing uses it (`retirableTx`); otherwise it stays
 * as it is, with everything on it. Once Auto care is in the book this is never asked again, and nothing makes a retired
 * default again (it is in neither `DEFAULT_CATEGORIES` nor the lists above), so it never comes back.
 */
const RETIRED_WHEN_ADDED: Readonly<Record<string, readonly string[]>> = { 'transportation.auto_care': ['transportation.auto_repair'] };

/**
 * The id a default category added on open has in one book (or, before books, one workspace): the same on every
 * device without any device telling the others, so two phones adding it to one book can never make two.
 */
export async function defaultCategoryIdOf(bookOrWorkspaceId: string, key: string): Promise<string> {
  return uuidv5(await namespaceOf(bookOrWorkspaceId), `category:${key}`);
}

/** A default's name now and every name it had before. */
const namesOf = (key: string): string[] => [DEFAULT_BY_KEY.get(key)!.name, ...(FORMER_DEFAULT_NAMES[key] ?? [])];

// Not toLocaleLowerCase: under a Turkish locale 'I' would lower to a dotless ı, and the same name would not match.
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The books this device writes defaults into: open ones of the workspace, less a book it joined (its categories
 * arrive by sync under the owner's ids, household sharing) and a book no longer shared, which is read-only (§8.6).
 */
export async function ownOpenBooksTx(tx: Db, workspaceId: string): Promise<string[]> {
  const sharing = (await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shared_books'`)).length > 0;
  const rows = await tx.values<[string]>(sql`
    SELECT b.id FROM books b
     WHERE b.workspace_id = ${workspaceId} AND b.archived_at IS NULL
       ${sharing ? sql`AND NOT EXISTS (SELECT 1 FROM shared_books s WHERE s.book_id = b.id AND (b.kind = 'shared' OR s.state = 'unshared'))` : sql``}
     ORDER BY b.sort_order, b.created_at, b.id`);
  return rows.map((row) => row[0]);
}

/**
 * Adds `ADDED_CHILDREN` under each book's own keyed parent, and `ADDED_TOP_LEVEL` beside its open anchor, once. Idempotent; runs on app open from
 * `ensureCategoryKeys`, one transaction per book. A book that fails is left as it was, said in the console, and tried
 * again at the next open — the open itself always carries on.
 */
async function ensureAddedChildren(database: Database, ws: WorkspaceContext): Promise<{ keyed: string[]; created: string[] }> {
  const { workspaceId } = ws;
  const keyed: string[] = [];
  const created: string[] = [];
  let scopes: (string | null)[];
  try {
    scopes = (await hasBooks(database.db)) ? await ownOpenBooksTx(database.db, workspaceId) : [null];
  } catch (error) {
    console.warn('The built-in categories could not be checked; trying again at the next open', error);
    return { keyed, created };
  }
  const now = new Date().toISOString();
  for (const bookId of scopes) {
    try {
      const done = await database.transaction(async (tx) => {
        // First, and captured on its own, so the add below compares the book as the delete left it.
        await retireDefaultsTx(tx, ws, bookId);
        return withCapture(tx, bookId ? { entity: 'category', bookId } : { entity: 'category' }, () => ensureAddedChildrenTx(tx, workspaceId, bookId, now));
      });
      keyed.push(...done.keyed);
      created.push(...done.created);
    } catch (error) {
      console.warn(`The built-in categories could not be added to book ${bookId ?? workspaceId}; trying again at the next open`, error);
    }
  }
  return { keyed, created };
}

/** One book's (or, before books, the workspace's) categories outside any set, oldest first, and the first row per key. */
async function bookCategoryRowsTx(tx: Db, workspaceId: string, bookId: string | null): Promise<{ rows: AccountRow[]; byKey: Map<string, AccountRow> }> {
  const rows: AccountRow[] = await tx
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.workspaceId, workspaceId),
        eq(accounts.subtype, 'category'),
        NOT_IN_A_SET,
        ...(bookId ? [sql`${accounts.id} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${bookId})`] : []),
      ),
    )
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  const byKey = new Map<string, AccountRow>();
  for (const row of rows) if (row.systemKey && !byKey.has(row.systemKey)) byKey.set(row.systemKey, row);
  return { rows, byKey };
}

/**
 * Deletes, just before their replacement arrives in the book, the retired defaults that may go (`RETIRED_WHEN_ADDED`).
 * Asked only while the replacement is still missing and `ensureAddedChildrenTx` is about to make it (or key the owner's
 * own of that name), so once per book; a joined book is never asked (`ownOpenBooksTx`), and gets the delete by sync.
 */
async function retireDefaultsTx(tx: Db, ws: WorkspaceContext, bookId: string | null): Promise<void> {
  const { rows, byKey } = await bookCategoryRowsTx(tx, ws.workspaceId, bookId);
  for (const [addedKey, retiredKeys] of Object.entries(RETIRED_WHEN_ADDED)) {
    if (byKey.has(addedKey)) continue;
    const spec = DEFAULT_BY_KEY.get(addedKey)!;
    const parent = spec.parentKey ? byKey.get(spec.parentKey) : undefined;
    if (!parent || parent.archivedAt !== null || parent.kind !== spec.kind) continue;
    const own = rows.some((row) => row.systemKey === null && row.parentId === parent.id && row.kind === spec.kind && namesOf(addedKey).some((name) => sameName(row.name, name)));
    // Its id already taken elsewhere: the add below makes nothing, so nothing is replaced either.
    if (!own && (await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, await defaultCategoryIdOf(bookId ?? ws.workspaceId, addedKey)))).length > 0) continue;
    for (const key of retiredKeys) {
      const row = byKey.get(key);
      const retired = RETIRED_DEFAULT_CATEGORIES[key]!;
      const into = byKey.get(retired.mergedInto);
      if (!row || !into || into.archivedAt !== null) continue;
      if (await retirableTx(tx, row, parent.id, retired.name)) await removeUnusedCategoryTx(tx, ws, row.id, row.name);
    }
  }
}

/**
 * Whether a retired default is still the app's own and nothing at all names it. The app's own: open, the name the app
 * gave it to the letter, under its own parent, with no icon of its own. Nothing names it: no use the editor's Delete
 * checks for (`categoryUsesTx`: transactions, drafts, subcategories, budgets, bills, event plans, card rules), and no
 * other row of any table that points at it by a column referring to accounts or named for a category or an account —
 * its Essential or Lifestyle mark, colour, MCC, set, split lines and the rest included. Its book tag does not count, nor a
 * draft already confirmed or dismissed (the editor's Delete clears that suggestion too).
 */
async function retirableTx(tx: Db, row: AccountRow, parentId: string, name: string): Promise<boolean> {
  if (row.archivedAt !== null || row.name !== name || row.parentId !== parentId || row.icon !== null) return false;
  if ((await categoryUsesTx(tx, row.id)).length > 0) return false;
  const tables = await tx.values<[string]>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`);
  for (const [table] of tables) {
    const refs = new Set(
      (await tx.values<[string, string]>(sql`SELECT "from", "table" FROM pragma_foreign_key_list(${table})`)).filter(([, to]) => to === 'accounts').map(([from]) => from),
    );
    for (const [column] of await tx.values<[string]>(sql`SELECT name FROM pragma_table_info(${table})`)) {
      if (/categor.*id$|(^|_)account_id$/.test(column)) refs.add(column);
    }
    for (const column of refs) {
      if ((table === 'book_categories' && column === 'category_account_id') || (table === 'accounts' && column === 'id')) continue;
      // A pending draft is a use above; a confirmed or dismissed one's suggestion is cleared with the category, as Delete does.
      if (table === 'draft_transactions') continue;
      const [hit] = await tx.values(sql`SELECT 1 FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} = ${row.id} LIMIT 1`);
      if (hit) return false;
    }
  }
  return true;
}

/**
 * One book's (or, before books, the workspace's) `ADDED_CHILDREN`. A book whose parent is archived, or that has no
 * keyed parent, gets nothing. A child the owner already made under that parent with the same name (any case, archived
 * or not) is given the key instead of a second row being made beside it. A key already in the book — archived,
 * renamed or moved — is never made again.
 */
async function ensureAddedChildrenTx(tx: Db, workspaceId: string, bookId: string | null, now: string): Promise<{ keyed: string[]; created: string[] }> {
  const keyed: string[] = [];
  const created: string[] = [];
  const { rows, byKey } = await bookCategoryRowsTx(tx, workspaceId, bookId);

  for (const key of [...ADDED_CHILDREN, ...Object.keys(ADDED_TOP_LEVEL)]) {
    if (byKey.has(key)) continue;
    const spec = DEFAULT_BY_KEY.get(key)!;
    // A child hangs under its keyed parent; a top-level default stands beside its anchor, at the top level.
    const anchorKey = spec.parentKey ?? ADDED_TOP_LEVEL[key]!;
    const anchor = byKey.get(anchorKey);
    if (!anchor || anchor.archivedAt !== null || anchor.kind !== spec.kind) continue;
    if (!spec.parentKey && anchor.parentId !== null) continue;
    const parentId = spec.parentKey ? anchor.id : null;
    // Top-level rows of both kinds share the null parent; a top-level default is ordered among its own kind only.
    const isSibling = (row: AccountRow) => row.parentId === parentId && (parentId !== null || row.kind === spec.kind);
    // The owner's own of that name, or of a name the default had before (Side business and selling, say), is keyed.
    const own = rows.find((row) => row.systemKey === null && isSibling(row) && row.kind === spec.kind && namesOf(key).some((name) => sameName(row.name, name)));
    if (own) {
      await tx.update(accounts).set({ systemKey: key }).where(eq(accounts.id, own.id));
      own.systemKey = key;
      byKey.set(key, own);
      keyed.push(key);
      continue;
    }
    const id = await defaultCategoryIdOf(bookId ?? workspaceId, key);
    // Already here under that id but no longer in this book with its key: it was put somewhere on purpose.
    if ((await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, id))).length > 0) continue;
    const before = PLACED_BEFORE[key] ? byKey.get(PLACED_BEFORE[key]!) : undefined;
    const end = Math.max(-1, ...rows.filter(isSibling).map((sibling) => sibling.sortOrder)) + 1;
    let sortOrder = end;
    const firstSibling = (keys: readonly string[] | undefined) => (keys ?? []).map((siblingKey) => byKey.get(siblingKey)).find((sibling) => sibling && isSibling(sibling));
    const insertAfter = firstSibling(INSERTED_AFTER[key]);
    const insertBefore = firstSibling(INSERTED_BEFORE[key]);
    if (insertAfter || insertBefore) {
      sortOrder = insertAfter ? insertAfter.sortOrder + 1 : insertBefore!.sortOrder;
      for (const sibling of rows.filter((row) => isSibling(row) && row.sortOrder >= sortOrder)) {
        await tx.update(accounts).set({ sortOrder: sibling.sortOrder + 1 }).where(eq(accounts.id, sibling.id));
        sibling.sortOrder += 1;
      }
    } else if (before && isSibling(before)) {
      sortOrder = before.sortOrder;
      await tx.update(accounts).set({ sortOrder: end }).where(eq(accounts.id, before.id));
      before.sortOrder = end;
    }
    const row: AccountRow = {
      id,
      workspaceId,
      parentId,
      kind: spec.kind,
      subtype: 'category',
      name: spec.name,
      icon: null,
      currency: null,
      valuationMode: 'derived',
      systemKey: key,
      sortOrder,
      archivedAt: null,
      createdAt: now,
    };
    await tx.insert(accounts).values(row);
    if (bookId) await tx.insert(bookCategories).values({ categoryAccountId: id, workspaceId, bookId });
    rows.push(row);
    byKey.set(key, row);
    created.push(key);
  }
  return { keyed, created };
}

/**
 * The keys a repository posts into on its own, without anybody choosing a category: the interest and the fees on
 * a loan payment, interest received on money lent, a forgiven debt, a realised gain and the tax on it.
 *
 * Every book needs its own, because `categoryIdsByKeyTx` falls back to the oldest copy anywhere when the open book
 * has none — which would file a new workspace's loan interest into Personal, quietly and for good.
 */
export const POSTED_INTO_KEYS: readonly string[] = [
  'gift_giving',
  'government_taxes.estimated_tax',
  'income.investment',
  'income.other',
  'income.realized_gains',
  'miscellaneous.fees_charges',
  'miscellaneous.interest',
];

/** Each default key's name, kind and parent key, for recreating one where a book is missing it. */
const DEFAULT_BY_KEY = new Map<string, { name: string; kind: 'expense' | 'income'; parentKey: string | null }>(
  DEFAULT_CATEGORIES.flatMap((category) => [
    [category.key, { name: category.name, kind: category.kind, parentKey: null }] as const,
    ...(category.children ?? []).map((child) => [child.key, { name: child.name, kind: category.kind, parentKey: category.key }] as const),
  ]),
);

/**
 * Gives one book its own category for every key in `POSTED_INTO_KEYS`, creating what it has not got — the same
 * ensure-by-key path as `ensureCategoryKeys`, narrowed to a single book rather than the whole workspace.
 *
 * Runs for a book just created, copied or empty: a copy already carries the source's keys, so only what the
 * source itself was missing is made. A parent is made first when its child needs one, so the tree keeps its shape.
 */
export async function ensureBookCategoryKeysTx(tx: Db, ws: WorkspaceContext, bookId: string, createdAt: string): Promise<string[]> {
  return withCapture(tx, { entity: 'category', bookId }, () => ensureBookCategoryKeysUncaptured(tx, ws, bookId, createdAt));
}

async function ensureBookCategoryKeysUncaptured(tx: Db, ws: WorkspaceContext, bookId: string, createdAt: string): Promise<string[]> {
  const rows = await tx
    .select({ id: accounts.id, systemKey: accounts.systemKey, parentId: accounts.parentId, sortOrder: accounts.sortOrder })
    .from(accounts)
    .innerJoin(bookCategories, eq(bookCategories.categoryAccountId, accounts.id))
    .where(and(eq(bookCategories.bookId, bookId), eq(accounts.workspaceId, ws.workspaceId), isNull(accounts.archivedAt)));
  const byKey = new Map(rows.flatMap((row) => (row.systemKey ? [[row.systemKey, row.id] as const] : [])));
  const created: string[] = [];

  const ensure = async (key: string): Promise<string> => {
    const existing = byKey.get(key);
    if (existing) return existing;
    const spec = DEFAULT_BY_KEY.get(key);
    // Only default keys are ever ensured, and POSTED_INTO_KEYS is checked against DEFAULT_CATEGORIES by a test.
    if (!spec) throw new Error(`${key} is not a default category`);
    const parentId = spec.parentKey ? await ensure(spec.parentKey) : null;
    const id = uuidv7();
    const sortOrder = Math.max(-1, ...rows.filter((row) => row.parentId === parentId).map((row) => row.sortOrder)) + 1;
    await tx.insert(accounts).values({
      id,
      workspaceId: ws.workspaceId,
      parentId,
      kind: spec.kind,
      subtype: 'category',
      name: spec.name,
      icon: null,
      currency: null,
      valuationMode: 'derived',
      systemKey: key,
      sortOrder,
      archivedAt: null,
      createdAt,
    });
    await tx.insert(bookCategories).values({ categoryAccountId: id, workspaceId: ws.workspaceId, bookId });
    rows.push({ id, systemKey: key, parentId, sortOrder });
    byKey.set(key, id);
    created.push(key);
    return id;
  };

  for (const key of POSTED_INTO_KEYS) await ensure(key);
  return created;
}

/**
 * Categories that carry a default key, one per key, in the book the context names — else the Personal book.
 *
 * Once a workspace copies another's categories, two rows in one workspace share a key (migration 0043 narrowed the
 * unique index to allow it), so "the" category for a key only means anything inside one book. Owner-level figures
 * and card earning rules must not use this: they want every copy — `categoryIdsByKeyAllTx`.
 */
export async function categoryIdsByKeyTx(db: Db, ws: WorkspaceContext): Promise<Record<string, string>> {
  const all = await categoryIdsByKeyAllTx(db, ws);
  if (!(await hasBooks(db))) return Object.fromEntries(Object.entries(all).map(([key, ids]) => [key, ids[0]!]));
  const bookId = ws.bookId ?? (await personalBookIdTx(db, ws.workspaceId));
  const inBookId = new Set(
    (await db.select({ id: bookCategories.categoryAccountId }).from(bookCategories).where(eq(bookCategories.bookId, bookId ?? ''))).map((row) => row.id),
  );
  // The book's own copy when it has one; otherwise the oldest copy anywhere, so a workspace with no categories of
  // its own still records rather than failing.
  return Object.fromEntries(Object.entries(all).map(([key, ids]) => [key, ids.find((id) => inBookId.has(id)) ?? ids[0]!]));
}

/** Every id that carries each key, oldest first, across every book. */
export async function categoryIdsByKeyAllTx(db: Db, ws: WorkspaceContext): Promise<Record<string, string[]>> {
  const rows = await db
    .select({ id: accounts.id, key: accounts.systemKey })
    .from(accounts)
    .where(and(eq(accounts.workspaceId, ws.workspaceId), eq(accounts.subtype, 'category'), isNotNull(accounts.systemKey), isNull(accounts.archivedAt)))
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  const byKey: Record<string, string[]> = {};
  for (const row of rows) (byKey[row.key as string] ??= []).push(row.id);
  return byKey;
}

/** Active categories that carry a default key, for mapping catalogue category keys to account ids. */
export const categoryIdsByKey = (database: Database, ws: WorkspaceContext) => categoryIdsByKeyTx(database.db, ws);
export const categoryIdsByKeyAll = (database: Database, ws: WorkspaceContext) => categoryIdsByKeyAllTx(database.db, ws);

/**
 * The open book's category for `spec.key`, made on first use when the book has none: under the category keyed
 * `parentKey` when one is named and the book holds it, else at the top of its kind's tree. Only the book's own copy
 * counts — `categoryIdsByKeyTx`'s fallback to another book's would file this book's money in that one.
 *
 * The one ensure-by-key for categories made the first time something needs them: a statement check's Fees & charges
 * and Refunds, and Uncategorised for a transaction saved with its category left for later.
 */
export async function ensureCategoryByKeyTx(
  tx: Db,
  ws: WorkspaceContext,
  spec: { key: string; name: string; kind: 'expense' | 'income'; parentKey?: string | null },
): Promise<string> {
  const all = await categoryIdsByKeyAllTx(tx, ws);
  const books = await hasBooks(tx);
  const bookId = books ? (ws.bookId ?? (await personalBookIdTx(tx, ws.workspaceId))) : null;
  const inBook = bookId
    ? new Set(
        (await tx.select({ id: bookCategories.categoryAccountId }).from(bookCategories).where(eq(bookCategories.bookId, bookId))).map((row) => row.id),
      )
    : null;
  const own = (key: string) => (all[key] ?? []).find((id) => !inBook || inBook.has(id));
  const found = own(spec.key);
  if (found) return found;
  const parentId = spec.parentKey ? (own(spec.parentKey) ?? null) : null;
  // The key goes in with the row, so it reaches a partner's phone in the category's one op (createAccountTx).
  const made = await createAccountTx(tx, ws, { kind: spec.kind, subtype: 'category', name: spec.name, currency: null, parentId, systemKey: spec.key });
  return made.id;
}

/** Keys each book's rule-4 Uncategorised that has none yet; the keys it gave. */
async function keyUncategorisedRowsTx(tx: Db, workspaceId: string): Promise<string[]> {
  if (!(await hasBooks(tx))) return [];
  const bookIds = (await tx.select({ id: books.id }).from(books).where(eq(books.workspaceId, workspaceId))).map((row) => row.id);
  const keyed: string[] = [];
  for (const bookId of bookIds) {
    const id = await uncategorisedIdOf(bookId, 'expense');
    const [row] = await tx.select({ systemKey: accounts.systemKey }).from(accounts).where(eq(accounts.id, id));
    if (!row || row.systemKey !== null) continue;
    await tx.update(accounts).set({ systemKey: UNCATEGORISED.expense.key }).where(eq(accounts.id, id));
    keyed.push(UNCATEGORISED.expense.key);
  }
  return keyed;
}

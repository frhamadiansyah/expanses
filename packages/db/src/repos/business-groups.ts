import { businessGroupsFor, type StarterGroup } from '@expanses/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts } from '../schema';
import { bookCategories } from '../schema-books';
import { NOT_IN_A_SET } from '../schema-category-sets';
import { withCapture } from '../sync/capture';
import { categoryUsesTx } from './category-delete';
// A cycle with categories.ts (it calls ensureBusinessGroups); only functions cross it, used at call time.
import { defaultCategoryIdOf, ownOpenBooksTx } from './categories';
import { hasBooks } from './books';

type AccountRow = typeof accounts.$inferSelect;

// Not toLocaleLowerCase: under a Turkish locale 'I' would lower to a dotless ı, and the same name would not match.
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** One book's categories outside any set, archived included, oldest first. */
async function bookRowsTx(tx: Db, workspaceId: string, bookId: string): Promise<AccountRow[]> {
  return tx
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.workspaceId, workspaceId),
        eq(accounts.subtype, 'category'),
        NOT_IN_A_SET,
        sql`${accounts.id} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${bookId})`,
      ),
    )
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
}

/**
 * Adds starter groups (`BUSINESS_GROUPS`, `WORK_GROUPS`) to one book, each group at the top level with its children
 * under it, under ids every device works out the same (`defaultCategoryIdOf(bookId, key)`), so two devices make the
 * same rows. A group whose key the book already holds, or an open top-level row of its kind and name, is used as the
 * parent instead of a second being made; one whose keyed row is archived is left out, children and all (archived on
 * purpose). A child whose key, or whose name under its parent, is already there is not made again. An id already taken
 * elsewhere (moved out of the book on purpose) is not made again either. Idempotent. Returns the names added, each
 * group before its children. The caller runs it inside its own transaction and capture.
 */
export async function addStarterGroupsTx(tx: Db, ws: WorkspaceContext, bookId: string, groups: readonly StarterGroup[], now: string): Promise<string[]> {
  const rows = await bookRowsTx(tx, ws.workspaceId, bookId);
  const byKey = new Map<string, AccountRow>();
  for (const row of rows) if (row.systemKey && !byKey.has(row.systemKey)) byKey.set(row.systemKey, row);
  const added: string[] = [];
  const nextTop = (kind: 'expense' | 'income') =>
    Math.max(-1, ...rows.filter((row) => row.parentId === null && row.kind === kind && row.archivedAt === null).map((row) => row.sortOrder)) + 1;
  const order = { income: nextTop('income'), expense: nextTop('expense') };
  const taken = async (id: string) => (await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, id))).length > 0;
  const insert = async (row: AccountRow) => {
    await tx.insert(accounts).values(row);
    await tx.insert(bookCategories).values({ categoryAccountId: row.id, workspaceId: ws.workspaceId, bookId });
    rows.push(row);
    if (row.systemKey) byKey.set(row.systemKey, row);
    added.push(row.name);
  };
  const rowOf = (key: string, name: string, kind: 'expense' | 'income', parentId: string | null, icon: string | null, id: string, sortOrder: number): AccountRow => ({
    id,
    workspaceId: ws.workspaceId,
    parentId,
    kind,
    subtype: 'category',
    name,
    icon,
    currency: null,
    valuationMode: 'derived',
    systemKey: key,
    sortOrder,
    archivedAt: null,
    createdAt: now,
  });

  for (const group of groups) {
    let parent: AccountRow | undefined = byKey.get(group.key);
    if (parent && parent.archivedAt !== null) continue;
    parent ??= rows.find((row) => row.parentId === null && row.archivedAt === null && row.kind === group.kind && sameName(row.name, group.name));
    if (!parent) {
      const id = await defaultCategoryIdOf(bookId, group.key);
      if (await taken(id)) continue;
      parent = rowOf(group.key, group.name, group.kind, null, group.icon, id, order[group.kind]++);
      await insert(parent);
    }
    const parentId = parent.id;
    for (const child of group.children) {
      if (byKey.has(child.key)) continue;
      const siblings = rows.filter((row) => row.parentId === parentId);
      if (siblings.some((row) => row.kind === group.kind && sameName(row.name, child.name))) continue;
      const id = await defaultCategoryIdOf(bookId, child.key);
      if (await taken(id)) continue;
      // A child wears its group's icon: its key is nobody's default, so with none of its own it would draw a "?".
      await insert(rowOf(child.key, child.name, group.kind, parentId, group.icon, id, Math.max(-1, ...siblings.map((row) => row.sortOrder)) + 1));
    }
  }
  return added;
}

/** The flat list a Business workspace started with before the groups: key and the name the app gave it. */
const OLD_FLAT_STARTERS: ReadonlyMap<string, string> = new Map(Object.entries({
  'income.biz_sales': 'Sales',
  'income.biz_services': 'Services',
  'income.biz_interest': 'Interest',
  'income.biz_other': 'Other income',
  'biz.supplies': 'Supplies',
  'biz.equipment': 'Equipment',
  'biz.software': 'Software',
  'biz.marketing': 'Marketing',
  'biz.rent': 'Rent',
  'biz.utilities': 'Utilities',
  'biz.salaries': 'Salaries',
  'biz.contractors': 'Contractors',
  'biz.travel': 'Travel',
  'biz.professional_fees': 'Professional fees',
  'biz.insurance': 'Insurance',
  'biz.taxes': 'Taxes',
  'biz.bank_charges': 'Bank charges',
  'biz.other': 'Other',
}));

/** Old flat keys that are new group keys too: the row stays and takes the group's children. */
const KEPT_AS_GROUPS: ReadonlySet<string> = new Set(['biz.marketing', 'biz.taxes', 'biz.other']);
/** Old flat keys the grouped list reuses as they are. */
const REUSED: ReadonlySet<string> = new Set(['income.biz_sales', 'income.biz_interest', 'income.biz_other']);

/**
 * One Business book that still holds the old flat starter list: archives the old starters that nothing uses
 * (`categoryUsesTx`) and that keep the name the app gave them, then adds the grouped list for both products and
 * services (`addStarterGroupsTx`). Marketing, Taxes and Other stay where they are and take their children; Sales,
 * Interest and Other income are reused. Asked only while the book has neither Product cost nor Service cost (any
 * state), so once; a book that never had the old list is left alone (its owner chose to start without it).
 */
async function ensureBusinessGroupsTx(tx: Db, ws: WorkspaceContext, bookId: string, now: string): Promise<{ archived: string[]; created: string[] }> {
  const rows = await bookRowsTx(tx, ws.workspaceId, bookId);
  if (rows.some((row) => row.systemKey === 'biz.product_cost' || row.systemKey === 'biz.service_cost')) return { archived: [], created: [] };
  if (!rows.some((row) => row.systemKey !== null && OLD_FLAT_STARTERS.has(row.systemKey))) return { archived: [], created: [] };
  const archived: string[] = [];
  for (const row of rows) {
    const key = row.systemKey;
    if (key === null || !OLD_FLAT_STARTERS.has(key) || KEPT_AS_GROUPS.has(key) || REUSED.has(key)) continue;
    if (row.archivedAt !== null || row.name !== OLD_FLAT_STARTERS.get(key)) continue;
    if ((await categoryUsesTx(tx, row.id)).length > 0) continue;
    archived.push(row.id);
  }
  if (archived.length > 0) await tx.update(accounts).set({ archivedAt: now }).where(inArray(accounts.id, archived));
  const created = await addStarterGroupsTx(tx, ws, bookId, businessGroupsFor('both'), now);
  return { archived, created };
}

/**
 * Gives every Business workspace of this device that still has the old flat starter list the grouped one (owner,
 * 30 Nov 2026: "existing get new list, not old flat"). Runs on app open from `ensureCategoryKeys`, after the added
 * defaults, one transaction per book, captured like them so a shared Business workspace's partner gets the change. A
 * joined book is never asked (`ownOpenBooksTx`): it gets the rows by sync. A book that fails is left as it was, said in
 * the console, and tried again at the next open. Idempotent.
 */
export async function ensureBusinessGroups(database: Database, ws: WorkspaceContext): Promise<{ archived: string[]; created: string[] }> {
  const archived: string[] = [];
  const created: string[] = [];
  let bookIds: string[];
  try {
    if (!(await hasBooks(database.db))) return { archived, created };
    const own = await ownOpenBooksTx(database.db, ws.workspaceId);
    if (own.length === 0) return { archived, created };
    const business = await database.db.values<[string]>(
      sql`SELECT id FROM books WHERE kind = 'business' AND id IN (${sql.join(own.map((id) => sql`${id}`), sql`, `)})`,
    );
    const ids = new Set(business.map(([id]) => id));
    bookIds = own.filter((id) => ids.has(id));
  } catch (error) {
    console.warn('The Business categories could not be checked; trying again at the next open', error);
    return { archived, created };
  }
  const now = new Date().toISOString();
  for (const bookId of bookIds) {
    try {
      const done = await database.transaction((tx) => withCapture(tx, { entity: 'category', bookId }, () => ensureBusinessGroupsTx(tx, ws, bookId, now)));
      archived.push(...done.archived);
      created.push(...done.created);
    } catch (error) {
      console.warn(`The Business categories could not be added to book ${bookId}; trying again at the next open`, error);
    }
  }
  return { archived, created };
}

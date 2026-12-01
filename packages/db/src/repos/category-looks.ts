import { isPaletteColour } from '@expanses/core';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts } from '../schema';
import { categoryColours } from '../schema-category-colours';
import { categorySetMembers, NOT_IN_A_SET } from '../schema-category-sets';
import { writeAccountAuditTx, type AccountRow } from './accounts';
import { bookOfCategory, hasBooks } from './books';
import { withCapture } from '../sync/capture';

/*
 * A category's place and look, as its own page changes them: which top-level category it sits under, the icon it
 * draws, and — for a top-level one — the colour it and its subcategories are drawn in.
 *
 * Moving is safe for everything that points at a category: budgets, recurring bills and event plans hold its id,
 * never its place in the tree. What a move may not do is make the tree deeper than two levels, cross into another
 * workspace (book) or out of a set, or mix spending with income.
 */

export class CategoryLookError extends Error {
  constructor(
    readonly code:
      | 'NOT_FOUND'
      | 'NOT_A_CATEGORY'
      | 'ARCHIVED'
      | 'IN_A_SET'
      | 'OTHER_BOOK'
      | 'SELF'
      | 'PARENT_NOT_FOUND'
      | 'PARENT_KIND'
      | 'PARENT_NOT_TOP'
      | 'PARENT_ARCHIVED'
      | 'PARENT_IN_A_SET'
      | 'PARENT_OTHER_BOOK'
      | 'HAS_SUBCATEGORIES'
      | 'BAD_ICON'
      | 'BAD_COLOUR'
      | 'NOT_TOP_LEVEL'
      | 'NOT_SIBLINGS'
      | 'LISTED_TWICE'
      | 'NO_TABLES',
    message: string,
  ) {
    super(message);
    this.name = 'CategoryLookError';
  }
}

/**
 * Whether migration 0060 has run. Asked before every read and write of category_colours, so a database stopped at an
 * older version reads as "no colour picked" and refuses to save one, rather than failing on a missing table.
 */
const colourTables = new WeakMap<Db, boolean>();
export async function categoryColoursExist(db: Db): Promise<boolean> {
  if (colourTables.get(db)) return true;
  const rows = await db.values<[number]>(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'category_colours'`);
  const exists = rows.length > 0;
  if (exists) colourTables.set(db, true);
  return exists;
}

async function inASet(db: Db, categoryId: string): Promise<boolean> {
  const rows = await db.select({ id: categorySetMembers.categoryAccountId }).from(categorySetMembers).where(eq(categorySetMembers.categoryAccountId, categoryId));
  return rows.length > 0;
}

/** A live income or expense category of this workspace, filed in the open book (when one is open). */
async function liveCategory(db: Db, ws: WorkspaceContext, categoryId: string): Promise<AccountRow> {
  const [row] = await db.select().from(accounts).where(and(eq(accounts.id, categoryId), eq(accounts.workspaceId, ws.workspaceId)));
  if (!row) throw new CategoryLookError('NOT_FOUND', 'That category is not in this workspace');
  if (row.subtype !== 'category' || (row.kind !== 'expense' && row.kind !== 'income')) throw new CategoryLookError('NOT_A_CATEGORY', `${row.name} is not a category`);
  if (row.archivedAt !== null) throw new CategoryLookError('ARCHIVED', `${row.name} is archived`);
  if (ws.bookId && (await hasBooks(db))) {
    const book = await bookOfCategory(db, categoryId);
    if (book !== null && book !== ws.bookId) throw new CategoryLookError('OTHER_BOOK', 'That category belongs to another workspace');
  }
  return row;
}

/**
 * Files a category under another top-level category of the same kind, or makes it top-level again (`parentId` null).
 * Refused, in plain words, for anything that would break the two-level tree: a parent that is itself a subcategory,
 * a category that still has subcategories of its own, a set's category on either side, another kind, another book.
 * A category that gains a parent loses its own colour: a subcategory is drawn in shades of its parent's.
 */
export async function moveCategory(database: Database, ws: WorkspaceContext, categoryId: string, parentId: string | null): Promise<void> {
  await database.transaction(async (tx) => {
    const category = await liveCategory(tx, ws, categoryId);
    if (await inASet(tx, categoryId)) throw new CategoryLookError('IN_A_SET', `${category.name} belongs to a set, and a set's categories have no parent`);
    if ((category.parentId ?? null) === parentId) return;

    if (parentId !== null) {
      if (parentId === categoryId) throw new CategoryLookError('SELF', 'A category cannot be filed under itself');
      const [parent] = await tx.select().from(accounts).where(and(eq(accounts.id, parentId), eq(accounts.workspaceId, ws.workspaceId)));
      if (!parent || parent.subtype !== 'category') throw new CategoryLookError('PARENT_NOT_FOUND', 'That parent is not a category in this workspace');
      if (parent.kind !== category.kind) {
        throw new CategoryLookError('PARENT_KIND', `${category.name} is ${category.kind === 'income' ? 'income' : 'spending'}, and ${parent.name} is not`);
      }
      if (parent.parentId !== null) throw new CategoryLookError('PARENT_NOT_TOP', `${parent.name} is a subcategory; a category can only be filed under a top-level one`);
      if (parent.archivedAt !== null) throw new CategoryLookError('PARENT_ARCHIVED', `${parent.name} is archived`);
      if (await inASet(tx, parentId)) throw new CategoryLookError('PARENT_IN_A_SET', `${parent.name} belongs to a set, and a set's categories have no subcategories`);
      if (await hasBooks(tx)) {
        const [mine, theirs] = [await bookOfCategory(tx, categoryId), await bookOfCategory(tx, parentId)];
        if (mine !== theirs) throw new CategoryLookError('PARENT_OTHER_BOOK', `${parent.name} belongs to another workspace`);
      }
      const children = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.workspaceId, ws.workspaceId), eq(accounts.parentId, categoryId), isNull(accounts.archivedAt)));
      if (children.length > 0) {
        throw new CategoryLookError('HAS_SUBCATEGORIES', `${category.name} has subcategories of its own. Move or archive its subcategories first.`);
      }
    }

    // It goes after its new siblings: under a parent, one past the last of them; at the top, 0, which the list draws
    // after every top-level category that has a place (`listAccounts`).
    const sortOrder = parentId === null ? 0 : await nextChildSortTx(tx, ws, parentId);
    await withCapture(tx, { entity: 'category', id: categoryId }, () =>
      tx.update(accounts).set({ parentId, sortOrder }).where(and(eq(accounts.id, categoryId), eq(accounts.workspaceId, ws.workspaceId))),
    );
    if (parentId !== null && (await categoryColoursExist(tx))) {
      await withCapture(tx, { entity: 'category_colour', id: categoryId }, () =>
        tx.delete(categoryColours).where(and(eq(categoryColours.categoryAccountId, categoryId), eq(categoryColours.workspaceId, ws.workspaceId))),
      );
    }
    await writeAccountAuditTx(tx, ws, 'move', categoryId, { parentId });
  });
}

/** An icon is a name the app draws (`coffee`, `shopping-bag`), never a drawing: lowercase words joined by hyphens. */
const ICON_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Gives a category an icon of its own, or (`null`) takes it away so it draws its parent's, or its default. */
export async function setCategoryIcon(database: Database, ws: WorkspaceContext, categoryId: string, icon: string | null): Promise<void> {
  if (icon !== null && (!ICON_NAME.test(icon) || icon.length > 40)) throw new CategoryLookError('BAD_ICON', `${icon} is not an icon this app draws`);
  await database.transaction(async (tx) => {
    const category = await liveCategory(tx, ws, categoryId);
    if ((category.icon ?? null) === icon) return;
    await withCapture(tx, { entity: 'category', id: categoryId }, () =>
      tx.update(accounts).set({ icon }).where(and(eq(accounts.id, categoryId), eq(accounts.workspaceId, ws.workspaceId))),
    );
    await writeAccountAuditTx(tx, ws, 'icon', categoryId, { icon });
  });
}

/**
 * Picks the colour a top-level category, and its subcategories in shades of it, are drawn in — one of the palette's.
 * `null` goes back to the colour the app works out. A subcategory, and a set's category, take no colour of their own.
 */
export async function setCategoryColour(database: Database, ws: WorkspaceContext, categoryId: string, colour: string | null): Promise<void> {
  if (colour !== null && !isPaletteColour(colour)) throw new CategoryLookError('BAD_COLOUR', `${colour} is not one of the colours a category can have`);
  await database.transaction(async (tx) => {
    const category = await liveCategory(tx, ws, categoryId);
    if (category.parentId !== null) throw new CategoryLookError('NOT_TOP_LEVEL', `${category.name} is a subcategory, and takes its colour from its parent`);
    if (await inASet(tx, categoryId)) throw new CategoryLookError('IN_A_SET', `${category.name} belongs to a set, and a set's categories take the app's colours`);
    if (!(await categoryColoursExist(tx))) throw new CategoryLookError('NO_TABLES', 'This database is too old to colour categories; reopen the app to update it');
    await withCapture(tx, { entity: 'category_colour', id: categoryId }, () =>
      colour === null
        ? tx.delete(categoryColours).where(and(eq(categoryColours.categoryAccountId, categoryId), eq(categoryColours.workspaceId, ws.workspaceId)))
        : tx
            .insert(categoryColours)
            .values({ categoryAccountId: categoryId, workspaceId: ws.workspaceId, colour })
            .onConflictDoUpdate({ target: categoryColours.categoryAccountId, set: { colour } }),
    );
    await writeAccountAuditTx(tx, ws, 'colour', categoryId, { colour });
  });
}

/** The colours picked by hand, by category id. Only top-level categories appear. */
export async function listCategoryColours(database: Database, ws: WorkspaceContext): Promise<Record<string, string>> {
  if (!(await categoryColoursExist(database.db))) return {};
  const rows = await database.db
    .select({ id: categoryColours.categoryAccountId, colour: categoryColours.colour })
    .from(categoryColours)
    .where(eq(categoryColours.workspaceId, ws.workspaceId));
  return Object.fromEntries(rows.map((row) => [row.id, row.colour]));
}

/** One past the highest place among `parentId`'s sub-categories: where a newcomer under it goes, after them all. */
export async function nextChildSortTx(tx: Db, ws: WorkspaceContext, parentId: string): Promise<number> {
  const [row] = await tx.values<[number | null]>(
    sql`SELECT max(sort_order) FROM accounts WHERE workspace_id = ${ws.workspaceId} AND parent_id = ${parentId} AND subtype = 'category'`,
  );
  return Number(row?.[0] ?? -1) + 1;
}

/** A sibling as the order reads it: its place, its name, and whether it is top-level. */
export interface SiblingPlace {
  id: string;
  parentId: string | null;
  name: string;
  sortOrder: number;
}

/**
 * The order the category list draws siblings in, as `listAccounts` sorts them: a top-level category at 0 has never
 * been given a place (Wallet's rule, which categories share) and comes after the rest; then by place, then by name.
 */
export function listedOrder<T extends SiblingPlace>(siblings: readonly T[]): T[] {
  const unplaced = (row: SiblingPlace) => (row.parentId === null && row.sortOrder === 0 ? 1 : 0);
  return [...siblings].sort((a, b) => unplaced(a) - unplaced(b) || a.sortOrder - b.sortOrder || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The new place of every sibling once `order` — some of them, in the order chosen — is put in: the chosen ones fill
 * the spots they held between them, in the new order, and the rest (archived, or not shown) keep theirs. Every
 * sibling is then numbered 1, 2, 3… — from 1, so a top-level category never lands on the 0 that means "no place"
 * (`listedOrder`), and an older app, sorting the same way, draws the same order. Only the ones whose number changes
 * are returned.
 */
export function renumberedSiblings(siblings: readonly SiblingPlace[], order: readonly string[]): Map<string, number> {
  const listed = listedOrder(siblings);
  const chosen = new Set(order);
  const queue = [...order];
  const next = listed.map((row) => (chosen.has(row.id) ? queue.shift()! : row.id));
  const was = new Map(siblings.map((row) => [row.id, row.sortOrder]));
  const changed = new Map<string, number>();
  next.forEach((id, index) => {
    if (was.get(id) !== index + 1) changed.set(id, index + 1);
  });
  return changed;
}

/**
 * Settings › Categories' order (owner's B4, 1 Dec 2026): `orderedIds`, siblings all — top-level categories of one
 * kind, or the sub-categories of one parent — in the order chosen. A group keeps its sub-categories, which hang off it
 * by id; a sub-category is never moved to another group here (that is Move to, `moveCategory`). One transaction: the
 * siblings of the open book are numbered 1… in the new order (`renumberedSiblings`), each changed row captured as a
 * category edit, so the order reaches a shared book's other phones and the owner's own devices as a rename would.
 * Writing the same order again writes nothing. Refused: an id listed twice, one that is not a live category of the
 * open book, a set's category, or ids that are not siblings.
 */
export async function setCategoryOrder(database: Database, ws: WorkspaceContext, orderedIds: readonly string[]): Promise<void> {
  const ids = [...orderedIds];
  if (new Set(ids).size !== ids.length) throw new CategoryLookError('LISTED_TWICE', 'A category is listed twice');
  if (ids.length === 0) return;
  await database.transaction(async (tx) => {
    const rows: AccountRow[] = [];
    for (const id of ids) rows.push(await liveCategory(tx, ws, id));
    const first = rows[0]!;
    for (const row of rows) {
      if (await inASet(tx, row.id)) throw new CategoryLookError('IN_A_SET', `${row.name} belongs to a set, and is ordered there`);
      if (row.kind !== first.kind || (row.parentId ?? null) !== (first.parentId ?? null)) {
        throw new CategoryLookError('NOT_SIBLINGS', `${row.name} is not in the same list as ${first.name}; Move to puts a category under another one`);
      }
    }
    const bookId = (await hasBooks(tx)) ? await bookOfCategory(tx, first.id) : null;
    const siblings = await tx
      .select({ id: accounts.id, parentId: accounts.parentId, name: accounts.name, sortOrder: accounts.sortOrder })
      .from(accounts)
      .where(
        and(
          eq(accounts.workspaceId, ws.workspaceId),
          eq(accounts.subtype, 'category'),
          eq(accounts.kind, first.kind),
          first.parentId === null ? isNull(accounts.parentId) : eq(accounts.parentId, first.parentId),
          NOT_IN_A_SET,
          bookId === null ? undefined : sql`${accounts.id} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${bookId})`,
        ),
      );
    const changed = renumberedSiblings(siblings, ids);
    if (changed.size === 0) return;
    const changedIds = [...changed.keys()];
    await withCapture(
      tx,
      changedIds.map((id) => ({ entity: 'category' as const, id })),
      async () => {
        for (const [id, sortOrder] of changed) {
          await tx.update(accounts).set({ sortOrder }).where(and(eq(accounts.id, id), eq(accounts.workspaceId, ws.workspaceId)));
        }
      },
    );
    await writeAccountAuditTx(tx, ws, 'category_order', first.id, { parentId: first.parentId, kind: first.kind, order: ids });
  });
}

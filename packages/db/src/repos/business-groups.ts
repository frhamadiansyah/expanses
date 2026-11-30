import { businessGroupsFor, type StarterGroup } from '@expanses/core';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db, Tx } from '../database';
import { accounts } from '../schema';
import { bookCategories } from '../schema-books';
import { NOT_IN_A_SET } from '../schema-category-sets';
import { type CaptureTarget, withCapture } from '../sync/capture';
import { removeBudgetOfCategoryTx } from './budgets';
import { devicesBehindReimbursement } from './category-counts';
import { matchNamesCategory, removeUnusedCategoryTx } from './category-delete';
import { recategoriseInPlaceTx } from './ledger';
import { ensureUncategorisedRowTx, uncategorisedIdOf } from './uncategorised';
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
 * group before its children. The caller runs it inside its own transaction and, unless `captureEach`, its capture;
 * with `captureEach` each row is captured as it is made, so a shared book sends a group before its children (one
 * capture over the whole book would send them in id order, and a joined phone would skip a child met first).
 */
export async function addStarterGroupsTx(tx: Db, ws: WorkspaceContext, bookId: string, groups: readonly StarterGroup[], now: string, captureEach = false): Promise<string[]> {
  const rows = await bookRowsTx(tx, ws.workspaceId, bookId);
  const byKey = new Map<string, AccountRow>();
  for (const row of rows) if (row.systemKey && !byKey.has(row.systemKey)) byKey.set(row.systemKey, row);
  const added: string[] = [];
  const nextTop = (kind: 'expense' | 'income') =>
    Math.max(-1, ...rows.filter((row) => row.parentId === null && row.kind === kind && row.archivedAt === null).map((row) => row.sortOrder)) + 1;
  const order = { income: nextTop('income'), expense: nextTop('expense') };
  const taken = async (id: string) => (await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, id))).length > 0;
  const insert = async (row: AccountRow) => {
    const write = async () => {
      await tx.insert(accounts).values(row);
      await tx.insert(bookCategories).values({ categoryAccountId: row.id, workspaceId: ws.workspaceId, bookId });
    };
    await (captureEach ? withCapture(tx, { entity: 'category', id: row.id }, write) : write());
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
 * Whether a system key is one of the old flat Business starters the grouped list no longer has (`OLD_FLAT_STARTERS`
 * bar Marketing, Taxes, Other and the reused income ones): nothing makes such a row again, so it may be deleted.
 */
export function isOldFlatBusinessKey(key: string | null | undefined): boolean {
  return key != null && OLD_FLAT_STARTERS.has(key) && !KEPT_AS_GROUPS.has(key) && !REUSED.has(key);
}

async function hasColumnTx(tx: Db, table: string, column: string): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM pragma_table_info(${table}) WHERE name = ${column}`)).length > 0;
}

async function countTx(tx: Db, query: ReturnType<typeof sql>): Promise<number> {
  const [row] = await tx.values<[number]>(query);
  return Number(row?.[0] ?? 0);
}

/**
 * Moves everything that names one old flat starter (`isOldFlatBusinessKey`) off it, so it can be deleted for good, used
 * or not (owner, 30 Nov 2026: "the real new list and the old deleted"; its name is kept nowhere). Each row kept valid:
 *   - its transactions' lines (and a card purchase's spending category, and a line left out of reports) go to `into()`:
 *     the book's Uncategorised for an expense, Other income for Services; a shared purchase goes out again with it;
 *   - drafts, recurring bills, event plans, plans with no purchase and instalment plans name `into()` too;
 *   - its subcategories move to the top level;
 *   - its budget goes, with its amounts and overrides; card earning rules that name it are archived; a fee waiver's
 *     category list and an event's earn category drop it.
 * Every step is in place, so every device that runs it makes the same rows; a second run finds nothing to move.
 */
async function moveOffOldFlatStarterTx(tx: Tx, ws: WorkspaceContext, bookId: string, row: AccountRow, into: () => Promise<string>, now: string): Promise<void> {
  const id = row.id;
  const tables = new Set((await tx.values<[string]>(sql`SELECT name FROM sqlite_master WHERE type = 'table'`)).map(([name]) => name));
  if ((await countTx(tx, sql`SELECT count(*) FROM accounts WHERE parent_id = ${id}`)) > 0) {
    await withCapture(tx, { entity: 'category', bookId }, () => tx.run(sql`UPDATE accounts SET parent_id = NULL WHERE parent_id = ${id}`));
  }
  if ((await countTx(tx, sql`SELECT count(*) FROM entries WHERE account_id = ${id} OR spend_category_id = ${id}`)) > 0) await recategoriseInPlaceTx(tx, ws, id, await into());
  const repoint = async (table: string, column: string, capture?: CaptureTarget) => {
    if (!tables.has(table) || !(await hasColumnTx(tx, table, column))) return;
    if ((await countTx(tx, sql`SELECT count(*) FROM ${sql.raw(table)} WHERE ${sql.raw(column)} = ${id}`)) === 0) return;
    const to = await into();
    const write = () => tx.run(sql`UPDATE ${sql.raw(table)} SET ${sql.raw(column)} = ${to} WHERE ${sql.raw(column)} = ${id}`);
    await (capture ? withCapture(tx, capture, write) : write());
  };
  await repoint('draft_transactions', 'category_account_id');
  await repoint('expense_templates', 'category_account_id', { entity: 'bill', bookId });
  await repoint('event_items', 'category_account_id');
  await repoint('plan_spreads', 'category_account_id', { entity: 'plan_spread', bookId });
  await repoint('card_installments', 'category_account_id');
  if (tables.has('budgets')) await removeBudgetOfCategoryTx(tx, ws, id);
  for (const table of ['earn_rules', 'cycle_bonuses']) {
    if (!tables.has(table)) continue;
    const rules = await tx.values<[string, string]>(sql`SELECT id, match_json FROM ${sql.raw(table)} WHERE archived_at IS NULL AND match_json LIKE ${`%${id}%`}`);
    for (const [ruleId, json] of rules) {
      if (!matchNamesCategory(json, id)) continue;
      await tx.run(sql`UPDATE ${sql.raw(table)} SET archived_at = ${now} WHERE id = ${ruleId}`);
    }
  }
  if (tables.has('card_fee_waivers')) {
    const waivers = await tx.values<[string, string]>(sql`SELECT account_id, category_ids FROM card_fee_waivers WHERE category_ids LIKE ${`%${id}%`}`);
    for (const [accountId, json] of waivers) {
      let ids: unknown;
      try {
        ids = JSON.parse(json);
      } catch {
        continue;
      }
      if (!Array.isArray(ids) || !ids.includes(id)) continue;
      await tx.run(sql`UPDATE card_fee_waivers SET category_ids = ${JSON.stringify(ids.filter((c) => c !== id))} WHERE account_id = ${accountId}`);
    }
  }
  if (tables.has('event_category_accounts')) await tx.run(sql`UPDATE event_category_accounts SET earn_category_id = NULL WHERE earn_category_id = ${id}`);
}

/** The book's old flat starters still there (`isOldFlatBusinessKey`), oldest first, and whether it has the groups. */
async function oldFlatOfTx(tx: Db, ws: WorkspaceContext, bookId: string) {
  const rows = await bookRowsTx(tx, ws.workspaceId, bookId);
  const grouped = rows.some((row) => row.systemKey === 'biz.product_cost' || row.systemKey === 'biz.service_cost');
  const hadOld = rows.some((row) => row.systemKey !== null && OLD_FLAT_STARTERS.has(row.systemKey));
  return { rows, grouped, hadOld, old: rows.filter((row) => isOldFlatBusinessKey(row.systemKey)) };
}

/**
 * Step one for a book: moves what names each old flat starter off it (`moveOffOldFlatStarterTx`), to the book's
 * Uncategorised (made here if it has none) or Other income. Its own db transaction, before step two deletes the rows:
 * a joined phone then meets each purchase's new category before the delete of its old one, and so drops that too
 * rather than keep it as used.
 */
async function moveOffOldFlatStartersTx(tx: Tx, ws: WorkspaceContext, bookId: string, now: string): Promise<void> {
  const { rows, old } = await oldFlatOfTx(tx, ws, bookId);
  const into = new Map<'expense' | 'income', string>();
  const intoOf = (kind: 'expense' | 'income') => async () => {
    const known = into.get(kind);
    if (known) return known;
    // Services' money goes to Other income, the reused row, while it is open at the top; otherwise, as an expense's
    // does, to the book's Uncategorised of its kind.
    const otherIncome = kind === 'income' ? rows.find((row) => row.systemKey === 'income.biz_other' && row.kind === 'income' && row.parentId === null && row.archivedAt === null) : undefined;
    const id =
      otherIncome?.id ??
      (await withCapture(tx, { entity: 'category', id: await uncategorisedIdOf(bookId, kind) }, () => ensureUncategorisedRowTx(tx, ws.workspaceId, bookId, kind)));
    into.set(kind, id);
    return id;
  };
  for (const row of old) await moveOffOldFlatStarterTx(tx, ws, bookId, row, intoOf(row.kind === 'income' ? 'income' : 'expense'), now);
}

/**
 * Step two for a book that holds old flat starters: deletes each one (`removeUnusedCategoryTx`, captured in a shared
 * book) — renamed, archived or untouched, used before step one or not — and then, while the book has neither Product
 * cost nor Service cost (any state), so once, adds the grouped list for both products and services
 * (`addStarterGroupsTx`): Marketing, Taxes and Other stay where they are and take their children; Sales, Interest and
 * Other income are reused. The deletes go first, so none is taken as a new group of its name. In a book given the
 * groups already, an old one still there goes the same way. A book that never had the old list is left alone (its
 * owner chose to start without it). Anything still naming an old one (a use made since step one) fails the delete,
 * and this transaction with it: tried again at the next open. Idempotent.
 */
async function ensureBusinessGroupsTx(tx: Tx, ws: WorkspaceContext, bookId: string, now: string): Promise<{ deleted: string[]; created: string[] }> {
  const { grouped, hadOld, old } = await oldFlatOfTx(tx, ws, bookId);
  if (old.length === 0 && (grouped || !hadOld)) return { deleted: [], created: [] };
  const deleted: string[] = [];
  for (const row of old) {
    await removeUnusedCategoryTx(tx, ws, row.id, row.name);
    deleted.push(row.id);
  }
  const created = grouped ? [] : await addStarterGroupsTx(tx, ws, bookId, businessGroupsFor('both'), now, true);
  return { deleted, created };
}

/**
 * Gives every Business workspace of this device that still has the old flat starter list the grouped one, and deletes
 * the old (owner, 30 Nov 2026: "existing get new list, not old flat"; "I want the real new list and the old deleted").
 * Runs on app open from `ensureCategoryKeys`, after the added defaults, two transactions per book (what names an old
 * one moves off it, then the old ones go and the groups come), captured like them so a shared Business workspace's
 * partner gets the change. A joined book is never asked (`ownOpenBooksTx`): it gets the
 * rows by sync. Nothing at all while a linked device is behind REIMBURSEMENT_MIN_APP_VERSION (final review C1). A book
 * that fails is left as it was, said in the console, and tried again at the next open. Idempotent.
 */
export async function ensureBusinessGroups(database: Database, ws: WorkspaceContext): Promise<{ deleted: string[]; created: string[] }> {
  const deleted: string[] = [];
  const created: string[] = [];
  let bookIds: string[];
  try {
    if (!(await hasBooks(database.db))) return { deleted, created };
    // Not while a linked device of the owner is behind REIMBURSEMENT_MIN_APP_VERSION: it still shows the old rows and
    // can file into them, and its purchase on a row deleted here would fail this device's foreign keys on apply and stop
    // its sync for good. Tried again at each open; the first once every device is current does it.
    if ((await devicesBehindReimbursement(database.db)).length > 0) return { deleted, created };
    const own = await ownOpenBooksTx(database.db, ws.workspaceId);
    if (own.length === 0) return { deleted, created };
    const business = await database.db.values<[string]>(
      sql`SELECT id FROM books WHERE kind = 'business' AND id IN (${sql.join(own.map((id) => sql`${id}`), sql`, `)})`,
    );
    const ids = new Set(business.map(([id]) => id));
    bookIds = own.filter((id) => ids.has(id));
  } catch (error) {
    console.warn('The Business categories could not be checked; trying again at the next open', error);
    return { deleted, created };
  }
  const now = new Date().toISOString();
  for (const bookId of bookIds) {
    try {
      await database.transaction((tx) => moveOffOldFlatStartersTx(tx, ws, bookId, now));
      const done = await database.transaction((tx) => ensureBusinessGroupsTx(tx, ws, bookId, now));
      deleted.push(...done.deleted);
      created.push(...done.created);
    } catch (error) {
      console.warn(`The Business categories could not be added to book ${bookId}; trying again at the next open`, error);
    }
  }
  return { deleted, created };
}

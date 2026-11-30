import { CARD_CASHBACK, capturedCategory, EXCHANGE_RESULT_KEYS, merchantKey, UNCATEGORISED } from '@expanses/core';
import { and, desc, eq, inArray, isNull, like, notInArray, or, sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { accounts, entries, transactions } from '../schema';
import { eventOnlyExists, notShareCategory } from './event-only';

/**
 * Filed under Uncategorised: saved with its category left for later, so no evidence of one. Nor is Cashback & rewards
 * into a credit card: it is money back, chosen only for money back into a card, and never a purchase's category. Nor
 * an exchange's gain or loss, the withdrawal rate's own line on a transfer, which no form ever files a purchase under.
 */
const notUncategorised = or(isNull(accounts.systemKey), notInArray(accounts.systemKey, [UNCATEGORISED.expense.key, UNCATEGORISED.income.key, CARD_CASHBACK.key, ...EXCHANGE_RESULT_KEYS]));

/** How far back to look for a merchant already seen. Enough for a year of daily spending. */
const HISTORY_LIMIT = 3000;

/**
 * Whether a past transaction was paid with (or received into) the money account a new one names: one of its lines is
 * on it. Always false when no account is named, so nothing is asked of the database then.
 */
const paidWithAccount = (accountId: string | null | undefined) =>
  accountId
    ? sql<number>`EXISTS (SELECT 1 FROM entries AS paid WHERE paid.transaction_id = ${transactions.id} AND paid.account_id = ${accountId})`
    : sql<number>`0`;

/**
 * The first step of every remembered category, one plain rule: when the account a new transaction is paid with paid
 * the same merchant (`merchantKey`) before, only that account's history is read — "ACMERIDE* <code>" on the card kept
 * for rides is Transport, on the one kept for meals Takeaways, whatever the other card did since. Read the usual way:
 * a typed note takes the newest, a capture the newest of the last three when they agree. Null when that account
 * never paid the merchant (or none is named): then the note alone decides, as it always has. `history` is newest
 * first, one category per transaction.
 */
function accountHistory<T extends { description: string; onAccount: boolean }>(key: string, history: readonly T[]): T[] | null {
  const own = history.filter((seen) => seen.onAccount);
  return own.some((seen) => merchantKey(seen.description) === key) ? own : null;
}

/** Category rows, newest first, grouped by transaction; a purchase split across categories is left out. */
function onePerTransaction(rows: readonly { transactionId: string; description: string; categoryId: string; onAccount: number | boolean }[]) {
  const perTransaction = new Map<string, { description: string; categories: Set<string>; onAccount: boolean }>();
  for (const row of rows) {
    const seen = perTransaction.get(row.transactionId) ?? { description: row.description, categories: new Set<string>(), onAccount: !!row.onAccount };
    seen.categories.add(row.categoryId);
    perTransaction.set(row.transactionId, seen);
  }
  return [...perTransaction.values()].flatMap(({ description, categories, onAccount }) =>
    categories.size === 1 ? [{ description, categoryId: [...categories][0]!, onAccount }] : [],
  );
}

/**
 * The account (and card, when one was named) a shop was last paid from: the money line of the newest posted purchase
 * whose note reads as the same shop. Null when the note says nothing or the shop was never seen.
 */
export async function lastPaidWith(
  database: Database,
  ws: WorkspaceContext,
  description: string,
): Promise<{ accountId: string; cardId: string | null } | null> {
  const key = merchantKey(description);
  if (!key) return null;
  const rows = await database.db
    .select({ description: transactions.description, accountId: entries.accountId, cardId: transactions.cardId })
    .from(entries)
    .innerJoin(transactions, eq(entries.transactionId, transactions.id))
    .innerJoin(accounts, eq(entries.accountId, accounts.id))
    .where(
      and(
        eq(entries.workspaceId, ws.workspaceId),
        eq(transactions.status, 'posted'),
        inArray(accounts.kind, ['asset', 'liability']),
        sql`${entries.amountMinor} < 0`,
      ),
    )
    .orderBy(desc(transactions.occurredOn), desc(transactions.createdAt))
    .limit(HISTORY_LIMIT);
  const hit = rows.find((row) => merchantKey(row.description) === key);
  return hit ? { accountId: hit.accountId, cardId: hit.cardId } : null;
}

/**
 * The category last used for the same merchant, to fill in a typed row before the owner has to: the newest one filed
 * under the same name (first two words) and paid with the same account (`accountId`, when the caller knows what pays;
 * `accountHistory`), else the newest one filed under the same name, else the one every note sharing its first
 * word agrees on, else nothing.
 *
 * Learned from the owner's own spending rather than a list shipped with the app, so it knows the
 * warung round the corner as well as any chain, and it follows a change of mind: re-filing Superindo
 * from Groceries to Supplies makes Supplies the next guess. A purchase split across categories says
 * nothing about any one of them, so it is skipped.
 *
 * `kind` says which tree to guess from: spending for a purchase (the default), income for money received. What was
 * saved under Uncategorised is no evidence of a category, so it is never guessed.
 */
export async function guessCategoryFromHistory(
  database: Database,
  ws: WorkspaceContext,
  description: string,
  kind: 'expense' | 'income' = 'expense',
  accountId?: string | null,
): Promise<string | null> {
  const key = merchantKey(description);
  if (!key) return null;
  // M7: with no workspace open nothing narrows to a tree, so a shared event's local share categories are left out here.
  const shareCategories = !ws.bookId && (await eventOnlyExists(database.db));
  const rows = await database.db
    .select({ transactionId: transactions.id, description: transactions.description, categoryId: entries.accountId, onAccount: paidWithAccount(accountId) })
    .from(entries)
    .innerJoin(transactions, eq(entries.transactionId, transactions.id))
    .innerJoin(accounts, eq(entries.accountId, accounts.id))
    .where(
      and(
        eq(entries.workspaceId, ws.workspaceId),
        eq(transactions.status, 'posted'),
        eq(accounts.kind, kind),
        notUncategorised,
        // A guess is offered to a form that records into one workspace, so it may only offer that workspace's
        // categories: anything else the posting would refuse a moment later.
        ...(ws.bookId ? [sql`${entries.accountId} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId})`] : []),
        ...(shareCategories ? [notShareCategory(entries.accountId)] : []),
      ),
    )
    .orderBy(desc(transactions.occurredOn), desc(transactions.createdAt))
    .limit(HISTORY_LIMIT);

  // Rows arrived newest first, and a purchase split across categories is already left out.
  const history = onePerTransaction(rows);
  const own = accountHistory(key, history);
  if (own) return own.find((seen) => merchantKey(seen.description) === key)!.categoryId;
  // The same name (its first two words) is the best evidence, and the newest one wins. Failing that, the same first
  // word — but only when every note starting with it was filed alike: "Grabfood Miroso" under Takeaways makes
  // "Grabfood Ayam Kremes" Takeaways, while a "Gojek Ride" under Transport and a "Gojek Food" under Takeaways leave
  // "Gojek Martabak" unguessed.
  const first = key.split(' ')[0]!;
  const byFirstWord = new Set<string>();
  for (const { description: seenDescription, categoryId: category } of history) {
    const seen = merchantKey(seenDescription);
    if (seen === key) return category;
    if (seen.split(' ')[0] === first) byFirstWord.add(category);
  }
  return byFirstWord.size === 1 ? [...byFirstWord][0]! : null;
}

/**
 * The category a captured payment is filed under before anyone sees it: what the same merchant was last recorded
 * under when paid with the same account (`accountId`, the draft's own; `accountHistory`), else what it was
 * recorded under lately in this workspace, as `capturedCategory` reads it (the newest of the last three, when the
 * others do not disagree), or null.
 *
 * Asked inside the capture's own transaction, so it takes the database handle that is running. The history is narrowed
 * to notes holding the merchant's first word before it is read, so a backlog of captures reads only its merchants'
 * rows rather than a year of spending each. An archived category is put away, never filed into; Uncategorised and a
 * shared event's share categories are no evidence, as for a typed note.
 */
export async function capturedCategoryFromHistory(
  db: Db,
  ws: WorkspaceContext,
  description: string,
  kind: 'expense' | 'income',
  accountId?: string | null,
): Promise<string | null> {
  const key = merchantKey(description);
  if (!key) return null;
  const first = key.split(' ')[0]!;
  const shareCategories = !ws.bookId && (await eventOnlyExists(db));
  const rows = await db
    .select({ transactionId: transactions.id, description: transactions.description, categoryId: entries.accountId, onAccount: paidWithAccount(accountId) })
    .from(entries)
    .innerJoin(transactions, eq(entries.transactionId, transactions.id))
    .innerJoin(accounts, eq(entries.accountId, accounts.id))
    .where(
      and(
        eq(entries.workspaceId, ws.workspaceId),
        eq(transactions.status, 'posted'),
        eq(accounts.kind, kind),
        isNull(accounts.archivedAt),
        notUncategorised,
        // SQLite's LIKE folds ASCII case only, so a name with any other letter is matched in full below instead.
        ...(/^[a-z ]+$/.test(key) ? [like(transactions.description, `%${first}%`)] : []),
        ...(ws.bookId ? [sql`${entries.accountId} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId})`] : []),
        ...(shareCategories ? [notShareCategory(entries.accountId)] : []),
      ),
    )
    .orderBy(desc(transactions.occurredOn), desc(transactions.createdAt))
    .limit(HISTORY_LIMIT);
  // A purchase split across categories says nothing about any one of them.
  const history = onePerTransaction(rows);
  return capturedCategory(description, accountHistory(key, history) ?? history);
}

/** A note written before, offered back while a new one is typed, with the category it was last filed under. */
export interface NoteSuggestion {
  description: string;
  /** Null when the last one was split across categories: it says nothing about any one of them. */
  categoryId: string | null;
}

/**
 * Whether a note written before is worth offering for what is being typed: it begins with the typed text, or one of
 * its words does — "Grabfood G" and "gudeg" both find "Grabfood Gudeg Jogja". Case and runs of spaces do not count.
 * Nothing under two letters, and never the note already typed in full.
 */
export function noteMatches(description: string, typed: string): boolean {
  const flat = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
  const seen = flat(description);
  const want = flat(typed);
  if (want.length < 2 || seen === want) return false;
  if (seen.startsWith(want)) return true;
  return seen.split(' ').some((_, i, words) => words.slice(i).join(' ').startsWith(want));
}

/** Past transactions filed under a category of this kind, newest first, each with the categories it touched. */
async function filedHistory(database: Database, ws: WorkspaceContext, kind: 'expense' | 'income') {
  const shareCategories = !ws.bookId && (await eventOnlyExists(database.db));
  const rows = await database.db
    .select({ transactionId: transactions.id, description: transactions.description, categoryId: entries.accountId })
    .from(entries)
    .innerJoin(transactions, eq(entries.transactionId, transactions.id))
    .innerJoin(accounts, eq(entries.accountId, accounts.id))
    .where(
      and(
        eq(entries.workspaceId, ws.workspaceId),
        eq(transactions.status, 'posted'),
        eq(accounts.kind, kind),
        notUncategorised,
        ...(ws.bookId ? [sql`${entries.accountId} IN (SELECT category_account_id FROM book_categories WHERE book_id = ${ws.bookId})`] : []),
        ...(shareCategories ? [notShareCategory(entries.accountId)] : []),
      ),
    )
    .orderBy(desc(transactions.occurredOn), desc(transactions.createdAt))
    .limit(HISTORY_LIMIT);
  const perTransaction = new Map<string, { description: string; categories: Set<string> }>();
  for (const row of rows) {
    const seen = perTransaction.get(row.transactionId) ?? { description: row.description, categories: new Set<string>() };
    seen.categories.add(row.categoryId);
    perTransaction.set(row.transactionId, seen);
  }
  return [...perTransaction.values()];
}

const flatNote = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Notes already written for this kind of transaction, newest first and each only once, that match what is being
 * typed — the suggestions over the keyboard in New transaction. Only notes filed under a category of the open
 * workspace, so a pick never brings a category the posting would refuse.
 */
export async function noteSuggestions(
  database: Database,
  ws: WorkspaceContext,
  typed: string,
  kind: 'expense' | 'income',
  limit = 3,
): Promise<NoteSuggestion[]> {
  if (typed.trim().length < 2) return [];
  const found: NoteSuggestion[] = [];
  const named = new Set<string>();
  for (const { description, categories } of await filedHistory(database, ws, kind)) {
    const name = description.trim();
    const key = flatNote(name);
    if (!name || named.has(key) || !noteMatches(name, typed)) continue;
    named.add(key);
    found.push({ description: name, categoryId: categories.size === 1 ? [...categories][0]! : null });
    if (found.length >= limit) break;
  }
  return found;
}

/**
 * The category a note typed out in full was last filed under, for Category when it is still empty. A purchase
 * goes through the merchant guess, which also knows a shop written shorter or longer; income takes the same note.
 */
export async function noteCategory(database: Database, ws: WorkspaceContext, typed: string, kind: 'expense' | 'income'): Promise<string | null> {
  if (kind === 'expense') return guessCategoryFromHistory(database, ws, typed);
  const want = flatNote(typed);
  if (!want) return null;
  for (const { description, categories } of await filedHistory(database, ws, kind)) {
    if (flatNote(description) === want) return categories.size === 1 ? [...categories][0]! : null;
  }
  return null;
}

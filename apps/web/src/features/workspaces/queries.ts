import { isoDate, monthOf, monthRange, type MonthStartDay } from '@expanses/core';
import { bookMoneyFor, bookNamesByCategory, bookNamesOf, devicesBehindReimbursement, listArchivedBooks, listBooks, reimbursementSources, spentThisMonthByBook } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useApp } from '../../app/context';
import { reimbursementReady } from './reimbursement-gate';

/** Every workspace under this owner, open ones only, in the order the switcher shows them. */
export function useBooks() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['books', ws.workspaceId], queryFn: () => listBooks(database, ws) });
}

/**
 * The Business and Work workspaces that pay money back (reimbursement, 0.5.16): open, not shared with a household, in
 * the switcher's order. A transfer's From offers each as "Reimbursement · <name>"; Income offers the Reimbursement row.
 */
export function useReimbursementSources() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['reimbursement-sources', ws.workspaceId], queryFn: () => reimbursementSources(database, ws) });
}

/**
 * Whether Work workspaces, Counts as and Reimbursement may be offered: every linked device of the owner on 0.5.16
 * (`reimbursementReady`). False while the list is still being read.
 */
export function useReimbursementReady(): boolean {
  const { database } = useApp();
  const behind = useQuery({ queryKey: ['reimbursement-devices-behind'], queryFn: () => devicesBehindReimbursement(database.db) });
  return reimbursementReady(behind.data);
}

/** The workspaces that have been archived, most recent first: the ones Settings can bring back. */
export function useArchivedBooks() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['books-archived', ws.workspaceId], queryFn: () => listArchivedBooks(database, ws) });
}

/** The open workspace's own row: its base currency, and whether events count in its budget. */
export function useOpenBook() {
  const { ws } = useApp();
  return (useBooks().data ?? []).find((book) => book.id === ws.bookId) ?? null;
}

/**
 * The day the open workspace's months start on ("Month starts on", 0118): 1, the calendar month, until it is set —
 * and while the workspace list is still being read. Every page that groups by month reads its months through this
 * (`monthPeriod`, `periodMonthOf`, `parsePeriod(…, startDay)` in core), so they all agree.
 */
export function useMonthStart(): MonthStartDay {
  return useOpenBook()?.monthStartDay ?? 1;
}

/**
 * What every workspace spent this month, keyed by workspace id — what the switcher shows beside each name, so
 * choosing one is a decision made with a figure rather than only a word. Each workspace's own month: one starting on
 * the 25th counts from the 25th.
 */
export function useSpentThisMonth() {
  const { database, ws } = useApp();
  const today = isoDate();
  const month = monthOf(today);
  const { from, to } = monthRange(month);
  // Not narrowed by the open workspace: this is every workspace's figure at once, asked for once.
  return useQuery({ queryKey: ['book-spent', ws.workspaceId, today], queryFn: () => spentThisMonthByBook(database, ws, from, to, today) });
}

/**
 * The currency the open workspace reads in, and the way to bring an amount into it.
 *
 * Every figure that comes out of the database already reads in this currency; this is for the screens that add
 * amounts up themselves — the bills summary, which sums bills paid from accounts in several currencies.
 */
export function useBookMoney() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['book-money', ws.workspaceId, ws.bookId ?? null], queryFn: () => bookMoneyFor(database, ws) });
}

/**
 * Which workspace each row belongs to — for a card's statement and for an account's history, both of which are
 * yours and so hold every workspace. Answers nothing at all while the owner has only one workspace, since a badge
 * that is always the same word says nothing.
 */
export function useWorkspaceBadges(transactionIds: readonly string[]) {
  const { database, ws } = useApp();
  const many = (useBooks().data ?? []).length > 1;
  // Sorted, so the same set of rows in a different order reuses the answer rather than asking again.
  const ids = [...transactionIds].sort();
  const query = useQuery({
    queryKey: ['book-names', ws.workspaceId, ids.join(',')],
    enabled: many && ids.length > 0,
    queryFn: () => bookNamesOf(database, ws, ids),
  });
  /*
   * Whether the rows asked about are from more than one workspace, or from one other than the open one. Cashflow lists
   * the open workspace alone, so every row there is the same letter and it says nothing; an account's history, a
   * card's statement or an event can hold several, and only then is the letter drawn.
   */
  const filed = Object.values(query.data ?? {});
  const mixed = new Set(filed.map((book) => book.id)).size > 1 || filed.some((book) => book.id !== ws.bookId);
  return {
    of: (transactionId: string) => (many ? (query.data?.[transactionId] ?? null) : null),
    /** The workspace to draw on a row: as `of`, but only on a list that holds more than the open workspace. */
    mark: (transactionId: string) => (many && mixed ? (query.data?.[transactionId] ?? null) : null),
    /**
     * Whether "no badge" means "filed here" yet.
     *
     * Until the answer arrives every row looks unfiled, which on an owner-wide list reads as "this workspace's,
     * edit away". A row of another workspace must not be editable for that window, so the pages that decide
     * editability wait for this rather than for the absence of a badge.
     */
    ready: !many || ids.length === 0 || query.isSuccess,
  };
}

/**
 * Which workspace each category belongs to, by category id — for the owner-level pickers, where two workspaces'
 * copies of one category otherwise appear as the same word twice. Null while the owner has only one workspace,
 * since naming it on every option says nothing.
 */
export function useCategoryWorkspaces() {
  const { database, ws } = useApp();
  const many = (useBooks().data ?? []).length > 1;
  const query = useQuery({
    queryKey: ['category-books', ws.workspaceId],
    enabled: many,
    queryFn: () => bookNamesByCategory(database, ws),
  });
  return (categoryAccountId: string) => (many ? (query.data?.[categoryAccountId]?.name ?? null) : null);
}

/** Each category's workspace id, by category id: what a transaction moved to another workspace is re-filed against. */
export function useCategoryBooks() {
  const { database, ws } = useApp();
  return useQuery({
    queryKey: ['category-books', ws.workspaceId],
    queryFn: () => bookNamesByCategory(database, ws),
    select: (data): Record<string, string> => Object.fromEntries(Object.entries(data).map(([id, book]) => [id, book.id])),
  });
}

/** A workspace as the plan page names it. */
export interface PlanWorkspace {
  id: string;
  name: string;
}

/**
 * The workspace a card instalment plan counts in, as its page's Workspace row names it (0147): its own while that
 * workspace is open, else the owner's Personal one (the first of kind 'personal', else the first) — as `periodFlows`
 * reads it. Null with one workspace or none: there is nothing to choose, so the row is not shown.
 */
export function planWorkspaceOf(bookId: string | null, books: readonly { id: string; name: string; kind: string }[]): PlanWorkspace | null {
  if (books.length < 2) return null;
  const own = bookId !== null ? books.find((book) => book.id === bookId) : undefined;
  const chosen = own ?? books.find((book) => book.kind === 'personal') ?? books[0]!;
  return { id: chosen.id, name: chosen.name };
}

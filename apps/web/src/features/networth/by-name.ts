/*
 * The order of every Net worth list — Assets, Liabilities and the Net worth page's own rows — on every phone (owner,
 * 8 Dec 2026): by name, capitals and accents aside, in one fixed locale so two phones in different languages agree.
 * A household's two people are mixed in one list, never grouped by whose. Wallet keeps its own Reorder order.
 */

/** Two names compared as the lists order them: letters alike regardless of case first, then exactly, so ties are stable. */
export function compareNames(a: string, b: string): number {
  const loose = a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
  if (loose !== 0) return loose;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Rows by name (`compareNames`); `tie` orders two rows of the very same name — the household's lists put the owner
 * there, so both phones still agree. Never sorts in place.
 */
export function sortByName<T extends { name: string }>(rows: readonly T[], tie: (a: T, b: T) => number = () => 0): T[] {
  return [...rows].sort((a, b) => compareNames(a.name, b.name) || tie(a, b));
}

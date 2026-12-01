/*
 * Settings › Categories' reorder mode (owner's B4, 1 Dec 2026), the part that is only lists: the order a list is drawn
 * in while rows are being moved, and which lists the ✓ has to keep. Pure, so it is tested apart from the page.
 *
 * Each list is one set of siblings: the top-level categories of a kind (`top:expense`, `top:income`), or the
 * sub-categories of one group (keyed by the group's id). A group moves with all its sub-categories, which hang off it
 * by id; a sub-category moves only inside its own list.
 */

export type ListKey = `top:${'expense' | 'income'}` | string;

/** The key of the list a category is moved in: its kind's top level, or its group's. */
export function listKeyOf(kind: 'expense' | 'income', parentId: string | null): ListKey {
  return parentId === null ? `top:${kind}` : parentId;
}

/**
 * `items` in the order chosen for them so far: the chosen ids first, in that order, with any that left meanwhile dropped,
 * and any not yet placed (one added since) after them, in the order they came in.
 */
export function inChosenOrder<T>(items: readonly T[], idOf: (item: T) => string, chosen: readonly string[] | undefined): T[] {
  if (!chosen) return [...items];
  const byId = new Map(items.map((item) => [idOf(item), item]));
  const placed = chosen.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
  const inPlace = new Set(placed.map(idOf));
  return [...placed, ...items.filter((item) => !inPlace.has(idOf(item)))];
}

/**
 * What ✓ keeps: each list moved while the rows wiggled whose order is not the one already kept. For the top level, only
 * real top-level categories (`isTop`): a sub-category whose group is archived stands alone in the tree but is not one of them.
 */
export function listsToKeep(
  chosen: Readonly<Record<ListKey, readonly string[]>>,
  kept: (key: ListKey) => readonly string[],
  isTop: (id: string) => boolean,
): string[][] {
  return Object.entries(chosen).flatMap(([key, order]) => {
    const ids = key.startsWith('top:') ? order.filter(isTop) : [...order];
    const now = kept(key).filter((id) => ids.includes(id));
    return ids.length > 1 && ids.join() !== now.join() ? [ids] : [];
  });
}

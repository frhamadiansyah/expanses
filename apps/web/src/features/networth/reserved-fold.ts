import { useSyncExternalStore } from 'react';

/*
 * The account page's Reserved list fold (owner, 5 Dec 2026, B1): tapping Reserved shows or hides the goals and sinking
 * funds under it, remembered per account on this device — a way of looking at the page, never synced, as the Budget
 * page's folds are (`budget-fold`). Every account starts open; kept as the folded accounts' ids under its own key.
 */
export const RESERVED_FOLD_KEY = 'expanses.account.reserved-folded';

/** The folded account ids this device keeps. Storage that cannot be read, or holds something else, reads as all open. */
export function readReservedFolded(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): ReadonlySet<string> {
  try {
    const raw = storage?.getItem(RESERVED_FOLD_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Remembers the fold; all open is remembered as nothing. Storage that refuses leaves it for this visit. */
export function writeReservedFolded(folded: ReadonlySet<string>, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    if (folded.size === 0) storage?.removeItem(RESERVED_FOLD_KEY);
    else storage?.setItem(RESERVED_FOLD_KEY, JSON.stringify([...folded].sort()));
  } catch {
    /* Folded for this visit, only not remembered. */
  }
}

let current: ReadonlySet<string> | null = null;
const listeners = new Set<() => void>();
const snapshot = () => (current ??= readReservedFolded());
const subscribe = (listen: () => void) => {
  listeners.add(listen);
  return () => void listeners.delete(listen);
};

/** The accounts whose Reserved list is folded on this device. */
export function useReservedFold(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Folds an account's open Reserved list, or opens a folded one, and remembers it. */
export function toggleReservedFold(accountId: string): void {
  const next = new Set(snapshot());
  if (next.has(accountId)) next.delete(accountId);
  else next.add(accountId);
  current = next;
  writeReservedFolded(next);
  for (const listen of listeners) listen();
}

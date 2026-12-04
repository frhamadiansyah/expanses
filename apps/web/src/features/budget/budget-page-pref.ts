import { useSyncExternalStore } from 'react';

/**
 * Which Budget page this device opens on (the Yearly budget, owner 3 Dec 2026): the monthly page until the round
 * button picks the yearly one, then the last one picked. A way of looking, never synced — as the budget's fold is.
 */
export type BudgetPageKind = 'monthly' | 'yearly';

export const BUDGET_PAGE_KEY = 'expanses.budget.page';

/** The page this device keeps. Storage that cannot be read, or holds something else, reads as the monthly page. */
export function readBudgetPage(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): BudgetPageKind {
  try {
    return storage?.getItem(BUDGET_PAGE_KEY) === 'yearly' ? 'yearly' : 'monthly';
  } catch {
    return 'monthly';
  }
}

/** Remembers the page; the monthly one is remembered as nothing. Storage that refuses leaves it for this visit. */
export function writeBudgetPage(page: BudgetPageKind, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    if (page === 'monthly') storage?.removeItem(BUDGET_PAGE_KEY);
    else storage?.setItem(BUDGET_PAGE_KEY, page);
  } catch {
    /* Nothing to do: the page is switched, it is only not remembered. */
  }
}

let current: BudgetPageKind | null = null;
const listeners = new Set<() => void>();
const snapshot = () => (current ??= readBudgetPage());
const subscribe = (listen: () => void) => {
  listeners.add(listen);
  return () => void listeners.delete(listen);
};

export function useBudgetPage(): BudgetPageKind {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function setBudgetPage(page: BudgetPageKind): void {
  current = page;
  writeBudgetPage(page);
  for (const listen of listeners) listen();
}

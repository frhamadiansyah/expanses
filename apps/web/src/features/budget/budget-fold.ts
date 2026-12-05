import { useSyncExternalStore } from 'react';

/**
 * Which parents of the Budget page's tree are folded, on this device (owner, 27 Nov 2026): one fold for Spending and
 * Plan alike, everything open until a heading is tapped. A way of looking at the list, not a fact about the money, so
 * one device's choice and never synced — as Wallet's view is. Kept as the folded categories' ids.
 */
export const BUDGET_FOLD_KEY = 'expanses.budget.folded';

/** The folded ids this device keeps. Storage that cannot be read, or holds something else, reads as all open. */
export function readFolded(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): ReadonlySet<string> {
  try {
    const raw = storage?.getItem(BUDGET_FOLD_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Remembers the fold; all open is remembered as nothing. Storage that refuses leaves it for this visit. */
export function writeFolded(folded: ReadonlySet<string>, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    if (folded.size === 0) storage?.removeItem(BUDGET_FOLD_KEY);
    else storage?.setItem(BUDGET_FOLD_KEY, JSON.stringify([...folded].sort()));
  } catch {
    /* Nothing to do: the list is folded the new way, it is only not remembered. */
  }
}

// One copy for both tabs, so a fold made on Spending is the fold Plan opens with, without a reload.
let current: ReadonlySet<string> | null = null;
const listeners = new Set<() => void>();
const snapshot = () => (current ??= readFolded());
const notify = () => {
  for (const listen of listeners) listen();
};
const onStorage = (event: StorageEvent) => {
  if (event.key !== BUDGET_FOLD_KEY && event.key !== null) return;
  current = readFolded();
  notify();
};
const subscribe = (listen: () => void) => {
  if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  listeners.add(listen);
  return () => {
    listeners.delete(listen);
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
};

export function useBudgetFold(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Folds an open parent, or opens a folded one. */
export function toggleBudgetFold(id: string): void {
  const next = new Set(snapshot());
  if (next.has(id)) next.delete(id);
  else next.add(id);
  current = next;
  writeFolded(next);
  notify();
}

/*
 * The "No budget yet" list's own fold (owner, 27 Nov 2026, mockup section 6): kept apart from the budgeted list's, since
 * it starts the other way — every parent folded until a heading is tapped. Kept as the opened categories' ids, on this
 * device, under its own key.
 */
export const NO_BUDGET_OPEN_KEY = 'expanses.budget.no-budget-open';

function readIds(key: string, storage: Pick<Storage, 'getItem'> | undefined): ReadonlySet<string> {
  try {
    const raw = storage?.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

let opened: ReadonlySet<string> | null = null;
const openListeners = new Set<() => void>();
const openSnapshot = () => (opened ??= readIds(NO_BUDGET_OPEN_KEY, globalThis.localStorage));
const subscribeOpen = (listen: () => void) => {
  openListeners.add(listen);
  return () => void openListeners.delete(listen);
};

/** The "No budget yet" parents opened on this device; every other one is folded. */
export function useNoBudgetOpen(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeOpen, openSnapshot, openSnapshot);
}

/** Opens a folded "No budget yet" parent, or folds an open one, and remembers it. */
export function toggleNoBudgetOpen(id: string): void {
  const next = new Set(openSnapshot());
  if (next.has(id)) next.delete(id);
  else next.add(id);
  opened = next;
  try {
    if (next.size === 0) globalThis.localStorage?.removeItem(NO_BUDGET_OPEN_KEY);
    else globalThis.localStorage?.setItem(NO_BUDGET_OPEN_KEY, JSON.stringify([...next].sort()));
  } catch {
    /* Opened for this visit, only not remembered. */
  }
  for (const listen of openListeners) listen();
}

/*
 * The Plan tab's Fixed budget list's fold (owner, 1 Dec 2026, 2a): the Spending tree's behaviour — everything open until
 * a heading is tapped, remembered on this device — kept under its own key, so folding a category's bills leaves its
 * budgets in Flexible budget as they are.
 */
export const FIXED_FOLD_KEY = 'expanses.budget.fixed-folded';

let fixedFolded: ReadonlySet<string> | null = null;
const fixedListeners = new Set<() => void>();
const fixedSnapshot = () => (fixedFolded ??= readIds(FIXED_FOLD_KEY, globalThis.localStorage));
const subscribeFixed = (listen: () => void) => {
  fixedListeners.add(listen);
  return () => void fixedListeners.delete(listen);
};

/** The Fixed budget headings folded on this device; every other one is open. */
export function useFixedFold(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeFixed, fixedSnapshot, fixedSnapshot);
}

/** Folds an open Fixed budget heading, or opens a folded one, and remembers it. */
export function toggleFixedFold(id: string): void {
  const next = new Set(fixedSnapshot());
  if (next.has(id)) next.delete(id);
  else next.add(id);
  fixedFolded = next;
  try {
    if (next.size === 0) globalThis.localStorage?.removeItem(FIXED_FOLD_KEY);
    else globalThis.localStorage?.setItem(FIXED_FOLD_KEY, JSON.stringify([...next].sort()));
  } catch {
    /* Folded for this visit, only not remembered. */
  }
  for (const listen of fixedListeners) listen();
}

/**
 * The Plan's Sinking funds list's fold (owner, 5 Dec 2026, laid out like Fixed budget): its own memory, kept in the Fixed
 * budget's store under keys of its own (as the Yearly Plan's are), so folding a parent's funds leaves its bills open.
 */
export const sinkingFoldKey = (groupId: string) => `sinking:${groupId}`;

import { useRouter, type LinkProps } from '@tanstack/react-router';
import type { MouseEvent } from 'react';

/**
 * Where each entry of this tab's history points, by its index, so a page's ‹ can tell whether the page it names is
 * the one right under it.
 *
 * A ‹ drawn as a link pushed a fresh copy of the page it goes back to, and a fresh entry is a fresh page: the list came
 * back with its drawers shut, its box let go and at the top, because what a page was showing is kept by the entry it
 * was showing it in (`page-memory`). When the entry under this one is that very page, ‹ steps back to it instead.
 *
 * Only what this tab has seen since it opened is known: a deep link or a reload has nothing behind it here, and its ‹
 * stays the link it always was.
 */
export interface Trail {
  /** The address at each history index, as pathname + search. */
  readonly at: Map<number, string>;
}

type Action = { type: string } | undefined;

export function createTrail(): Trail {
  return { at: new Map() };
}

/**
 * Notes the entry the history is now on. A push starts a new line of history from here, so whatever was ahead of it
 * (a forward step) is gone; every other move only says what the entry it lands on holds.
 */
export function noteEntry(trail: Trail, index: number, address: string, action: Action): void {
  if (action?.type === 'PUSH') for (const at of [...trail.at.keys()]) if (at > index) trail.at.delete(at);
  trail.at.set(index, address);
}

/** The address of the entry right under `index`, when this tab has seen it. */
export function entryUnder(trail: Trail, index: number): string | undefined {
  return index > 0 ? trail.at.get(index - 1) : undefined;
}

const trail = createTrail();

type Location = { pathname: string; search: string; state: unknown };
const indexOf = (location: Location): number => (location.state as { __TSR_index?: number } | null)?.__TSR_index ?? 0;
/** One spelling of an address, however its path was escaped: the browser's location and the router's build differ. */
function plain(address: string): string {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}
const addressOf = (location: Location): string => plain(`${location.pathname}${location.search}`);

/** Starts noting the history's entries; called once, where the router is made. */
export function watchTrail(history: { location: Location; subscribe: (fn: (event: { location: Location; action?: Action }) => void) => () => void }): () => void {
  noteEntry(trail, indexOf(history.location), addressOf(history.location), undefined);
  return history.subscribe(({ location, action }) => noteEntry(trail, indexOf(location), addressOf(location), action));
}

/**
 * The click a ‹ link gives, which steps back through the history when the entry under this one is where the link
 * goes, and otherwise leaves the link to push as it always did. A middle-click, a modified click or a link opened
 * elsewhere is never taken over.
 */
export function useBackStep(to: LinkProps['to'] | undefined, params?: LinkProps['params'], search?: LinkProps['search']) {
  const router = useRouter();
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (!to || event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    const target = router.buildLocation({ to, params, search } as Parameters<typeof router.buildLocation>[0]);
    const under = entryUnder(trail, indexOf(router.history.location));
    if (under === undefined || under !== plain(`${target.pathname}${target.searchStr}`)) return;
    event.preventDefault();
    router.history.back();
  };
}

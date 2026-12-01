import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react';
import { createContext, type PointerEvent as ReactPointerEvent, type ReactNode, useContext, useEffect, useRef } from 'react';
import { cx } from '../../ui';

/**
 * A day's rows that can be put in order by hand: press and hold a row on a phone (or take a row's ≡ handle on a wide
 * screen), drag it up or down, and it stays where it is dropped. Only within the day — the rows of the list it wraps,
 * the ones marked with `reorderAttrs` — because moving to another day is changing the date, which is an edit.
 *
 * Pointer events alone, no drag library. A tap still opens, a sideways swipe still reveals Edit and Delete, and a
 * quick vertical move without the hold still scrolls the page: the hold has to last `HOLD_MS` with the finger nearly
 * still, and anything that moves first, or a scroll that takes the pointer away, lets go of it.
 */

const HOLD_MS = 400;
/** How far a finger may wander during the hold before it is read as a scroll or a swipe instead. */
const SLOP = 8;
/** A click straight after a drop is the drop's own release, never a tap on the row. */
const CLICK_AFTER_DROP_MS = 400;
/** How near the top or bottom of the screen a lifted row starts the list scrolling, and how fast at most (px a frame). */
const EDGE = 80;
const EDGE_SPEED = 14;

/** The nearest ancestor that scrolls up and down, or the page itself. */
function scrollerOf(el: Element): Element {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight) return at;
  }
  return document.scrollingElement ?? document.documentElement;
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/** Where `id` goes when it is moved `by` places among `ids` (a day's movable rows): the new order, or null at an end. */
export function movedBy(ids: readonly string[], id: string, by: -1 | 1): string[] | null {
  const from = ids.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/**
 * Where the row at `from`, dragged `dy` pixels, would land among `rows` (their places as laid out). It passes a row once
 * its leading edge is past that row's middle: its top going up, its bottom going down. (Its centre would do for rows of
 * one height, but a tall group of categories could never pass a short one above it.)
 */
export function landingIndex(rows: readonly { top: number; height: number }[], from: number, dy: number): number {
  const top = rows[from]!.top + dy;
  const bottom = top + rows[from]!.height;
  let to = from;
  for (const [i, row] of rows.entries()) {
    const middle = row.top + row.height / 2;
    if (i < from && top < middle) to = Math.min(to, i);
    if (i > from && bottom > middle) to = Math.max(to, i);
  }
  return to;
}

/** Whether a row in the scope is lifted right now: what the scope's one touch listener reads. */
const Lifted = createContext<{ current: boolean }>({ current: false });

/**
 * Around every day of a list that can be reordered: the ONE touch listener that keeps a held finger from scrolling the
 * page while a row is lifted. React's touch listeners are passive, so it is the element's own, and it is on from the
 * start — a phone decides at the touch's start whether anything may cancel its scroll. One listener on the days'
 * container rather than one per day, and nothing above or around the list, so the rest of the page scrolls exactly as
 * before; it does nothing unless a row is lifted.
 */
export function ReorderScope({ enabled, className, children }: { enabled: boolean; className?: string; children: ReactNode }) {
  const scope = useRef<HTMLDivElement>(null);
  const lifted = useRef(false);
  useEffect(() => {
    const el = scope.current;
    if (!el || !enabled) return;
    const block = (event: TouchEvent) => {
      if (lifted.current && event.cancelable) event.preventDefault();
    };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, [enabled]);
  return (
    <Lifted.Provider value={lifted}>
      <div ref={scope} className={className}>
        {children}
      </div>
    </Lifted.Provider>
  );
}

/**
 * The dropped orders once `order`'s write for `date` has landed: that day's entry goes only while it is still this
 * order — a second drop on the same day, made while the first was writing, holds its own and is that one's to clear.
 */
export function landed(was: Readonly<Record<string, string[]>>, date: string, order: string[]): Record<string, string[]> {
  if (was[date] !== order) return was as Record<string, string[]>;
  const { [date]: _done, ...rest } = was;
  return rest;
}

/** What a movable row carries, so the list finds it. Spread onto the row's `<li>`. */
export const reorderAttrs = (id: string) => ({ 'data-reorder-id': id });

interface Item {
  id: string;
  el: HTMLElement;
  top: number;
  height: number;
}

interface Drag {
  pointerId: number;
  /** Where the pointer went down, and when the row was lifted (`performance.now()`), to tell a late hold from a swipe. */
  startX: number;
  liftedAt: number;
  startY: number;
  items: Item[];
  from: number;
  to: number;
  minDy: number;
  maxDy: number;
  /** The space between two rows (a list of cards has one), so a row stepping aside steps by the lifted one and it. */
  gap: number;
  /** What scrolls the list, and how far it had scrolled at the lift: a drag near an edge scrolls it on (`EDGE`). */
  scroller: Element;
  startScroll: number;
  /** Where the pointer is now, for the scroll to follow while the finger stays still near the edge. */
  lastY: number;
  frame: number;
}

export function DayReorder({
  enabled,
  phone,
  hold = phone,
  onLift,
  onMove,
  className,
  children,
}: {
  enabled: boolean;
  phone: boolean;
  /** Whether pressing and holding a row lifts it, with a finger or a mouse alike. A phone's way by default; a handle always lifts. */
  hold?: boolean;
  /** A row was lifted, by its handle or a hold: the Categories list starts its reorder mode on it. */
  onLift?: (id: string) => void;
  /** The moved row and the day's movable rows in their new order. Called once per drop that changed something. */
  onMove: (movedId: string, order: string[]) => void;
  className?: string;
  children: ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const press = useRef<{ pointerId: number; x: number; y: number; timer: number; item: HTMLElement } | null>(null);
  const drag = useRef<Drag | null>(null);
  const droppedAt = useRef(0);
  const lifted = useContext(Lifted);

  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  /** Puts every row back where its own layout has it, at once or sliding. */
  const settle = (items: readonly Item[], animate: boolean) => {
    for (const { el } of items) {
      el.style.transition = animate && !reducedMotion() ? 'transform 150ms ease' : 'none';
      el.style.transform = '';
      el.style.boxShadow = '';
      el.style.zIndex = '';
      el.style.position = '';
      el.style.background = '';
      el.removeAttribute('data-reorder-lifted');
    }
    if (!animate) {
      // Next frame, so the reset is not itself animated when the transition comes back.
      requestAnimationFrame(() => items.forEach(({ el }) => (el.style.transition = '')));
    }
  };

  const lift = (item: HTMLElement, pointerId: number, clientX: number, clientY: number, liftedAt: number) => {
    const ul = list.current;
    if (!ul) return;
    const items: Item[] = [...ul.querySelectorAll<HTMLElement>('[data-reorder-id]')]
      .filter((el) => el.parentElement === ul)
      .map((el) => {
        const rect = el.getBoundingClientRect();
        return { id: el.dataset.reorderId!, el, top: rect.top, height: rect.height };
      });
    const from = items.findIndex((it) => it.el === item);
    if (from < 0 || items.length < 2) return;
    const moved = items[from]!;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const second = items[1]!;
    drag.current = {
      pointerId,
      startX: clientX,
      liftedAt,
      startY: clientY,
      items,
      from,
      to: from,
      minDy: first.top - moved.top,
      maxDy: last.top + last.height - (moved.top + moved.height),
      gap: Math.max(0, second.top - (first.top + first.height)),
      scroller: scrollerOf(ul),
      startScroll: 0,
      lastY: clientY,
      frame: 0,
    };
    drag.current.startScroll = drag.current.scroller.scrollTop;
    drag.current.frame = requestAnimationFrame(edgeScroll);
    try {
      ul.setPointerCapture(pointerId);
    } catch {
      // The pointer is already gone: the drop comes from pointerup or never, and cancel cleans up.
    }
    const still = reducedMotion();
    for (const it of items) it.el.style.transition = it === moved || still ? 'none' : 'transform 150ms ease';
    moved.el.setAttribute('data-reorder-lifted', '');
    moved.el.style.position = 'relative';
    moved.el.style.zIndex = '10';
    moved.el.style.background = 'var(--ph-surface)';
    moved.el.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.18)';
    moved.el.style.transform = still ? '' : 'scale(1.02)';
    lifted.current = true;
    if (phone) navigator.vibrate?.(10);
    onLift?.(moved.id);
  };

  /**
   * While a row is lifted: near the screen's top or bottom edge the list scrolls on, faster the nearer, and the row
   * stays under the finger. A long list's group can go from the bottom to the top in one drag.
   */
  const edgeScroll = () => {
    const d = drag.current;
    if (!d) return;
    const view = d.scroller === document.scrollingElement || d.scroller === document.documentElement ? { top: 0, bottom: window.innerHeight } : d.scroller.getBoundingClientRect();
    const speed =
      d.lastY < view.top + EDGE ? -Math.ceil(((view.top + EDGE - d.lastY) / EDGE) * EDGE_SPEED) : d.lastY > view.bottom - EDGE ? Math.ceil(((d.lastY - (view.bottom - EDGE)) / EDGE) * EDGE_SPEED) : 0;
    if (speed !== 0) {
      const was = d.scroller.scrollTop;
      d.scroller.scrollTop = was + speed;
      if (d.scroller.scrollTop !== was) follow(d.lastY);
    }
    d.frame = requestAnimationFrame(edgeScroll);
  };

  const follow = (clientY: number) => {
    const d = drag.current;
    if (!d) return;
    d.lastY = clientY;
    // In the list's own terms: what the pointer moved plus what the list scrolled under it since the lift.
    const dy = Math.max(d.minDy, Math.min(d.maxDy, clientY - d.startY + (d.scroller.scrollTop - d.startScroll)));
    const moved = d.items[d.from]!;
    const to = landingIndex(d.items, d.from, dy);
    d.to = to;
    moved.el.style.transform = `translateY(${dy}px)${reducedMotion() ? '' : ' scale(1.02)'}`;
    // The gap: the rows between where it was and where it would land step aside by its height.
    for (const [i, it] of d.items.entries()) {
      if (i === d.from) continue;
      const step = moved.height + d.gap;
      const shift = d.from < to && i > d.from && i <= to ? -step : to < d.from && i >= to && i < d.from ? step : 0;
      it.el.style.transform = shift ? `translateY(${shift}px)` : '';
    }
  };

  const drop = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    cancelAnimationFrame(d.frame);
    lifted.current = false;
    droppedAt.current = Date.now();
    if (d.to === d.from) {
      settle(d.items, true);
      return;
    }
    const ids = d.items.map((it) => it.id);
    const [movedId] = ids.splice(d.from, 1);
    ids.splice(d.to, 0, movedId!);
    // Without sliding: the list is redrawn in the new order in this same event, so the rows must stand still in it.
    settle(d.items, false);
    onMove(movedId!, ids);
  };

  const abandon = () => {
    cancelPress();
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    cancelAnimationFrame(d.frame);
    lifted.current = false;
    try {
      list.current?.releasePointerCapture(d.pointerId);
    } catch {
      // Not captured, or already released.
    }
    settle(d.items, true);
  };

  useEffect(() => abandon, []); // eslint-disable-line react-hooks/exhaustive-deps


  const start = (event: ReactPointerEvent<HTMLUListElement>) => {
    if (!enabled || event.button !== 0 || drag.current) return;
    const target = event.target as Element;
    const item = target.closest<HTMLElement>('[data-reorder-id]');
    if (!item || item.parentElement !== list.current) return;
    if (target.closest('[data-reorder-handle]')) {
      // The handle lifts at once: it is there for nothing else.
      event.preventDefault();
      // Lifted as it went down: no later move is older than that.
      lift(item, event.pointerId, event.clientX, event.clientY, event.timeStamp);
      return;
    }
    if (!hold) return;
    cancelPress();
    const { pointerId, clientX, clientY } = event;
    press.current = {
      pointerId,
      x: clientX,
      y: clientY,
      item,
      timer: window.setTimeout(() => {
        const held = press.current;
        press.current = null;
        if (held) lift(held.item, held.pointerId, held.x, held.y, performance.now());
      }, HOLD_MS),
    };
  };

  return (
    <ul
      ref={list}
      className={className}
      // A long press would otherwise select the row's words or open the system's menu over it.
      style={enabled && hold ? { WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' } : undefined}
      onPointerDownCapture={start}
      onPointerMoveCapture={(event) => {
        const d = drag.current;
        if (d && event.pointerId === d.pointerId) {
          // A move made before the hold ran out, delivered late by a busy page: it was a swipe or a scroll, never a drag.
          if (event.timeStamp < d.liftedAt && Math.hypot(event.clientX - d.startX, event.clientY - d.startY) > SLOP) {
            abandon();
            return;
          }
          // The row's own swipe never sees a move that is a drag.
          event.stopPropagation();
          follow(event.clientY);
          return;
        }
        const p = press.current;
        if (p && event.pointerId === p.pointerId && Math.hypot(event.clientX - p.x, event.clientY - p.y) > SLOP) cancelPress();
      }}
      onPointerUpCapture={(event) => {
        cancelPress();
        if (drag.current && event.pointerId === drag.current.pointerId) drop();
      }}
      onPointerCancelCapture={abandon}
      onLostPointerCapture={(event) => {
        if (drag.current && event.pointerId === drag.current.pointerId) drop();
      }}
      onClickCapture={(event) => {
        if (Date.now() - droppedAt.current < CLICK_AFTER_DROP_MS) {
          event.stopPropagation();
          event.preventDefault();
        }
      }}
      onContextMenu={(event) => {
        if (enabled && hold) event.preventDefault();
      }}
    >
      {children}
    </ul>
  );
}

/**
 * A wide screen's way to move a row: the ≡ handle to drag (or, focused, ↑ and ↓), and Move up and Move down for
 * anyone who would rather not drag. Shown on the row's hover or focus, like its pencil.
 */
export function ReorderControls({
  description,
  onMove,
  first,
  last,
}: {
  description: string;
  onMove: (by: -1 | 1) => void;
  /** The day's top row cannot go up, nor its bottom row down. */
  first: boolean;
  last: boolean;
}) {
  const button = 'rounded p-0.5 text-slate-400 disabled:cursor-default disabled:text-slate-200 disabled:hover:bg-transparent opacity-0 hover:bg-slate-100 hover:text-slate-900 focus-visible:opacity-100 group-hover:opacity-100 focus-visible:outline-2 focus-visible:outline-slate-900';
  return (
    // Its own clicks are never the row's: the row's click opens the editor.
    <span className="hidden shrink-0 items-center gap-0.5 md:flex" onClick={(event) => event.stopPropagation()}>
      <button type="button" className={button} title="Move up" aria-label={`Move ${description} up`} disabled={first} onClick={() => onMove(-1)}>
        <ChevronUp size={16} aria-hidden />
      </button>
      <button type="button" className={button} title="Move down" aria-label={`Move ${description} down`} disabled={last} onClick={() => onMove(1)}>
        <ChevronDown size={16} aria-hidden />
      </button>
      <button
        type="button"
        data-reorder-handle=""
        title="Drag to reorder within the day"
        aria-label={`Reorder ${description}`}
        className={cx(button, 'cursor-grab touch-none active:cursor-grabbing')}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          onMove(event.key === 'ArrowUp' ? -1 : 1);
        }}
      >
        <GripVertical size={16} aria-hidden />
      </button>
    </span>
  );
}

/**
 * Hold and move, as Apple Wallet puts its cards in order: press and hold a card (`HOLD_MS`, the finger or the mouse
 * nearly still), it lifts — a touch larger — and follows the pointer; the cards between where it was and where it would
 * land slide aside into the gap; let go and it stays there. The same gesture in every layout: up and down a pile, to
 * any cell of a grid, left and right along a strip.
 *
 * Pointer events alone, no drag library, after `DayReorder`. A tap still opens the card, and a scroll or a swipe that
 * starts before the hold has run out is still a scroll: anything that moves more than `SLOP` first, or a pointer the
 * browser takes away to pan, lets go of the press.
 *
 * The pure parts — where a lifted card lands, and the order it makes — are here and tested on their own; the gesture
 * is `useHoldMove`.
 */

import { type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type DragEvent as ReactDragEvent, useEffect, useRef } from 'react';

export const HOLD_MS = 400;
/** How far a pointer may wander during the hold before it is read as a scroll or a swipe instead. */
export const SLOP = 8;
/**
 * The click a hold's release makes is never a tap on the card: the first click after a drop is swallowed, unless a new
 * press came first (a fresh tap) or this long has passed.
 */
const CLICK_AFTER_DROP_MS = 600;
/** How near the scroller's edge a lifted card starts it scrolling, and how fast at most (px a frame). */
const EDGE = 64;
const EDGE_SPEED = 14;
/** How much larger a lifted card is drawn. */
export const LIFT_SCALE = 1.04;

/** Which way the cards are laid out: a pile or a list (`y`), a strip (`x`), or a grid (`both`). */
export type HoldAxis = 'x' | 'y' | 'both';

export interface Slot {
  x: number;
  y: number;
}

/**
 * The slot a card lifted from `from` and moved by (`dx`, `dy`) is nearest to, measured from its top-left corner to each
 * slot's, along the layout's own axis (both, in a grid). Every slot is a place a card rests in at the lift.
 */
export function nearestSlot(slots: readonly Slot[], from: number, dx: number, dy: number, axis: HoldAxis): number {
  const at = slots[from]!;
  const x = at.x + (axis === 'y' ? 0 : dx);
  const y = at.y + (axis === 'x' ? 0 : dy);
  let best = from;
  let bestDistance = Infinity;
  for (const [index, slot] of slots.entries()) {
    const distance = Math.hypot(axis === 'y' ? 0 : slot.x - x, axis === 'x' ? 0 : slot.y - y);
    if (distance < bestDistance - 0.5) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}

/** `keys` with the one at `from` taken out and put at `to`. */
export function movedTo<T>(keys: readonly T[], from: number, to: number): T[] {
  const next = [...keys];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}

/**
 * Where each card stands while one is lifted from `from` over `to`: the index of the slot each card is drawn in. The
 * lifted card itself follows the pointer, so its own entry is `to`.
 */
export function slotsWhileMoving(count: number, from: number, to: number): number[] {
  const order = movedTo(
    Array.from({ length: count }, (_, index) => index),
    from,
    to,
  );
  const at = new Array<number>(count);
  order.forEach((card, slot) => (at[card] = slot));
  return at;
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/** The nearest ancestor that scrolls along `axis`, or the page itself. */
function scrollerOf(el: Element, axis: HoldAxis): Element {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const style = getComputedStyle(at);
    const overflow = axis === 'x' ? style.overflowX : style.overflowY;
    const room = axis === 'x' ? at.scrollWidth > at.clientWidth : at.scrollHeight > at.clientHeight;
    if ((overflow === 'auto' || overflow === 'scroll') && room) return at;
  }
  return document.scrollingElement ?? document.documentElement;
}

const isPage = (el: Element) => el === document.scrollingElement || el === document.documentElement;

interface Item {
  id: string;
  el: HTMLElement;
  slot: Slot;
}

interface Drag {
  pointerId: number;
  start: Slot;
  liftedAt: number;
  items: Item[];
  from: number;
  to: number;
  scroller: Element;
  startScroll: Slot;
  last: Slot;
  frame: number;
}

/**
 * The attribute that marks one movable card inside the container, and carries its key. A `group` keeps a card among its
 * own: lifted, it moves only among the cards of the same group, the others standing still (Mac Wallet's faces, each
 * kept in what it is — bank accounts, cash, credit cards).
 */
export const holdAttrs = (id: string, group?: string) => (group === undefined ? { 'data-hold-id': id } : { 'data-hold-id': id, 'data-hold-group': group });

/**
 * The gesture, for a container whose movable cards carry `holdAttrs(key)`. Returns the container's ref and the
 * handlers to spread on it. `onMove` hears the moved card's key and the cards' new order, once a drop that changed
 * something; nothing is written by the gesture itself.
 *
 * While a card is lifted the page — or the strip — does not scroll under the finger (one touch listener, on from the
 * start, as a phone decides at a touch's start whether its scroll may be cancelled), and near the scroller's edge it
 * scrolls on by itself, so a card can travel past the screen's edge in one move.
 */
export function useHoldMove<T extends HTMLElement>({ enabled, axis, onMove, onLift }: { enabled: boolean; axis: HoldAxis; onMove: (moved: string, order: string[]) => void; onLift?: () => void }) {
  const container = useRef<T>(null);
  const press = useRef<{ pointerId: number; x: number; y: number; timer: number; item: HTMLElement } | null>(null);
  const drag = useRef<Drag | null>(null);
  const droppedAt = useRef(0);
  // A drop's own click is still to come.
  const swallow = useRef(false);
  const lifted = useRef(false);
  // The newest `onMove`: the gesture outlives the render it started in.
  const moved = useRef(onMove);
  moved.current = onMove;

  // One touch listener that keeps a held finger from scrolling while a card is lifted. React's are passive.
  useEffect(() => {
    const el = container.current;
    if (!el || !enabled) return;
    const block = (event: TouchEvent) => {
      if (lifted.current && event.cancelable) event.preventDefault();
    };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, [enabled]);

  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  /** Every card back where its own layout has it, at once or sliding. */
  const settle = (d: Drag, animate: boolean) => {
    for (const { el } of d.items) {
      el.style.transition = animate && !reducedMotion() ? 'transform 180ms ease' : 'none';
      el.style.transform = '';
      el.style.zIndex = el.dataset.holdZ ?? '';
      delete el.dataset.holdZ;
      el.removeAttribute('data-hold-lifted');
    }
    if (d.scroller instanceof HTMLElement && !isPage(d.scroller)) d.scroller.style.scrollSnapType = '';
    const reset = () => d.items.forEach(({ el }) => (el.style.transition = ''));
    if (animate) window.setTimeout(reset, 200);
    else requestAnimationFrame(reset);
  };

  const lift = (item: HTMLElement, pointerId: number, x: number, y: number, liftedAt: number) => {
    const root = container.current;
    if (!root) return;
    // Only the lifted card's own group moves, when the cards are grouped.
    const group = item.dataset.holdGroup;
    const items: Item[] = [...root.querySelectorAll<HTMLElement>('[data-hold-id]')].filter((el) => el.dataset.holdGroup === group).map((el) => {
      const rect = el.getBoundingClientRect();
      return { id: el.dataset.holdId!, el, slot: { x: rect.left, y: rect.top } };
    });
    const from = items.findIndex((it) => it.el === item);
    if (from < 0 || items.length < 2) return;
    const scroller = scrollerOf(root, axis === 'x' ? 'x' : 'y');
    drag.current = {
      pointerId,
      start: { x, y },
      liftedAt,
      items,
      from,
      to: from,
      scroller,
      startScroll: { x: scroller.scrollLeft, y: scroller.scrollTop },
      last: { x, y },
      frame: 0,
    };
    // A strip that snaps would pull the card's neighbours back under it as it scrolls by itself.
    if (scroller instanceof HTMLElement && !isPage(scroller)) scroller.style.scrollSnapType = 'none';
    drag.current.frame = requestAnimationFrame(edgeScroll);
    try {
      root.setPointerCapture(pointerId);
    } catch {
      // The pointer is already gone: the drop comes from pointerup or never, and cancel cleans up.
    }
    const still = reducedMotion();
    const top = String(Math.max(19, items.length + 2));
    for (const it of items) {
      it.el.style.transition = it.el === item || still ? 'none' : 'transform 180ms ease';
      it.el.dataset.holdZ = it.el.style.zIndex;
    }
    item.setAttribute('data-hold-lifted', '');
    item.style.zIndex = top;
    item.style.transform = still ? '' : `scale(${LIFT_SCALE})`;
    lifted.current = true;
    navigator.vibrate?.(10);
    onLift?.();
  };

  /** Near the scroller's edge the cards scroll on by themselves, faster the nearer, and the card stays under the pointer. */
  const edgeScroll = () => {
    const d = drag.current;
    if (!d) return;
    const view = isPage(d.scroller) ? { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight } : d.scroller.getBoundingClientRect();
    // Faster the nearer the edge, and no faster than `EDGE_SPEED` past it.
    const pace = (into: number) => Math.ceil(Math.min(1, into / EDGE) * EDGE_SPEED);
    const speed = (at: number, low: number, high: number) => (at < low + EDGE ? -pace(low + EDGE - at) : at > high - EDGE ? pace(at - (high - EDGE)) : 0);
    const by = axis === 'x' ? { x: speed(d.last.x, view.left, view.right), y: 0 } : { x: 0, y: speed(d.last.y, view.top, view.bottom) };
    if (by.x !== 0 || by.y !== 0) {
      const was = { x: d.scroller.scrollLeft, y: d.scroller.scrollTop };
      if (by.x) d.scroller.scrollLeft = was.x + by.x;
      if (by.y) d.scroller.scrollTop = was.y + by.y;
      if (d.scroller.scrollLeft !== was.x || d.scroller.scrollTop !== was.y) follow(d.last.x, d.last.y);
    }
    d.frame = requestAnimationFrame(edgeScroll);
  };

  const follow = (x: number, y: number) => {
    const d = drag.current;
    if (!d) return;
    d.last = { x, y };
    // In the cards' own terms: what the pointer moved, plus what scrolled under it since the lift.
    const dx = axis === 'y' ? 0 : x - d.start.x + (d.scroller.scrollLeft - d.startScroll.x);
    const dy = axis === 'x' ? 0 : y - d.start.y + (d.scroller.scrollTop - d.startScroll.y);
    const slots = d.items.map((it) => it.slot);
    d.to = nearestSlot(slots, d.from, dx, dy, axis);
    const still = reducedMotion();
    d.items[d.from]!.el.style.transform = `translate(${dx}px, ${dy}px)${still ? '' : ` scale(${LIFT_SCALE})`}`;
    // The others step aside: each drawn in the slot it would have once the card is dropped where it is.
    const at = slotsWhileMoving(d.items.length, d.from, d.to);
    for (const [index, it] of d.items.entries()) {
      if (index === d.from) continue;
      const slot = slots[at[index]!]!;
      const sx = slot.x - it.slot.x;
      const sy = slot.y - it.slot.y;
      it.el.style.transform = sx || sy ? `translate(${sx}px, ${sy}px)` : '';
    }
  };

  const drop = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    cancelAnimationFrame(d.frame);
    lifted.current = false;
    droppedAt.current = Date.now();
    swallow.current = true;
    if (d.to === d.from) {
      settle(d, true);
      return;
    }
    const order = movedTo(
      d.items.map((it) => it.id),
      d.from,
      d.to,
    );
    // Without sliding: the cards are drawn again in the new order in this same event, so they must stand still in it.
    settle(d, false);
    moved.current(d.items[d.from]!.id, order);
  };

  const abandon = () => {
    cancelPress();
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    cancelAnimationFrame(d.frame);
    lifted.current = false;
    try {
      container.current?.releasePointerCapture(d.pointerId);
    } catch {
      // Not captured, or already released.
    }
    settle(d, true);
  };

  useEffect(() => abandon, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handlers = {
    onPointerDownCapture: (event: ReactPointerEvent<T>) => {
      // A new press: the click it makes is its own, a fresh tap.
      if (!drag.current) swallow.current = false;
      if (!enabled || event.button !== 0 || drag.current) return;
      const target = event.target as Element;
      // A card's own Move buttons are buttons, never the start of a hold.
      if (target.closest('[data-hold-skip]')) return;
      const item = target.closest<HTMLElement>('[data-hold-id]');
      if (!item || !container.current?.contains(item)) return;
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
    },
    onPointerMoveCapture: (event: ReactPointerEvent<T>) => {
      const d = drag.current;
      if (d && event.pointerId === d.pointerId) {
        // A move made before the hold ran out, delivered late by a busy page: it was a swipe or a scroll, never a move.
        if (event.timeStamp < d.liftedAt && Math.hypot(event.clientX - d.start.x, event.clientY - d.start.y) > SLOP) {
          abandon();
          return;
        }
        event.stopPropagation();
        follow(event.clientX, event.clientY);
        return;
      }
      const p = press.current;
      if (p && event.pointerId === p.pointerId && Math.hypot(event.clientX - p.x, event.clientY - p.y) > SLOP) cancelPress();
    },
    onPointerUpCapture: (event: ReactPointerEvent<T>) => {
      cancelPress();
      if (drag.current && event.pointerId === drag.current.pointerId) drop();
    },
    onPointerCancelCapture: abandon,
    onLostPointerCapture: (event: ReactPointerEvent<T>) => {
      if (drag.current && event.pointerId === drag.current.pointerId) drop();
    },
    onClickCapture: (event: ReactMouseEvent<T>) => {
      // The release of a hold is never a tap: it neither opens the card nor scrolls the strip to it. A click from the
      // keyboard (no pointer, `detail` 0) is never a release.
      if (!swallow.current) return;
      swallow.current = false;
      if (event.detail !== 0 && Date.now() - droppedAt.current < CLICK_AFTER_DROP_MS) {
        event.stopPropagation();
        event.preventDefault();
      }
    },
    onContextMenu: (event: ReactMouseEvent<T>) => {
      // A long press would otherwise open the system's menu over the card.
      if (enabled && (press.current || drag.current || (swallow.current && Date.now() - droppedAt.current < CLICK_AFTER_DROP_MS))) event.preventDefault();
    },
    onDragStart: (event: ReactDragEvent<T>) => {
      // A card is a link: a mouse held on it would otherwise start dragging the link itself, and take the pointer away.
      if (enabled) event.preventDefault();
    },
  };
  // A long press would otherwise select the card's words or open the link's preview over it.
  const style = enabled ? ({ WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' } as const) : undefined;
  return { ref: container, handlers, style };
}

import { useSyncExternalStore } from 'react';

/**
 * The Expense ring's shape (Settings › Categories › Colours, owner 28 Nov 2026, R2): Pills — round-ended slices with air
 * between them, the tiny ones lifted to the shortest pill — or Thin, one continuous thinner ring with every slice at
 * its true size.
 *
 * Like the palette it is a way of looking, so each device keeps its own in localStorage and it is never synced. Pills,
 * the look the app always had, is remembered as nothing.
 */
export type RingShape = 'pills' | 'thin';

export const RING_SHAPE_KEY = 'expanses.ring-shape';
export const DEFAULT_RING_SHAPE: RingShape = 'pills';

const isRingShape = (value: unknown): value is RingShape => value === 'pills' || value === 'thin';

/** The shape this device keeps. Storage that cannot be read, or holds something else, reads as Pills. */
export function readRingShape(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): RingShape {
  try {
    const raw = storage?.getItem(RING_SHAPE_KEY);
    return isRingShape(raw) ? raw : DEFAULT_RING_SHAPE;
  } catch {
    return DEFAULT_RING_SHAPE;
  }
}

/** Remembers the shape; Pills is remembered as nothing. Storage that refuses leaves it for this visit. */
export function writeRingShape(shape: RingShape, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    if (shape === DEFAULT_RING_SHAPE) storage?.removeItem(RING_SHAPE_KEY);
    else storage?.setItem(RING_SHAPE_KEY, shape);
  } catch {
    /* Drawn in the new shape all the same; it is only not remembered. */
  }
}

// One copy for the whole app, so a pick on the Colours page redraws every open ring at once.
let shape: RingShape | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listen of listeners) listen();
};
const onStorage = (event: StorageEvent) => {
  if (event.key !== RING_SHAPE_KEY && event.key !== null) return;
  shape = readRingShape();
  notify();
};

export function subscribeRingShape(listen: () => void): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  listeners.add(listen);
  return () => {
    listeners.delete(listen);
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** The shape rings are drawn in right now. */
export const currentRingShape = (): RingShape => (shape ??= readRingShape());

/** The shape rings are drawn in, kept current as it is picked. */
export function useRingShape(): RingShape {
  return useSyncExternalStore(subscribeRingShape, currentRingShape, currentRingShape);
}

/** Draws every ring in this shape, on this device, from now on. */
export function setRingShape(next: RingShape): void {
  shape = next;
  writeRingShape(next);
  notify();
}

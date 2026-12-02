import { useSyncExternalStore } from 'react';

/**
 * The shape every chart in the app is drawn in (Settings › Categories › Colours › Chart shape, owner 2 Dec 2026):
 *
 * - Pills, the look the app always had: thicker strokes and bars, round ends, a little air between pieces.
 * - Thin: thinner strokes and bars, square ends, hairline gaps; a gauge's knob is a short tick, a line has a dot on its
 *   last point only and sharp corners, a key's swatches are square.
 *
 * Like the palette it is a way of looking, so each device keeps its own in localStorage and it is never synced. Pills is
 * remembered as nothing. The key is the one the Expense ring's shape was kept under (28 Nov 2026), so a device that
 * picked Thin then still reads Thin.
 *
 * Components never decide the look themselves: they take the shape from `useChartShape` and ask the helpers below how
 * thick, how round and how far apart, giving the Pills figure they draw today.
 */
export type ChartShape = 'pills' | 'thin';

export const CHART_SHAPE_KEY = 'expanses.ring-shape';
export const DEFAULT_CHART_SHAPE: ChartShape = 'pills';

const isChartShape = (value: unknown): value is ChartShape => value === 'pills' || value === 'thin';

/** The shape this device keeps. Storage that cannot be read, or holds something else, reads as Pills. */
export function readChartShape(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): ChartShape {
  try {
    const raw = storage?.getItem(CHART_SHAPE_KEY);
    return isChartShape(raw) ? raw : DEFAULT_CHART_SHAPE;
  } catch {
    return DEFAULT_CHART_SHAPE;
  }
}

/** Remembers the shape; Pills is remembered as nothing. Storage that refuses leaves it for this visit. */
export function writeChartShape(shape: ChartShape, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    if (shape === DEFAULT_CHART_SHAPE) storage?.removeItem(CHART_SHAPE_KEY);
    else storage?.setItem(CHART_SHAPE_KEY, shape);
  } catch {
    /* Drawn in the new shape all the same; it is only not remembered. */
  }
}

// One copy for the whole app, so a pick on the Colours page redraws every open chart at once.
let shape: ChartShape | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listen of listeners) listen();
};
const onStorage = (event: StorageEvent) => {
  if (event.key !== CHART_SHAPE_KEY && event.key !== null) return;
  shape = readChartShape();
  notify();
};

export function subscribeChartShape(listen: () => void): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  listeners.add(listen);
  return () => {
    listeners.delete(listen);
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** The shape charts are drawn in right now. */
export const currentChartShape = (): ChartShape => (shape ??= readChartShape());

/** The shape charts are drawn in, kept current as it is picked. */
export function useChartShape(): ChartShape {
  return useSyncExternalStore(subscribeChartShape, currentChartShape, currentChartShape);
}

/** Draws every chart in this shape, on this device, from now on. */
export function setChartShape(next: ChartShape): void {
  shape = next;
  writeChartShape(next);
  notify();
}

/* The look, asked by every chart. Each takes the Pills figure the chart draws today and gives it back in the shape. */

/** A stroke's ends: round in Pills, square (cut at the point) in Thin. */
export const capFor = (shape: ChartShape): 'round' | 'butt' => (shape === 'thin' ? 'butt' : 'round');

/** A line's corners: round in Pills, sharp in Thin. */
export const joinFor = (shape: ChartShape): 'round' | 'miter' => (shape === 'thin' ? 'miter' : 'round');

/** A ring's or a gauge's thickness: twelve fifteenths of the Pills one in Thin (owner, R2, 28 Nov 2026). */
export const ringWidth = (shape: ChartShape, pills: number): number => (shape === 'thin' ? (pills * 12) / 15 : pills);

/** A line's thickness — a chart's line, a dashed guide: half the Pills one in Thin, a fine line. */
export const lineWidth = (shape: ChartShape, pills: number): number => (shape === 'thin' ? pills / 2 : pills);

/**
 * A bar's thickness — the height of a bar across the page, the width of a bar up a chart: about three fifths of the
 * Pills one in Thin (8 → 5, 24 → 14.5), to the half unit, never under 2 so it still reads as a bar, and never wider
 * than the Pills one.
 */
export const barThickness = (shape: ChartShape, pills: number): number => (shape === 'thin' ? Math.min(pills, Math.max(2, Math.round(pills * 0.6 * 2) / 2)) : pills);

/** How round a bar's ends are, for a bar `thickness` thick: fully round in Pills, square in Thin. */
export const barRadius = (shape: ChartShape, thickness: number): number => (shape === 'thin' ? 0 : thickness / 2);

/** A bar's corner drawn at `pills` in Pills (a bar rounded less than fully): square in Thin. */
export const cornerFor = (shape: ChartShape, pills: number): number => (shape === 'thin' ? 0 : pills);

/** The air between two pieces of a bar or a ring: the Pills air, or a hairline in Thin. */
export const pieceGap = (shape: ChartShape, pills: number): number => (shape === 'thin' ? Math.min(1, pills) : pills);

/** How round a key's colour swatch is, `size` across: a dot in Pills, a square in Thin. */
export const swatchRadius = (shape: ChartShape, size: number): number => (shape === 'thin' ? 0 : size / 2);

/** A dot's radius on a chart's line: the Pills one, or about two thirds of it in Thin. */
export const dotRadius = (shape: ChartShape, pills: number): number => (shape === 'thin' ? Math.round(pills * 0.65 * 10) / 10 : pills);

/** A guide's thickness — a dashed figure over bars, an average: a little finer in Thin, never under a hairline. */
export const guideWidth = (shape: ChartShape, pills: number): number => (shape === 'thin' ? Math.max(1, Math.min(pills, pills * 0.8)) : pills);

/**
 * A bar across the page drawn `pills` high in Pills, fully rounded: the track's and the fill's styles in the shape, for a
 * bar drawn out of boxes rather than paint.
 */
export function barLook(shape: ChartShape, pills: number): { track: { height: number; borderRadius: number }; fill: { borderRadius: number } } {
  const radius = barRadius(shape, 99);
  return { track: { height: barThickness(shape, pills), borderRadius: radius }, fill: { borderRadius: radius } };
}

/** Whether a line's point at `index` of `count` gets a dot: every one in Pills, the last only in Thin. */
export const dotAt = (shape: ChartShape, index: number, count: number): boolean => shape === 'pills' || index === count - 1;

import { type ChartShape, ringWidth } from '../../ui/chart-shape';

/**
 * The ring's arithmetic, kept apart from its drawing so it can be checked: how many slices it draws, which of them are
 * named, how much of the circle each gets in either shape, and where the names go so two never sit on each other.
 */

/** The categories a ring draws in their own colours; the rest are gathered into one grey slice (owner, 28 Nov 2026). */
export const RING_SLICES = 10;

/** The categories named against the ring: the biggest ones, never the grey slice, with no share too small to name. */
export const NAMED_SLICES = 8;

/** How far apart two names on the same side of the ring are kept, top to top. */
export const LABEL_GAP = 24;

/**
 * How much of the circle each slice gets, so that every one is long enough to be drawn as a pill.
 *
 * A share too small for that is lifted to the shortest pill, and the angle it needs is taken from the others in
 * proportion to their size: the small slices stop being to scale, which the label and the rows below make good.
 */
export function pillSweeps(shares: readonly number[], round: number, least: number): number[] {
  const sum = shares.reduce((total, share) => total + share, 0);
  if (sum <= 0) return shares.map(() => 0);
  const lifted = new Set<number>();
  // Lifting one slice shrinks the rest, which can push another under the floor; settle until nothing moves.
  for (let pass = 0; pass <= shares.length; pass += 1) {
    const kept = shares.reduce((total, share, index) => total + (lifted.has(index) ? 0 : share), 0);
    const room = round - least * lifted.size;
    let moved = false;
    shares.forEach((share, index) => {
      if (!lifted.has(index) && kept > 0 && (share / kept) * room < least) {
        lifted.add(index);
        moved = true;
      }
    });
    if (!moved) break;
  }
  const kept = shares.reduce((total, share, index) => total + (lifted.has(index) ? 0 : share), 0);
  const room = Math.max(0, round - least * lifted.size);
  return shares.map((share, index) => (lifted.has(index) ? least : kept > 0 ? (share / kept) * room : 0));
}

/** How a ring of one shape is drawn: its radius and thickness in the drawing's units, and its angles in radians. */
export interface RingLook {
  shape: ChartShape;
  radius: number;
  width: number;
  /** The air between two slices. */
  air: number;
  /** How far a slice is pulled in at each end by its round cap. */
  cap: number;
  /** The shortest a slice may be; nought draws every slice at its true size. */
  floor: number;
  linecap: 'round' | 'butt';
}

/** The big ring's outer edge, in the drawing's units: the same in either shape, so the names sit in the same place. */
const EDGE = 100;
/** Today's thickness; Thin is twelve fifteenths of it. */
const PILL_WIDTH = 24;
/** The small picture of the ring on the Colours page (a 90-unit square), as R2 draws it. */
const SMALL = { pills: { radius: 30, width: 8, air: 4, floorPad: 3 }, thin: { radius: 31, width: 6, air: 1.6 } } as const;

/**
 * The ring's look in a shape. `count` is how many slices it draws — a lone slice is the whole circle, with no air to
 * leave — and `size` is the Cashflow-sized ring or the Colours page's small picture of it.
 */
export function ringLook(shape: ChartShape, count = 2, size: 'large' | 'small' = 'large'): RingLook {
  const many = count > 1;
  if (size === 'small') {
    if (shape === 'thin') {
      const { radius, width, air } = SMALL.thin;
      return { shape, radius, width, air: many ? air / radius : 0, cap: 0, floor: 0, linecap: 'butt' };
    }
    const { radius, width, air, floorPad } = SMALL.pills;
    return { shape, radius, width, air: many ? air / radius : 0, cap: width / 2 / radius, floor: many ? (width + floorPad) / radius : 0, linecap: 'round' };
  }
  if (shape === 'thin') {
    // One continuous ring: thinner, butt ends, and gaps of about 2.4 units at a radius of 66 (D1b) — the same angle here.
    const width = ringWidth('thin', PILL_WIDTH);
    return { shape, radius: EDGE - width / 2, width, air: many ? 2.4 / 66 : 0, cap: 0, floor: 0, linecap: 'butt' };
  }
  const radius = EDGE - PILL_WIDTH / 2;
  // Every slice keeps the same air around it, and is pulled in by its own round cap so a tiny one cannot spill into its
  // neighbour; the shortest pill is a little longer than the ring is thick.
  return { shape, radius, width: PILL_WIDTH, air: many ? 7 / radius : 0, cap: PILL_WIDTH / 2 / radius, floor: many ? (PILL_WIDTH + 6) / radius : 0, linecap: 'round' };
}

/** How much of the circle each slice gets, its air left out: lifted to the shortest pill in Pills, true to size in Thin. */
export function ringSweeps(shares: readonly number[], look: RingLook): number[] {
  const round = Math.PI * 2 - look.air * shares.length;
  if (look.floor > 0) return pillSweeps(shares, round, look.floor);
  const sum = shares.reduce((total, share) => total + share, 0);
  return shares.map((share) => (sum > 0 ? (share / sum) * round : 0));
}

/** The slices named against the ring, by place: the eight biggest that are not the grey "smaller categories" slice. */
export function namedSlices(slices: readonly { totalMinor: number; grey?: boolean }[], most = NAMED_SLICES): Set<number> {
  const order = slices
    .map((slice, index) => ({ index, totalMinor: slice.totalMinor, grey: slice.grey ?? false }))
    .filter((slice) => !slice.grey && slice.totalMinor > 0)
    .sort((a, b) => b.totalMinor - a.totalMinor || a.index - b.index);
  return new Set(order.slice(0, most).map((slice) => slice.index));
}

/**
 * Where each name goes up and down, so two on the same side are never closer than `gap`: the lower of two is pushed
 * down, and a run pushed past `bottom` is lifted back up from there, so the lowest name is never cut off.
 */
export function spreadLabels(labels: readonly { y: number; right: boolean }[], { gap = LABEL_GAP, top, bottom }: { gap?: number; top: number; bottom: number }): number[] {
  const out = labels.map((label) => label.y);
  for (const side of [true, false]) {
    const run = labels.map((label, index) => ({ index, label })).filter(({ label }) => label.right === side).sort((a, b) => a.label.y - b.label.y || a.index - b.index);
    for (let at = 1; at < run.length; at += 1) out[run[at]!.index] = Math.max(out[run[at]!.index]!, out[run[at - 1]!.index]! + gap);
    for (let at = run.length - 1; at >= 0; at -= 1) {
      const below = at === run.length - 1 ? bottom : out[run[at + 1]!.index]! - gap;
      out[run[at]!.index] = Math.max(top, Math.min(out[run[at]!.index]!, below));
    }
  }
  return out;
}

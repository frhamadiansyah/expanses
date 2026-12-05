/*
 * The drawing of the gauge's arc (V4b, owner 2 Dec 2026; ends and stripes fixed 3 Dec 2026), worked out apart from the
 * component so it is tested on its own. An arc's angles run clockwise from twelve; `Ring` says where the arc's middle
 * line runs and how thick it is.
 */

export interface Ring {
  cx: number;
  cy: number;
  /** The middle line's radius. */
  r: number;
  /** How thick the arc is. */
  width: number;
}

const f = (n: number) => Number(n.toFixed(3));

/** Where a point sits on a circle, measured clockwise from twelve. */
export function point(cx: number, cy: number, r: number, angle: number): [number, number] {
  return [f(cx + r * Math.cos(angle - Math.PI / 2)), f(cy + r * Math.sin(angle - Math.PI / 2))];
}

/** The open arc from `from` to `to`, for a stroke. */
export function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const [x1, y1] = point(cx, cy, r, from);
  const [x2, y2] = point(cx, cy, r, to);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
}

/** The arc's own outline from `from` to `to` (an annular piece, cut straight across at both ends), as a shape. */
export function band({ cx, cy, r, width }: Ring, from: number, to: number): string {
  const half = width / 2;
  const big = to - from > Math.PI ? 1 : 0;
  const [ox1, oy1] = point(cx, cy, r + half, from);
  const [ox2, oy2] = point(cx, cy, r + half, to);
  const [ix2, iy2] = point(cx, cy, r - half, to);
  const [ix1, iy1] = point(cx, cy, r - half, from);
  return `M ${ox1} ${oy1} A ${r + half} ${r + half} 0 ${big} 1 ${ox2} ${oy2} L ${ix2} ${iy2} A ${r - half} ${r - half} 0 ${big} 0 ${ix1} ${iy1} Z`;
}

/**
 * A round end: the half disc across the arc at `angle`, bulging `before` it (anticlockwise, a piece's start) or `after`
 * it (a piece's end). Its straight side sits half a unit inside the piece, so no hairline seam shows between the two.
 */
export function halfDisc({ cx, cy, r, width }: Ring, angle: number, side: 'before' | 'after'): string {
  const half = width / 2;
  const inward = (side === 'before' ? 0.5 : -0.5) / r;
  const [ix, iy] = point(cx, cy, r - half, angle + inward);
  const [ox, oy] = point(cx, cy, r + half, angle + inward);
  return `M ${ix} ${iy} A ${half} ${half} 0 0 ${side === 'before' ? 1 : 0} ${ox} ${oy} Z`;
}

export interface StripeLook {
  /** From one stripe to the next, along the middle line. */
  period: number;
  /** How much of each period the stripe takes. */
  share: number;
  /**
   * The stripes' slant from straight across the arc, in radians: above nought a stripe's outer end runs ahead of its
   * inner end (clockwise), below nought behind it.
   */
  lean: number;
}

/**
 * Stripes laid along the arc rather than across the page: each stripe crosses the arc at the same slant wherever it is,
 * evenly spaced along the middle line, so a striped piece reads the same at the top of the arc as low on its sides.
 * They cover `from`–`to` and `reach` beyond either end (for a round end), and the last one finishes exactly at
 * `anchor`, so a piece's stripes always meet what comes after them the same way. Clip them to the piece's outline.
 */
export function stripes({ cx, cy, r, width }: Ring, from: number, to: number, anchor: number, look: StripeLook, reach = 0): string {
  // A touch past the arc's edges, so the clip makes the curved sides rather than the stripes' straight ones.
  const half = width / 2 + 1;
  const slant = (Math.tan(look.lean) * half) / r;
  const step = look.period / r;
  const thick = (look.period * look.share) / r;
  const margin = Math.abs(slant) + step + reach / r;
  // Whole periods back from the anchor to the first stripe that can show.
  const first = anchor - Math.ceil((anchor - (from - margin)) / step) * step;
  const out: string[] = [];
  for (let end = first; end - thick <= to + margin; end += step) {
    const corners = [
      point(cx, cy, r - half, end - thick - slant),
      point(cx, cy, r - half, end - slant),
      point(cx, cy, r + half, end + slant),
      point(cx, cy, r + half, end - thick + slant),
    ];
    out.push(`M ${corners.map(([x, y]) => `${x} ${y}`).join(' L ')} Z`);
  }
  return out.join(' ');
}

/** Parallel stripes' look (owner, 5 Dec 2026, T5): one fixed slant on the page. */
export interface ParallelLook {
  /** From one stripe to the next, measured straight across them. */
  period: number;
  /** How much of each period the stripe takes. */
  share: number;
  /** The stripes' direction on the page, in radians from the x axis (SVG's y runs down): −π/4 is "/", π/4 is "\". */
  angle: number;
}

/**
 * Stripes all parallel on the page (owner, 5 Dec 2026, T5), one fixed slant wherever they fall on the arc, not laid
 * along the curve. They are bands of the plane at `look.period` steps counted from the ring's centre, so where one falls
 * depends only on the page — the same gauge draws the same stripes in Pills and Thin, light and dark, on a phone and a
 * Mac. They cover `from`–`to` and `reach` beyond either end (for a round end). Clip them to the piece's outline.
 */
export function parallelStripes({ cx, cy, r, width }: Ring, from: number, to: number, look: ParallelLook, reach = 0): string {
  const half = width / 2 + 1;
  const margin = reach / r + 0.02;
  const [dx, dy] = [Math.cos(look.angle), Math.sin(look.angle)];
  const [nx, ny] = [-dy, dx];
  // The piece's extent across the stripes and along them, from points on its edges (relative to the centre).
  let pMin = Infinity;
  let pMax = -Infinity;
  let qMin = Infinity;
  let qMax = -Infinity;
  const steps = Math.max(8, Math.ceil(((to - from + 2 * margin) * r) / 2));
  for (let i = 0; i <= steps; i++) {
    const at = from - margin + ((to - from + 2 * margin) * i) / steps;
    for (const radius of [r - half - reach, r + half + reach]) {
      const [x, y] = point(0, 0, radius, at);
      const p = x * nx + y * ny;
      const q = x * dx + y * dy;
      pMin = Math.min(pMin, p);
      pMax = Math.max(pMax, p);
      qMin = Math.min(qMin, q);
      qMax = Math.max(qMax, q);
    }
  }
  const thick = look.period * look.share;
  const out: string[] = [];
  const corner = (p: number, q: number) => `${round(cx + p * nx + q * dx)} ${round(cy + p * ny + q * dy)}`;
  for (let k = Math.floor(pMin / look.period) - 1; k * look.period <= pMax; k++) {
    const p0 = k * look.period;
    const p1 = p0 + thick;
    out.push(`M ${corner(p0, qMin - 1)} L ${corner(p0, qMax + 1)} L ${corner(p1, qMax + 1)} L ${corner(p1, qMin - 1)} Z`);
  }
  return out.join(' ');
}

const round = (value: number) => Math.round(value * 1000) / 1000;

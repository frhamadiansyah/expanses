import { describe, expect, it } from 'vitest';
import { arc, band, halfDisc, parallelStripes, point, type Ring, stripes } from './gauge-geometry';

/*
 * The gauge's drawing (owner, 3 Dec 2026): the grey's round ends, and stripes that follow the arc rather than the page.
 * The gauge's own ring: centre (160, 152), middle line 112 out, 12 thick. Angles run clockwise from twelve.
 */
const ring: Ring = { cx: 160, cy: 152, r: 112, width: 12 };
const QUARTER = Math.PI / 2;

/** The points a path goes through: each M and L, and where each A arrives. */
const pairs = (d: string): [number, number][] =>
  [...d.matchAll(/([MLA])([^MLAZ]*)/g)].map(([, , args]) => {
    const n = args!.trim().split(/\s+/).map(Number);
    return [n.at(-2)!, n.at(-1)!] as [number, number];
  });
/** A point's angle clockwise from twelve and its distance from the ring's centre. */
const polar = ([x, y]: [number, number]) => ({ angle: Math.atan2(x - ring.cx, -(y - ring.cy)), radius: Math.hypot(x - ring.cx, y - ring.cy) });
/** Each stripe's four corners: inner start, inner end, outer end, outer start. */
const quads = (d: string) => d.split('Z').filter((part) => part.trim()).map((part) => pairs(part).map(polar));

describe('where the gauge draws', () => {
  it('measures angles clockwise from twelve', () => {
    expect(point(160, 152, 112, 0)).toEqual([160, 40]);
    expect(point(160, 152, 112, QUARTER)).toEqual([272, 152]);
    expect(point(160, 152, 112, -QUARTER)).toEqual([48, 152]);
  });

  it('takes the long way round only past a half turn', () => {
    expect(arc(160, 152, 112, -QUARTER, QUARTER)).toBe('M 48 152 A 112 112 0 0 1 272 152');
    expect(arc(160, 152, 112, -QUARTER, QUARTER + 0.1)).toContain(' 0 1 1 ');
  });

  it('outlines a piece from its outer edge round to its inner edge, cut straight across', () => {
    const corners = pairs(band(ring, -QUARTER, 0));
    // Outer start, along the outer edge to its end, in to the inner end, back along the inner edge.
    expect(corners).toEqual([
      [42, 152],
      [160, 34],
      [160, 46],
      [54, 152],
    ]);
  });
});

describe('a round end', () => {
  it('at the right end bulges on past it, downwards, its straight side half a unit inside the piece', () => {
    const d = halfDisc(ring, QUARTER, 'after');
    expect(d).toMatch(/ A 6 6 0 0 0 /);
    const [inner, outer] = pairs(d).map(polar);
    expect(inner!.radius).toBeCloseTo(106, 3);
    expect(outer!.radius).toBeCloseTo(118, 3);
    expect(inner!.angle).toBeCloseTo(QUARTER - 0.5 / 112, 4);
  });

  it('at a piece’s start bulges back before it — the grey’s end after the gap as much as the arc’s left end', () => {
    const d = halfDisc(ring, 0.4, 'before');
    expect(d).toMatch(/ A 6 6 0 0 1 /);
    const [inner, outer] = pairs(d).map(polar);
    expect(inner!.angle).toBeCloseTo(0.4 + 0.5 / 112, 4);
    expect(outer!.angle).toBeCloseTo(0.4 + 0.5 / 112, 4);
  });
});

describe('stripes along the arc', () => {
  const look = { period: 5.5, share: 0.45, lean: Math.PI / 9 };

  it('cross the arc at the same slant wherever they fall: high on it and low on its side', () => {
    for (const where of [-1.2, 0, 0.8, 1.4]) {
      for (const stripe of quads(stripes(ring, where - 0.1, where + 0.1, where + 0.1, look))) {
        const [innerStart, innerEnd, outerEnd, outerStart] = stripe;
        // The outer edge runs ahead of the inner by the same arc, so the slant is the same everywhere.
        const across = innerEnd!.radius - outerEnd!.radius;
        const ahead = ((outerEnd!.angle - innerEnd!.angle) * 112) / -across;
        expect(Math.atan(ahead)).toBeCloseTo(look.lean, 2);
        expect(outerStart!.angle - innerStart!.angle).toBeCloseTo(outerEnd!.angle - innerEnd!.angle, 4);
      }
    }
  });

  it('are evenly spaced, each the same width, and the last one finishes at the anchor', () => {
    const anchor = 0.5;
    const all = quads(stripes(ring, 0.2, anchor, anchor, look));
    const middles = all.map(([innerStart, innerEnd, outerEnd, outerStart]) => ({
      start: (innerStart!.angle + outerStart!.angle) / 2,
      end: (innerEnd!.angle + outerEnd!.angle) / 2,
    }));
    for (const [i, m] of middles.entries()) {
      expect((m.end - m.start) * 112).toBeCloseTo(look.period * look.share, 2);
      if (i > 0) expect((m.end - middles[i - 1]!.end) * 112).toBeCloseTo(look.period, 2);
    }
    expect(middles.some((m) => Math.abs(m.end - anchor) < 1e-4)).toBe(true);
  });

  it('cover the whole piece and its round ends, and lean the other way below nought', () => {
    const from = 0.2;
    const to = 0.6;
    const all = quads(stripes(ring, from, to, to, look, 6));
    const starts = all.map((q) => Math.min(...q.map((c) => c.angle)));
    const ends = all.map((q) => Math.max(...q.map((c) => c.angle)));
    expect(Math.min(...starts)).toBeLessThan(from - 6 / 112);
    expect(Math.max(...ends)).toBeGreaterThan(to + 6 / 112);
    const back = quads(stripes(ring, from, to, to, { ...look, lean: -look.lean }))[0]!;
    expect(back[2]!.angle).toBeLessThan(back[1]!.angle);
  });
});

describe('stripes parallel on the page (owner, 5 Dec 2026, T5)', () => {
  const look = { period: 5.5, share: 0.45, angle: -Math.PI / 4 };
  /** Each stripe's four corners, as page points. */
  const corners = (d: string) => d.split('Z').filter((part) => part.trim()).map((part) => pairs(part));
  const slope = ([a, b]: [number, number][]) => Math.atan2(b![1] - a![1], b![0] - a![0]);

  it('have one slant wherever the piece falls: on the top of the arc and low on its sides', () => {
    for (const where of [-1.2, 0, 0.8, 1.4]) {
      for (const stripe of corners(parallelStripes(ring, where - 0.1, where + 0.1, look))) {
        expect(Math.abs(Math.sin(slope(stripe) - look.angle))).toBeLessThan(1e-3);
      }
    }
  });

  it('are bands counted from the ring’s centre: the same place for the same piece, whichever piece asks', () => {
    const one = parallelStripes(ring, 0.1, 0.3, look);
    expect(parallelStripes(ring, 0.1, 0.3, look)).toBe(one);
    // A stripe of a bigger piece over the same place is the same band.
    const first = corners(one)[3]!;
    const wide = corners(parallelStripes(ring, -0.2, 0.6, look));
    const across = ([x, y]: [number, number]) => (x - ring.cx) * Math.sin(-look.angle) + (y - ring.cy) * Math.cos(look.angle);
    expect(wide.some((stripe) => Math.abs(across(stripe[0]!) - across(first[0]!)) < 1e-2)).toBe(true);
  });

  it('cover the piece and its round ends; the part over runs the other diagonal', () => {
    const from = 0.2;
    const to = 0.6;
    const all = corners(parallelStripes(ring, from, to, look, 6)).flat().map(polar);
    // Every edge point of the piece lies inside the stripes' reach.
    const xs = all.map((c) => c.angle);
    expect(Math.min(...xs)).toBeLessThan(from);
    expect(Math.max(...xs)).toBeGreaterThan(to);
    const back = corners(parallelStripes(ring, from, to, { ...look, angle: Math.PI / 4 }))[0]!;
    expect(Math.abs(Math.sin(slope(back) - Math.PI / 4))).toBeLessThan(1e-3);
  });
});

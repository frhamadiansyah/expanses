import { describe, expect, it } from 'vitest';
import { arc, band, BILL_STRIPES, halfDisc, PAST_STRIPES, pieceStripes, point, type Ring, stripes } from './gauge-geometry';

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

describe('the gauge’s stripes, the same angle to the band everywhere (owner, 5 Dec 2026, option 1)', () => {
  /** A stripe's inner and outer ends on the page, from its corners (inner start, inner end, outer end, outer start). */
  const onPage = (d: string) => d.split('Z').filter((part) => part.trim()).map((part) => pairs(part));

  it('bills lean ahead, reading "/" at the top of the arc; the part over leans back, reading "\\"', () => {
    expect(BILL_STRIPES).toEqual({ period: 5.5, share: 0.45, lean: Math.PI / 4 });
    expect(PAST_STRIPES).toEqual({ period: 5.5, share: 0.5, lean: -Math.PI / 4 });
    const bill = onPage(pieceStripes(ring, -0.05, 0.05, BILL_STRIPES)).at(-2)!;
    // "/": the outer end (up the page) sits to the right of the inner end.
    expect(bill[2]![1]).toBeLessThan(bill[1]![1]);
    expect(bill[2]![0]).toBeGreaterThan(bill[1]![0]);
    const past = onPage(pieceStripes(ring, -0.05, 0.05, PAST_STRIPES)).at(-2)!;
    // "\": the outer end sits to the left of the inner end.
    expect(past[2]![1]).toBeLessThan(past[1]![1]);
    expect(past[2]![0]).toBeLessThan(past[1]![0]);
  });

  it('look the same width on the left, at the top and on the right: one slant to the band, one width along it', () => {
    for (const look of [BILL_STRIPES, PAST_STRIPES]) {
      for (const where of [-1.45, -0.7, 0, 0.7, 1.45]) {
        for (const [innerStart, innerEnd, outerEnd, outerStart] of quads(pieceStripes(ring, where - 0.1, where + 0.1, look))) {
          const across = innerEnd!.radius - outerEnd!.radius;
          expect(Math.atan(((outerEnd!.angle - innerEnd!.angle) * 112) / -across)).toBeCloseTo(look.lean, 2);
          expect(((innerEnd!.angle + outerEnd!.angle) / 2 - (innerStart!.angle + outerStart!.angle) / 2) * 112).toBeCloseTo(look.period * look.share, 2);
        }
      }
    }
  });

  it('finish at the piece’s end, so they meet the next piece the same way wherever it ends', () => {
    for (const to of [-0.9, 0.3, 1.2]) {
      const ends = quads(pieceStripes(ring, to - 0.4, to, BILL_STRIPES)).map(([, innerEnd, outerEnd]) => (innerEnd!.angle + outerEnd!.angle) / 2);
      expect(ends.some((end) => Math.abs(end - to) < 1e-4)).toBe(true);
    }
  });
});

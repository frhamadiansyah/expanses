import { describe, expect, it } from 'vitest';
import { ringSlices } from './category-colours';
import { namedSlices, NAMED_SLICES, RING_SLICES, ringLook, ringSweeps, spreadLabels } from './ring-geometry';

describe('how many slices a ring draws', () => {
  it('draws the ten biggest categories in their own colours, the rest gathered as one', () => {
    expect(RING_SLICES).toBe(10);
    const many = Array.from({ length: 14 }, (_, i) => ({ id: `c${i}`, totalMinor: 1_000_000 - i * 10_000 }));
    const { shown, rest } = ringSlices(many);
    expect(shown.map((slice) => slice.item.id)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9']);
    expect(rest).toHaveLength(4);
  });
});

describe('which slices are named', () => {
  const slice = (totalMinor: number, grey = false) => ({ totalMinor, grey });

  it('names the eight biggest categories and nothing else', () => {
    expect(NAMED_SLICES).toBe(8);
    const slices = [30, 24, 20, 16, 11, 9, 8, 6, 5, 4].map((share) => slice(share));
    expect([...namedSlices(slices)].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('never names the grey slice, however big it is', () => {
    const slices = [slice(30), slice(20), slice(40, true)];
    expect([...namedSlices(slices)].sort()).toEqual([0, 1]);
  });

  it('names a tiny category when it is among the eight biggest: there is no share too small to name', () => {
    const slices = [slice(97), slice(2), slice(1)];
    expect([...namedSlices(slices)].sort()).toEqual([0, 1, 2]);
  });

  it('picks the biggest when the slices are not in order', () => {
    const slices = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((share) => slice(share));
    expect([...namedSlices(slices)].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('labels on the same side', () => {
  it('pushes the lower of two labels down until they are 24 apart', () => {
    const out = spreadLabels([{ y: 100, right: true }, { y: 110, right: true }], { gap: 24, top: 0, bottom: 300 });
    expect(out).toEqual([100, 124]);
  });

  it('leaves labels on opposite sides, or already apart, where they are', () => {
    expect(spreadLabels([{ y: 100, right: true }, { y: 105, right: false }], { gap: 24, top: 0, bottom: 300 })).toEqual([100, 105]);
    expect(spreadLabels([{ y: 50, right: true }, { y: 200, right: true }], { gap: 24, top: 0, bottom: 300 })).toEqual([50, 200]);
  });

  it('keeps pushing down a whole run, in the order they sit, not the order given', () => {
    const out = spreadLabels([{ y: 130, right: false }, { y: 120, right: false }, { y: 125, right: false }], { gap: 24, top: 0, bottom: 300 });
    expect(out).toEqual([168, 120, 144]);
  });

  it('lifts a run that would fall off the bottom back up, rather than cutting a name off', () => {
    const out = spreadLabels([{ y: 250, right: true }, { y: 260, right: true }], { gap: 24, top: 0, bottom: 270 });
    expect(out).toEqual([246, 270]);
  });
});

describe('the two shapes', () => {
  it('draws Pills with air and round caps, and lifts a tiny slice to the shortest pill', () => {
    const look = ringLook('pills');
    expect(look.linecap).toBe('round');
    const sweeps = ringSweeps([0.97, 0.03, 0.0001], look);
    expect(sweeps[2]).toBeCloseTo(look.floor, 6);
    expect(sweeps.reduce((sum, sweep) => sum + sweep, 0) + look.air * 3).toBeCloseTo(Math.PI * 2, 6);
  });

  it('draws Thin as one ring: thinner, butt ends, tiny gaps, every slice at its true size', () => {
    const pills = ringLook('pills');
    const thin = ringLook('thin');
    expect(thin.linecap).toBe('butt');
    expect(thin.width).toBeCloseTo((pills.width * 12) / 15, 6);
    expect(thin.air).toBeLessThan(pills.air / 2);
    // The outer edge stays where it was, so the names sit in the same place in either shape.
    expect(thin.radius + thin.width / 2).toBeCloseTo(pills.radius + pills.width / 2, 6);
    const sweeps = ringSweeps([0.5, 0.3, 0.2], thin);
    const round = Math.PI * 2 - thin.air * 3;
    expect(sweeps[0]).toBeCloseTo(round * 0.5, 6);
    expect(sweeps[2]).toBeCloseTo(round * 0.2, 6);
    expect(ringSweeps([0.9999, 0.0001], thin)[1]).toBeCloseTo((Math.PI * 2 - thin.air * 2) * 0.0001, 9);
  });

  it('draws a lone slice as the whole circle in either shape', () => {
    for (const shape of ['pills', 'thin'] as const) {
      const look = ringLook(shape, 1);
      expect(look.air).toBe(0);
      expect(ringSweeps([1], look)[0]).toBeCloseTo(Math.PI * 2, 6);
    }
  });
});

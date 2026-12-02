import { describe, expect, it } from 'vitest';
import { barGeometry, barsWithNames, NAME_GAP, stackNames, type BarMonth } from './bar-chart';

/** A month with nothing but the two sides told: what is held, and what is owed. */
const month = (label: string, assets: number[], liabilities: number[], netWorthMinor?: number): BarMonth => ({
  label,
  netWorthMinor: netWorthMinor ?? assets.reduce((sum, part) => sum + part, 0) - liabilities.reduce((sum, part) => sum + part, 0),
  assets: assets.map((minor, index) => ({ key: `a${index}`, minor })),
  liabilities: liabilities.map((minor, index) => ({ key: `d${index}`, minor })),
});

/** No gutters, so every figure below is the drawing itself rather than the drawing plus its margins. */
const box = { width: 100, height: 100, left: 0, right: 0, top: 0, bottom: 0, barWidth: 10 } as const;

describe('barGeometry', () => {
  it('stands the line of nothing where the two sides have room to be drawn', () => {
    // Three hundred owned against a hundred owed: the debts get a quarter of the drawing, not half of it.
    const chart = barGeometry([month('Apr', [300], [100])], box);
    expect(chart.zeroY).toBeCloseTo(75);
    expect(chart.rects).toEqual([
      { key: 'a0', x: 45, y: 0, width: 10, height: 75, side: 'asset', month: 0 },
      { key: 'd0', x: 45, y: 75, width: 10, height: 25, side: 'liability', month: 0 },
    ]);
  });

  it('stacks a family on the one under it, out from nothing and down from it', () => {
    const chart = barGeometry([month('Apr', [100, 200], [300])], box);
    const [first, second, owed] = chart.rects;
    expect(chart.zeroY).toBeCloseTo(50);
    // The first family is the one nearest nothing and the next stands on it: the foot of one is the head of the other,
    // which is what makes the two of them a stack rather than two bars.
    expect(second!.y + second!.height).toBeCloseTo(first!.y);
    expect(first!.y + first!.height).toBeCloseTo(chart.zeroY);
    expect(second!.y).toBeCloseTo(0);
    expect(first).toMatchObject({ key: 'a0', side: 'asset' });
    expect(second).toMatchObject({ key: 'a1', side: 'asset' });
    expect(owed).toMatchObject({ key: 'd0', y: 50, height: 50, side: 'liability' });
  });

  it('draws the figure at the level it is: over the stacks when there is more than is owed, under them when not', () => {
    const up = barGeometry([month('Apr', [300], [100])], box);
    expect(up.points[0]).toMatchObject({ value: 200, label: 'Apr' });
    expect(up.points[0]!.y).toBeLessThan(up.zeroY);

    const down = barGeometry([month('Apr', [100], [300])], box);
    expect(down.points[0]).toMatchObject({ value: -200 });
    expect(down.points[0]!.y).toBeGreaterThan(down.zeroY);
  });

  it('draws nothing for a month that could not be added up, and breaks the figure there rather than through it', () => {
    const chart = barGeometry([month('Apr', [300], [100]), { label: 'May', netWorthMinor: null, assets: [], liabilities: [] }, month('Jun', [300], [100])], box);
    expect(chart.points.map((point) => point === null)).toEqual([false, true, false]);
    // One polyline either side of the missing month, and no block in its slot: two months of two sides is four.
    expect(chart.runs).toHaveLength(2);
    expect(chart.rects).toHaveLength(4);
    expect(chart.rects.some((rect) => Math.abs(rect.x - 45) < 0.001)).toBe(false);
    expect(chart.last?.label).toBe('Jun');
  });

  it('thins the ruling to twelve lines, however many months are drawn', () => {
    const months = Array.from({ length: 24 }, (_, index) => month(`M${index}`, [300], [100]));
    expect(barGeometry(months, box).guides).toHaveLength(12);
  });

  it('draws nothing, and divides nothing, when there are no months or nothing in them', () => {
    expect(barGeometry([], box)).toMatchObject({ rects: [], runs: [], points: [], guides: [], last: null });
    const empty = barGeometry([month('Apr', [], [])], box);
    expect(empty.rects).toEqual([]);
    // Nothing owed and nothing held is still a figure of nothing, drawn in the middle of the drawing's own room.
    expect(empty.points[0]).toMatchObject({ value: 0, y: empty.zeroY });
  });
  it('outlines the whole stack of each month, top of what is owned to the foot of what is owed', () => {
    const chart = barGeometry([month('Apr', [100, 200], [300]), month('May', [], [])], box);
    expect(chart.columns).toHaveLength(1);
    const [column] = chart.columns;
    const top = Math.min(...chart.rects.map((rect) => rect.y));
    const foot = Math.max(...chart.rects.map((rect) => rect.y + rect.height));
    expect(column).toMatchObject({ index: 0, x: chart.rects[0]!.x, width: chart.rects[0]!.width });
    expect(column!.y).toBeCloseTo(top, 6);
    expect(column!.y + column!.height).toBeCloseTo(foot, 6);
  });

  it('draws Thin stacks narrower, centred in the same slot', () => {
    const months = [month('Apr', [300], [100]), month('May', [300], [100])];
    const pills = barGeometry(months, box);
    const thin = barGeometry(months, { ...box, shape: 'thin' });
    expect(thin.rects[0]!.width).toBeLessThan(pills.rects[0]!.width * 0.7);
    expect(thin.rects[0]!.x + thin.rects[0]!.width / 2).toBeCloseTo(pills.rects[0]!.x + pills.rects[0]!.width / 2, 6);
    expect(thin.points).toEqual(pills.points);
  });
});

describe('the ruling', () => {
  it('rules the amounts as well, a round figure a line on each side of nothing, at one step for both sides', () => {
    const chart = barGeometry([month('Apr', [300], [200])], box);
    // Three hundred owned and two hundred owed: the step is a hundred, from the taller side, so the lines land on
    // figures somebody would have chosen and nothing itself gets none — the zero line is drawn solid instead.
    expect(chart.ticks).toEqual([
      { y: 40, value: 100 },
      { y: 20, value: 200 },
      { y: 0, value: 300 },
      { y: 80, value: -100 },
      { y: 100, value: -200 },
    ]);
  });

  it('draws no line outside the drawing, however lopsided the two sides are', () => {
    const chart = barGeometry([month('Apr', [1000], [10])], box);
    for (const tick of chart.ticks) {
      expect(tick.y).toBeGreaterThanOrEqual(0);
      expect(tick.y).toBeLessThanOrEqual(chart.plotBottom);
    }
  });
});

describe('a family worth less than nothing', () => {
  it('hangs under the line with what is owed, so the stacks add up to the figure drawn over them', () => {
    // 300 owned as one family, another overdrawn by 100, and nothing owed: the assets come to 200.
    const chart = barGeometry([month('Apr', [300, -100], [])], box);
    const [above] = chart.rects;
    const below = chart.rects.filter((rect) => rect.y >= chart.zeroY);
    expect(above).toMatchObject({ key: 'a0', side: 'asset' });
    // The overdrawn family is drawn in its own colour, under the line, and the figure sits where the two come to.
    expect(below).toHaveLength(1);
    expect(below[0]).toMatchObject({ key: 'a1', side: 'asset', y: chart.zeroY });
    expect(chart.points[0]).toMatchObject({ value: 200 });
    expect(chart.points[0]!.y).toBeLessThan(chart.zeroY);
    // The drawing gives the lower side the room the money under it needs, and no more.
    expect(chart.zeroY).toBeLessThan(box.height);
  });
});

describe('the newest stack names its own parts (K1)', () => {
  const labels: Record<string, string> = { a0: 'Cash', a1: 'Investments', a2: 'Property', d0: 'Debts' };
  const labelOf = (key: string) => labels[key] ?? key;
  /** Six units a letter: a measure that needs no page. */
  const widthOf = (text: string) => text.length * 6;
  const wide = { width: 390, height: 200, left: 6, right: 6, top: 20, bottom: 12 } as const;

  it('names only the families the newest month holds, level with their blocks, beside the stack', () => {
    const chart = barGeometry([month('Nov', [100, 100, 0], [20]), month('Dec', [200, 0, 300], [50])], wide);
    const { names } = stackNames(chart, labelOf, widthOf);
    expect(names.map((name) => name.label)).toEqual(['Property', 'Cash', 'Debts']);
    const newest = chart.columns.at(-1)!;
    for (const name of names) {
      expect(name.x).toBeGreaterThan(newest.x + newest.width);
      const block = chart.rects.find((rect) => rect.month === newest.index && rect.key === Object.keys(labels).find((key) => labels[key] === name.label))!;
      expect(name.y).toBeCloseTo(block.y + block.height / 2, 6);
    }
  });

  it('pushes names of small blocks apart and keeps them inside the drawing', () => {
    const chart = barGeometry([month('Dec', [1000, 5, 5], [5])], wide);
    const { names } = stackNames(chart, labelOf, widthOf);
    const ys = names.map((name) => name.y);
    for (let at = 1; at < ys.length; at += 1) expect(ys[at]! - ys[at - 1]!).toBeGreaterThanOrEqual(NAME_GAP - 1e-6);
    for (const y of ys) {
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(chart.height);
    }
  });

  it('makes room on the right for the names rather than cutting them, the bars narrower for it', () => {
    const months = Array.from({ length: 12 }, (_, index) => month(`M${index}`, [300, 200], [100]));
    const plain = barGeometry(months, wide);
    expect(stackNames(plain, labelOf, widthOf).overflow).toBeGreaterThan(0);
    const { chart, names } = barsWithNames(months, wide, labelOf, widthOf);
    for (const name of names) expect(name.x + widthOf(name.label)).toBeLessThanOrEqual(chart.width - 2 + 0.5);
    expect(chart.rects[0]!.width).toBeLessThanOrEqual(plain.rects[0]!.width);
    expect(chart.width).toBe(plain.width);
  });

  it.each([1, 6, 60])('a name too long for the drawing never turns %i month(s) of bars inside out: the bars keep half the room', (count) => {
    const months = Array.from({ length: count }, (_, index) => month(`M${index}`, [300, 1], [1]));
    for (const shape of ['pills', 'thin'] as const) {
      const { chart } = barsWithNames(months, { ...wide, shape }, () => 'A family name far longer than any drawing is wide', widthOf);
      for (const rect of chart.rects) {
        expect(rect.width).toBeGreaterThan(0);
        expect(Number.isFinite(rect.x)).toBe(true);
        expect(rect.x).toBeGreaterThanOrEqual(wide.left);
      }
      const newest = chart.columns.at(-1)!;
      expect(newest.x + newest.width).toBeLessThanOrEqual(chart.width / 2 + wide.left);
    }
  });

  it('names nothing when no month has a stack', () => {
    expect(stackNames(barGeometry([month('Dec', [], [])], wide), labelOf, widthOf)).toEqual({ names: [], overflow: 0 });
  });
});

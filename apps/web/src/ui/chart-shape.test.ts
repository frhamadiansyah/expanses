import { describe, expect, it, vi } from 'vitest';
import {
  barLook,
  barRadius,
  barThickness,
  capFor,
  cornerFor,
  CHART_SHAPE_KEY,
  currentChartShape,
  dotAt,
  dotRadius,
  guideWidth,
  joinFor,
  lineWidth,
  pieceGap,
  readChartShape,
  ringWidth,
  setChartShape,
  subscribeChartShape,
  swatchRadius,
  writeChartShape,
} from './chart-shape';

/** A storage that holds what it is given, as localStorage does. */
function memory(): Storage {
  const held = new Map<string, string>();
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
    clear: () => held.clear(),
    key: () => null,
    get length() {
      return held.size;
    },
  };
}

describe('the chart shape this device keeps', () => {
  it('reads Pills until Thin is picked, keeps the pick, and remembers Pills as nothing', () => {
    const storage = memory();
    expect(readChartShape(storage)).toBe('pills');
    writeChartShape('thin', storage);
    expect(storage.getItem(CHART_SHAPE_KEY)).toBe('thin');
    expect(readChartShape(storage)).toBe('thin');
    writeChartShape('pills', storage);
    expect(storage.getItem(CHART_SHAPE_KEY)).toBeNull();
    expect(readChartShape(storage)).toBe('pills');
  });

  it('still reads Thin from a device that picked it for the Expense ring before (28 Nov 2026)', () => {
    const storage = memory();
    storage.setItem('expanses.ring-shape', 'thin');
    expect(readChartShape(storage)).toBe('thin');
  });

  it('reads anything it does not know, or storage it cannot read, as Pills', () => {
    const storage = memory();
    storage.setItem(CHART_SHAPE_KEY, 'donut');
    expect(readChartShape(storage)).toBe('pills');
    expect(readChartShape({ getItem: () => { throw new Error('blocked'); } })).toBe('pills');
    expect(readChartShape(undefined)).toBe('pills');
  });

  it('still switches when storage refuses the write', () => {
    expect(() => writeChartShape('thin', { setItem: () => { throw new Error('full'); }, removeItem: () => undefined })).not.toThrow();
  });

  it('tells every open chart at once when the shape changes', () => {
    const one = vi.fn();
    const two = vi.fn();
    const stopOne = subscribeChartShape(one);
    const stopTwo = subscribeChartShape(two);
    setChartShape('thin');
    expect(currentChartShape()).toBe('thin');
    expect(one).toHaveBeenCalledTimes(1);
    expect(two).toHaveBeenCalledTimes(1);
    setChartShape('pills');
    expect(currentChartShape()).toBe('pills');
    stopOne();
    stopTwo();
  });
});

describe('the look each shape asks for', () => {
  it('keeps every Pills figure as it is drawn today', () => {
    expect(capFor('pills')).toBe('round');
    expect(joinFor('pills')).toBe('round');
    expect(ringWidth('pills', 14)).toBe(14);
    expect(lineWidth('pills', 3)).toBe(3);
    expect(barThickness('pills', 7)).toBe(7);
    expect(barRadius('pills', 8)).toBe(4);
    expect(cornerFor('pills', 5)).toBe(5);
    expect(pieceGap('pills', 3)).toBe(3);
    expect(swatchRadius('pills', 8)).toBe(4);
    expect(dotRadius('pills', 3.5)).toBe(3.5);
    expect(guideWidth('pills', 1.5)).toBe(1.5);
    expect([0, 1, 2].map((index) => dotAt('pills', index, 3))).toEqual([true, true, true]);
  });

  it('draws Thin thinner, square-ended, with hairline gaps and a dot on the last point only', () => {
    expect(capFor('thin')).toBe('butt');
    expect(joinFor('thin')).toBe('miter');
    expect(ringWidth('thin', 15)).toBe(12);
    expect(ringWidth('thin', 14)).toBeCloseTo(11.2, 6);
    expect(lineWidth('thin', 3)).toBe(1.5);
    expect(barThickness('thin', 8)).toBe(5);
    expect(barThickness('thin', 24)).toBe(14.5);
    expect(barRadius('thin', 5)).toBe(0);
    expect(cornerFor('thin', 5)).toBe(0);
    expect(pieceGap('thin', 3)).toBe(1);
    expect(pieceGap('thin', 0)).toBe(0);
    expect(swatchRadius('thin', 8)).toBe(0);
    expect(dotRadius('thin', 3.5)).toBe(2.3);
    expect(guideWidth('thin', 1.5)).toBeCloseTo(1.2, 6);
    expect(guideWidth('thin', 1)).toBe(1);
    expect([0, 1, 2].map((index) => dotAt('thin', index, 3))).toEqual([false, false, true]);
  });

  it('gives a bar of boxes its track and fill in the shape', () => {
    expect(barLook('pills', 7)).toEqual({ track: { height: 7, borderRadius: 49.5 }, fill: { borderRadius: 49.5 } });
    expect(barLook('thin', 8)).toEqual({ track: { height: 5, borderRadius: 0 }, fill: { borderRadius: 0 } });
  });

  it('never draws a Thin bar thinner than 2 so it still reads as a bar', () => {
    expect(barThickness('thin', 3)).toBe(2);
    expect(barThickness('thin', 4)).toBe(2.5);
    expect(barThickness('thin', 1.5)).toBe(1.5);
    for (const pills of [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 24]) expect(barThickness('thin', pills)).toBeLessThanOrEqual(pills);
  });
});

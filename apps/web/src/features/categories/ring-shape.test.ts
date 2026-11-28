import { describe, expect, it, vi } from 'vitest';
import { currentRingShape, readRingShape, RING_SHAPE_KEY, setRingShape, subscribeRingShape, writeRingShape } from './ring-shape';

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

describe('the ring shape this device keeps', () => {
  it('reads Pills until Thin is picked, keeps the pick, and remembers Pills as nothing', () => {
    const storage = memory();
    expect(readRingShape(storage)).toBe('pills');
    writeRingShape('thin', storage);
    expect(storage.getItem(RING_SHAPE_KEY)).toBe('thin');
    expect(readRingShape(storage)).toBe('thin');
    writeRingShape('pills', storage);
    expect(storage.getItem(RING_SHAPE_KEY)).toBeNull();
    expect(readRingShape(storage)).toBe('pills');
  });

  it('reads anything it does not know, or storage it cannot read, as Pills', () => {
    const storage = memory();
    storage.setItem(RING_SHAPE_KEY, 'donut');
    expect(readRingShape(storage)).toBe('pills');
    expect(readRingShape({ getItem: () => { throw new Error('blocked'); } })).toBe('pills');
    expect(readRingShape(undefined)).toBe('pills');
  });

  it('still switches when storage refuses the write', () => {
    expect(() => writeRingShape('thin', { setItem: () => { throw new Error('full'); }, removeItem: () => undefined })).not.toThrow();
  });

  it('tells every open ring at once when the shape changes', () => {
    const one = vi.fn();
    const two = vi.fn();
    const stopOne = subscribeRingShape(one);
    const stopTwo = subscribeRingShape(two);
    setRingShape('thin');
    expect(currentRingShape()).toBe('thin');
    expect(one).toHaveBeenCalledTimes(1);
    expect(two).toHaveBeenCalledTimes(1);
    setRingShape('pills');
    expect(currentRingShape()).toBe('pills');
    stopOne();
    stopTwo();
  });
});

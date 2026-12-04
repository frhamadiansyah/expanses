import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lightRow } from './light-row';

/** A page with just enough of a document: one field inside one text row. */
function pageWith(fieldId: string) {
  const attrs = new Map<string, string>();
  const row = {
    scrollIntoView: vi.fn(),
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
  };
  const doc = { getElementById: (id: string) => (id === fieldId ? { closest: () => row } : null) } as unknown as Document;
  return { doc, attrs, row };
}

describe('lightRow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('lights the row, scrolls to it, and clears it after the time', () => {
    const { doc, attrs, row } = pageWith('f');
    expect(lightRow('f', doc, 1500)).toBeTypeOf('function');
    expect(attrs.get('data-lit')).toBe('true');
    expect(row.scrollIntoView).toHaveBeenCalled();
    vi.advanceTimersByTime(1499);
    expect(attrs.get('data-lit')).toBe('true');
    vi.advanceTimersByTime(2);
    expect(attrs.has('data-lit')).toBe(false);
  });

  it('does nothing when the field is not there', () => {
    expect(lightRow('missing', pageWith('f').doc)).toBe(false);
  });

  it('stops early when asked', () => {
    const { doc, attrs } = pageWith('f');
    const stop = lightRow('f', doc);
    if (stop) stop();
    expect(attrs.has('data-lit')).toBe(false);
  });
});

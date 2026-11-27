import { describe, expect, it } from 'vitest';
import { createTrail, entryUnder, noteEntry } from './back-trail';

describe('the history trail', () => {
  it('knows the entry under the one on screen', () => {
    const trail = createTrail();
    noteEntry(trail, 0, '/net-worth/assets', undefined);
    noteEntry(trail, 1, '/net-worth/assets/bond-1', { type: 'PUSH' });
    expect(entryUnder(trail, 1)).toBe('/net-worth/assets');
  });

  it('knows nothing under the first entry, or under a page opened cold', () => {
    const trail = createTrail();
    expect(entryUnder(trail, 0)).toBeUndefined();
    noteEntry(trail, 4, '/net-worth/assets/bond-1', undefined);
    expect(entryUnder(trail, 4)).toBeUndefined();
  });

  it('a push drops what was ahead, a replace changes only its own entry', () => {
    const trail = createTrail();
    noteEntry(trail, 0, '/net-worth', undefined);
    noteEntry(trail, 1, '/net-worth/assets', { type: 'PUSH' });
    noteEntry(trail, 2, '/net-worth/assets/bond-1', { type: 'PUSH' });
    noteEntry(trail, 1, '/net-worth/assets', { type: 'BACK' });
    noteEntry(trail, 2, '/net-worth/loans', { type: 'PUSH' });
    noteEntry(trail, 3, '/net-worth/loans/kpr', { type: 'PUSH' });
    expect(entryUnder(trail, 3)).toBe('/net-worth/loans');
    noteEntry(trail, 3, '/net-worth/loans/kpr/edit', { type: 'REPLACE' });
    expect(entryUnder(trail, 3)).toBe('/net-worth/loans');
    noteEntry(trail, 2, '/net-worth/loans', { type: 'BACK' });
    noteEntry(trail, 3, '/net-worth/plan', { type: 'PUSH' });
    expect([...trail.at.entries()]).toEqual([
      [0, '/net-worth'],
      [1, '/net-worth/assets'],
      [2, '/net-worth/loans'],
      [3, '/net-worth/plan'],
    ]);
  });
});

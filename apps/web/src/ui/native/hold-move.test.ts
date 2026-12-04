import { describe, expect, it } from 'vitest';
import { movedTo, nearestSlot, slotsWhileMoving } from './hold-move';

// A pile: each card a band (60 px) below the one before.
const pile = [0, 60, 120, 180].map((y) => ({ x: 0, y }));
// A grid of two columns, 150 px wide cells and 110 px rows.
const grid = [0, 1, 2, 3, 4].map((index) => ({ x: (index % 2) * 162, y: Math.floor(index / 2) * 110 }));
// A strip: cards 300 px apart.
const strip = [0, 312, 624].map((x) => ({ x, y: 0 }));

describe('nearestSlot', () => {
  it('keeps a card where it is until it is moved nearer another place', () => {
    expect(nearestSlot(pile, 1, 0, 0, 'y')).toBe(1);
    expect(nearestSlot(pile, 1, 0, 29, 'y')).toBe(1);
    expect(nearestSlot(pile, 1, 0, 31, 'y')).toBe(2);
  });

  it('moves a card up and down the pile, and no further than its ends', () => {
    expect(nearestSlot(pile, 3, 0, -180, 'y')).toBe(0);
    expect(nearestSlot(pile, 0, 0, 1000, 'y')).toBe(3);
    expect(nearestSlot(pile, 2, 0, -500, 'y')).toBe(0);
  });

  it('reads only the layout’s own axis: a pile ignores a sideways move, a strip an up-and-down one', () => {
    expect(nearestSlot(pile, 0, 400, 0, 'y')).toBe(0);
    expect(nearestSlot(strip, 0, 0, 400, 'x')).toBe(0);
    expect(nearestSlot(strip, 0, 320, 0, 'x')).toBe(1);
    expect(nearestSlot(strip, 2, -700, 0, 'x')).toBe(0);
  });

  it('moves a card to any cell of a grid', () => {
    // From the top left to the bottom right's neighbour: one column across, one row down.
    expect(nearestSlot(grid, 0, 160, 110, 'both')).toBe(3);
    expect(nearestSlot(grid, 4, 0, -220, 'both')).toBe(0);
    expect(nearestSlot(grid, 1, -162, 0, 'both')).toBe(0);
  });
});

describe('movedTo', () => {
  it('takes one key out and puts it at its new place', () => {
    expect(movedTo(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(movedTo(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(movedTo(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
});

describe('slotsWhileMoving', () => {
  it('slides the cards between the two places one slot towards where the card came from', () => {
    // Card 0 held over slot 2: cards 1 and 2 step up one place, card 3 stays, card 0 is over slot 2.
    expect(slotsWhileMoving(4, 0, 2)).toEqual([2, 0, 1, 3]);
    // Card 3 held over slot 1: cards 1 and 2 step down one place.
    expect(slotsWhileMoving(4, 3, 1)).toEqual([0, 2, 3, 1]);
    expect(slotsWhileMoving(3, 1, 1)).toEqual([0, 1, 2]);
  });
});

import { describe, expect, it } from 'vitest';
import { editedOrder, mergeShownOrder } from './wallet-order';

describe('editedOrder', () => {
  it('is Wallet’s own order until one is chosen', () => {
    expect(editedOrder(null, ['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('drops a card that left Wallet and puts one that arrived at the end', () => {
    expect(editedOrder(['c', 'x', 'a'], ['a', 'b', 'c'])).toEqual(['c', 'a', 'b']);
  });
});

describe('mergeShownOrder', () => {
  it('is the new order itself when every card is shown', () => {
    expect(mergeShownOrder(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'a', 'b']);
  });

  it('moves the shown cards among the places they held, and leaves every card not shown where it was', () => {
    // The grid filtered to the credit cards (b, d): d moved in front of b; the money (a, c, e) keeps its places.
    expect(mergeShownOrder(['a', 'b', 'c', 'd', 'e'], ['d', 'b'])).toEqual(['a', 'd', 'c', 'b', 'e']);
  });
});

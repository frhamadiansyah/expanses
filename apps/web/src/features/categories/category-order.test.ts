import { describe, expect, it } from 'vitest';
import { inChosenOrder, listKeyOf, listsToKeep } from './category-order';

/* Settings › Categories' reorder mode (B4): the lists while rows are moved, and what ✓ keeps. Invented names. */

const id = (item: { id: string }) => item.id;
const items = (...ids: string[]) => ids.map((each) => ({ id: each }));

describe('listKeyOf', () => {
  it('keys a group by its kind, a sub-category by its group', () => {
    expect(listKeyOf('expense', null)).toBe('top:expense');
    expect(listKeyOf('income', null)).toBe('top:income');
    expect(listKeyOf('expense', 'household')).toBe('household');
  });
});

describe('inChosenOrder', () => {
  it('draws the list as it is when nothing was moved', () => {
    expect(inChosenOrder(items('a', 'b', 'c'), id, undefined).map(id)).toEqual(['a', 'b', 'c']);
  });

  it('draws the chosen order, dropping one that left and putting a newcomer after', () => {
    expect(inChosenOrder(items('a', 'b', 'c', 'd'), id, ['c', 'gone', 'a', 'b']).map(id)).toEqual(['c', 'a', 'b', 'd']);
  });
});

describe('listsToKeep', () => {
  const kept: Record<string, string[]> = { 'top:expense': ['household', 'food', 'transport'], food: ['takeaways', 'restaurants'], 'top:income': ['salary', 'business'] };
  const keptOf = (key: string) => kept[key] ?? [];
  const isTop = (each: string) => !['takeaways', 'restaurants', 'orphan'].includes(each);

  it('keeps each moved list whose order changed, and skips one moved back to where it was', () => {
    expect(
      listsToKeep({ 'top:expense': ['food', 'household', 'transport'], food: ['takeaways', 'restaurants'], 'top:income': ['business', 'salary'] }, keptOf, isTop),
    ).toEqual([
      ['food', 'household', 'transport'],
      ['business', 'salary'],
    ]);
  });

  it('keeps a sub-category list as one list of its group, never mixed with the top level', () => {
    expect(listsToKeep({ food: ['restaurants', 'takeaways'] }, keptOf, isTop)).toEqual([['restaurants', 'takeaways']]);
  });

  it('leaves a sub-category standing alone at the top (its group archived) out of the top-level order', () => {
    expect(listsToKeep({ 'top:expense': ['orphan', 'transport', 'household', 'food'] }, keptOf, isTop)).toEqual([['transport', 'household', 'food']]);
  });
});

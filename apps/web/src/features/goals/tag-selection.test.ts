import { describe, expect, it } from 'vitest';
import { allTicked, askAboutMoves, freeFirst, isFree, toggleAll, toggleOne } from './tag-selection';

describe('toggleOne', () => {
  it('ticks an unticked buy and unticks a ticked one, keeping the list order of the rest', () => {
    expect(toggleOne(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(toggleOne(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });
});

describe('toggleAll', () => {
  it('ticks every buy when some are open, and clears them when all are ticked', () => {
    expect(toggleAll(['a', 'b', 'c'], ['b'])).toEqual(['a', 'b', 'c']);
    expect(toggleAll(['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual([]);
    expect(toggleAll([], [])).toEqual([]);
  });
  it('allTicked is false for an empty list', () => {
    expect(allTicked(['a'], ['a'])).toBe(true);
    expect(allTicked(['a', 'b'], ['a'])).toBe(false);
    expect(allTicked([], [])).toBe(false);
  });
});

describe('askAboutMoves', () => {
  const buys = [
    { id: 't1', goalId: null },
    { id: 't2', goalId: 'g-other' },
    { id: 't3', goalId: 'g-other' },
    { id: 't4', goalId: 'g-third' },
    { id: 't5', goalId: 'g-here' },
    { id: 't6', goalId: 'g-x', goalParts: [{}] },
  ];
  const nameOf = (id: string | null) => ({ 'g-other': 'Umrah', 'g-third': 'School' })[id ?? ''] ?? 'Goal';
  it('counts only the ticked buys that serve another goal, naming each goal once', () => {
    expect(askAboutMoves(buys, ['t1', 't2', 't3', 't4', 't5'], 'g-here', nameOf)).toEqual({ count: 3, goals: ['Umrah', 'School'] });
  });
  it('names a split buy as several goals', () => {
    expect(askAboutMoves(buys, ['t6'], 'g-here', nameOf)).toEqual({ count: 1, goals: ['Several goals'] });
  });
  it('asks nothing when no ticked buy serves another goal', () => {
    expect(askAboutMoves(buys, ['t1', 't5'], 'g-here', nameOf)).toEqual({ count: 0, goals: [] });
    expect(askAboutMoves(buys, [], 'g-here', nameOf).count).toBe(0);
  });
  it('treats a new goal (no id yet) as every tagged buy being elsewhere', () => {
    expect(askAboutMoves(buys, ['t1', 't2'], undefined, nameOf)).toEqual({ count: 1, goals: ['Umrah'] });
  });
});

describe('free buys on Tag a purchase (owner, 28 Nov)', () => {
  it('a buy is free only when it serves no goal, whole or split', () => {
    expect(isFree({ goalId: null })).toBe(true);
    expect(isFree({})).toBe(true);
    expect(isFree({ goalId: 'umrah' })).toBe(false);
    expect(isFree({ goalId: null, goalParts: [{ goalId: 'a' }, { goalId: 'b' }] })).toBe(false);
  });

  it('holdings with a free buy come first, the rest after, each keeping its order', () => {
    const holdings = [
      { name: 'Antam', buys: [{ goalId: 'umrah' }] },
      { name: 'ORI025', buys: [{ goalId: null }, { goalId: 'house' }] },
      { name: 'Sucor', buys: [{ goalId: null, goalParts: [{}] }] },
      { name: 'BBCA', buys: [{ goalId: null }] },
    ];
    expect(freeFirst(holdings).map((row) => [row.name, row.free])).toEqual([
      ['ORI025', 1],
      ['BBCA', 1],
      ['Antam', 0],
      ['Sucor', 0],
    ]);
  });
});

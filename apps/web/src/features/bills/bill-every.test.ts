import { describe, expect, it } from 'vitest';
import { billEveryChoice, everyChoiceRepeat } from './bill-every';

/* A bill's Every list (owner, 5 Dec 2026, P4). */

describe('a bill’s Every list', () => {
  it('reads every bill set before as "N times a year" where it fits; "every N months" only once picked', () => {
    expect(billEveryChoice({ repeat: 'yearly', repeatEvery: null })).toBe('yearly');
    expect(billEveryChoice({ repeat: 'months', repeatEvery: 6 })).toBe('t-2');
    expect(billEveryChoice({ repeat: 'months', repeatEvery: 3 })).toBe('t-4');
    expect(billEveryChoice({ repeat: 'months', repeatEvery: 5 })).toBe('months');
    expect(billEveryChoice({ repeat: 'months', repeatEvery: 3, repeatSide: 'monthly' })).toBe('m-3');
    expect(billEveryChoice({ repeat: 'monthly', repeatEvery: null })).toBe('monthly');
  });

  it('each row sets the repeat and its gap', () => {
    expect(everyChoiceRepeat('m-2')).toEqual({ repeat: 'months', every: 2 });
    expect(everyChoiceRepeat('t-3')).toEqual({ repeat: 'months', every: 4 });
    expect(everyChoiceRepeat('yearly')).toEqual({ repeat: 'yearly', every: null });
    expect(everyChoiceRepeat('months')).toEqual({ repeat: 'months', every: null });
  });
});

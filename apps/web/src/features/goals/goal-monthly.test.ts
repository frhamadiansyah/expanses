import { describe, expect, it } from 'vitest';
import { DUE_DAYS, dueDayLabel, keptGoalFor, keptInFooter, keptInRow, notInYet } from './goal-monthly';

// Invented names and figures.
describe('the day picker', () => {
  it('offers the 1st to the 28th, then Last day', () => {
    expect(DUE_DAYS).toHaveLength(29);
    expect(DUE_DAYS[0]).toEqual({ value: 1, label: '1st' });
    expect(DUE_DAYS.at(-1)).toEqual({ value: 31, label: 'Last day' });
    expect(dueDayLabel(25)).toBe('25th');
    expect(dueDayLabel(31)).toBe('Last day');
  });
});

describe('the words', () => {
  it('say where the money waits and on which day, with no “you”', () => {
    expect(keptInRow('Bank Kirana USD', 25)).toEqual({ title: 'Monthly on the 25th', subtitle: 'Kept in Bank Kirana USD' });
    expect(keptInRow('Bank Kirana USD', 31).title).toBe('Monthly on the last day');
    expect(keptInFooter('Bank Kirana USD', 25)).toBe('Reserved in Bank Kirana USD by itself on the 25th of every month. Money there beyond it stays free.');
    expect(keptInFooter(null, 25)).toBe('None: the figure is a plan only. Nothing is reserved by itself.');
    expect(notInYet('Bank Kirana USD')).toBe('Not in Bank Kirana USD yet');
    for (const text of [keptInRow('A', 1).title, keptInRow('A', 1).subtitle, keptInFooter('A', 1), keptInFooter(null, 1)]) expect(text).not.toMatch(/\byou(r)?\b/i);
  });
});

describe('the goal a buy starts on', () => {
  const goals = ['hajj', 'home', 'umrah'];
  it('is the one goal with money reserved in the paying account', () => {
    expect(keptGoalFor('usd', [{ goalId: 'hajj', accountId: 'usd', amountMinor: 100 }], [], goals)).toBe('hajj');
  });
  it('is none when two goals have money reserved there', () => {
    expect(keptGoalFor('usd', [{ goalId: 'hajj', accountId: 'usd', amountMinor: 100 }, { goalId: 'home', accountId: 'usd', amountMinor: 5 }], [{ goalId: 'hajj', accountId: 'usd' }], goals)).toBeNull();
  });
  it('is the one goal kept in the account when nothing is reserved there yet', () => {
    expect(keptGoalFor('usd', [{ goalId: 'home', accountId: 'idr', amountMinor: 100 }], [{ goalId: 'hajj', accountId: 'usd' }], goals)).toBe('hajj');
    expect(keptGoalFor('usd', [], [{ goalId: 'hajj', accountId: 'usd' }, { goalId: 'umrah', accountId: 'usd' }], goals)).toBeNull();
  });
  it('leaves out goals the form does not offer, and an account with none', () => {
    expect(keptGoalFor('usd', [{ goalId: 'old', accountId: 'usd', amountMinor: 100 }], [], goals)).toBeNull();
    expect(keptGoalFor('', [{ goalId: 'hajj', accountId: 'usd', amountMinor: 100 }], [], goals)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  billPill,
  billSchedule,
  billStanding,
  billWindow,
  currentBillMonth,
  dayMonth,
  linkChoice,
  monthName,
  monthYear,
  nextOccurrenceMonth,
  payableBillMonths,
  pausedMonths,
  pausedUntil,
  pauseStart,
} from '../src/index';

describe('billWindow', () => {
  it('opens and falls due in the same month when the pay-by day is later', () => {
    expect(billWindow('2026-09', 1, 10)).toEqual({ month: '2026-09', opensOn: '2026-09-01', payBy: '2026-09-10' });
  });

  it('carries a pay-by day earlier than the out day into the next month', () => {
    expect(billWindow('2026-08', 28, 5)).toEqual({ month: '2026-08', opensOn: '2026-08-28', payBy: '2026-09-05' });
    expect(billWindow('2026-12', 28, 5).payBy).toBe('2027-01-05');
  });

  it('is due on its out day when it has no pay-by day', () => {
    expect(billWindow('2026-09', 20, null)).toEqual({ month: '2026-09', opensOn: '2026-09-20', payBy: '2026-09-20' });
  });

  it('clamps days a month does not have', () => {
    expect(billWindow('2026-02', 31, null).opensOn).toBe('2026-02-28');
    expect(billWindow('2028-02', 30, 31)).toMatchObject({ opensOn: '2028-02-29', payBy: '2028-02-29' });
    expect(billWindow('2026-01', 31, 30).payBy).toBe('2026-02-28');
  });
});

describe('billStanding', () => {
  const internet = billWindow('2026-08', 28, 5);

  it('walks through the window: opens, pay by, due soon, due today, overdue', () => {
    expect(billStanding(internet, '2026-08-27', null)).toEqual({ state: 'upcoming', days: 1 });
    expect(billStanding(internet, '2026-08-28', null)).toEqual({ state: 'open', days: 8 });
    expect(billStanding(internet, '2026-09-01', null)).toEqual({ state: 'open', days: 4 });
    expect(billStanding(internet, '2026-09-02', null)).toEqual({ state: 'dueSoon', days: 3 });
    expect(billStanding(internet, '2026-09-05', null)).toEqual({ state: 'dueSoon', days: 0 });
    expect(billStanding(internet, '2026-09-08', null)).toEqual({ state: 'overdue', days: 3 });
  });

  it('is settled whatever the day once paid or skipped', () => {
    expect(billStanding(internet, '2026-09-30', 'paid')).toEqual({ state: 'paid', days: 0 });
    expect(billStanding(internet, '2026-08-01', 'skipped')).toEqual({ state: 'skipped', days: 0 });
  });

  it('without a pay-by day, is due on the out day and overdue the day after', () => {
    const pln = billWindow('2026-09', 20, null);
    expect(billStanding(pln, '2026-09-19', null)).toEqual({ state: 'upcoming', days: 1 });
    expect(billStanding(pln, '2026-09-20', null)).toEqual({ state: 'dueSoon', days: 0 });
    expect(billStanding(pln, '2026-09-21', null)).toEqual({ state: 'overdue', days: 1 });
  });
});

describe('which month a bill speaks for', () => {
  const internet = { outDay: 28, payByDay: 5, startsMonth: '2026-08' };

  it('raises last month while it is unsettled', () => {
    expect(currentBillMonth({ ...internet, today: '2026-09-08', settled: {} })).toBe('2026-08');
    expect(currentBillMonth({ ...internet, today: '2026-09-08', settled: { '2026-08': 'paid' } })).toBe('2026-09');
    expect(currentBillMonth({ ...internet, today: '2026-09-08', settled: { '2026-08': 'skipped' } })).toBe('2026-09');
  });

  it('never raises a month before the bill was tracked', () => {
    expect(currentBillMonth({ ...internet, startsMonth: '2026-09', today: '2026-09-08', settled: {} })).toBe('2026-09');
  });

  it('offers last, this and next month, oldest unsettled first', () => {
    expect(payableBillMonths({ ...internet, today: '2026-09-08', settled: {} })).toEqual(['2026-08', '2026-09', '2026-10']);
    expect(payableBillMonths({ ...internet, today: '2026-09-08', settled: { '2026-08': 'paid', '2026-09': 'skipped' } })).toEqual(['2026-10']);
    expect(payableBillMonths({ ...internet, startsMonth: '2026-09', today: '2026-09-08', settled: {} })).toEqual(['2026-09', '2026-10']);
  });
});

describe('a paused bill', () => {
  const internet = { startsMonth: '2026-01', outDay: 5, payByDay: null };

  it('covers the months up to the one it comes back in', () => {
    expect(pausedMonths('2026-10', '2026-12')).toEqual(['2026-10', '2026-11']);
    expect(pausedMonths('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(pausedMonths('2026-10', '2026-10')).toEqual([]);
  });

  it('starts this month, or the first month after it that is not already dealt with', () => {
    expect(pauseStart('2026-10-01', {})).toBe('2026-10');
    expect(pauseStart('2026-10-01', { '2026-10': 'paid' })).toBe('2026-11');
    expect(pauseStart('2026-10-01', { '2026-10': 'paid', '2026-11': 'skipped' })).toBe('2026-12');
    // Last month's bill is not swept into a pause.
    expect(pauseStart('2026-10-01', { '2026-09': 'paused' })).toBe('2026-10');
  });

  it('comes back the month after its last paused month, and by itself once those months are past', () => {
    expect(pausedUntil(['2026-10', '2026-11'], '2026-10-15')).toBe('2026-12');
    expect(pausedUntil(['2026-10', '2026-11'], '2026-11-30')).toBe('2026-12');
    expect(pausedUntil(['2026-10', '2026-11'], '2026-12-01')).toBeNull();
    expect(pausedUntil([], '2026-10-01')).toBeNull();
  });

  it('is neither due nor late in a paused month, and says Paused', () => {
    const window = billWindow('2026-09', 1, null);
    expect(billStanding(window, '2026-10-20', 'paused')).toEqual({ state: 'paused', days: 0 });
    expect(billPill({ state: 'paused', days: 0 }, window, null)).toEqual({ text: 'Paused', tone: 'grey' });
  });

  it('a paused last month does not hold the row back, and a paused month is still payable, last', () => {
    expect(currentBillMonth({ ...internet, today: '2026-10-08', settled: { '2026-09': 'paused' } })).toBe('2026-10');
    expect(payableBillMonths({ ...internet, today: '2026-10-08', settled: { '2026-09': 'paid', '2026-10': 'paused' } })).toEqual(['2026-11', '2026-10']);
  });

  it('names its month short, with the year', () => {
    expect(monthYear('2027-01')).toBe('Jan 2027');
  });
});

describe('words', () => {
  const window = billWindow('2026-09', 20, 25);

  it('says each state the way the pill does', () => {
    expect(billPill({ state: 'upcoming', days: 5 }, window, null)).toEqual({ text: 'Opens 20 Sep', tone: 'grey' });
    expect(billPill({ state: 'open', days: 5 }, window, null)).toEqual({ text: 'Pay by 25 Sep', tone: 'blue' });
    expect(billPill({ state: 'dueSoon', days: 2 }, window, null)).toEqual({ text: 'Due in 2 days', tone: 'amber' });
    expect(billPill({ state: 'dueSoon', days: 1 }, window, null).text).toBe('Due in 1 day');
    expect(billPill({ state: 'dueSoon', days: 0 }, window, null).text).toBe('Due today');
    expect(billPill({ state: 'overdue', days: 3 }, window, null)).toEqual({ text: 'Overdue 3 days', tone: 'red' });
    expect(billPill({ state: 'overdue', days: 1 }, window, null).text).toBe('Overdue 1 day');
    expect(billPill({ state: 'paid', days: 0 }, window, '2026-09-01')).toEqual({ text: '✓ Paid 1 Sep', tone: 'green' });
    expect(billPill({ state: 'skipped', days: 0 }, window, null)).toEqual({ text: 'Skipped', tone: 'grey' });
  });

  it('names months, days and the schedule', () => {
    expect(monthName('2026-08', 'long')).toBe('August');
    expect(monthName('2026-08', 'short')).toBe('Aug');
    expect(dayMonth('2026-09-08')).toBe('8 Sep');
    expect(billSchedule(28, 5)).toBe('Every month · out on the 28th · pay by the 5th');
    expect(billSchedule(1, null)).toBe('Every month · out on the 1st');
    expect(billSchedule(22, 23)).toBe('Every month · out on the 22nd · pay by the 23rd');
    expect(billSchedule(11, 12)).toBe('Every month · out on the 11th · pay by the 12th');
  });
});

describe('an every-few-months bill added after its starting month has passed (Mazda Service, 26 Nov 2026)', () => {
  // Every 6 months from October, due on the 1st: 1 Oct 2026, 1 Apr 2027, 1 Oct 2027.
  it('starts at the next occurrence of its gap, not at the next October', () => {
    expect(nextOccurrenceMonth('2026-11-26', 10, 1, 6)).toBe('2027-04');
    expect(nextOccurrenceMonth('2026-11-26', 10, 1, 2)).toBe('2026-12');
    // Its day not passed yet this month: this month's.
    expect(nextOccurrenceMonth('2026-10-01', 10, 1, 6)).toBe('2026-10');
    // A yearly bill is unchanged: the next October.
    expect(nextOccurrenceMonth('2026-11-26', 10, 1)).toBe('2027-10');
    expect(nextOccurrenceMonth('2026-11-26', 10, 1, 12)).toBe('2027-10');
  });

  it('a purchase from before the bill started goes to the occurrence it was made in, asked', () => {
    const rules = { today: '2026-11-26', startsMonth: '2027-04', outDay: 1, payByDay: null, settled: {}, yearlyMonth: 10, repeatEvery: 6 };
    expect(linkChoice('2026-10-02', rules)).toEqual({ month: '2026-10', ask: true });
    // A month the bill did not come out in: its first occurrence, asked.
    expect(linkChoice('2027-03-25', { ...rules, today: '2027-03-25' })).toEqual({ month: '2027-04', ask: true });
    expect(linkChoice('2026-11-03', rules)).toEqual({ month: '2027-04', ask: true });
    // In October, but before its day: not October's.
    expect(linkChoice('2026-10-01', { ...rules, outDay: 5 })).toEqual({ month: '2027-04', ask: true });
    // October already has a payment: the first occurrence, asked.
    expect(linkChoice('2026-10-02', { ...rules, settled: { '2026-10': 'paid' } })).toEqual({ month: '2027-04', ask: true });
  });

  it('a yearly bill takes a purchase from before it started in that year, not the next', () => {
    const rules = { today: '2026-11-26', startsMonth: '2027-10', outDay: 1, payByDay: null, settled: {}, yearlyMonth: 10 };
    expect(linkChoice('2026-10-02', rules)).toEqual({ month: '2026-10', ask: true });
  });
});

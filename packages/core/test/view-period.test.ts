import { describe, expect, it } from 'vitest';
import { parsePeriod, periodLabel, quickRange, stepPeriod, weekOf, weeksOfMonth } from '../src/index';

describe('parsePeriod', () => {
  it('reads a month', () => {
    expect(parsePeriod('2026-09')).toEqual({ kind: 'month', value: '2026-09', from: '2026-09-01', to: '2026-09-30' });
  });

  it('reads an ISO week, Monday to Sunday', () => {
    expect(parsePeriod('2026-W38')).toEqual({ kind: 'week', value: '2026-W38', from: '2026-09-14', to: '2026-09-20' });
  });

  it('reads the first ISO week of a year that starts in the year before', () => {
    // 1 January 2026 is a Thursday, so week 1 starts on Monday 29 December 2025.
    expect(parsePeriod('2026-W01')).toMatchObject({ from: '2025-12-29', to: '2026-01-04' });
  });

  it('reads a quarter and a year', () => {
    expect(parsePeriod('2026-Q3')).toEqual({ kind: 'quarter', value: '2026-Q3', from: '2026-07-01', to: '2026-09-30' });
    expect(parsePeriod('2026')).toEqual({ kind: 'year', value: '2026', from: '2026-01-01', to: '2026-12-31' });
  });

  it('reads all time and a custom stretch', () => {
    expect(parsePeriod('all')).toEqual({ kind: 'all', value: 'all', from: null, to: null });
    expect(parsePeriod('2026-07-01..2026-09-17')).toEqual({ kind: 'custom', value: '2026-07-01..2026-09-17', from: '2026-07-01', to: '2026-09-17' });
  });

  it('refuses what is not a period', () => {
    for (const bad of ['', '2026-13', '2026-W54', '2026-Q5', '26', '2026-09-17..2026-07-01', 'soon']) {
      expect(parsePeriod(bad)).toBeNull();
    }
  });
});

describe('stepPeriod', () => {
  it('steps by the period’s own unit', () => {
    expect(stepPeriod('2026-09', -1)).toBe('2026-08');
    expect(stepPeriod('2026-01', -1)).toBe('2025-12');
    expect(stepPeriod('2026-W38', 1)).toBe('2026-W39');
    expect(stepPeriod('2026-W01', -1)).toBe('2025-W52');
    expect(stepPeriod('2026-Q1', -1)).toBe('2025-Q4');
    expect(stepPeriod('2026', 1)).toBe('2027');
  });

  it('has nothing next to all time or a custom stretch', () => {
    expect(stepPeriod('all', 1)).toBeNull();
    expect(stepPeriod('2026-07-01..2026-09-17', 1)).toBeNull();
  });
});

describe('periodLabel', () => {
  it('names each kind the way a person would', () => {
    expect(periodLabel('2026-09')).toBe('September 2026');
    expect(periodLabel('2026-W38')).toBe('14 – 20 Sep 2026');
    expect(periodLabel('2026-W40')).toBe('28 Sep – 4 Oct 2026');
    expect(periodLabel('2026-W01')).toBe('29 Dec 2025 – 4 Jan 2026');
    expect(periodLabel('2026-Q3')).toBe('Q3 2026');
    expect(periodLabel('2026')).toBe('2026');
    expect(periodLabel('all')).toBe('All time');
    expect(periodLabel('2026-07-01..2026-09-17')).toBe('1 Jul – 17 Sep 2026');
  });
});

describe('weeks', () => {
  it('finds the ISO week a day falls in', () => {
    expect(weekOf('2026-09-17')).toBe('2026-W38');
    expect(weekOf('2026-01-01')).toBe('2026-W01');
    expect(weekOf('2027-01-01')).toBe('2026-W53');
  });

  it('lists the weeks that start in a month, not the one that started in the month before', () => {
    // 1 Sep 2026 is a Tuesday: W36 began on 31 Aug, so it is August's.
    expect(weeksOfMonth('2026-09').map((week) => week.value)).toEqual(['2026-W37', '2026-W38', '2026-W39', '2026-W40']);
    expect(weeksOfMonth('2026-08').map((week) => week.value)).toEqual(['2026-W32', '2026-W33', '2026-W34', '2026-W35', '2026-W36']);
    // A month starting on a Monday keeps its first week.
    expect(weeksOfMonth('2027-02').map((week) => week.from)).toEqual(['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22']);
    // The last week of December can run into the next year, and carries the old year's number.
    expect(weeksOfMonth('2026-12').map((week) => week.value)).toEqual(['2026-W50', '2026-W51', '2026-W52', '2026-W53']);
    expect(weeksOfMonth('2026-11').map((week) => `${week.from}..${week.to}`)).toEqual([
      '2026-11-02..2026-11-08',
      '2026-11-09..2026-11-15',
      '2026-11-16..2026-11-22',
      '2026-11-23..2026-11-29',
      '2026-11-30..2026-12-06',
    ]);
  });
});

describe('quick ranges', () => {
  it('end on today and count it', () => {
    expect(quickRange('last-7-days', '2026-11-26')).toBe('2026-11-20..2026-11-26');
    expect(quickRange('last-30-days', '2026-11-26')).toBe('2026-10-28..2026-11-26');
    expect(quickRange('last-3-months', '2026-11-26')).toBe('2026-08-27..2026-11-26');
    expect(quickRange('last-12-months', '2026-11-26')).toBe('2025-11-27..2026-11-26');
    expect(quickRange('this-year', '2026-11-26')).toBe('2026-01-01..2026-11-26');
    expect(quickRange('all', '2026-11-26')).toBe('all');
  });

  it('cross a year and a short month', () => {
    expect(quickRange('last-7-days', '2026-01-03')).toBe('2025-12-28..2026-01-03');
    // 31 May back three months is the last day of February; the range starts the day after.
    expect(quickRange('last-3-months', '2026-05-31')).toBe('2026-03-01..2026-05-31');
    expect(quickRange('this-year', '2026-01-01')).toBe('2026-01-01..2026-01-01');
  });

  it('are ranges the period reader takes', () => {
    for (const choice of ['last-7-days', 'last-30-days', 'last-3-months', 'last-12-months', 'this-year'] as const) {
      expect(parsePeriod(quickRange(choice, '2026-11-26'))?.kind).toBe('custom');
    }
  });
});

import { formatMinor } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { pauseSpanNote, pauseSpanWords, weekdayDayMonth, weeklyDueWords, weeklyHeroLine, weeklyPaidNote, weeklyPausedLines, weeklySkippedText, weeklyWhyLine, weeksWords } from './bill-view';

// Invented: Rp 1.000.000 every 3 weeks, next due Tue 15 Dec 2026.
describe('a bill by weeks on its page', () => {
  it('names a date with its weekday', () => {
    expect(weekdayDayMonth('2026-12-15')).toBe('Tue, 15 Dec');
    expect(weekdayDayMonth('2027-01-05')).toBe('Tue, 5 Jan');
  });

  it('says how far the next one is', () => {
    expect(weeklyDueWords('2026-12-15', '2026-11-25')).toEqual({ text: 'Due · in 20 days', tone: 'ink-3' });
    expect(weeklyDueWords('2026-11-27', '2026-11-25')).toEqual({ text: 'Due · in 2 days', tone: 'warn' });
    expect(weeklyDueWords('2026-11-25', '2026-11-25')).toEqual({ text: 'Due today', tone: 'warn' });
    expect(weeklyDueWords('2026-11-24', '2026-11-25')).toEqual({ text: 'Overdue · 1 day', tone: 'alarm' });
  });

  it('gives what it comes to a month and the next date under the amount', () => {
    const money = (minor: number) => formatMinor(minor, 'IDR');
    expect(weeklyHeroLine(100_000_000, 3, '2026-12-15', money, '2026-11-25')).toBe(`≈ ${formatMinor(144_800_000, 'IDR')} a month · next 15 Dec`);
    expect(weeklyHeroLine(null, 3, '2026-12-15', money, '2026-11-25')).toBe('Amount varies · next 15 Dec');
    expect(weeklyHeroLine(100_000_000, 3, '2026-11-03', money, '2026-11-25')).toBe(`≈ ${formatMinor(144_800_000, 'IDR')} a month · overdue since 3 Nov`);
    expect(weeksWords(1)).toBe('1 week');
    expect(weeksWords(3)).toBe('3 weeks');
  });
});

describe('skip and pause by weeks (2026-11-26)', () => {
  it('says why the next date is that day', () => {
    expect(weeklyWhyLine({ everyWeeks: 3, anchor: { kind: 'paid', on: '2026-11-21' } })).toBe('3 weeks after the last one, 21 Nov');
    expect(weeklyWhyLine({ everyWeeks: 3, anchor: { kind: 'skipped', on: '2026-12-12' } })).toBe('3 weeks after the skipped one, 12 Dec');
    expect(weeklyWhyLine({ everyWeeks: 3, anchor: { kind: 'resumed', on: '2027-01-05' } })).toBe('3 weeks after resuming, 5 Jan');
    expect(weeklyWhyLine({ everyWeeks: 1, anchor: { kind: 'paid', on: '2026-11-21' } })).toBe('1 week after the last one, 21 Nov');
    expect(weeklyWhyLine({ everyWeeks: 3, anchor: { kind: 'start', on: '2026-10-09' } })).toBe('From the start, 9 Oct');
  });

  it('says a paused bill has nothing due, and how it comes back', () => {
    expect(weeklyPausedLines('2026-12-20')).toEqual({ status: 'Since 20 Dec · Nothing due while paused', why: 'Resume when back; a top-up resumes it too' });
  });

  it('names the skipped date in its toast', () => {
    expect(weeklySkippedText('Electricity', '2026-12-12')).toBe('Skipped Electricity for 12 Dec');
  });

  it('notes a top-up made early, late or that resumed it', () => {
    const due = { '2026-12-05': '2026-12-12', '2026-11-24': '2026-11-20', '2026-11-21': '2026-11-21', '2027-01-08': null };
    expect(weeklyPaidNote('2026-12-05', due)).toBe('7 days early');
    expect(weeklyPaidNote('2026-11-24', due)).toBe('4 days late');
    expect(weeklyPaidNote('2026-11-21', due)).toBeNull();
    expect(weeklyPaidNote('2027-01-08', due)).toBe('resumed');
    expect(weeklyPaidNote('2026-10-01', due)).toBeNull();
  });

  it('writes a pause as one line', () => {
    expect(pauseSpanWords('2026-12-20', '2027-01-05')).toBe('20 Dec – 5 Jan');
    expect(pauseSpanWords('2026-11-20', '2026-12-05')).toBe('20 Nov – 5 Dec');
    expect(pauseSpanWords('2026-12-20', null)).toBe('20 Dec');
    expect(pauseSpanNote([])).toBe('Paused');
    expect(pauseSpanNote(['2027-01-02'])).toBe('Paused · 2 Jan not due');
    expect(pauseSpanNote(['2027-01-02', '2027-01-23'])).toBe('Paused · 2 dates not due');
  });
});

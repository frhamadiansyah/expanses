import { describe, expect, it } from 'vitest';
import { weeklyDueBefore, weeklyDueDatesBetween, weeklyPauseSpans, weeklyPlan } from '../src/index';

/*
 * Skip, Pause and "next = N weeks after the last top-up" for a bill by weeks (owner's mockups, 26 Nov 2026). Invented: a
 * prepaid token of 300.000 every 3 weeks, started Fri 9 Oct 2026 and bought 9 Oct, 30 Oct and 21 Nov.
 */
const base = { startOn: '2026-10-09', everyWeeks: 3, paidOn: ['2026-10-09', '2026-10-30', '2026-11-21'] };

describe('the next date of a bill by weeks (rule C)', () => {
  it('is N weeks after the last top-up, and says so', () => {
    expect(weeklyPlan(base)).toEqual({ nextDue: '2026-12-12', anchor: { kind: 'paid', on: '2026-11-21' }, pausedSince: null });
  });

  it('follows a top-up made early or late', () => {
    expect(weeklyPlan({ ...base, paidOn: [...base.paidOn, '2026-12-05'] }).nextDue).toBe('2026-12-26');
    expect(weeklyPlan({ ...base, paidOn: [...base.paidOn, '2026-12-16'] }).nextDue).toBe('2027-01-06');
  });

  it('counts from the start before any top-up', () => {
    expect(weeklyPlan({ ...base, paidOn: [] })).toEqual({ nextDue: '2026-10-09', anchor: { kind: 'start', on: '2026-10-09' }, pausedSince: null });
  });

  it('is never before the start: a start moved later wins, and says so', () => {
    expect(weeklyPlan({ ...base, startOn: '2027-01-15' })).toEqual({ nextDue: '2027-01-15', anchor: { kind: 'start', on: '2027-01-15' }, pausedSince: null });
  });

  it('says how early or late each top-up was against the date it was due', () => {
    const early = { ...base, paidOn: [...base.paidOn, '2026-12-05'] };
    expect(weeklyDueBefore(early, '2026-12-05')).toBe('2026-12-12');
    expect(weeklyDueBefore(early, '2026-11-21')).toBe('2026-11-20');
    expect(weeklyDueBefore(early, '2026-10-09')).toBe('2026-10-09');
  });
});

describe('skipping one', () => {
  const skipped = { ...base, skippedOn: ['2026-12-12'] };

  it('moves the next one to N weeks after the skipped date', () => {
    expect(weeklyPlan(skipped)).toEqual({ nextDue: '2027-01-02', anchor: { kind: 'skipped', on: '2026-12-12' }, pausedSince: null });
  });

  it('takes the skipped date out of its month, and counts the rest from it', () => {
    expect(weeklyDueDatesBetween(base, '2026-12-01', '2026-12-31')).toEqual(['2026-12-12']);
    expect(weeklyDueDatesBetween(skipped, '2026-12-01', '2026-12-31')).toEqual([]);
    expect(weeklyDueDatesBetween(skipped, '2027-01-01', '2027-01-31')).toEqual(['2027-01-02', '2027-01-23']);
    // The months already paid are as they were.
    expect(weeklyDueDatesBetween(skipped, '2026-11-01', '2026-11-30')).toEqual(['2026-11-21']);
  });

  it('a top-up after the skip is the last one again', () => {
    expect(weeklyPlan({ ...skipped, paidOn: [...base.paidOn, '2026-12-20'] })).toMatchObject({ nextDue: '2027-01-10', anchor: { kind: 'paid', on: '2026-12-20' } });
  });

  it('a top-up on the skipped day itself wins over the skip', () => {
    expect(weeklyPlan({ ...skipped, paidOn: [...base.paidOn, '2026-12-12'] }).anchor).toEqual({ kind: 'paid', on: '2026-12-12' });
  });
});

describe('pausing', () => {
  // Bought 12 Dec, away from 20 Dec: 2 Jan would have been next.
  const away = { ...base, paidOn: [...base.paidOn, '2026-12-12'] };
  const paused = { ...away, pauses: [{ from: '2026-12-20', until: null }] };

  it('has nothing due while paused, from the day it began', () => {
    expect(weeklyPlan(paused)).toMatchObject({ nextDue: null, pausedSince: '2026-12-20' });
    expect(weeklyDueDatesBetween(paused, '2027-01-01', '2027-01-31')).toEqual([]);
    expect(weeklyDueDatesBetween(paused, '2026-12-01', '2026-12-31')).toEqual(['2026-12-12']);
  });

  it('drops one already late when it is paused: nothing is due while paused', () => {
    const late = { ...base, pauses: [{ from: '2026-12-20', until: null }] };
    expect(weeklyDueDatesBetween(late, '2026-12-01', '2026-12-31')).toEqual([]);
  });

  it('resumed, counts N weeks from the day back', () => {
    const back = { ...away, pauses: [{ from: '2026-12-20', until: '2027-01-05' }] };
    expect(weeklyPlan(back)).toEqual({ nextDue: '2027-01-26', anchor: { kind: 'resumed', on: '2027-01-05' }, pausedSince: null });
    expect(weeklyDueDatesBetween(back, '2027-01-01', '2027-01-31')).toEqual(['2027-01-26']);
    expect(weeklyPauseSpans(back)).toEqual([{ from: '2026-12-20', until: '2027-01-05', endedBy: 'resume', notDue: ['2027-01-02'] }]);
  });

  it('a top-up while paused resumes it on that day, and the next is N weeks after it', () => {
    const topUp = { ...paused, paidOn: [...away.paidOn, '2027-01-08'] };
    expect(weeklyPlan(topUp)).toEqual({ nextDue: '2027-01-29', anchor: { kind: 'paid', on: '2027-01-08' }, pausedSince: null });
    expect(weeklyPauseSpans(topUp)).toEqual([{ from: '2026-12-20', until: '2027-01-08', endedBy: 'paid', notDue: ['2027-01-02'] }]);
    expect(weeklyDueBefore(topUp, '2027-01-08')).toBeNull();
  });

  it('a top-up on the day it was paused is the one before leaving: it stays paused', () => {
    expect(weeklyPlan({ ...paused, paidOn: [...away.paidOn, '2026-12-20'] })).toMatchObject({ nextDue: null, pausedSince: '2026-12-20' });
  });

  it('a top-up dated before the pause leaves it paused', () => {
    expect(weeklyPlan({ ...paused, paidOn: [...away.paidOn, '2026-12-18'] }).nextDue).toBeNull();
  });

  it('a top-up that ended a pause, once undone, leaves it paused again', () => {
    expect(weeklyPlan(paused).nextDue).toBeNull();
  });

  it('a pause ended the day it began counts for nothing', () => {
    const none = { ...away, pauses: [{ from: '2026-12-20', until: '2026-12-20' }] };
    expect(weeklyPlan(none)).toEqual(weeklyPlan(away));
    expect(weeklyPauseSpans(none)).toEqual([]);
  });

  it('lists an open pause with nothing marked not due yet', () => {
    expect(weeklyPauseSpans(paused)).toEqual([{ from: '2026-12-20', until: null, endedBy: null, notDue: [] }]);
  });

  it('a second pause ends the first, and only the last is open', () => {
    const twice = { ...away, pauses: [{ from: '2026-12-20', until: null }, { from: '2027-01-10', until: null }] };
    expect(weeklyPlan(twice)).toMatchObject({ nextDue: null, pausedSince: '2027-01-10' });
  });

  it('a skip before a pause and a resume after it: the resume is the last word', () => {
    const both = { ...base, skippedOn: ['2026-12-12'], pauses: [{ from: '2026-12-20', until: '2027-01-05' }] };
    expect(weeklyPlan(both)).toMatchObject({ nextDue: '2027-01-26', anchor: { kind: 'resumed', on: '2027-01-05' } });
    expect(weeklyPauseSpans(both)[0]!.notDue).toEqual(['2027-01-02']);
  });
});

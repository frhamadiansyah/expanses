/*
 * Bills that repeat every few weeks (2026-11-25): a prepaid electricity token bought roughly every 3 weeks. One plain
 * rule, the same one the bill's page says under its date (rule C, owner 26 Nov 2026): the next one is N weeks after the
 * last thing that happened to it — the latest top-up, the latest one skipped, or the day it came back from a pause —
 * before any of these, the bill's start date, and never before it. Buying early or late moves the rest with it.
 *
 * Skip (2026-11-26) drops the one due: the token is still full, so the next is N weeks after the skipped date. Pause
 * covers time away: from the day it began nothing is due, until Resume or a top-up recorded after that day, and the N
 * weeks start again from it. Nothing else is kept: the payments' own dates are the dates that were due, and the ones
 * after are counted from the latest.
 *
 * A week-repeating bill's payment is keyed by its own day (`bill_payments.bill_month` holds 'YYYY-MM-DD' for it, where
 * every other bill holds its month 'YYYY-MM'), so a month can hold two of them and neither reads as paid twice. Its skips
 * and pauses are keyed by their day the same way (bill_skips.month, bill_pauses.month; migration 0135).
 */

/** The fewest and the most weeks between a week-repeating bill's payments. */
export const WEEKS_EVERY_MIN = 1;
export const WEEKS_EVERY_MAX = 8;

/** A week-repeating bill's payment key: the day it was paid, YYYY-MM-DD. Every other bill's key is its month. */
export const BILL_DAY_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Whether `every` is a usable gap in weeks. */
export const isWeeksEvery = (every: number | null | undefined): every is number =>
  every != null && Number.isInteger(every) && every >= WEEKS_EVERY_MIN && every <= WEEKS_EVERY_MAX;

const utc = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));

/** A YYYY-MM-DD date `n` days later (earlier when negative). */
export function addDaysIso(date: string, n: number): string {
  return new Date(utc(date) + n * 86_400_000).toISOString().slice(0, 10);
}

/** A pause of a bill by weeks: the day it began, and the day it was resumed (null while it goes on). YYYY-MM-DD. */
export interface WeeklyPause {
  from: string;
  until: string | null;
}

/** What a bill by weeks' dates are worked out from: its start, its gap, and what happened to it. */
export interface WeeklyInput {
  startOn: string;
  everyWeeks: number;
  /** The days it was topped up (paid), in any order. */
  paidOn: readonly string[];
  /** The days whose top-up was skipped. */
  skippedOn?: readonly string[];
  pauses?: readonly WeeklyPause[];
}

/** Why the next date is that day: N weeks after a top-up, a skipped one or a resume — or the bill's start. */
export interface WeeklyAnchor {
  kind: 'start' | 'paid' | 'skipped' | 'resumed';
  on: string;
}

/** Where a bill by weeks stands: its next date and why, or — while paused — no date and the day the pause began. */
export interface WeeklyPlan {
  /** Null while paused: nothing is due. */
  nextDue: string | null;
  anchor: WeeklyAnchor;
  /** The day the pause going on now began; null when not paused. */
  pausedSince: string | null;
}

/** A pause as it was lived: the days it covered, what ended it, and the dates that were not due because of it. */
export interface WeeklyPauseSpan {
  from: string;
  /** The day it ended (Resume, a top-up, or another pause begun); null while it goes on. */
  until: string | null;
  endedBy: 'resume' | 'paid' | 'pause' | null;
  /** The dates that would have been due from the pause's start to its end, oldest first; none while it goes on. */
  notDue: string[];
}

/** Which of two things on one day speaks for the date: a top-up over a skip, a skip over a resume. */
const RANK: Record<WeeklyAnchor['kind'], number> = { paid: 3, skipped: 2, resumed: 1, start: 0 };

/**
 * Each pause, oldest first, with the day it really ended: the earliest of its Resume, the first top-up recorded after the
 * day it began (one on that day is the one bought before leaving), and the next pause's start. A pause that ended the day
 * it began covers nothing and is left out.
 */
function spansOf(input: WeeklyInput): Omit<WeeklyPauseSpan, 'notDue'>[] {
  const pauses = [...(input.pauses ?? [])].sort((a, b) => a.from.localeCompare(b.from));
  const paid = [...input.paidOn].sort();
  return pauses
    .map((pause, i) => {
      const ends: { on: string; by: 'resume' | 'paid' | 'pause' }[] = [];
      const topUp = paid.find((d) => d > pause.from);
      if (topUp) ends.push({ on: topUp, by: 'paid' });
      if (pause.until !== null) ends.push({ on: pause.until, by: 'resume' });
      const next = pauses[i + 1];
      if (next) ends.push({ on: next.from, by: 'pause' });
      // The earliest end; on one day, a top-up over a resume over another pause (the order pushed).
      const end = ends.reduce<(typeof ends)[number] | null>((min, e) => (min === null || e.on < min.on ? e : min), null);
      return { from: pause.from, until: end?.on ?? null, endedBy: end?.by ?? null };
    })
    .filter((span) => span.until === null || span.until > span.from);
}

/**
 * Where a bill by weeks stands (rule C): N weeks after the latest top-up, skipped date or resume — on one day, a top-up
 * over a skip over a resume — else its start, and never before its start. While a pause goes on nothing is due.
 */
export function weeklyPlan(input: WeeklyInput): WeeklyPlan {
  const spans = spansOf(input);
  const open = spans.find((span) => span.until === null) ?? null;
  const anchors: WeeklyAnchor[] = [
    ...input.paidOn.map((on) => ({ kind: 'paid' as const, on })),
    ...(input.skippedOn ?? []).map((on) => ({ kind: 'skipped' as const, on })),
    ...spans.filter((span) => span.endedBy === 'resume').map((span) => ({ kind: 'resumed' as const, on: span.until! })),
  ];
  const last = anchors.reduce<WeeklyAnchor | null>((max, a) => (max === null || a.on > max.on || (a.on === max.on && RANK[a.kind] > RANK[max.kind]) ? a : max), null);
  const start: WeeklyAnchor = { kind: 'start', on: input.startOn };
  const after = last === null ? null : addDaysIso(last.on, input.everyWeeks * 7);
  const counted = after === null || after < input.startOn ? { nextDue: input.startOn, anchor: start } : { nextDue: after, anchor: last! };
  return open ? { nextDue: null, anchor: counted.anchor, pausedSince: open.from } : { ...counted, pausedSince: null };
}

/**
 * The day a bill by weeks is next due: `everyWeeks` weeks after the latest of `paidOn`, else `startOn`, and never
 * before `startOn` (a start moved later re-anchors it). With no skips or pauses; `weeklyPlan` takes those.
 */
export function weeklyNextDue(startOn: string, everyWeeks: number, paidOn: readonly string[]): string {
  return weeklyPlan({ startOn, everyWeeks, paidOn }).nextDue!;
}

/** What was known before `day`: the top-ups and skips before it, and the pauses begun before it as they stood then. */
function before(input: WeeklyInput, day: string, withDay: boolean): WeeklyInput {
  const keep = (d: string) => (withDay ? d <= day : d < day);
  return {
    ...input,
    paidOn: input.paidOn.filter(keep),
    skippedOn: (input.skippedOn ?? []).filter(keep),
    pauses: (input.pauses ?? []).filter((p) => p.from < day).map((p) => ({ from: p.from, until: p.until !== null && p.until < day ? p.until : null })),
  };
}

/**
 * The date that was due when a top-up on `day` was made: worked out from what came before it alone. Null when the bill
 * was paused then, so the top-up resumed it. Against `day` it says how early or late the top-up was.
 */
export function weeklyDueBefore(input: WeeklyInput, day: string): string | null {
  return weeklyPlan(before(input, day, false)).nextDue;
}

/**
 * Each pause, oldest first: the days it covered, what ended it, and the dates it took out — from the date due when it
 * began (top-ups and skips that day counted) to the day it ended. A pause still going on names none yet.
 */
export function weeklyPauseSpans(input: WeeklyInput): WeeklyPauseSpan[] {
  const step = input.everyWeeks * 7;
  return spansOf(input).map((span) => {
    const notDue: string[] = [];
    const due = span.until === null ? null : weeklyPlan(before(input, span.from, true)).nextDue;
    // Bounded: a bill left paused for years names only the dates it took out, a step at a time, and at most a year's.
    for (let d = due; d !== null && span.until !== null && d < span.until && notDue.length < 53; d = addDaysIso(d, step)) notDue.push(d);
    return { ...span, notDue };
  });
}

/**
 * The due dates of a week-repeating bill from `from` to `to` (both included), oldest first: the days it was paid, and
 * from its next due date on, one every `everyWeeks` weeks. A due date that has passed unpaid is still counted, and so
 * are the ones after it. A skipped date is not counted; while paused nothing is still to come. This is the one list of
 * "the times in a month" that the bills list, Budget, Cashflow and Wallet all read.
 */
export function weeklyDueDatesBetween(input: WeeklyInput, from: string, to: string): string[] {
  const dates = new Set(input.paidOn.filter((d) => d >= from && d <= to));
  const step = input.everyWeeks * 7;
  let next = weeklyPlan(input).nextDue;
  if (next === null) return [...dates].sort();
  // Straight to the first step on or after `from`, so a month far ahead is not walked to one step at a time.
  if (next < from) next = addDaysIso(next, Math.floor((utc(from) - utc(next)) / 86_400_000 / step) * step);
  for (; next <= to; next = addDaysIso(next, step)) if (next >= from) dates.add(next);
  return [...dates].sort();
}

/**
 * What a week-repeating bill comes to a month on average: `amountMinor` × 365 ÷ 7 ÷ `everyWeeks` ÷ 12, to four figures —
 * it is shown with "≈", a guide, not a figure anything is counted by. 1.000.000 every 3 weeks: 1.448.000.
 */
export function weeklyMonthlyMinor(amountMinor: number, everyWeeks: number): number {
  const exact = (amountMinor * 365) / 7 / everyWeeks / 12;
  if (!(exact > 0)) return 0;
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(exact)) - 3);
  return Math.round(exact / unit) * unit;
}

/**
 * A week-repeating bill's start date, as it is kept: the first month of its window on its day of the month (the
 * month's last day when it is shorter) — the same two fields every bill has, so no column is new.
 */
export function weeklyStartOn(startsMonth: string, dayOfMonth: number): string {
  const [y, m] = startsMonth.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${startsMonth}-${String(Math.min(dayOfMonth, last)).padStart(2, '0')}`;
}

/** "Every 3 weeks", or "Every week". */
export function weeklyRepeat(everyWeeks: number): string {
  return everyWeeks === 1 ? 'Every week' : `Every ${everyWeeks} weeks`;
}

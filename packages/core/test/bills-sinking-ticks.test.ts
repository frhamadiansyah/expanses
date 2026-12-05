import { describe, expect, it } from 'vitest';
import { type SinkingFundFacts, sinkingProgress, sinkingRecalc } from '../src/index';

/*
 * B + b1 (owner, 5 Dec 2026): a fund's saved total counts only what was really put by — opening, extras, and each month
 * ticked (linked transfers reaching its figure, or Already in the account). Months before the update count by
 * themselves unless taken back. The plan (each month's figure, the recalculations) never moves because a month is not
 * ticked. Invented: Car tax 2.400.000, 200.000 a month from October 2026.
 */

const base: SinkingFundFacts = { monthlyMinor: 200_000, startedMonth: '2026-10', entries: [] };
const ticks = (from: string | null, linked: Record<string, number> = {}, takenBack: string[] = []) => ({ from, linked: new Map(Object.entries(linked)), takenBack: new Set(takenBack) });

describe('a fund’s saved total counts what was really put by (B)', () => {
  it('with no ticks (a fund not read since the update), every begun month counts: as before', () => {
    const before = sinkingProgress(base, 2_400_000, '2027-09', '2026-12-05');
    const read = sinkingProgress({ ...base, ticks: ticks(null) }, 2_400_000, '2027-09', '2026-12-05');
    expect(read).toEqual(before);
    expect(before).toMatchObject({ savedMinor: 600_000, planSavedMinor: 600_000 });
  });

  it('b1: the months before the update count by themselves; December from the update on needs its tick', () => {
    const read = sinkingProgress({ ...base, ticks: ticks('2026-12') }, 2_400_000, '2027-09', '2026-12-05');
    expect(read).toMatchObject({ savedMinor: 400_000, planSavedMinor: 600_000 });
    expect(read.months.map((m) => [m.month, m.ticked, m.countedMinor])).toEqual([
      ['2026-10', 'before', 200_000],
      ['2026-11', 'before', 200_000],
      ['2026-12', 'none', 0],
    ]);
  });

  it('a month counts what is linked to it, never more than its figure; Already in the account counts it whole', () => {
    const part = sinkingProgress({ ...base, ticks: ticks('2026-12', { '2026-12': 150_000 }) }, 2_400_000, '2027-09', '2026-12-05');
    expect(part.savedMinor).toBe(550_000);
    expect(part.months.at(-1)).toMatchObject({ ticked: 'part', countedMinor: 150_000 });
    const over = sinkingProgress({ ...base, ticks: ticks('2026-12', { '2026-12': 500_000 }) }, 2_400_000, '2027-09', '2026-12-05');
    expect(over.savedMinor).toBe(600_000);
    expect(over.months.at(-1)).toMatchObject({ ticked: 'linked' });
  });

  it('a month before the update taken back needs a tick; the plan and the monthly figure do not move', () => {
    const facts = { ...base, ticks: ticks('2026-12', {}, ['2026-10']) };
    const read = sinkingProgress(facts, 2_400_000, '2027-09', '2026-12-05');
    expect(read).toMatchObject({ savedMinor: 200_000, planSavedMinor: 600_000, monthlyMinor: 200_000 });
    expect(sinkingRecalc(facts, 2_400_000, '2027-09', '2026-12-05', 'IDR')).toEqual(sinkingRecalc(base, 2_400_000, '2027-09', '2026-12-05', 'IDR'));
  });

  it('the opening and extras always count', () => {
    const facts: SinkingFundFacts = { ...base, entries: [{ id: 'o', kind: 'opening', month: null, amountMinor: 300_000, occurredOn: '2026-10-01' }], ticks: ticks('2026-10') };
    expect(sinkingProgress(facts, 2_400_000, '2027-09', '2026-12-05')).toMatchObject({ savedMinor: 300_000, planSavedMinor: 900_000 });
  });
});

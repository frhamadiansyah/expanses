import { describe, expect, it } from 'vitest';
import { reservedRefusal, sinkingSheetLine, type SinkingFundFacts } from '../src/index';

/*
 * A bill's Sinking fund in its Settings (owner, 4 Dec 2026, 1A): Reserved under it, and the grey line working out the
 * months from it. Invented figures: a Home cover bill of 1.200.000 a year, due in March.
 */

describe('reservedRefusal', () => {
  it('takes nothing up to the whole amount', () => {
    expect(reservedRefusal(0, 1_200_000)).toBeNull();
    expect(reservedRefusal(500_000, 1_200_000)).toBeNull();
    expect(reservedRefusal(1_200_000, 1_200_000)).toBeNull();
  });
  it('refuses below nothing, a part of a unit, and more than the amount, in the budget sheet words', () => {
    expect(reservedRefusal(-1, 1_200_000)).toBe('Reserved must be a figure of nothing or more');
    expect(reservedRefusal(0.5, 1_200_000)).toBe('Reserved must be a figure of nothing or more');
    expect(reservedRefusal(1_200_001, 1_200_000)).toBe('Reserved cannot be more than the amount');
  });
});

describe('sinkingSheetLine', () => {
  const base = { existing: null, existingCustom: false, targetMinor: 1_200_000, today: '2026-12-04', dueMonth: '2027-03', currency: 'IDR', typedMonthlyMinor: null, every: 12 };

  it('a new fund with 500.000 reserved: 700.000 over December to February, then the year at 100.000', () => {
    expect(sinkingSheetLine({ ...base, openingMinor: 500_000 })).toEqual({ kind: 'catch-up', monthlyMinor: 233_334, untilMonth: '2027-03', thenMinor: 100_000 });
  });

  it('a new fund with nothing reserved and a whole year ahead reads steady', () => {
    expect(sinkingSheetLine({ ...base, today: '2026-03-20', dueMonth: '2027-03', openingMinor: null })).toEqual({ kind: 'steady', monthlyMinor: 100_000, dueMonth: '2027-03' });
  });

  it('much already reserved: less than the steady figure, said steady with the month it is paid in', () => {
    expect(sinkingSheetLine({ ...base, openingMinor: 1_050_000 })).toEqual({ kind: 'steady', monthlyMinor: 50_000, dueMonth: '2027-03' });
  });

  it('a running fund, unchanged, reads its own figure from next month', () => {
    const existing: SinkingFundFacts = { monthlyMinor: 300_000, startedMonth: '2026-11', entries: [] };
    expect(sinkingSheetLine({ ...base, existing, oldTargetMinor: 1_200_000 })).toEqual({ kind: 'catch-up', monthlyMinor: 300_000, untilMonth: '2027-03', thenMinor: 100_000 });
  });

  it('a running fund given Reserved is worked out again from this month, as Save does', () => {
    const existing: SinkingFundFacts = { monthlyMinor: 300_000, startedMonth: '2026-11', entries: [] };
    // November's 300.000 is settled; 1.200.000 − 300.000 − 300.000 reserved = 600.000 over December..February.
    expect(sinkingSheetLine({ ...base, existing, oldTargetMinor: 1_200_000, openingMinor: 300_000 })).toEqual({
      kind: 'catch-up',
      monthlyMinor: 200_000,
      untilMonth: '2027-03',
      thenMinor: 100_000,
    });
  });

  it('every 6 months steadies at the amount over 6', () => {
    expect(sinkingSheetLine({ ...base, every: 6, targetMinor: 600_000, openingMinor: null, dueMonth: '2027-02' })).toEqual({
      kind: 'catch-up',
      monthlyMinor: 300_000,
      untilMonth: '2027-02',
      thenMinor: 100_000,
    });
  });
});

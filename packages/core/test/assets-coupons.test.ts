import { describe, expect, it } from 'vitest';
import { couponDatesBetween, couponGrossMinor, couponRecordedFor, couponTaxMinor, dueCouponDates, nextCouponAfterRecorded, nextCouponOn, previousCouponOn } from '../src/index';

describe('bond coupons', () => {
  it('is par × rate ÷ payments a year, with the tax at its own rate', () => {
    // Rp10.000.000 at 6,30% a year, paid monthly: Rp52.500 a month, Rp5.250 of it withheld at 10%.
    const gross = couponGrossMinor({ parUnitsMicro: 10_000_000 * 1_000_000, rateBps: 630, perYear: 12, currency: 'IDR' });
    expect(gross).toBe(52_500);
    expect(couponTaxMinor(gross, 1_000)).toBe(5_250);
    expect(couponGrossMinor({ parUnitsMicro: 10_000_000 * 1_000_000, rateBps: 630, perYear: 2, currency: 'IDR' })).toBe(315_000);
    expect(couponGrossMinor({ parUnitsMicro: 1_000 * 1_000_000, rateBps: 425, perYear: 2, currency: 'USD' })).toBe(2_125);
  });

  it('steps a month or six on the pay day, and on a short month its last day', () => {
    expect(nextCouponOn('2026-10-15', 12, 15)).toBe('2026-11-15');
    expect(nextCouponOn('2026-12-15', 12, 15)).toBe('2027-01-15');
    expect(nextCouponOn('2026-08-31', 2, 31)).toBe('2027-02-28');
    expect(nextCouponOn('2027-02-28', 2, 31)).toBe('2027-08-31');
    expect(nextCouponOn('2026-11-15', 4, 15)).toBe('2027-02-15');
    expect(nextCouponOn('2026-11-15', 1, 15)).toBe('2027-11-15');
  });

  it('owes every payment up to today, and none past maturity', () => {
    expect(dueCouponDates({ nextOn: '2026-08-15', perYear: 12, payDay: 15, maturesOn: null, today: '2026-10-22' })).toEqual(['2026-08-15', '2026-09-15', '2026-10-15']);
    expect(dueCouponDates({ nextOn: '2026-08-15', perYear: 12, payDay: 15, maturesOn: '2026-09-15', today: '2026-10-22' })).toEqual(['2026-08-15', '2026-09-15']);
    expect(dueCouponDates({ nextOn: '2026-11-15', perYear: 12, payDay: 15, maturesOn: null, today: '2026-10-22' })).toEqual([]);
  });
});

describe('a bond’s schedule over a stretch of time', () => {
  it('walks back from the next payment and forward to the end, never past maturity', () => {
    expect(previousCouponOn('2027-02-28', 2, 31)).toBe('2026-08-31');
    expect(couponDatesBetween({ nextOn: '2026-11-15', perYear: 4, payDay: 15, maturesOn: null, from: '2026-01-01', to: '2027-03-31' })).toEqual([
      '2026-02-15', '2026-05-15', '2026-08-15', '2026-11-15', '2027-02-15',
    ]);
    expect(couponDatesBetween({ nextOn: '2026-11-15', perYear: 2, payDay: 15, maturesOn: '2026-11-15', from: '2026-01-01', to: '2027-12-31' })).toEqual(['2026-05-15', '2026-11-15']);
  });
});

describe('a payment already recorded', () => {
  it('counts a coupon on its day or near it, never the payment before or after', () => {
    expect(couponRecordedFor('2026-11-18', 12, ['2026-11-18'])).toBe(true);
    // Recorded by hand two days late, or on the 20th before the pay day was put back to the 18th.
    expect(couponRecordedFor('2026-11-18', 12, ['2026-11-20'])).toBe(true);
    // A month on is the next payment's: the shortest gap (February) is 28 days, and 13 either side never reaches it.
    expect(couponRecordedFor('2026-12-18', 12, ['2026-11-18'])).toBe(false);
    expect(couponRecordedFor('2027-02-28', 12, ['2027-01-31'])).toBe(false);
    expect(couponRecordedFor('2027-03-31', 12, ['2027-02-28'])).toBe(false);
    // Every 6 months: a coupon a month off is still that payment's.
    expect(couponRecordedFor('2026-11-15', 2, ['2026-12-10'])).toBe(true);
    expect(couponRecordedFor('2026-11-15', 2, ['2026-05-15'])).toBe(false);
    expect(couponRecordedFor('2026-11-15', 12, [])).toBe(false);
  });

  it('is the payment after the last one recorded, from the first coupon', () => {
    const terms = { firstOn: '2026-06-18', perYear: 12 as const, payDay: 18, maturesOn: null };
    // None recorded: the first coupon.
    expect(nextCouponAfterRecorded({ ...terms, recorded: [] })).toBe('2026-06-18');
    // 18 Nov recorded by hand (and June to October before it): 18 Dec.
    expect(nextCouponAfterRecorded({ ...terms, recorded: ['2026-06-18', '2026-07-18', '2026-08-18', '2026-09-18', '2026-10-18', '2026-11-18'] })).toBe('2026-12-18');
    // One recorded a couple of days early or late is still that payment's.
    expect(nextCouponAfterRecorded({ ...terms, recorded: ['2026-06-16'] })).toBe('2026-07-18');
    expect(nextCouponAfterRecorded({ ...terms, recorded: ['2026-06-18', '2026-07-21'] })).toBe('2026-08-18');
    // The last one deleted: back to it.
    expect(nextCouponAfterRecorded({ ...terms, recorded: ['2026-06-18'] })).toBe('2026-07-18');
    // A coupon recorded before the first coupon is no payment of this schedule.
    expect(nextCouponAfterRecorded({ ...terms, recorded: ['2026-03-01'] })).toBe('2026-06-18');
    // The last payment recorded: past maturity, so the bond reads as matured.
    expect(nextCouponAfterRecorded({ ...terms, maturesOn: '2026-07-18', recorded: ['2026-06-18', '2026-07-18'] })).toBe('2026-08-18');
  });
});

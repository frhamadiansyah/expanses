import { addMonths, couponGrossMinor, couponTaxMinor, holdingPositionAfter, monthOf, nextCouponOn, type TradeRecord } from '@expanses/core';
import type { BondCouponRow } from '@expanses/db';

/*
 * A bond's coupons month by month, in the place of its value line (owner, 8 Dec 2026,
 * docs/mockups/2026-12-08-bond-coupon-bars.html): the twelve months ending with this one, then the twelve after it. A
 * month that is past shows what was recorded as received in it; a month a coupon is still expected in shows that coupon
 * pale. Pure, so the page draws what this decides and a test holds each month down.
 */

/** Months drawn up to and including this one, and after it. */
export const COUPON_MONTHS_BACK = 12;
export const COUPON_MONTHS_AHEAD = 12;

export interface CouponSlot {
  /** YYYY-MM. */
  month: string;
  /** What reached the bank from the coupons recorded in it: before tax, less the tax withheld. */
  receivedMinor: number;
  /** What the terms say is still to come in it (a coupon due and not recorded included), after tax. */
  expectedMinor: number;
}

export interface CouponBarsView {
  slots: CouponSlot[];
  /** The slot edge today's mark stands on: after this month, or before it while its coupon is still expected. */
  todayAt: number;
  /** The tallest month, received and expected together: one scale for every bar. */
  peakMinor: number;
}

export type CouponTerms = Pick<BondCouponRow, 'rateBps' | 'perYear' | 'payDay' | 'nextOn' | 'maturesOn' | 'taxBps'>;

/** Safety for terms whose next payment is set years back: the walk to the last month stops all the same. */
const WALK_CAP = 1_000;

/**
 * The 24 months of a bond's coupons, or null for a holding with no coupon terms (it keeps its line).
 *
 * Received: every coupon recorded on the bond (its `income` trades), in the month it is dated, net of the tax withheld.
 * Expected: every payment of the schedule from the terms' next payment on — so a coupon due and not yet recorded counts
 * too — never past maturity, in a month that has no coupon recorded already. One due by today is figured on the par
 * held that day, as recording it would; one still to come, on the par held now. A day with no par held pays nothing.
 */
export function couponBars(o: { today: string; terms: CouponTerms | null; trades: readonly TradeRecord[]; currency: string }): CouponBarsView | null {
  if (!o.terms) return null;
  const terms = o.terms;
  const thisMonth = monthOf(o.today);
  const first = addMonths(thisMonth, 1 - COUPON_MONTHS_BACK);
  const slots: CouponSlot[] = Array.from({ length: COUPON_MONTHS_BACK + COUPON_MONTHS_AHEAD }, (_, index) => ({
    month: addMonths(first, index),
    receivedMinor: 0,
    expectedMinor: 0,
  }));
  const slotOf = new Map(slots.map((slot) => [slot.month, slot]));
  const last = slots.at(-1)!.month;

  const recordedIn = new Set<string>();
  for (const trade of o.trades) {
    if (trade.kind !== 'income') continue;
    const month = monthOf(trade.occurredOn);
    recordedIn.add(month);
    const slot = slotOf.get(month);
    if (slot) slot.receivedMinor += trade.grossMinor - trade.taxMinor;
  }

  const unitsNow = holdingPositionAfter(o.trades, o.today).unitsMicro;
  const netOn = (unitsMicro: number) => {
    if (unitsMicro <= 0) return 0;
    const gross = couponGrossMinor({ parUnitsMicro: unitsMicro, rateBps: terms.rateBps, perYear: terms.perYear, currency: o.currency });
    return gross - couponTaxMinor(gross, terms.taxBps);
  };
  let on = terms.nextOn;
  for (let walked = 0; walked < WALK_CAP && monthOf(on) <= last && (terms.maturesOn === null || on <= terms.maturesOn); walked += 1) {
    const slot = slotOf.get(monthOf(on));
    if (slot && !recordedIn.has(slot.month)) slot.expectedMinor += netOn(on <= o.today ? holdingPositionAfter(o.trades, on).unitsMicro : unitsNow);
    on = nextCouponOn(on, terms.perYear, terms.payDay);
  }

  const current = COUPON_MONTHS_BACK - 1;
  return {
    slots,
    todayAt: slots[current]!.expectedMinor > 0 ? current : current + 1,
    peakMinor: Math.max(0, ...slots.map((slot) => slot.receivedMinor + slot.expectedMinor)),
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Jan 2026": a slot's month, spelled here as the page's days are rather than by the browser. */
export function couponMonthLabel(month: string): string {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return `${MONTHS[index - 1]} ${year}`;
}

/** What a tapped month reads: its month and whether its coupon came or is expected ("Dec 2026 · expected"). */
export function couponSlotLabel(slot: CouponSlot): string {
  return `${couponMonthLabel(slot.month)} · ${slot.receivedMinor > 0 ? 'received' : 'expected'}`;
}

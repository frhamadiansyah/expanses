import { currencyInfo } from '../money/currencies';

/*
 * A bond's coupon: a rate a year on its par value, paid a set number of times a year on a set day of the month, until
 * it matures. Pure arithmetic, so the schedule and the figure are the same on every screen that shows them.
 */

/** How many times a year a coupon is paid: yearly, every 6 months, every 3 months, monthly. */
export const COUPON_FREQUENCIES = [1, 2, 4, 12] as const;
export type CouponsPerYear = (typeof COUPON_FREQUENCIES)[number];

/** One coupon before tax, in minor units: par × rate ÷ payments a year. Par is the bond's units (its par value). */
export function couponGrossMinor(o: { parUnitsMicro: number; rateBps: number; perYear: CouponsPerYear; currency: string }): number {
  const par = o.parUnitsMicro / 1_000_000;
  return Math.round(((par * o.rateBps) / 10_000 / o.perYear) * 10 ** currencyInfo(o.currency).exponent);
}

/** The tax withheld from one coupon, at `taxBps` of it (10% is 1000), never more than the coupon. */
export function couponTaxMinor(grossMinor: number, taxBps: number): number {
  return Math.min(grossMinor, Math.round((grossMinor * taxBps) / 10_000));
}

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The payment after `on`: 12 ÷ per-year months on, on the bond's pay day — the month's last day when it is shorter. */
export function nextCouponOn(on: string, perYear: CouponsPerYear, payDay: number): string {
  const [y, m] = on.split('-').map(Number) as [number, number];
  const months = y * 12 + (m - 1) + 12 / perYear;
  const year = Math.floor(months / 12);
  const month = (months % 12) + 1;
  const day = Math.min(payDay, daysIn(year, month));
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Every payment from `nextOn` up to and including `today` — and never past `maturesOn` — oldest first. Capped, so a
 * term left years behind cannot record without end in one go.
 */
export function dueCouponDates(o: { nextOn: string; perYear: CouponsPerYear; payDay: number; maturesOn: string | null; today: string }, cap = 60): string[] {
  const out: string[] = [];
  let on = o.nextOn;
  while (on <= o.today && (o.maturesOn === null || on <= o.maturesOn) && out.length < cap) {
    out.push(on);
    on = nextCouponOn(on, o.perYear, o.payDay);
  }
  return out;
}

/** The payment before `on`: 12 ÷ per-year months back, on the bond's pay day — the month's last day when it is shorter. */
export function previousCouponOn(on: string, perYear: CouponsPerYear, payDay: number): string {
  const [y, m] = on.split('-').map(Number) as [number, number];
  const months = y * 12 + (m - 1) - 12 / perYear;
  const year = Math.floor(months / 12);
  const month = (months % 12) + 1;
  const day = Math.min(payDay, daysIn(year, month));
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Every payment of a bond's schedule from `from` to `to`, both included, oldest first — walked back from its next
 * payment for the ones before it — and never past `maturesOn`. What the Dividends page reads a bond's coupons from.
 */
export function couponDatesBetween(o: { nextOn: string; perYear: CouponsPerYear; payDay: number; maturesOn: string | null; from: string; to: string }): string[] {
  let start = o.nextOn;
  while (start >= o.from) start = previousCouponOn(start, o.perYear, o.payDay);
  const out: string[] = [];
  for (let on = nextCouponOn(start, o.perYear, o.payDay); on <= o.to && (o.maturesOn === null || on <= o.maturesOn); on = nextCouponOn(on, o.perYear, o.payDay)) {
    if (on >= o.from) out.push(on);
  }
  return out;
}

/**
 * How far either side of a payment's day a coupon recorded still counts as that payment's: under half the shortest gap
 * between two payments (28 days for a monthly one), so it is never the payment before or after.
 */
const SAME_PAYMENT_DAYS: Record<CouponsPerYear, number> = { 12: 13, 4: 44, 2: 90, 1: 182 };

const dayNumber = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86_400_000;

/**
 * Whether the payment on `on` already has its coupon among the days coupons were recorded on: one on its day, or near
 * enough to be no other payment's — recorded by hand a few days late, or before its pay day was moved. Such a payment is
 * never recorded again.
 */
export function couponRecordedFor(on: string, perYear: CouponsPerYear, recorded: readonly string[]): boolean {
  const day = dayNumber(on);
  return recorded.some((other) => Math.abs(dayNumber(other) - day) <= SAME_PAYMENT_DAYS[perYear]);
}

/**
 * A bond's next coupon (owner, 8 Dec 2026): the payment after the last one recorded, walked from its first coupon — its
 * first coupon while none is recorded. A coupon recorded, edited or deleted by hand moves it as the app's own do. Past
 * maturity it is the payment after the last (so the bond reads as matured).
 */
export function nextCouponAfterRecorded(o: { firstOn: string; perYear: CouponsPerYear; payDay: number; maturesOn: string | null; recorded: readonly string[] }): string {
  if (o.recorded.length === 0) return o.firstOn;
  const last = Math.max(...o.recorded.map(dayNumber)) + SAME_PAYMENT_DAYS[o.perYear];
  let next = o.firstOn;
  for (let on = o.firstOn, walked = 0; walked < 1_000 && dayNumber(on) <= last && (o.maturesOn === null || on <= o.maturesOn); walked += 1) {
    const after = nextCouponOn(on, o.perYear, o.payDay);
    if (couponRecordedFor(on, o.perYear, o.recorded)) next = after;
    on = after;
  }
  return next;
}

import type { TradeRecord } from '@expanses/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CouponBars } from './CouponBars';
import { type CouponTerms, couponBars, couponMonthLabel, couponSlotLabel } from './coupon-bars';

/*
 * A bond's coupon bars (owner, 8 Dec 2026, docs/mockups/2026-12-08-bond-coupon-bars.html). Invented figures: a bond
 * bought 22 May 2026 at Rp 50.000.000 par, 6,4% a year paid monthly on the 22nd, 10% withheld — Rp 266.667 a month
 * before tax, Rp 240.000 after it. Today is 8 Dec 2026, so the bars run Jan 2026 – Dec 2027.
 */

const TODAY = '2026-12-08';
const PAR = 50_000_000 * 1_000_000;
const GROSS = 266_667;
const TAX = 26_667;
const NET = 240_000;

let made = 0;
const trade = (kind: TradeRecord['kind'], occurredOn: string, over: Partial<TradeRecord> = {}): TradeRecord => ({
  id: `t${(made += 1)}`,
  accountId: 'bond',
  kind,
  occurredOn,
  createdAt: `${occurredOn}T09:00:00Z`,
  unitsMicro: 0,
  grossMinor: 0,
  feeMinor: 0,
  taxMinor: 0,
  ...over,
});
const buy = trade('buy', '2026-05-22', { unitsMicro: PAR, grossMinor: 50_000_000 });
const coupon = (on: string) => trade('income', on, { grossMinor: GROSS, taxMinor: TAX });
const terms = (over: Partial<CouponTerms> = {}): CouponTerms => ({ rateBps: 640, perYear: 12, payDay: 22, nextOn: '2026-12-22', maturesOn: null, taxBps: 1_000, ...over });
const recorded = ['2026-06-22', '2026-07-22', '2026-08-22', '2026-09-22', '2026-10-22', '2026-11-22'].map(coupon);

const read = (view: NonNullable<ReturnType<typeof couponBars>>) =>
  Object.fromEntries(view.slots.map((slot) => [slot.month, slot.receivedMinor > 0 ? `got ${slot.receivedMinor}` : slot.expectedMinor > 0 ? `due ${slot.expectedMinor}` : '—']));

describe('a bond’s coupon bars', () => {
  it('run the twelve months up to this one and the twelve after it', () => {
    const view = couponBars({ today: TODAY, terms: terms(), trades: [buy, ...recorded], currency: 'IDR' })!;
    expect(view.slots).toHaveLength(24);
    expect(view.slots[0]!.month).toBe('2026-01');
    expect(view.slots[11]!.month).toBe('2026-12');
    expect(view.slots[23]!.month).toBe('2027-12');
  });

  it('are empty before the first buy, solid for each coupon recorded, and pale for each still expected', () => {
    const view = couponBars({ today: TODAY, terms: terms(), trades: [buy, ...recorded], currency: 'IDR' })!;
    const months = read(view);
    for (const month of ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05']) expect(months[month]).toBe('—');
    for (const month of ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) expect(months[month]).toBe(`got ${NET}`);
    // December's is on the 22nd, still to come on the 8th; every month after it too, on the par held now.
    for (const slot of view.slots.slice(11)) expect(months[slot.month]).toBe(`due ${NET}`);
    expect(view.peakMinor).toBe(NET);
  });

  it('put today’s mark before this month while its coupon is expected, and after it once it has come', () => {
    expect(couponBars({ today: TODAY, terms: terms(), trades: [buy, ...recorded], currency: 'IDR' })!.todayAt).toBe(11);
    const early = couponBars({ today: TODAY, terms: terms({ payDay: 1, nextOn: '2027-01-01' }), trades: [buy, coupon('2026-12-01')], currency: 'IDR' })!;
    expect(read(early)['2026-12']).toBe(`got ${NET}`);
    expect(early.todayAt).toBe(12);
  });

  it('count a coupon due and not recorded as expected in its own month', () => {
    // Recorded by hand, and October's never was: the terms still name 22 Oct as the next payment.
    const view = couponBars({
      today: TODAY,
      terms: terms({ nextOn: '2026-10-22' }),
      trades: [buy, ...recorded.filter((t) => !t.occurredOn.startsWith('2026-10') && !t.occurredOn.startsWith('2026-11'))],
      currency: 'IDR',
    })!;
    const months = read(view);
    expect(months['2026-09']).toBe(`got ${NET}`);
    expect(months['2026-10']).toBe(`due ${NET}`);
    expect(months['2026-11']).toBe(`due ${NET}`);
    expect(months['2026-12']).toBe(`due ${NET}`);
  });

  it('never count a month twice when a coupon was recorded by hand and the terms were left behind', () => {
    const view = couponBars({ today: TODAY, terms: terms({ nextOn: '2026-06-22' }), trades: [buy, ...recorded], currency: 'IDR' })!;
    const months = read(view);
    expect(months['2026-06']).toBe(`got ${NET}`);
    expect(months['2026-11']).toBe(`got ${NET}`);
    expect(months['2026-12']).toBe(`due ${NET}`);
  });

  it('pay nothing on a due day before the bond was held', () => {
    const view = couponBars({ today: TODAY, terms: terms({ nextOn: '2026-03-22' }), trades: [buy], currency: 'IDR' })!;
    const months = read(view);
    expect(months['2026-03']).toBe('—');
    expect(months['2026-04']).toBe('—');
    expect(months['2026-05']).toBe(`due ${NET}`);
    expect(months['2026-06']).toBe(`due ${NET}`);
  });

  it('stop at maturity', () => {
    const view = couponBars({ today: TODAY, terms: terms({ maturesOn: '2027-06-22' }), trades: [buy, ...recorded], currency: 'IDR' })!;
    const months = read(view);
    expect(months['2027-06']).toBe(`due ${NET}`);
    for (const month of ['2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12']) expect(months[month]).toBe('—');
    // A pay day past the maturity day in the same month is not paid either.
    expect(read(couponBars({ today: TODAY, terms: terms({ maturesOn: '2027-06-15' }), trades: [buy, ...recorded], currency: 'IDR' })!)['2027-06']).toBe('—');
  });

  it('follow the schedule for a bond paid every 3 months, on the par held now', () => {
    const half = trade('sell', '2026-11-30', { unitsMicro: PAR / 2, grossMinor: 25_000_000 });
    const view = couponBars({ today: TODAY, terms: terms({ perYear: 4, nextOn: '2026-12-22' }), trades: [buy, half], currency: 'IDR' })!;
    const months = read(view);
    // Rp 25.000.000 at 6,4% a quarter: Rp 400.000, Rp 360.000 after the 10% withheld.
    expect(months['2026-12']).toBe('due 360000');
    expect(months['2027-01']).toBe('—');
    expect(months['2027-03']).toBe('due 360000');
    expect(months['2027-06']).toBe('due 360000');
  });

  it('are not drawn for a bond with no coupon terms', () => {
    expect(couponBars({ today: TODAY, terms: null, trades: [buy, ...recorded], currency: 'IDR' })).toBeNull();
  });

  it('name a month as the page’s days are spelled', () => {
    expect(couponMonthLabel('2026-01')).toBe('Jan 2026');
    expect(couponMonthLabel('2027-12')).toBe('Dec 2027');
    expect(couponSlotLabel({ month: '2026-11', receivedMinor: NET, expectedMinor: 0 })).toBe('Nov 2026 · received');
    expect(couponSlotLabel({ month: '2026-12', receivedMinor: 0, expectedMinor: NET })).toBe('Dec 2026 · expected');
  });
});

/** The bars as drawn, tags kept: how many of each, where today stands, and the words under them. */
function draw(view: NonNullable<ReturnType<typeof couponBars>>) {
  const html = renderToStaticMarkup(createElement(CouponBars, { view, currency: 'IDR' }));
  const count = (id: string) => html.split(`data-testid="${id}"`).length - 1;
  const spans = [...html.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(([, text]) => text);
  return { html, received: count('coupon-received'), expected: count('coupon-expected'), none: count('coupon-none'), spans };
}

describe('the coupon bars drawn', () => {
  it('draw a bar or a stub per month, today’s mark, and only the two ends and "today" under them', () => {
    const { html, received, expected, none, spans } = draw(couponBars({ today: TODAY, terms: terms(), trades: [buy, ...recorded], currency: 'IDR' })!);
    expect([received, expected, none]).toEqual([6, 13, 5]);
    expect(html).toContain('data-testid="coupon-today"');
    expect(spans).toEqual(['Jan 2026', 'today', 'Dec 2027']);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Coupons by month. Tap a month to read it, or use the arrow keys."');
  });
});

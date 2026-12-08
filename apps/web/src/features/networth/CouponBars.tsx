import { useState } from 'react';
import { barThickness, cornerFor, useChartShape } from '../../ui/chart-shape';
import { useShownWidth } from '../accounts/BalanceSpark';
import { ChartAnnouncement, ChartReading, useChartReading } from './chart-reading';
import { type CouponBarsView, couponMonthLabel, couponSlotLabel } from './coupon-bars';

/** The drawing's height: the value line's own (64 + 16), so the card keeps its height when the bars take its place. */
const PAPER = 80;
/** Where the bars stand, with room under it for today's mark to run past. */
const BASE = 76;
/** The tallest bar's top: the air over it is the air the line left over its highest day. */
const TOP = 26;
/** A bar's share of its month's width. */
const BAR = 0.62;
/** A month with nothing in it: a short grey stub on the line the bars stand on. */
const STUB = 2;

/**
 * A bond's coupons in its value line's place (owner, 8 Dec 2026): a bar per month, the year up to this month and the
 * year after it — the green of the line for what was received, the same green pale for what is still expected — with a
 * dotted mark at today and only the first month, "today" and the last month written under it.
 *
 * Read as the line is: a tap or a drag shows a month's coupon over its bar, the arrow keys walk the months that have one.
 */
export function CouponBars({ view, currency }: { view: CouponBarsView; currency: string }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const width = useShownWidth(box) ?? 268;
  const count = view.slots.length;
  const step = width / count;
  // The device's chart shape: Thin bars are narrower with square tops, as the Passive income page's are.
  const shape = useChartShape();
  const bar = barThickness(shape, step * BAR);
  const rx = cornerFor(shape, Math.min(3, bar / 3));
  const height = (minor: number) => (view.peakMinor > 0 && minor > 0 ? Math.max(2, (minor / view.peakMinor) * (BASE - TOP)) : 0);
  const today = view.todayAt * step;

  const points = view.slots.map((slot, index) => {
    const minor = slot.receivedMinor + slot.expectedMinor;
    return minor > 0 ? { x: index * step + step / 2, y: BASE - height(minor), value: minor, label: couponSlotLabel(slot) } : null;
  });
  const { reading, svgProps } = useChartReading(points, width, { label: 'Coupons by month. Tap a month to read it, or use the arrow keys.', hover: true });

  return (
    <div ref={setBox} data-testid="coupon-bars">
      <svg width="100%" viewBox={`0 0 ${width} ${PAPER}`} {...svgProps} className={`overflow-visible ${svgProps.className}`}>
        {view.slots.map((slot, index) => {
          const x = index * step + (step - bar) / 2;
          if (slot.receivedMinor > 0) {
            const h = height(slot.receivedMinor);
            return <rect key={slot.month} data-testid="coupon-received" x={x} y={BASE - h} width={bar} height={h} rx={rx} fill="var(--mean-good)" />;
          }
          if (slot.expectedMinor > 0) {
            const h = height(slot.expectedMinor);
            return <rect key={slot.month} data-testid="coupon-expected" x={x} y={BASE - h} width={bar} height={h} rx={rx} fill="var(--mean-good-tint)" />;
          }
          return <rect key={slot.month} data-testid="coupon-none" x={x} y={BASE - STUB} width={bar} height={STUB} fill="var(--ph-hair)" />;
        })}
        <line data-testid="coupon-today" x1={today} x2={today} y1={TOP - 4} y2={BASE + 3} stroke="var(--ph-ink-3)" strokeWidth={1} strokeDasharray="2 2" />
        {/* The whole drawing is the target: a thumb is wider than a bar. */}
        <rect x={0} y={0} width={width} height={PAPER} fill="transparent" />
        {reading && <ChartReading point={reading} currency={currency} width={width} />}
      </svg>
      <ChartAnnouncement point={reading} currency={currency} />
      <div className="relative mt-[2px] flex justify-between text-smallest leading-[14px] text-[var(--ph-ink-3)]">
        <span>{couponMonthLabel(view.slots[0]!.month)}</span>
        <span className="absolute top-0 -translate-x-1/2" style={{ left: `${(view.todayAt / count) * 100}%` }}>
          today
        </span>
        <span>{couponMonthLabel(view.slots.at(-1)!.month)}</span>
      </div>
    </div>
  );
}

import { drawnTrend, formatMinor, groupedMajorString, isoDate, parsePeriod, spendingComparisons, spendingTrend, type TrendBar, type TrendComparison, type TrendUnit, trendWindow, weekOf } from '@expanses/core';
import { dailyTotalsIn, firstDayOf } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { useMonthStart } from '../workspaces/queries';
import { cx, Money } from '../../ui';
import { barThickness, cornerFor, useChartShape } from '../../ui/chart-shape';
import { textWidth } from '../../ui/native';
import { ChartAnnouncement, ChartReading, READING_ROOM, useChartReading } from '../networth/chart-reading';
import { type ChartPoint, nearestIndex } from '../networth/value-chart';

/** The donut's own box, so turning the card from the ring to the bars never moves the list under it. */
const WIDTH = 400;
const HEIGHT = 290;
const TICK_ROOM = 22;

/**
 * The spending a period is made of, over time: its bars, and the line of comparisons under them.
 *
 * One read of the days covers both — the comparisons reach back further than the bars, so the window is theirs.
 */
export function useSpendingTrend(month: string, kind: 'expense' | 'income', excludeEvents: boolean, leaveOutNotMonthly = false) {
  const { database, ws } = useApp();
  const today = isoDate();
  const events = excludeEvents ? 'without-events' : 'with-events';
  // Where this side of the ledger starts: nothing is compared with a time before money was going out (or coming in).
  const first = useQuery({
    queryKey: ['first-day', ws.workspaceId, ws.bookId ?? null, kind, events],
    queryFn: () => firstDayOf(database, ws, kind, { excludeEvents, billMonths: true }),
  });
  // A month is the workspace's ("Month starts on"): its bars run over its own days, and it is compared with its own.
  const period = parsePeriod(month, useMonthStart());
  const ctx = { today, first: first.data ?? null };
  const window = period && first.isSuccess ? trendWindow(period, ctx) : null;
  const daily = useQuery({
    // A month's bars, and the months it is compared with, leave not-monthly bills out alike (`not-monthly.ts`).
    queryKey: ['daily-totals', ws.workspaceId, ws.bookId ?? null, kind, window?.from, window?.to, events, leaveOutNotMonthly ? 'not-monthly-out' : 'not-monthly-in'],
    enabled: window !== null,
    queryFn: () => dailyTotalsIn(database, ws, kind, window!.from, window!.to, { excludeEvents, billMonths: true, leaveOutNotMonthly }),
  });
  if (!period || !daily.data) return null;
  return {
    ...spendingTrend(period, daily.data.days, ctx),
    comparisons: spendingComparisons(period, daily.data.days, ctx),
    currency: daily.data.currency,
  };
}

/** The period a bar stands for, for the picker to move to: one day, its week, its month, its year. */
export function periodOfBar(unit: TrendUnit, bar: TrendBar): string {
  switch (unit) {
    case 'day':
      return `${bar.from}..${bar.from}`;
    case 'week':
      return weekOf(bar.from);
    case 'month':
      return bar.from.slice(0, 7);
    case 'year':
      return bar.from.slice(0, 4);
  }
}

/** How many ticks fit under the bars without running into each other. */
function tickEvery(unit: TrendUnit, count: number): number {
  if (unit === 'day' && count > 7) return 7;
  // Twelve three-letter months fit a phone's width; past a year, every third does.
  if (unit === 'month') return count > 12 ? 3 : 1;
  return Math.max(1, Math.ceil(count / 8));
}

/**
 * The bars, with nothing written on them.
 *
 * Read the way the net worth line is read: a tap picks the bar under it and its total is written in a pill above it,
 * dragging moves the reading along, and Escape lets go. Thirty figures printed over thirty bars would be none of them
 * legible. Every bar is the one green: a period still running is drawn up to today, so the bars fill the width, and a
 * dashed line at the average bar lets a heavy day stand out by its height alone. The total and that average are
 * written above, in the strip the reading takes while a bar is read.
 *
 * A tap only reads: what is listed under the card opens from the page's bar under the chart. The same bar again lets
 * go of the reading.
 */
export function TrendBars({
  bars: all,
  unit,
  currency,
  today = isoDate(),
}: {
  bars: readonly TrendBar[];
  unit: TrendUnit;
  currency: string;
  today?: string;
}) {
  const { bars, totalMinor, averageMinor, running } = drawnTrend(all, today);
  const base = HEIGHT - TICK_ROOM;
  // The figures line sits clear of the switch above the card's chart (owner, 26 Nov 2026), so the bars start lower too.
  const top = READING_ROOM + 16;
  const step = WIDTH / Math.max(1, bars.length);
  // The device's chart shape: Thin bars are narrower, centred where the Pills bar stood, with square tops.
  const shape = useChartShape();
  const pillWidth = step - (bars.length > 20 ? 3 : step * 0.28);
  const width = barThickness(shape, pillWidth);
  const gap = step - width;
  const peak = Math.max(0, ...bars.map((bar) => bar.totalMinor ?? 0));
  const height = (minor: number) => (peak > 0 ? Math.max(minor > 0 ? 2 : 0, (minor / peak) * (base - top)) : 0);
  const points: (ChartPoint | null)[] = bars.map((bar, index) =>
    bar.totalMinor === null ? null : { x: index * step + step / 2, y: base - height(bar.totalMinor), value: bar.totalMinor, label: bar.partial ? `${bar.label} so far` : bar.label },
  );
  const { reading, clear, svgProps } = useChartReading(points, WIDTH, { label: `Spending by ${unit}. Tap a bar to read it, or use the arrow keys.`, hover: true });
  const picked = reading ? points.indexOf(reading) : -1;
  /*
   * The bar last pressed, not the bar being read: a mouse reads whatever it passes over, so "the same bar again" is the
   * same press again. A new period or side is a new drawing altogether: the card keys this by both.
   */
  const pressed = useRef<number | null>(null);
  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = nearestIndex(points, ((event.clientX - box.left) / box.width) * WIDTH);
    if (at !== null && at === pressed.current) {
      clear();
      pressed.current = null;
      return;
    }
    pressed.current = at;
    svgProps.onPointerDown(event);
  };
  const every = tickEvery(unit, bars.length);
  /*
   * A period still running ends on today's bar, and that is the one tick it always writes ("26"): the regular tick
   * nearest it gives way when the two would run into each other.
   */
  const last = bars.length - 1;
  const tickX = (index: number) => Math.min(Math.max(index * step + step / 2, 14), WIDTH - 14);
  const ticked = (index: number) => {
    if (running && index === last) return true;
    if (index % every) return false;
    if (!running || last < 0) return true;
    return tickX(last) - tickX(index) >= (textWidth(bars[index]!.tick, 12) + textWidth(bars[last]!.tick, 12)) / 2 + 6;
  };
  const averageY = averageMinor === null ? null : base - height(averageMinor);

  return (
    <div data-testid="trend-bars" className="relative">
      {/*
       * Sideways is the deck's: the bars sit on its last page, and a swipe that starts on them must still turn the card
       * back. The net worth line keeps a drag for itself because nothing under it scrolls sideways; here a drag pans,
       * and a tap reads.
       */}
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} {...svgProps} onPointerDown={onPointerDown} className={`block h-auto w-full ${svgProps.className.replace('touch-pan-y', 'touch-pan-x touch-pan-y')}`}>
        {bars.map((bar, index) =>
          bar.totalMinor === null ? null : (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: the bars are positional
              key={index}
              data-testid="trend-bar"
              x={index * step + gap / 2}
              y={base - height(bar.totalMinor)}
              width={width}
              height={height(bar.totalMinor)}
              rx={cornerFor(shape, Math.min(4, width / 3))}
              data-shape={shape}
              fill="var(--chart-main)"
              fillOpacity={0.9 * (picked >= 0 && picked !== index ? 0.45 : 1)}
            />
          ),
        )}
        <line x1={0} x2={WIDTH} y1={base} y2={base} stroke="var(--ph-hair)" strokeWidth={1} />
        {averageY !== null && (
          <line data-testid="trend-average" x1={0} x2={WIDTH} y1={averageY} y2={averageY} stroke="var(--ph-ink-3)" strokeWidth={1.2} strokeDasharray="4 3" />
        )}
        {bars.map((bar, index) =>
          !ticked(index) ? null : (
            // biome-ignore lint/suspicious/noArrayIndexKey: the ticks are positional
            <text key={index} x={tickX(index)} y={HEIGHT - 6} textAnchor="middle" fontSize={12} fill="var(--ph-ink-3)">
              {bar.tick}
            </text>
          ),
        )}
        {/* The whole drawing is the target, not a bar's own few pixels: a thumb is wider than a day. */}
        <rect x={0} y={0} width={WIDTH} height={HEIGHT} fill="transparent" />
        {reading && <ChartReading point={reading} currency={currency} width={WIDTH} />}
      </svg>
      {/* Written in the reading's own strip, so the drawing stays the ring's size; a reading takes the strip over. */}
      {averageMinor !== null && !reading && (
        <p className="pointer-events-none absolute inset-x-0 top-[14px] truncate text-center text-footnote text-[var(--ph-ink-3)]" data-testid="trend-figures">
          {running ? 'Spent so far' : 'Spent'} <b className="tabular font-semibold text-[var(--ph-ink)]">{formatMinor(totalMinor, currency)}</b>
          {' · '}avg {groupedMajorString(averageMinor, currency)} a {unit}
        </p>
      )}
      <ChartAnnouncement point={reading} currency={currency} />
    </div>
  );
}

/**
 * Under the bars: how the period stands against the ones around it, then its biggest days, weeks or months.
 *
 * Both are one line apiece. What drove a day is one tap away in the transaction list, and the share of the whole is
 * the donut's to say. A rise is red for money going out and green for money coming in.
 */
export function TrendUnder({
  bars,
  unit,
  comparisons,
  kind,
  currency,
  onPeriod,
}: {
  bars: readonly TrendBar[];
  unit: TrendUnit;
  comparisons: readonly TrendComparison[];
  kind: 'expense' | 'income';
  currency: string;
  onPeriod?: (period: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const ranked = bars
    .map((bar, index) => ({ bar, index }))
    .filter(({ bar }) => (bar.totalMinor ?? 0) > 0)
    .sort((a, b) => b.bar.totalMinor! - a.bar.totalMinor! || a.index - b.index);
  const few = unit === 'day' && bars.length > 7 ? 5 : 3;
  const shown = showAll ? ranked : ranked.slice(0, few);
  const plural = { day: 'days', week: 'weeks', month: 'months', year: 'years' }[unit];

  return (
    <div className="mt-2 border-t border-slate-100" data-testid="trend-under">
      {comparisons.length > 0 && (
        <div className="grid auto-cols-fr grid-flow-col border-b border-slate-100 py-2.5" data-testid="trend-comparisons">
          {comparisons.map((comparison) => {
            const good = kind === 'expense' ? comparison.changePercent < 0 : comparison.changePercent > 0;
            const tone = comparison.changePercent === 0 ? 'text-[var(--ph-ink-3)]' : good ? 'text-[var(--mean-good-ink)]' : 'text-[var(--mean-bad-ink)]';
            const figure = `${comparison.changePercent > 0 ? '▲' : comparison.changePercent < 0 ? '▼' : ''} ${Math.abs(comparison.changePercent)}%`.trim();
            const content = (
              <>
                <span className={cx('tabular block text-subheadline font-semibold', tone)}>{figure}</span>
                <span className="block text-smallest text-[var(--ph-ink-3)]">vs {comparison.label}</span>
              </>
            );
            const cell = 'min-w-0 px-1 text-center [&+*]:border-l [&+*]:border-slate-100';
            return comparison.period && onPeriod ? (
              <button key={comparison.key} type="button" className={cell} onClick={() => onPeriod(comparison.period!)} data-testid="trend-comparison">
                {content}
              </button>
            ) : (
              <div key={comparison.key} className={cell} data-testid="trend-comparison">
                {content}
              </div>
            );
          })}
        </div>
      )}
      {ranked.length > 0 && (
        <>
          <h3 className="mt-2.5 text-caption font-semibold uppercase tracking-wide text-[var(--ph-ink-3)]">Biggest {plural}</h3>
          <div className="divide-y divide-slate-100">
            {shown.map(({ bar }, place) => (
              <button
                key={bar.from}
                type="button"
                className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-subheadline last:min-h-0 last:pb-0"
                onClick={onPeriod ? () => onPeriod(periodOfBar(unit, bar)) : undefined}
                data-testid="trend-biggest"
              >
                <span className="min-w-0 truncate">{bar.partial ? `${bar.label} so far` : bar.label}</span>
                <Money minor={bar.totalMinor!} currency={currency} className="font-semibold" />
              </button>
            ))}
          </div>
          {ranked.length > few && (
            <button type="button" className="mt-1 w-full py-2 text-center text-subheadline font-semibold text-[var(--ph-tint)]" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Show fewer' : `Show all ${plural}`}
            </button>
          )}
        </>
      )}
    </div>
  );
}

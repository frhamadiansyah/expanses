import { formatMinor } from '@expanses/core';
import { useId } from 'react';
import { capFor, ringWidth, useChartShape } from '../../ui/chart-shape';
import { leftFigure } from '../budget/budget-tree';
import { daysLeft } from '../budget/budget-view';
import { overDark } from '../budget/over-bar';
import type { BudgetProgress } from './budget-progress';
import { gaugeLeft, type GaugePiece, gaugePieces, gaugeSpent } from './gauge-pieces';

/** Where a point sits on a circle, measured clockwise from twelve. */
function point(cx: number, cy: number, r: number, angle: number): [number, number] {
  return [cx + r * Math.cos(angle - Math.PI / 2), cy + r * Math.sin(angle - Math.PI / 2)];
}

function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const [x1, y1] = point(cx, cy, r, from);
  const [x2, y2] = point(cx, cy, r, to);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
}

/**
 * "Left in month": the Budget page's own days left, today counted (owner, 27 Nov 2026: the two read 4 and 3 days on the
 * same day), so the two cannot drift apart. A month already past has none.
 */
export function leftInMonth(month: string, today: string, monthStart = 1): string {
  const days = daysLeft(month, today, monthStart) ?? 0;
  return days === 1 ? '1 day' : `${days} days`;
}

export interface GaugeWords {
  left: string;
  over: string;
  set: string;
  /** The middle figure's name. Spending under a cap is not always all the spending there is, and then it must say so. */
  spent: string;
}

const MONTH_WORDS: GaugeWords = {
  left: 'Left to spend',
  over: 'Over budget by',
  set: 'Budgeted',
  spent: 'Spent',
};

/**
 * The month against everything budgeted, V4b (owner, 2 Dec 2026), the one gauge Budget › Spending and Cashflow ›
 * Against budget both draw: the whole arc is what was set aside. From the left, green is what is left to spend; one gap;
 * then the bills still to pay in grey stripes, joined straight onto what is spent, solid grey, to the right end. The knob
 * marks the green's end. Only the arc's two outer ends are round (Pills); Thin has none, and its knob is a tick. No key:
 * the big figure and the three under the arc say it.
 *
 * Over budget (O1, 1 Dec 2026): no green and no colour — the part over sits at the left end, the grey darker and striped
 * the other way, past a tick at the budget; the figure is what is left with a "−", in plain ink.
 *
 * Spending with no budget over it is deliberately outside this: it cannot be measured against a cap that does not
 * exist, and rolling it in would make the arc say something no one set.
 */
export function BudgetGauge({
  progress,
  currency,
  month,
  today,
  words = MONTH_WORDS,
  last,
  monthStart = 1,
  plain = false,
}: {
  progress: BudgetProgress;
  /** The money the figures are in: the workspace's own on a month, the owner's on an event. */
  currency: string;
  month: string;
  today: string;
  /** How the gauge talks: a month has budgets, an event has a plan. */
  words?: GaugeWords;
  /** The third figure under the arc. Left out, it is the days left in the month. */
  last?: { label: string; value: string };
  /** The day the workspace's months start on; the days left count to that month's last day. */
  monthStart?: number;
  /**
   * The arc alone, in the app's colour tokens (light and dark): no figures under it, the page saying them beside it —
   * the wide screen's Budget box (Mac Budget). Left out, the gauge is the phone's, exactly as it was.
   */
  plain?: boolean;
}) {
  const size = 320;
  const height = 182;
  const centre = size / 2;
  const middle = 152;
  const radius = 112;
  // The device's chart shape (Settings › Categories › Colours): a round-ended arc with a round knob in Pills; a thinner,
  // square-ended one in Thin, where the knob is a short tick across the arc. Plain (the wide screen's box) is thicker and
  // has no knob or tick at all.
  const shape = useChartShape();
  const width = ringWidth(shape, plain ? 16 : 12);
  const pills = shape === 'pills';
  // Nine o'clock, over the top, round to three: the arc opens downwards, where the figures sit.
  const start = -Math.PI / 2;
  const px = (pixels: number) => pixels / radius;
  // The air after the green clears the knob in Pills (its ring, then a little more); the budget's tick is a hairline.
  // Plain has no knob: the air only clears the green's own round end.
  const gap = plain ? (pills ? width / 2 + 6 : 6) : pills ? 17 : 7;
  const pieces = gaugePieces(progress, { gap: px(gap), tick: px(pills ? 3 : 2), sliver: px(3) });
  const left = gaugeLeft(progress);
  const bills = progress.billsToPayMinor ?? 0;
  const over = left < 0;
  // Ids for the two stripes, one pair per gauge on the page.
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const billsPaint = `url(#gauge-bills-${id})`;
  const pastPaint = `url(#gauge-past-${id})`;
  const path = (piece: GaugePiece) => arc(centre, middle, radius, start + piece.from, start + piece.to);

  // The arc's outer ends, round in Pills: a half disc in the end piece's own paint, so it never spills onto the next.
  const ends = (() => {
    if (!pills) return [];
    const order = [
      ['past', pieces.past, pastPaint],
      ['left', pieces.left, 'var(--mean-good)'],
      ['bills', pieces.bills, billsPaint],
      ['spent', pieces.spent, 'var(--gauge-spent)'],
    ] as const;
    const drawn = order.filter(([, piece]) => piece !== null);
    const first = drawn[0];
    const lastOne = drawn.at(-1);
    const half = width / 2;
    // The chord sits half a unit inside the piece, so no hairline seam shows between the two.
    const cap = (angle: number, paint: string, outwardSweep: 0 | 1, key: string) => {
      const inward = (outwardSweep === 1 ? 0.5 : -0.5) / radius;
      const [ix, iy] = point(centre, middle, radius - half, start + angle + inward);
      const [ox, oy] = point(centre, middle, radius + half, start + angle + inward);
      return <path key={key} d={`M ${ix} ${iy} A ${half} ${half} 0 0 ${outwardSweep} ${ox} ${oy} Z`} style={{ fill: paint }} data-testid={`gauge-end-${key}`} />;
    };
    return [
      // The green's own left end is its round cap; any other first piece gets a half disc.
      ...(first && first[0] !== 'left' ? [cap(0, first[2], 1, 'start')] : []),
      ...(lastOne ? [cap(Math.PI, lastOne[2], 0, 'end')] : []),
    ];
  })();

  const knob = pieces.knob === null || over || plain ? null : point(centre, middle, radius, start + pieces.knob);
  const [tickInX, tickInY] = pieces.knob === null ? [0, 0] : point(centre, middle, radius - width / 2 - 4, start + pieces.knob);
  const [tickOutX, tickOutY] = pieces.knob === null ? [0, 0] : point(centre, middle, radius + width / 2 + 4, start + pieces.knob);
  const nothing = !pieces.left && !pieces.bills && !pieces.spent && !pieces.past;
  // The first piece drawn carries the shape's marks for a test to read: the green, whenever there is any.
  const firstKey = pieces.left ? 'left' : pieces.past ? 'past' : pieces.bills ? 'bills' : 'spent';
  const arcMarks = (key: string) => (key === firstKey ? { 'data-testid': 'gauge-arc', 'data-shape': shape } : {});

  const said = over
    ? `${words.over} ${formatMinor(-left, currency)}`
    : `${formatMinor(left, currency)} ${words.left.toLowerCase()}${bills > 0 ? `, ${formatMinor(bills, currency)} of bills still to pay` : ''}`;

  return (
    <div>
      {/* Plain, the box is cropped to the arc itself (room left for the round ends), so the arc fills the width it is given. */}
      <svg
        viewBox={plain ? `${centre - radius - width} ${middle - radius - width} ${2 * (radius + width)} ${radius + 2 * width}` : `0 0 ${size} ${height}`}
        className={plain ? 'block w-full' : 'mx-auto block w-full max-w-[300px]'}
        role="img"
        aria-label={said}
        data-testid="budget-gauge"
        data-over={over || undefined}
      >
        <defs>
          {/* Bills still to pay: the spent grey's stripes on a paler ground, one way. */}
          <pattern id={`gauge-bills-${id}`} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={6} height={6} style={{ fill: 'var(--gauge-bills-ground)' }} />
            <rect width={2.6} height={6} style={{ fill: 'var(--gauge-bills)' }} />
          </pattern>
          {/* Over (O1): the grey darker and striped the other way, so it never reads as the bills. */}
          <pattern id={`gauge-past-${id}`} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
            <rect width={6} height={6} style={{ fill: 'var(--ph-ink-3)' }} />
            <rect width={3} height={6} style={{ fill: overDark('var(--ph-ink-3)') }} />
          </pattern>
        </defs>
        {/* Nothing budgeted or spent: the bare track, which then carries the shape's marks. */}
        {nothing && (
          <path d={arc(centre, middle, radius, start, start + Math.PI)} stroke="var(--ph-track)" strokeWidth={width} strokeLinecap={capFor(shape)} fill="none" data-testid="gauge-arc" data-shape={shape} />
        )}
        {pieces.past && <path d={path(pieces.past)} style={{ stroke: pastPaint }} strokeWidth={width} strokeLinecap="butt" fill="none" data-piece="past" {...arcMarks('past')} />}
        {pieces.bills && <path d={path(pieces.bills)} style={{ stroke: billsPaint }} strokeWidth={width} strokeLinecap="butt" fill="none" data-piece="bills" {...arcMarks('bills')} />}
        {pieces.spent && <path d={path(pieces.spent)} style={{ stroke: 'var(--gauge-spent)' }} strokeWidth={width} strokeLinecap="butt" fill="none" data-piece="spent" {...arcMarks('spent')} />}
        {/* The green last of the pieces: in Pills its inner round end tucks under the knob. */}
        {pieces.left && <path d={path(pieces.left)} stroke="var(--mean-good)" strokeWidth={width} strokeLinecap={capFor(shape)} fill="none" data-piece="left" {...arcMarks('left')} />}
        {ends}
        {knob &&
          (pills ? (
            <circle cx={knob[0]} cy={knob[1]} r={7.5} fill="#ffffff" stroke="var(--mean-good)" strokeWidth={4} data-testid="gauge-knob" />
          ) : (
            <line x1={tickInX} y1={tickInY} x2={tickOutX} y2={tickOutY} stroke="var(--ph-ink)" strokeWidth={3} strokeLinecap="butt" data-testid="gauge-tick" />
          ))}
        <text x={centre} y={plain ? middle - 36 : middle - 44} textAnchor="middle" className={plain ? 'fill-[var(--ph-ink-3)] text-[13.5px]' : 'fill-slate-500 text-[11.5px]'}>
          {words.left}
        </text>
        {/* Over reads as the Budget page's rows read it (6.2c): what is left, a "−" once past — and in plain ink, never in
            a colour (O1). What is left is in the palette's good, as a word's ink. */}
        <text
          x={centre}
          y={plain ? middle - 6 : middle - 16}
          textAnchor="middle"
          className={plain ? 'text-[24px] font-semibold' : 'text-[25px] font-bold'}
          style={{ fill: over || plain ? 'var(--ph-ink)' : 'var(--mean-good-ink)' }}
          data-testid="gauge-figure"
        >
          {leftFigure(left, (minor) => formatMinor(minor, currency))}
        </text>
      </svg>
      {!plain && (
      <div className="flex text-center">
        {[
          [words.set, formatMinor(progress.capsMinor, currency)],
          [words.spent, formatMinor(gaugeSpent(progress), currency)],
          last ? [last.label, last.value] : ['Left in month', leftInMonth(month, today, monthStart)],
        ].map(([label, value]) => (
          <div key={label} className="flex-1 px-1 not-first:border-l not-first:border-slate-200">
            <b className="tabular block text-footnote font-semibold">{value}</b>
            <span className="text-smallest text-slate-500">{label}</span>
          </div>
        ))}
      </div>
      )}
    </div>
  );
}

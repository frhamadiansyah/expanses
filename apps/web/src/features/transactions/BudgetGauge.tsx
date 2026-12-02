import { formatMinor } from '@expanses/core';
import { capFor, ringWidth, useChartShape } from '../../ui/chart-shape';
import { leftFigure } from '../budget/budget-tree';
import { daysLeft } from '../budget/budget-view';
import type { BudgetProgress } from './budget-progress';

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
 * The month against everything budgeted: the whole arc is what was set aside, the coloured part is what
 * is gone, and the figure in the bow of it is what is left.
 *
 * Spending with no budget over it is deliberately outside this: it cannot be measured against a cap that
 * does not exist, and rolling it in would make the arc say something no one set.
 */
export function BudgetGauge({
  progress,
  currency,
  month,
  today,
  words = MONTH_WORDS,
  last,
  monthStart = 1,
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
}) {
  const size = 320;
  const height = 182;
  const centre = size / 2;
  const middle = 152;
  const radius = 112;
  // The device's chart shape (Settings › Categories › Colours): a round-ended arc with a round knob in Pills; a thinner,
  // square-ended one in Thin, where the knob is a short tick across the arc.
  const shape = useChartShape();
  const width = ringWidth(shape, 12);
  const cap = capFor(shape);
  // Nine o'clock, over the top, round to three: the arc opens downwards, where the figures sit.
  const from = -Math.PI / 2;
  const span = Math.PI;
  const used = progress.capsMinor > 0 ? Math.min(1, progress.spentMinor / progress.capsMinor) : 0;
  const left = progress.capsMinor - progress.spentMinor;
  // Red is for the month as a whole being over, not for one category: a single overspend is said in its own row.
  // In the chosen palette's good and bad (owner, 28 Nov 2026): the arc, its knob and the big figure; nothing else.
  const tone = left < 0 ? 'var(--mean-bad)' : 'var(--mean-good)';
  const at = from + used * span;
  const [knobX, knobY] = point(centre, middle, radius, at);
  const [tickInX, tickInY] = point(centre, middle, radius - width / 2 - 4, at);
  const [tickOutX, tickOutY] = point(centre, middle, radius + width / 2 + 4, at);

  return (
    <div>
      <svg
        viewBox={`0 0 ${size} ${height}`}
        className="mx-auto block w-full max-w-[300px]"
        role="img"
        aria-label={left < 0 ? `${words.over} ${formatMinor(-left, currency)}` : `${formatMinor(left, currency)} ${words.left.toLowerCase()}`}
      >
        <path d={arc(centre, middle, radius, from, from + span)} stroke="#e8ecf1" strokeWidth={width} strokeLinecap={cap} fill="none" />
        <path
          d={arc(centre, middle, radius, from, from + Math.max(0.02, used * span))}
          stroke={tone}
          strokeWidth={width}
          strokeLinecap={cap}
          fill="none"
          data-testid="gauge-arc"
          data-shape={shape}
        />
        {shape === 'thin' ? (
          <line x1={tickInX} y1={tickInY} x2={tickOutX} y2={tickOutY} stroke="var(--ph-ink)" strokeWidth={3} strokeLinecap="butt" data-testid="gauge-tick" />
        ) : (
          <circle cx={knobX} cy={knobY} r={7.5} fill="#ffffff" stroke={tone} strokeWidth={4} data-testid="gauge-knob" />
        )}
        {/* Over reads as the Budget page reads it (owner, 28 Nov 2026, 6.2c): what is left, a "−" once past; the arc says the rest. */}
        <text x={centre} y={middle - 44} textAnchor="middle" className="fill-slate-500 text-[11.5px]">
          {words.left}
        </text>
        <text x={centre} y={middle - 16} textAnchor="middle" className="text-[25px] font-bold" fill={tone}>
          {leftFigure(left, (minor) => formatMinor(minor, currency))}
        </text>
      </svg>
      <div className="flex text-center">
        {[
          [words.set, formatMinor(progress.capsMinor, currency)],
          [words.spent, formatMinor(progress.spentMinor, currency)],
          last ? [last.label, last.value] : ['Left in month', leftInMonth(month, today, monthStart)],
        ].map(([label, value]) => (
          <div key={label} className="flex-1 px-1 not-first:border-l not-first:border-slate-200">
            <b className="tabular block text-footnote font-semibold">{value}</b>
            <span className="text-smallest text-slate-500">{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

import { formatMinor } from '@expanses/core';
import { useId } from 'react';
import { capFor, ringWidth, useChartShape } from '../../ui/chart-shape';
import { leftFigure } from '../budget/budget-tree';
import { daysLeft } from '../budget/budget-view';
import { overDark } from '../budget/over-bar';
import type { BudgetProgress } from './budget-progress';
import { arc, band, BILL_STRIPES, halfDisc, PAST_STRIPES, pieceStripes, point, type Ring, type StripeLook } from './gauge-geometry';
import { gaugeLeft, type GaugePiece, gaugePieces, gaugeSpent } from './gauge-pieces';

/**
 * The big figure's words on a month, with the days it has to last (owner, 7 Dec 2026, option a): "Left to spend for 25
 * days"; on the month's last day "Left to spend today"; a month already past has no days, just "Left to spend". The days
 * are the Budget page's own, today counted (owner, 27 Nov 2026: the two read 4 and 3 days on the same day), so the two
 * cannot drift apart.
 */
export function leftWords(left: string, month: string, today: string, monthStart = 1): string {
  const days = daysLeft(month, today, monthStart) ?? 0;
  if (days <= 0) return left;
  return days === 1 ? `${left} today` : `${left} for ${days} days`;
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
 * marks the green's end. In Pills the arc's two outer ends are round, and so is the grey's end after the gap (3 Dec
 * 2026: cut square there it read as broken off); Thin has no round ends, and its knob is a tick. No key: the big figure
 * and the three under the arc say it — Budgeted, Spent, Bills to pay (7 Dec 2026), so Budgeted − Spent − Bills to pay is
 * the big figure.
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
}: {
  progress: BudgetProgress;
  /** The money the figures are in: the workspace's own on a month, the owner's on an event. */
  currency: string;
  month: string;
  today: string;
  /** How the gauge talks: a month has budgets, an event has a plan. */
  words?: GaugeWords;
  /**
   * The third figure under the arc, and the sign of an event's (or a year's) gauge. Left out, the gauge is a month's: the
   * third figure is the bills still to pay (owner, 7 Dec 2026), and the days left join the big figure's words.
   */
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
  const pills = shape === 'pills';
  // Nine o'clock, over the top, round to three: the arc opens downwards, where the figures sit.
  const start = -Math.PI / 2;
  const px = (pixels: number) => pixels / radius;
  // The air after the green clears the knob and then the grey's round end (Pills: the knob's ring, a little air, the
  // half disc); a hairline-ish gap in Thin. The budget's tick is a hairline.
  const pieces = gaugePieces(progress, { gap: px(pills ? 9.5 + 3 + width / 2 : 7), tick: px(pills ? 3 : 2), sliver: px(3) });
  const left = gaugeLeft(progress);
  const bills = progress.billsToPayMinor ?? 0;
  const over = left < 0;
  // A month's words carry its days; over budget, or an event's plan, they stay as they are.
  const leftLine = last || over ? words.left : leftWords(words.left, month, today, monthStart);
  // Ids for the striped pieces' outlines, one set per gauge on the page.
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const ring: Ring = { cx: centre, cy: middle, r: radius, width };
  const path = (piece: GaugePiece) => arc(centre, middle, radius, start + piece.from, start + piece.to);
  // The first piece drawn carries the shape's marks for a test to read: the green, whenever there is any.
  const firstKey = pieces.left ? 'left' : pieces.past ? 'past' : pieces.bills ? 'bills' : 'spent';
  const arcMarks = (key: string) => (key === firstKey ? { 'data-testid': 'gauge-arc', 'data-shape': shape } : {});

  // Round ends, Pills only: the arc's two outer ends, and the grey's own end after the gap (V4b: the grey is one piece,
  // round at both its ends, as the green is). Thin has none.
  type Key = 'past' | 'left' | 'bills' | 'spent';
  const order = (['past', 'left', 'bills', 'spent'] as const).filter((key) => pieces[key] !== null);
  const roundEnds = (key: Key): { angle: number; side: 'before' | 'after'; name: string }[] => {
    const piece = pieces[key];
    if (!pills || !piece || key === 'left') return [];
    const out: { angle: number; side: 'before' | 'after'; name: string }[] = [];
    if (order[0] === key) out.push({ angle: start, side: 'before', name: 'start' });
    else if (!over && order[order.indexOf(key) - 1] === 'left') out.push({ angle: start + piece.from, side: 'before', name: 'gap' });
    if (order.at(-1) === key) out.push({ angle: start + Math.PI, side: 'after', name: 'end' });
    return out;
  };

  // A solid piece's round ends: half discs in its own paint, so they never spill onto the next piece.
  const solidEnds = (key: Key, paint: string) =>
    roundEnds(key).map((end) => <path key={end.name} d={halfDisc(ring, end.angle, end.side)} style={{ fill: paint }} data-testid={`gauge-end-${end.name}`} />);

  /*
   * A striped piece: its ground as a stroke, then its stripes, clipped to the piece and its round ends. Every stripe
   * crosses the band at the same angle (owner, 5 Dec 2026, option 1), laid along the arc, so they look the same width on
   * the left, at the top and on the right — T5's one slant on the page looked wide on the left and narrow on the right.
   * The last stripe finishes at the piece's end, so the stripes meet what follows them the same way every time. Drawn as
   * paths in the gauge's own coordinates, never a CSS or SVG pattern, so they sit the same in Pills and Thin, light and
   * dark, on the phone and the Mac.
   */
  const striped = (key: 'bills' | 'past', ground: string, ink: string, look: StripeLook) => {
    const piece = pieces[key];
    if (!piece) return null;
    const ends = roundEnds(key);
    const outline = [band(ring, start + piece.from, start + piece.to), ...ends.map((end) => halfDisc(ring, end.angle, end.side))].join(' ');
    const clip = `gauge-${key}-${id}`;
    return (
      <g>
        <clipPath id={clip}>
          <path d={outline} />
        </clipPath>
        <path d={path(piece)} style={{ stroke: ground }} strokeWidth={width} strokeLinecap="butt" fill="none" data-piece={key} {...arcMarks(key)} />
        {ends.map((end) => (
          <path key={end.name} d={halfDisc(ring, end.angle, end.side)} style={{ fill: ground }} data-testid={`gauge-end-${end.name}`} />
        ))}
        <path
          d={pieceStripes(ring, start + piece.from, start + piece.to, look, width / 2)}
          style={{ fill: ink }}
          clipPath={`url(#${clip})`}
          data-testid={`gauge-stripes-${key}`}
        />
      </g>
    );
  };
  // The bills: the spent grey's own stripes on a paler ground, leaning ahead ("/" at the top). The part over (O1): the
  // grey darker, leaning back ("\"), so it never reads as the bills.
  const billStripes = BILL_STRIPES;
  const pastStripes = PAST_STRIPES;

  const knob = pieces.knob === null || over ? null : point(centre, middle, radius, start + pieces.knob);
  const [tickInX, tickInY] = pieces.knob === null ? [0, 0] : point(centre, middle, radius - width / 2 - 4, start + pieces.knob);
  const [tickOutX, tickOutY] = pieces.knob === null ? [0, 0] : point(centre, middle, radius + width / 2 + 4, start + pieces.knob);
  const nothing = !pieces.left && !pieces.bills && !pieces.spent && !pieces.past;

  const said = over
    ? `${words.over} ${formatMinor(-left, currency)}`
    : `${formatMinor(left, currency)} ${leftLine.toLowerCase()}${bills > 0 ? `, ${formatMinor(bills, currency)} of bills still to pay` : ''}`;

  return (
    <div>
      <svg viewBox={`0 0 ${size} ${height}`} className="mx-auto block w-full max-w-[300px]" role="img" aria-label={said} data-testid="budget-gauge" data-over={over || undefined}>
        {nothing && <path d={arc(centre, middle, radius, start, start + Math.PI)} stroke="var(--ph-track)" strokeWidth={width} strokeLinecap={capFor(shape)} fill="none" />}
        {striped('past', 'var(--ph-ink-3)', overDark('var(--ph-ink-3)'), pastStripes)}
        {pieces.spent && <path d={path(pieces.spent)} style={{ stroke: 'var(--gauge-spent)' }} strokeWidth={width} strokeLinecap="butt" fill="none" data-piece="spent" {...arcMarks('spent')} />}
        {solidEnds('spent', 'var(--gauge-spent)')}
        {striped('bills', 'var(--gauge-bills-ground)', 'var(--gauge-spent)', billStripes)}
        {/* The green last of the pieces: in Pills its inner round end tucks under the knob. */}
        {pieces.left && <path d={path(pieces.left)} stroke="var(--mean-good)" strokeWidth={width} strokeLinecap={capFor(shape)} fill="none" data-piece="left" {...arcMarks('left')} />}
        {knob &&
          (pills ? (
            <circle cx={knob[0]} cy={knob[1]} r={7.5} fill="#ffffff" stroke="var(--mean-good)" strokeWidth={4} data-testid="gauge-knob" />
          ) : (
            <line x1={tickInX} y1={tickInY} x2={tickOutX} y2={tickOutY} stroke="var(--ph-ink)" strokeWidth={3} strokeLinecap="butt" data-testid="gauge-tick" />
          ))}
        <text x={centre} y={middle - 44} textAnchor="middle" className="fill-slate-500 text-[11.5px]" data-testid="gauge-words">
          {leftLine}
        </text>
        {/* Over reads as the Budget page's rows read it (6.2c): what is left, a "−" once past — and in plain ink, never in
            a colour (O1). What is left is in the palette's good, as a word's ink. */}
        <text x={centre} y={middle - 16} textAnchor="middle" className="text-[25px] font-bold" style={{ fill: over ? 'var(--ph-ink)' : 'var(--mean-good-ink)' }} data-testid="gauge-figure">
          {leftFigure(left, (minor) => formatMinor(minor, currency))}
        </text>
      </svg>
      <div className="flex text-center">
        {[
          [words.set, formatMinor(progress.capsMinor, currency)],
          [words.spent, formatMinor(gaugeSpent(progress), currency)],
          // No swatch beside it (owner, 7 Dec 2026): the stripes on the arc are the bills, and the words say so.
          last ? [last.label, last.value] : ['Bills to pay', formatMinor(bills, currency)],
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

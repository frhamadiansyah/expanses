import { formatMinor } from '@expanses/core';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { cx } from '../../ui';
import { dotRadius, guideWidth, joinFor, swatchRadius, useChartShape } from '../../ui/chart-shape';
import { MINUS } from '../budget/budget-tree';
import { type BarMonth, barsWithNames, NAME_SIZE } from './bar-chart';
import { ChartRuling } from './chart-ruling';
import { ChartAnnouncement, READING_ROOM, useChartReading } from './chart-reading';
import { bareFigure } from './debt-rows';
import type { StackKey } from './stack-keys';

/** The drawing's own width, which the line view is drawn at too: the box scales with the screen, the proportions do not. */
const WIDTH = 390;
/** How faint the other months are while one is read. */
const DIMMED = 0.3;

/**
 * Net worth as what it is made of: a stack a month, what is owned above nothing and what is owed below it.
 *
 * The same series as the line, drawn as its parts rather than as its total. A line answers "where is it going"; a stack
 * answers "what is it" — that a flat year was a year of borrowing, or that the investing happened while the cash went
 * out. The figure itself is not lost with the shape: it is drawn over the stacks as a line, so a month still reads as
 * one number.
 *
 * No key under the drawing (owner, 2 Dec 2026, K1 + K4): the newest stack names its own parts beside it, each in its
 * colour, and a tap on a month (a pass of the mouse on the Mac) floats a small bubble over the chart with that month's
 * figure and its parts, the other months dimmed; a tap anywhere else closes it. No axis, no scale, no month names, for
 * the same reason the line view has none: the box is one height whichever view is in it, at whatever width the screen is.
 */
export function NetWorthBars({ months, keys, currency, height }: { months: readonly BarMonth[]; keys: readonly StackKey[]; currency: string; height: number }) {
  // The device's chart shape: Pills stacks have round ends, Thin ones are narrower and square, with a finer figure line.
  const shape = useChartShape();
  const clipId = `net-worth-stacks-${useId().replace(/:/g, '')}`;
  const labelOf = (key: string) => keys.find((entry) => entry.key === key)?.label ?? key;
  // The names take their room from the bars, on the right, rather than being cut at the drawing's edge.
  const { chart, names } = barsWithNames(months, { width: WIDTH, height, left: 6, right: 6, top: READING_ROOM, bottom: 12, shape }, labelOf);
  const { reading, clear, svgProps } = useChartReading(chart.points, chart.width, { hover: true });
  const picked = reading ? chart.points.indexOf(reading) : -1;
  const holder = useRef<HTMLDivElement>(null);
  // A tap anywhere off the chart lets go of the month it was reading.
  useEffect(() => {
    if (picked < 0) return;
    const away = (event: PointerEvent) => {
      if (holder.current && event.target instanceof Node && !holder.current.contains(event.target)) clear();
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [picked, clear]);
  if (chart.rects.length === 0 && chart.points.every((point) => point === null)) return null;
  const fillOf = new Map(keys.map((entry) => [entry.key, entry.fill]));
  const dim = (month: number) => (picked >= 0 && month !== picked ? DIMMED : 1);

  return (
    <div ref={holder} className="relative mt-[6px]" data-testid="net-worth-bars-box">
      <svg data-testid="net-worth-bars" data-months={months.length} viewBox={`0 0 ${chart.width} ${chart.height}`} {...svgProps} className={`h-auto w-full ${svgProps.className}`}>
        {/*
         * The ruling behind the bars, and the line they stand on: the same dotted gridlines and solid month hairlines
         * the line view draws, plus nothing itself — the stacks are read from that line outwards, so it is the one
         * thing on this drawing that has to be there.
         */}
        <ChartRuling guides={chart.guides} ticks={chart.ticks} width={chart.width} height={chart.height} zeroY={chart.zeroY} />
        {shape === 'pills' && (
          <defs>
            {/* Each month's whole stack, top to foot, with fully round ends: the blocks are cut to it. */}
            <clipPath id={clipId}>
              {chart.columns.map((column) => (
                <rect key={column.index} x={column.x} y={column.y} width={column.width} height={column.height} rx={column.width / 2} />
              ))}
            </clipPath>
          </defs>
        )}
        {/* One block a family, in the family's own colour — the same colours the sheet's own bars are drawn in. */}
        <g aria-hidden clipPath={shape === 'pills' ? `url(#${clipId})` : undefined} data-testid="net-worth-stacks" data-shape={shape}>
          {chart.rects.map((rect, index) => (
            <rect
              key={`${rect.key}-${index}`}
              data-key={rect.key}
              data-month={rect.month}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              className={fillOf.get(rect.key)}
              opacity={dim(rect.month)}
            />
          ))}
        </g>
        {/*
         * The figure over the stacks, dashed so it reads as the reading rather than as one more block, and dotted a
         * month: tinted above nothing and alarmed below it, exactly as the line view cuts the same figure.
         */}
        <g aria-hidden>
          {chart.runs.map((run, index) => (
            <polyline
              key={`run-${index}`}
              data-testid="net-worth-bar-line"
              data-shape={shape}
              points={run}
              fill="none"
              stroke="var(--ph-ink)"
              strokeWidth={guideWidth(shape, 1.5)}
              strokeLinejoin={joinFor(shape)}
              strokeDasharray="3 3"
              strokeOpacity={0.55}
            />
          ))}
          {chart.points.map((point, index) =>
            point === null ? null : (
              <circle
                key={`dot-${index}`}
                cx={point.x}
                cy={point.y}
                r={dotRadius(shape, 3.5)}
                fill={point.value < 0 ? 'var(--mean-bad)' : 'var(--mean-good)'}
                stroke="var(--ph-surface)"
                strokeWidth={1.5}
                opacity={dim(index)}
              />
            ),
          )}
        </g>
        {/* The newest stack's parts, named beside it in their own colours (K1). */}
        <g aria-hidden data-testid="net-worth-bars-names">
          {names.map((name) => (
            <text key={name.key} data-key={name.key} x={name.x} y={name.y + NAME_SIZE * 0.35} fontSize={NAME_SIZE} fontWeight={600} className={fillOf.get(name.key)}>
              {name.label}
            </text>
          ))}
        </g>
        {/* The month being read: a hairline down through it, so the bubble says which stack it is about. */}
        {reading && <line x1={reading.x} x2={reading.x} y1={0} y2={chart.height} stroke="var(--ph-ink-3)" strokeWidth={1} strokeDasharray="2 3" aria-hidden />}
        {/* The whole drawing is the target, as it is on the line: a thumb is wider than a bar. */}
        <rect data-testid="net-worth-plot" x={0} y={0} width={chart.width} height={chart.height} fill="transparent" />
      </svg>
      {reading && picked >= 0 && months[picked] && (
        <MonthBubble month={months[picked]!} keys={keys} currency={currency} at={reading.x / chart.width} figure={formatMinor(reading.value, currency)} />
      )}
      {/* The bubble is for the eye; what it says is announced here, in the one live line that is always on the page. */}
      <ChartAnnouncement point={reading} currency={currency} detail={picked >= 0 && months[picked] ? partsSaid(months[picked]!, labelOf, currency) : undefined} />
    </div>
  );
}

/** A month's parts as one line, for a screen reader: "Cash 50.000.000, Credit card −1.200.000". */
function partsSaid(month: BarMonth, labelOf: (key: string) => string, currency: string): string {
  return monthParts(month)
    .map((part) => `${labelOf(part.key)} ${part.minor < 0 ? `${MINUS}${bareFigure(-part.minor, currency)}` : bareFigure(part.minor, currency)}`)
    .join(', ');
}

/** What a month's bubble lists: every part it holds, assets as they are and debts with a minus. */
const monthParts = (month: BarMonth) => [
  ...month.assets.filter((slice) => slice.minor !== 0).map((slice) => ({ key: slice.key, minor: slice.minor })),
  ...month.liabilities.filter((slice) => slice.minor !== 0).map((slice) => ({ key: slice.key, minor: -slice.minor })),
];

/**
 * The month's bubble (K4): "Oct 2026 · Rp 69.200.000", then a row a part the month holds — its colour, its name, its
 * amount, owed with a minus. It floats beside the month, on whichever side has the room, so it never leaves the card.
 */
function MonthBubble({ month, keys, currency, at, figure }: { month: BarMonth; keys: readonly StackKey[]; currency: string; at: number; figure: string }) {
  const shape = useChartShape();
  const parts = monthParts(month);
  /*
   * Placed once it is measured: beside the month on its right when it fits there, else on its left, and in any case held
   * 8 px inside the card's edges, so a long name near either edge never pushes it out of the card.
   */
  const bubble = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    const own = bubble.current;
    const card = own?.parentElement;
    if (!own || !card) return;
    const room = card.clientWidth;
    const wide = own.offsetWidth;
    const month = at * room;
    const beside = month + 10 + wide <= room - 8 ? month + 10 : month - 10 - wide;
    setLeft(Math.max(8, Math.min(beside, room - wide - 8)));
  }, [at]);
  return (
    <div
      ref={bubble}
      aria-hidden
      data-testid="net-worth-bubble"
      className="pointer-events-none absolute top-[4px] z-10 w-max max-w-[calc(100%-16px)] rounded-[12px] bg-[var(--ph-surface)] px-[10px] py-[8px] shadow-[0_4px_16px_rgb(0_0_0/0.16)] ring-[0.5px] ring-[var(--ph-hair)]"
      style={{ left: left ?? 8, visibility: left === null ? 'hidden' : undefined }}
    >
      <p className="tabular text-footnote leading-[17px] font-semibold whitespace-nowrap text-[var(--ph-ink)]" data-testid="net-worth-bubble-title">
        {month.label} · {figure}
      </p>
      <ul className="mt-[3px]">
        {parts.map((part) => {
          const entry = keys.find((key) => key.key === part.key);
          return (
            <li key={part.key} className="flex items-center gap-[6px] text-footnote leading-[18px] whitespace-nowrap text-[var(--ph-ink-2)]" data-testid="net-worth-bubble-row" data-key={part.key}>
              <span aria-hidden className={cx('block h-[8px] w-[8px] shrink-0', entry?.className)} style={{ borderRadius: swatchRadius(shape, 8) }} />
              <span className="min-w-0 flex-1">{entry?.label ?? part.key}</span>
              <span className="tabular pl-[10px] text-[var(--ph-ink)]">{part.minor < 0 ? `${MINUS}${bareFigure(-part.minor, currency)}` : bareFigure(part.minor, currency)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

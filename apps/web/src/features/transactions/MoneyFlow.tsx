import { formatMinor } from '@expanses/core';
import { useEffect, useId, useState } from 'react';
import { barRadius, useChartShape } from '../../ui/chart-shape';
import { useCategoryMarkColour } from '../categories/CategoryIcon';
import type { SplitKey } from '../essential-split/split-view';
import { type FlowNode, type IncomeType, layoutOverview, type OverviewFlow } from './money-flow';

/*
 * The flow's colours, one per bar (owner, 26 Nov 2026): tokens in `ui/native/tokens.css`, each lifted for the dark.
 * A category's bar is the category's own colour (owner, 28 Nov 2026) — its mark's, the one its icon, its ring slice and
 * its Budget box are drawn in — so it is the same everywhere; an income source's too (owner, 28 Nov 2026, Bd), so
 * Salary is one colour on the income ring and here, and Investment income the passive income colour on both.
 */
const PART_COLOURS: Record<SplitKey, string> = { essential: 'var(--flow-essential)', lifestyle: 'var(--flow-lifestyle)', debtsSavings: 'var(--flow-debts)' };
const KIND_COLOURS: Partial<Record<FlowNode['kind'], string>> = {
  over: 'var(--flow-over)',
  apart: 'var(--flow-trip)',
  notSpent: 'var(--flow-not-spent)',
  savings: 'var(--flow-savings)',
  investments: 'var(--flow-investments)',
  rollover: 'var(--flow-rollover)',
};
/** The income types (owner, 30 Nov 2026, mockup P1): Earned the palette's main colour, Passive passive income's, Other grey. */
const TYPE_COLOURS: Record<IncomeType, string> = { earned: 'var(--flow-earned)', passive: 'var(--flow-passive)', other: 'var(--flow-others)' };

/**
 * Each bar's colour, by key. `colourOf` is a category's mark colour (`useCategoryMarkColour`), for a source and a
 * spending category alike; a bar without an id of its own — a category set, drawn as one, or Other income — is grey,
 * as the ring draws a set, and so is Others.
 */
export function flowBarColours(nodes: Iterable<FlowNode>, colourOf: (categoryId: string) => string): Map<string, string> {
  const colours = new Map<string, string>();
  for (const node of nodes) {
    colours.set(
      node.key,
      node.kind === 'source' || node.kind === 'category'
        ? node.categoryId
          ? colourOf(node.categoryId)
          : 'var(--flow-others)'
        : node.kind === 'part'
          ? PART_COLOURS[node.part ?? 'essential']
          : node.kind === 'type'
            ? TYPE_COLOURS[node.incomeType ?? 'other']
            : (KIND_COLOURS[node.kind] ?? 'var(--flow-others)'),
    );
  }
  return colours;
}

/** A bar (or a pass, with no node) once it has been placed: where it is, and how far down each side the bands have reached. */
interface Placed {
  node: FlowNode | null;
  column: number;
  x: number;
  y: number;
  h: number;
  colour: string;
  /** How much of its left and right sides the bands drawn so far have taken, so the next one starts under them. */
  left: number;
  right: number;
}

/** How wide a piece of text is drawn: measured in the page's own font, or worked out from its length where nothing can measure. */
export type Width = (text: string) => number;

let canvas: HTMLCanvasElement | null = null;
export function textWidth(size: number, weight: number): Width {
  const guess: Width = (text) => text.length * size * 0.56;
  if (typeof document === 'undefined') return guess;
  try {
    canvas ??= document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return guess;
    // The context is shared, so each measure sets its own font: one made later would otherwise measure for this one too.
    const font = `${weight} ${size}px ${getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif'}`;
    return (text) => {
      context.font = font;
      return context.measureText(text).width;
    };
  } catch {
    return guess;
  }
}

/** Cuts a name to what fits in `room`, with an ellipsis where it ran out; empty when not even a letter does. */
export function fit(name: string, room: number, width: Width): string {
  if (width(name) <= room) return name;
  for (let length = name.length - 1; length >= 1; length -= 1) {
    const cut = `${name.slice(0, length).trimEnd()}…`;
    if (width(cut) <= room) return cut;
  }
  return '';
}

/**
 * A name in one line, or — where its bar is tall enough for two — broken between words into two, so "Salary, wage, or
 * pay" reads whole beside a tall bar rather than as "Salary, w…". What still does not fit ends in an ellipsis.
 */
function wrap(name: string, room: number, twoLines: boolean, width: Width): string[] {
  if (width(name) <= room) return [name];
  if (!twoLines) return [fit(name, room, width)];
  const words = name.split(' ');
  let first = '';
  while (words.length > 0 && width(`${first} ${words[0]}`.trim()) <= room) first = `${first} ${words.shift()}`.trim();
  if (!first) return [fit(name, room, width)];
  return [first, fit(words.join(' '), room, width)];
}

/**
 * Where each label of a column goes: as near the middle of its bar as it can, but never closer than `step` to the one
 * above it, and pushed back up from the bottom when the column ran out of room.
 */
function spreadLabels(centres: readonly number[], step: number, top: number, bottom: number): number[] {
  const at = centres.map((centre) => Math.min(bottom, Math.max(top, centre)));
  for (let i = 1; i < at.length; i += 1) at[i] = Math.max(at[i]!, at[i - 1]! + step);
  for (let i = at.length - 1; i >= 0; i -= 1) {
    const limit = i === at.length - 1 ? bottom : at[i + 1]! - step;
    at[i] = Math.min(at[i]!, limit);
  }
  return at;
}

/** A label as laid out: its lines, centred on `y`. */
interface Label {
  lines: string[];
  y: number;
  /** Its font size, when not the chart's own. */
  size?: number;
}

/**
 * The Overview's money flow: four columns of bars — where the money came from, the kind of income it was (Earned ·
 * Passive · Other), the parts it went to (with the events, which end there), and the categories it ended in, Not
 * spent last (B3, its band passing the parts) — with the bands between them, drawn into exactly the size it is given (the donut's), so the
 * card never changes height between Overview, Expense and Income.
 *
 * Plain SVG, as every chart in the app is. Laid out by `layoutOverview` (owner, 1 Dec 2026): one scale, the sources and
 * the categories from the same top line to the same foot line (fewer bars, or less money, spread into wider gaps), the
 * types and the parts, at the smallest gap, in the middle between. A band is one filled shape — a cubic out, a straight edge, a cubic back — whose two
 * ends are the heights it takes on the two bars it joins; one that skips a column (Overspent and Rollover past the
 * types) runs straight through the pass kept for it there.
 * Each bar has its own vivid colour and each band fades from the colour it leaves to the colour it reaches. The bars
 * carry names only: no figures, no shares (owner, 26 Nov 2026); a bar's accessible name still says both.
 */
export function FlowChart({
  flow,
  currency,
  width,
  height,
  colourOf,
  onCategory,
}: {
  flow: OverviewFlow;
  currency: string;
  width: number;
  height: number;
  /** A category's colour: its mark's (`useCategoryMarkColour`), so its bar matches its icon and its ring slice. */
  colourOf?: (categoryId: string) => string;
  /**
   * A tap on a category's bar, name or band, on either side. Others, Savings, Investments, Not spent, Rollover, the
   * types and the events are nobody's category: they open nothing.
   */
  onCategory?: (categoryId: string) => void;
}) {
  const ids = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  // The chart shape (owner, 8 Dec 2026, A): in Pills each bar is a capsule, round at its top and foot as the ring's
  // pieces are; in Thin the bars stay square, as they always were.
  const shape = useChartShape();
  // 10.5 rather than 11.5 (owner, 26 Nov 2026): "Salary, wage, or pay" reads in one line, and still well above the smallest.
  const font = 10.5;
  const measure = textWidth(font, 500);
  const step = font + 2;
  /*
   * The categories' names (the right-hand column) at the size the Expense donut draws its category names (owner, 27 Nov
   * 2026): the donut draws 9.5 on a 400-wide picture scaled to the card, so on the same card it is 9.5 × width ÷ 400.
   */
  const endFont = Math.round(((9.5 * width) / 400) * 10) / 10;
  const endMeasure = textWidth(endFont, 500);
  const endStep = endFont + 2;
  const bar = 10;
  // Room for the top and bottom names to reach half a line past their bars; the space around the chart is the card's.
  const top = 2;
  const bottom = 2;
  const room = height - top - bottom;
  if (room <= 0 || flow.totalMinor <= 0 || width <= bar) return null;

  /*
   * Sources at the left edge and the ends at the right; the types as far right as the sources' names want, between 27%
   * and 36% across (the mockup has 27%), and the parts just past the types' names, 45% to 55% across, so the parts' names
   * and the ends' names share the widest gap. A long source name beside a type's bar ends in an ellipsis; its bar still
   * says it whole to a screen reader.
   */
  const run = width - bar;
  const widest = (column: number) => Math.max(0, ...flow.columns[column]!.map((node) => measure(node.name)));
  const typeX = Math.round(Math.min(run * 0.36, Math.max(run * 0.27, bar + 5 + widest(0) + 6)));
  const partAt = Math.round(Math.min(run * 0.55, Math.max(run * 0.45, typeX + bar + 5 + widest(1) + 8)));
  const xs = [0, typeX, partAt, run];

  const layout = layoutOverview(flow, { height: room });
  const nodeOf = new Map(flow.columns.flat().map((node) => [node.key, node]));
  const placed = new Map<string, Placed>();
  for (const place of layout.nodes) {
    placed.set(place.key, { node: nodeOf.get(place.key) ?? null, column: place.column, x: xs[place.column]!, y: top + place.y, h: place.h, colour: '', left: 0, right: 0 });
  }
  const colours = flowBarColours(flow.columns.flat(), colourOf ?? (() => 'var(--flow-others)'));
  for (const p of placed.values()) if (p.node) p.colour = colours.get(p.node.key)!;

  // The bands, laid down each side of a bar (and of a pass) in the order the flow gives them: top down, so none crosses another needlessly.
  const bands = flow.links.flatMap((link, index) => {
    const route = (layout.routes.get(`${link.source}|${link.target}`) ?? []).map((key) => placed.get(key));
    const from = route[0]?.node ? route[0] : undefined;
    const to = route.at(-1)?.node ? route.at(-1) : undefined;
    if (!from || !to || route.some((p) => !p)) return [];
    const h = link.amountMinor * layout.scale;
    const legs = route.slice(1).map((b, i) => {
      const a = route[i]!;
      const leg = { x0: a.x + bar, y0: a.y + a.right, x1: b!.x, y1: b!.y + b!.left };
      a.right += h;
      b!.left += h;
      return leg;
    });
    const curve = (x0: number, y0: number, x1: number, y1: number) => `C${(x0 + x1) / 2},${y0} ${(x0 + x1) / 2},${y1} ${x1},${y1}`;
    const last = legs.at(-1)!;
    const d = [
      `M${legs[0]!.x0},${legs[0]!.y0}`,
      // Along the top: each leg, and straight across a pass to the next.
      ...legs.map((leg, i) => `${i > 0 ? `L${leg.x0},${leg.y0} ` : ''}${curve(leg.x0, leg.y0, leg.x1, leg.y1)}`),
      `L${last.x1},${last.y1 + h}`,
      // And back along the foot.
      ...[...legs].reverse().map((leg, i) => `${i > 0 ? `L${leg.x1},${leg.y1 + h} ` : ''}${curve(leg.x1, leg.y1 + h, leg.x0, leg.y0 + h)}`),
      'Z',
    ].join(' ');
    const category = to.node!.kind === 'category' ? (to.node!.categoryId ?? null) : from.node!.kind === 'source' ? (from.node!.categoryId ?? null) : null;
    return [{ key: `${link.source}|${link.target}`, gradient: `${ids}-band-${index}`, d, from: from.colour, to: to.colour, category, label: `${from.node!.name} to ${to.node!.name}: ${formatMinor(link.amountMinor, currency)}` }];
  });

  const press = (categoryId: string | null | undefined) => {
    if (!categoryId || !onCategory) return {};
    return {
      role: 'button' as const,
      tabIndex: 0,
      className: 'cursor-pointer',
      onClick: () => onCategory(categoryId),
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onCategory(categoryId);
        }
      },
    };
  };

  /**
   * A column's names, each in one line or two (when its bar has the height), spread so none sits on another. A bar too
   * short for two lines may take `shortRoom` for its one line, when given.
   */
  const labelsOf = (column: number, room: number, size = font, shortRoom = room): Label[] => {
    const nodes = flow.columns[column]!.map((node) => placed.get(node.key)!);
    const gap = size + 2;
    const width = size === font ? measure : textWidth(size, 500);
    const ys = spreadLabels(
      nodes.map((p) => p.y + p.h / 2),
      gap,
      top + size * 0.5,
      height - bottom - size * 0.5,
    );
    return nodes.map((p, i) => {
      const twoLines = p.h >= gap * 2 + 2;
      return { lines: wrap(p.node!.name, twoLines ? room : shortRoom, twoLines, width), y: ys[i]!, size };
    });
  };
  const sourceX = xs[0]! + bar + 5;
  const narrowSources = labelsOf(0, xs[1]! - bar - 11);
  const typeLabelX = xs[1]! + bar + 5;
  const typeLabels = labelsOf(1, xs[2]! - xs[1]! - bar - 11);
  /*
   * The parts' names right of their bars take at most three-fifths of the gap, broken into two lines beside a tall bar;
   * beside a bar too short for two, seven-tenths, so "Debts & savings" still reads whole with four columns on a phone.
   * The ends' names left of theirs, in their smaller size, take the rest.
   */
  const between = xs[3]! - xs[2]! - bar - 10;
  const partX = xs[2]! + bar + 5;
  const partLabels = labelsOf(2, between * 0.6, font, between * 0.7);
  const endX = xs[3]! - 5;
  const endLabels = labelsOf(3, between, endFont).map((label, index): Label => {
    /*
     * An end's name that would run into a part's name beside it is cut to the room left, in one line; with too little
     * room for a word it is left out rather than laid over the other (its bar still says it to a screen reader).
     */
    const node = flow.columns[3]![index]!;
    const clash = partLabels.filter((part) => Math.abs(part.y - label.y) < (part.lines.length * step + label.lines.length * endStep) / 2);
    if (clash.length === 0) return label;
    const partEnd = partX + Math.max(...clash.flatMap((part) => part.lines.map((line) => measure(line))));
    const shown = fit(node.name, endX - partEnd - 10, endMeasure);
    // A cut that leaves less than three letters says nothing: left out.
    return { lines: shown.replace('…', '').length >= 3 ? [shown] : [], y: label.y, size: endFont };
  });

  /*
   * A source's name is kept left of the types' bars — unless nothing of the types' column is beside it (Overspent and
   * Rollover pass there): its name then runs on across the empty column, up to the parts' bars.
   */
  const spanOf = (label: Label) => {
    const gap = (label.size ?? font) + 2;
    return [label.y - (Math.max(1, label.lines.length) * gap) / 2, label.y + (Math.max(1, label.lines.length) * gap) / 2] as const;
  };
  const meets = (a: readonly [number, number], b: readonly [number, number]) => a[0] < b[1] && b[0] < a[1];
  const typeBars = flow.columns[1]!.map((node) => placed.get(node.key)!);
  const sourceLabels = narrowSources.map((label, index): Label => {
    const node = flow.columns[0]![index]!;
    if (label.lines.length === 1 && label.lines[0] === node.name) return label;
    const line = [label.y - step / 2, label.y + step / 2] as const;
    const blocked =
      typeBars.some((type) => meets(line, [type.y - 2, type.y + type.h + 2])) || typeLabels.some((type) => type.lines.length > 0 && meets(line, spanOf(type)));
    if (blocked) return label;
    const shown = fit(node.name, xs[2]! - 5 - sourceX, measure);
    return shown ? { lines: [shown], y: label.y } : label;
  });

  const text = (label: Label, x: number, anchor: 'start' | 'end') =>
    label.lines.length > 0 && (
      // Plain words, no outline (owner, 26 Nov 2026): the bands' pale fill reads through.
      <text fontSize={label.size ?? font} fontWeight={500} fill="var(--ph-ink)" textAnchor={anchor}>
        {label.lines.map((line, i) => (
          <tspan key={i} x={x} y={label.y + (label.size ?? font) * 0.35 + (i - (label.lines.length - 1) / 2) * ((label.size ?? font) + 2)}>
            {line}
          </tspan>
        ))}
      </text>
    );
  // Overspent's bar striped darker, as every part past its limit is (owner, 1 Dec 2026, O1); its bands stay plain grey.
  const rect = (p: Placed) => {
    const h = Math.max(1.5, p.h);
    // A bar shorter than it is wide is as round as its height lets it be: a dot, never a lens.
    const round = Math.min(barRadius(shape, bar), h / 2);
    return <rect x={p.x} y={p.y} width={bar} height={h} rx={round || undefined} ry={round || undefined} fill={p.node?.kind === 'over' ? `url(#${ids}-over)` : p.colour} />;
  };
  const named = (node: FlowNode) => `${node.name}: ${formatMinor(node.amountMinor, currency)}${node.percent ? `, ${node.percent}` : ''}`;
  const columnOf = (column: number, testId: string, labels: Label[], x: number, anchor: 'start' | 'end', tap: (node: FlowNode) => string | null | undefined) =>
    flow.columns[column]!.map((node, index) => (
      <g key={node.key} data-testid={`${testId}${node.key}`} aria-label={named(node)} {...press(tap(node))}>
        {rect(placed.get(node.key)!)}
        {text(labels[index]!, x, anchor)}
      </g>
    ));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="block"
      role="img"
      aria-label={`Money flow: ${formatMinor(flow.incomeMinor, currency)} in, ${formatMinor(flow.spentMinor + flow.apartMinor, currency)} out`}
      data-testid="flow-chart"
    >
      <defs>
        <pattern id={`${ids}-over`} patternUnits="userSpaceOnUse" width={5} height={5} patternTransform="rotate(45)" data-testid="flow-over-stripes">
          <rect width={5} height={5} style={{ fill: 'var(--flow-over)' }} />
          <rect width={2.5} height={5} style={{ fill: 'color-mix(in srgb, var(--flow-over) 62%, #000)' }} />
        </pattern>
        {bands.map((band) => (
          <linearGradient key={band.gradient} id={band.gradient} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" style={{ stopColor: band.from }} />
            <stop offset="100%" style={{ stopColor: band.to }} />
          </linearGradient>
        ))}
      </defs>
      {bands.map((band) => (
        <path
          key={band.key}
          d={band.d}
          fill={`url(#${band.gradient})`}
          style={{ fillOpacity: 'var(--flow-band-opacity)' }}
          aria-label={band.label}
          data-testid={`flow-band-${band.key}`}
          {...press(band.category)}
        />
      ))}
      {columnOf(0, 'flow-source-', sourceLabels, sourceX, 'start', (node) => node.categoryId)}
      {columnOf(1, 'flow-type-', typeLabels, typeLabelX, 'start', () => null)}
      {columnOf(2, 'flow-part-', partLabels, partX, 'start', () => null)}
      {columnOf(3, 'flow-target-', endLabels, endX, 'end', (node) => (node.kind === 'category' ? node.categoryId : null))}
    </svg>
  );
}

/** The size an element is laid out at, kept current as it changes; null until measured. */
export function useShownSize(element: HTMLElement | null): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (!element) return;
    const measure = () => {
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) setSize((had) => (had && had.width === Math.round(box.width) && had.height === Math.round(box.height) ? had : { width: Math.round(box.width), height: Math.round(box.height) }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return size;
}

/**
 * Cashflow's Overview page: the money flow alone, no legend and no line under it — the bars are named, and an
 * Overspent bar says when more went out than came in (owner, 26 Nov 2026). It keeps the donut's own shape (400 by 290),
 * so the card is the same height on every tab and page.
 */
export function OverviewFlowPage({ flow, currency, onCategory }: { flow: OverviewFlow | null; currency: string; onCategory?: (categoryId: string) => void }) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const size = useShownSize(frame);
  const colourOf = useCategoryMarkColour();
  return (
    // The card around it answers Enter and Space by folding its list; a bar's own keys stay the bar's.
    <div className="flex aspect-[400/290] w-full flex-col" data-testid="overview-flow" onKeyDown={(event) => event.stopPropagation()}>
      <div ref={setFrame} className="min-h-0 flex-1 overflow-hidden">
        {flow && size && <FlowChart flow={flow} currency={currency} width={size.width} height={size.height} colourOf={colourOf} onCategory={onCategory} />}
      </div>
    </div>
  );
}

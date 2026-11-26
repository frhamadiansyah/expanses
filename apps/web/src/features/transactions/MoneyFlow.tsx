import { formatMinor } from '@expanses/core';
import { useEffect, useState } from 'react';
import { useCategoryMarkColour } from '../categories/CategoryIcon';
import { SPLIT_COLOURS } from '../essential-split/split-view';
import { OTHER_COLOUR } from './category-colours';
import { type FlowNode, INCOME_KEY, type OverviewFlow, PART_ORDER } from './money-flow';

/** Not spent, in both columns: the grey of money that went nowhere. */
const NOT_SPENT_COLOUR = 'var(--ph-ink-3)';

/** A bar once it has been placed: where it is, and how far down each side the bands have reached. */
interface Placed {
  node: FlowNode;
  column: number;
  x: number;
  y: number;
  h: number;
  colour: string;
  /** How much of its left and right sides the bands drawn so far have taken, so the next one starts under them. */
  left: number;
  right: number;
}

/** Cuts a name to what fits beside a bar, with an ellipsis where it ran out. */
const fit = (name: string, chars: number) => (name.length > chars ? `${name.slice(0, Math.max(1, chars - 1)).trimEnd()}…` : name);

/**
 * A name in one line, or — where its bar is tall enough for two — broken between words into two, so "Salary, wage, or
 * pay" reads whole beside a tall bar rather than as "Salary, w…". What still does not fit ends in an ellipsis.
 */
function wrap(name: string, chars: number, twoLines: boolean): string[] {
  if (name.length <= chars) return [name];
  if (!twoLines) return [fit(name, chars)];
  const words = name.split(' ');
  let first = '';
  while (words.length > 0 && `${first} ${words[0]}`.trim().length <= chars) first = `${first} ${words.shift()}`.trim();
  if (!first) return [fit(name, chars)];
  return [first, fit(words.join(' '), chars)];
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

/**
 * The Overview's money flow: four columns of bars with the bands between them, drawn into exactly the size it is given
 * (the donut's), so the card never changes height between Overview, Expense and Income.
 *
 * Plain SVG, as every chart in the app is. A band is one filled shape — a cubic out, a straight edge, a cubic back — so
 * its two ends are exactly the heights of the bars it joins. The parts are drawn in Income page 2's colours, and each
 * category in the colour of the part it mostly counts under, so the right-hand column reads as the parts broken down.
 */
export function FlowChart({
  flow,
  currency,
  width,
  height,
  onCategory,
}: {
  flow: OverviewFlow;
  currency: string;
  width: number;
  height: number;
  /** A tap on a category's bar, name or band, on either side. Others, Not spent and the events are nobody's category. */
  onCategory?: (categoryId: string) => void;
}) {
  const colourFor = useCategoryMarkColour();
  const font = 10.5;
  const perChar = font * 0.56;
  const bar = 6;
  const gap = 4;
  // A title row over Income, clear of the switch above the chart, and the right-hand names' room.
  const top = flow.incomeMinor > 0 ? 26 : 6;
  const bottom = 2;
  const rightRoom = Math.min(100, Math.round(width * 0.3));
  const span = width - rightRoom - bar;
  const xs = [0, span / 3, (span * 2) / 3, span];

  const scale = Math.min(
    ...flow.columns.map((nodes) => {
      const total = nodes.reduce((sum, node) => sum + node.amountMinor, 0);
      return total > 0 ? (height - top - bottom - (nodes.length - 1) * gap) / total : Number.POSITIVE_INFINITY;
    }),
  );
  if (!Number.isFinite(scale) || scale <= 0) return null;

  const colourOf = (node: FlowNode): string => {
    switch (node.kind) {
      case 'source':
        return node.categoryId ? colourFor(node.categoryId) : OTHER_COLOUR;
      case 'income':
        return 'var(--ph-up)';
      case 'over':
        return 'var(--ph-warn)';
      case 'notSpent':
        return NOT_SPENT_COLOUR;
      case 'apart':
        return 'var(--ph-trip)';
      case 'others':
        return OTHER_COLOUR;
      default:
        return node.part ? SPLIT_COLOURS[node.part] : OTHER_COLOUR;
    }
  };
  const placed = new Map<string, Placed>();
  const order = new Map<string, number>();
  flow.columns.forEach((nodes, column) => {
    let y = top;
    nodes.forEach((node, index) => {
      const h = node.amountMinor * scale;
      placed.set(node.key, { node, column, x: xs[column]!, y, h, colour: colourOf(node), left: 0, right: 0 });
      order.set(node.key, index);
      y += h + gap;
    });
  });

  /*
   * The bands, laid down each side of a bar in the order of the bars they reach, so none crosses another needlessly. A
   * band is coloured by the part it belongs to: out of a source by the source, into a part by the part, out of a part by
   * the part.
   */
  const bands = [...flow.links]
    .sort((a, b) => (order.get(a.source) ?? 0) - (order.get(b.source) ?? 0) || (order.get(a.target) ?? 0) - (order.get(b.target) ?? 0))
    .flatMap((link) => {
      const from = placed.get(link.source);
      const to = placed.get(link.target);
      if (!from || !to) return [];
      const thick = link.amountMinor * scale;
      const y0 = from.y + from.right;
      const y1 = to.y + to.left;
      from.right += thick;
      to.left += thick;
      const x0 = from.x + bar;
      const x1 = to.x;
      const mid = (x0 + x1) / 2;
      const d = `M${x0},${y0} C${mid},${y0} ${mid},${y1} ${x1},${y1} L${x1},${y1 + thick} C${mid},${y1 + thick} ${mid},${y0 + thick} ${x0},${y0 + thick} Z`;
      const colour = from.column === 1 ? to.colour : from.colour;
      const category = to.node.kind === 'category' ? (to.node.categoryId ?? null) : from.node.kind === 'source' ? (from.node.categoryId ?? null) : null;
      return [{ key: `${link.source}|${link.target}`, d, colour, category, label: `${from.node.name} to ${to.node.name}: ${formatMinor(link.amountMinor, currency)}` }];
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

  const step = font + 1;
  const labelYs = (column: number) => {
    const nodes = flow.columns[column]!.map((node) => placed.get(node.key)!);
    return spreadLabels(
      nodes.map((p) => p.y + p.h / 2),
      step,
      top + font * 0.4,
      height - bottom - font * 0.4,
    );
  };
  // No outline round the words (owner, 26 Nov 2026): plain text, readable on the bands' pale fill.
  const halo = {};
  const sourceYs = labelYs(0);
  const partNodes = flow.columns[2]!;
  const partYs = labelYs(2);
  const targetYs = labelYs(3);
  const sourceChars = Math.floor((xs[1]! - bar - 8) / perChar);
  const targetChars = Math.floor((rightRoom - 6) / perChar);
  const income = placed.get(INCOME_KEY);

  /** A name beside a bar: one line, or two when the bar has the height for them, centred on `y`. */
  const lines = (p: Placed, name: string, chars: number, x: number, y: number) => {
    const shown = wrap(name, chars, p.h >= step * 2 + 2);
    return shown.map((line, i) => (
      <tspan key={i} x={x} y={y + font * 0.35 + (i - (shown.length - 1) / 2) * step}>
        {line}
      </tspan>
    ));
  };
  const rect = (p: Placed) => <rect x={p.x} y={p.y} width={bar} height={Math.max(1.5, p.h)} rx={2} fill={p.colour} />;
  const named = (p: Placed) => `${p.node.name}: ${formatMinor(p.node.amountMinor, currency)}${p.node.percent ? `, ${p.node.percent}` : ''}`;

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
      {bands.map((band) => (
        <path key={band.key} d={band.d} fill={band.colour} fillOpacity={0.25} aria-label={band.label} data-testid={`flow-band-${band.key}`} {...press(band.category)} />
      ))}
      {flow.columns[0]!.map((node, index) => {
        const p = placed.get(node.key)!;
        return (
          <g key={node.key} data-testid={`flow-source-${node.key}`} aria-label={named(p)} {...press(node.categoryId)}>
            {rect(p)}
            {/* Over the band it starts, haloed in the surface so it reads through it. */}
            <text fontSize={font} fontWeight={600} fill="var(--ph-ink)" {...halo}>
              {lines(p, node.name, sourceChars, p.x + bar + 4, sourceYs[index]!)}
            </text>
          </g>
        );
      })}
      {flow.columns[1]!.map((node) => {
        const p = placed.get(node.key)!;
        return (
          <g key={node.key} data-testid={`flow-middle-${node.key}`} aria-label={named(p)}>
            {rect(p)}
            {node.kind === 'over' && (
              // Under the sources, where nothing comes in: what went out past the income, said in the warning colour.
              <text x={p.x - 4} y={Math.max(p.y + p.h / 2, p.y + font) + font * 0.35} textAnchor="end" fontSize={font} fontWeight={600} fill="var(--ph-warn)" {...halo}>
                {fit('Over income', Math.floor((p.x - 6) / perChar))}
              </text>
            )}
          </g>
        );
      })}
      {income && (
        <text x={income.x + bar / 2} y={top - 4} textAnchor="middle" fontSize={font} fontWeight={600} fill="var(--ph-ink)">
          Income
        </text>
      )}
      {partNodes.map((node, index) => {
        const p = placed.get(node.key)!;
        return (
          <g key={node.key} data-testid={`flow-part-${node.key}`} aria-label={named(p)}>
            {rect(p)}
            {node.percent && (
              <text x={p.x - 4} y={partYs[index]! + font * 0.35} textAnchor="end" fontSize={font} fontWeight={600} fill="var(--ph-ink)" className="tabular" {...halo}>
                {node.percent}
              </text>
            )}
          </g>
        );
      })}
      {flow.columns[3]!.map((node, index) => {
        const p = placed.get(node.key)!;
        return (
          <g key={node.key} data-testid={`flow-target-${node.key}`} aria-label={named(p)} {...press(node.kind === 'category' ? node.categoryId : null)}>
            {rect(p)}
            <text fontSize={font} fill="var(--ph-ink-2)">
              {lines(p, node.name, targetChars, p.x + bar + 5, targetYs[index]!)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** The size an element is laid out at, kept current as it changes; null until measured. */
function useShownSize(element: HTMLElement | null): { width: number; height: number } | null {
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
 * Cashflow's Overview page: the money flow, a line naming the parts' colours, and — when more went out than came in —
 * a line saying by how much. It keeps the donut's own shape (400 by 290), so the card is the same height on every tab
 * and page; the flow takes whatever of it the two lines leave.
 */
export function OverviewFlowPage({ flow, currency, onCategory }: { flow: OverviewFlow | null; currency: string; onCategory?: (categoryId: string) => void }) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const size = useShownSize(frame);
  const parts = flow?.columns[2] ?? [];
  const legend = [
    ...PART_ORDER.filter((part) => parts.some((node) => node.part === part)).map((part) => ({ key: part, label: parts.find((node) => node.part === part)!.name, colour: SPLIT_COLOURS[part] })),
    ...(parts.some((node) => node.kind === 'notSpent') ? [{ key: 'notSpent', label: 'Not spent', colour: NOT_SPENT_COLOUR }] : []),
  ];
  return (
    // The card around it answers Enter and Space by folding its list; a bar's own keys stay the bar's.
    <div className="flex aspect-[400/290] w-full flex-col" data-testid="overview-flow" onKeyDown={(event) => event.stopPropagation()}>
      <div ref={setFrame} className="min-h-0 flex-1 overflow-hidden">
        {flow && size && <FlowChart flow={flow} currency={currency} width={size.width} height={size.height} onCategory={onCategory} />}
      </div>
      {legend.length > 0 && (
        <p className="mt-[6px] flex flex-wrap justify-center gap-x-[10px] gap-y-[2px] text-[11.5px] leading-[15px] text-[var(--ph-ink-3)]" data-testid="overview-legend">
          {legend.map((item) => (
            <span key={item.key} className="inline-flex items-center gap-[4px] whitespace-nowrap">
              <i aria-hidden className="block h-[8px] w-[8px] rounded-full" style={{ background: item.colour }} />
              {item.label}
            </span>
          ))}
        </p>
      )}
      {flow && flow.overMinor > 0 && (
        <p className="mt-[2px] text-center text-[12px] leading-[16px] text-[var(--ph-warn)]" data-testid="overview-over">
          {flow.incomeMinor > 0 ? `Spent ${formatMinor(flow.overMinor, currency)} more than earned` : `No income recorded · ${formatMinor(flow.overMinor, currency)} spent`}
        </p>
      )}
    </div>
  );
}

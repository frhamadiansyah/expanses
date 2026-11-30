import { formatMinor } from '@expanses/core';
import { type KeyboardEvent, useState } from 'react';
import { useCategoryMarkColour } from '../categories/CategoryIcon';
import { bareFigure } from '../networth/debt-rows';
import type { BusinessFlow, FlowLine, FlowNodeSpec, FlowTone } from './business-flow';
import { fit, textWidth, useShownSize } from './MoneyFlow';
import { layoutTreeSankey, type TreeNodePlace } from './tree-sankey';

/*
 * A Business workspace's Overview (owner, 30 Nov 2026): four columns, every one the same height — money in, Revenue or
 * Spent, COGS · OPEX · Operating profit (with a share of the middle), then each cost's group and Tax · Net profit. Each
 * bar carries its name and a small grey amount under it; the middle, Operating profit, Net profit and Loss in bold, Loss
 * in red. The lines under it (the margins, Paid back, Client money) are in the same card, one row each.
 *
 * Laid out by `layoutTreeSankey` (the mockup's sankey_tree.py): one scale, a small fixed gap, and each part level with
 * the part it comes from. Colours are the `--biz-*` tokens in ui/native/tokens.css, a category's bar its own colour.
 */

const TONE_COLOURS: Record<Exclude<FlowTone, 'source' | 'category'>, string> = {
  reimbursement: 'var(--biz-reimbursement)',
  loss: 'var(--biz-loss)',
  not_paid: 'var(--biz-grey)',
  middle: 'var(--ph-ink)',
  cogs: 'var(--biz-cogs)',
  opex: 'var(--biz-opex)',
  tax: 'var(--biz-tax)',
  profit: 'var(--biz-profit)',
  net: 'var(--biz-profit)',
  extra: 'var(--biz-grey)',
};
const BOLD: ReadonlySet<FlowTone> = new Set(['middle', 'profit', 'net', 'loss']);

const LINE_COLOURS: Record<FlowLine['tone'], string> = {
  plain: 'var(--ph-ink)',
  good: 'var(--mean-good-ink)',
  bad: 'var(--mean-bad-ink)',
  grey: 'var(--ph-ink-3)',
};

/**
 * Where the second and third columns' bars may stand across the chart, as the mockups have them: the money in narrow,
 * the parts wide. Each stands as far left as its names let it ("Not paid back yet" pushes the middle right a little).
 */
const MIDDLE_AT = [0.27, 0.36] as const;
const PARTS_AT = [0.45, 0.6] as const;
const BAR = 7;
const GAP = 3;
const NAME = 10.5;
const AMOUNT = 9.5;
/** A label is its name over its amount: the name's top sits 9 above its middle, the amount's foot 13 under it. */
const ABOVE = 9;
const BELOW = 13;
const STEP = ABOVE + BELOW + 1;

/** The column-3 share, as the mockup writes it: "<1%" for a sliver that is not nothing. */
const shareText = (share: number, minor: number) => (share === 0 && minor > 0 ? '<1%' : `${share}%`);

/** A label may sit this far past its bar's ends before it is too far from the bar to read as its own. */
const DRIFT = 8;

/**
 * Each label's middle in a column: as near its bar's middle as it goes, never closer than STEP to the one above, pushed
 * back up from the foot. Where small bars crowd together, a label pushed too far from its own bar would read as its
 * neighbour's: the smallest of the crowd is left off instead (its bar still says it to a screen reader), until every
 * label shown sits beside its own bar.
 */
function spread(bars: readonly { y: number; h: number; minor: number }[], top: number, bottom: number): (number | null)[] {
  const kept = bars.map((_, index) => index);
  const place = () => {
    const at = kept.map((index) => Math.min(bottom, Math.max(top, bars[index]!.y + bars[index]!.h / 2)));
    for (let i = 1; i < at.length; i += 1) at[i] = Math.max(at[i]!, at[i - 1]! + STEP);
    for (let i = at.length - 1; i >= 0; i -= 1) at[i] = Math.min(at[i]!, i === at.length - 1 ? bottom : at[i + 1]! - STEP);
    return at;
  };
  let at = place();
  for (;;) {
    const far = kept.findIndex((index, i) => at[i]! < bars[index]!.y - DRIFT || at[i]! > bars[index]!.y + bars[index]!.h + DRIFT);
    if (far < 0 || kept.length <= 1) break;
    // The crowd: the labels packed against the one too far, each a STEP from the next.
    let first = far;
    let last = far;
    while (first > 0 && at[first]! - at[first - 1]! <= STEP + 0.01) first -= 1;
    while (last < kept.length - 1 && at[last + 1]! - at[last]! <= STEP + 0.01) last += 1;
    let smallest = first;
    for (let i = first; i <= last; i += 1) if (bars[kept[i]!]!.minor < bars[kept[smallest]!]!.minor) smallest = i;
    kept.splice(smallest, 1);
    at = place();
  }
  const out: (number | null)[] = bars.map(() => null);
  kept.forEach((index, i) => (out[index] = at[i]!));
  return out;
}

export function BusinessFlowChart({
  flow,
  currency,
  width,
  height,
  onCategory,
}: {
  flow: BusinessFlow;
  currency: string;
  width: number;
  height: number;
  /** A tap on an income category's or a cost group's bar, name or band. */
  onCategory?: (categoryId: string) => void;
}) {
  const colourOf = useCategoryMarkColour();
  const middle = flow.columns[1]?.[0];
  if (!middle || middle.minor <= 0 || width <= 0 || height <= 0) return null;

  /*
   * The gaps, and a part pushed down to start level with its parent, add to a column's height; the chart is laid out
   * again a little shorter until the tallest column ends at the foot.
   */
  let layout = layoutTreeSankey(flow.columns, flow.links, { height, gap: GAP });
  let room = height;
  for (let i = 0; i < 6; i += 1) {
    const foot = Math.max(...layout.nodes.map((node) => node.y + node.h));
    if (foot <= height + 0.25 || room <= 1) break;
    room = Math.max(1, room - (foot - height));
    layout = layoutTreeSankey(flow.columns, flow.links, { height: room, gap: GAP });
  }
  const placeOf = new Map<string, TreeNodePlace>(layout.nodes.map((node) => [node.id, node]));
  const mid = placeOf.get('middle')!;
  const scale = mid.h / middle.minor;

  const specs = new Map<string, { node: FlowNodeSpec; column: number }>();
  flow.columns.forEach((column, c) => column.forEach((node) => specs.set(node.id, { node, column: c })));
  const colour = (node: FlowNodeSpec) =>
    node.tone === 'source' || node.tone === 'category' ? (node.categoryId ? colourOf(node.categoryId) : 'var(--flow-others)') : TONE_COLOURS[node.tone];

  // The labels: name over amount, right of the bar in the first three columns and left of it in the last. Measured first,
  // so the columns can stand where their names fit.
  const nameWidth = textWidth(NAME, 500);
  const boldWidth = textWidth(NAME, 700);
  const amountWidth = textWidth(AMOUNT, 400);
  const amountOf = (node: FlowNodeSpec, column: number) =>
    column === 2 && node.share !== undefined ? `${bareFigure(node.minor, currency)} · ${shareText(node.share, node.minor)}` : bareFigure(node.minor, currency);
  const run = width - BAR;
  const widest = (column: number) =>
    Math.max(0, ...(flow.columns[column] ?? []).map((node) => Math.max((BOLD.has(node.tone) ? boldWidth : nameWidth)(node.label), amountWidth(amountOf(node, column)))));
  const clamp = (value: number, [low, high]: readonly [number, number]) => Math.min(run * high, Math.max(run * low, value));
  const middleX = clamp(BAR + 4 + widest(0) + 4, MIDDLE_AT);
  const partsX = clamp(middleX + BAR + 4 + widest(1) + 6, PARTS_AT);
  const xs = [0, middleX, partsX, run];

  // The bands, each the colour of the bar it reaches, laid down each side of a bar in the order the links come.
  const used = new Map<string, { out: number; into: number }>();
  const side = (id: string) => used.get(id) ?? (used.set(id, { out: 0, into: 0 }), used.get(id)!);
  const bands = flow.links.flatMap((link) => {
    const from = placeOf.get(link.from);
    const to = placeOf.get(link.to);
    const target = specs.get(link.to);
    const source = specs.get(link.from);
    if (!from || !to || !target || !source) return [];
    const h = link.minor * scale;
    const y0 = from.y + side(link.from).out;
    const y1 = to.y + side(link.to).into;
    side(link.from).out += h;
    side(link.to).into += h;
    const x0 = xs[source.column]! + BAR;
    const x1 = xs[target.column]!;
    const m = (x0 + x1) / 2;
    const d = `M${x0},${y0} C${m},${y0} ${m},${y1} ${x1},${y1} L${x1},${y1 + h} C${m},${y1 + h} ${m},${y0 + h} ${x0},${y0 + h} Z`;
    const category = target.node.tone === 'category' ? target.node.categoryId : source.node.tone === 'source' ? source.node.categoryId : undefined;
    return [{ key: `${link.from}|${link.to}`, d, fill: colour(target.node), category, label: `${source.node.label} to ${target.node.label}: ${formatMinor(link.minor, currency)}` }];
  });

  interface Label {
    name: string;
    amount: string;
    y: number;
    x: number;
    anchor: 'start' | 'end';
    bold: boolean;
    red: boolean;
  }
  const labels = new Map<string, Label>();
  const top = ABOVE + 1;
  const bottom = height - BELOW;
  const ys = flow.columns.map((column) =>
    spread(
      column.map((node) => ({ ...placeOf.get(node.id)!, minor: node.minor })),
      top,
      bottom,
    ),
  );
  const widthOf = (label: Label) => Math.max((label.bold ? boldWidth : nameWidth)(label.name), amountWidth(label.amount));
  flow.columns.forEach((column, c) => {
    const last = c === flow.columns.length - 1;
    // The room a name has before the next column's bar; the last column's names have until the third column's.
    const room = last ? xs[3]! - xs[2]! - BAR - 12 : (xs[c + 1] ?? width) - xs[c]! - BAR - 8;
    column.forEach((node, index) => {
      const y = ys[c]![index];
      if (y === null || y === undefined) return;
      const bold = BOLD.has(node.tone);
      labels.set(node.id, {
        name: fit(node.label, room, bold ? boldWidth : nameWidth),
        amount: fit(amountOf(node, c), room, amountWidth),
        y,
        x: last ? xs[c]! - 4 : xs[c]! + BAR + 4,
        anchor: last ? 'end' : 'start',
        bold,
        red: node.tone === 'loss',
      });
    });
  });
  /*
   * A last-column name too long for the room beside a third-column one moves a line down or up its own bar when the bar
   * is tall enough and the line is free (COGS and Product cost share a middle otherwise); where it cannot, it is cut to
   * the room left between the two, so they never meet.
   */
  const thirdLabels = (flow.columns[2] ?? []).map((node) => labels.get(node.id)).filter((label): label is Label => label !== undefined);
  const lastLabels = (flow.columns[3] ?? []).map((node) => labels.get(node.id)).filter((label): label is Label => label !== undefined);
  for (const node of flow.columns[3] ?? []) {
    const label = labels.get(node.id);
    if (!label) continue;
    const beside = thirdLabels.filter((third) => Math.abs(third.y - label.y) < STEP);
    if (beside.length === 0) continue;
    const reach = label.x - Math.max(...beside.map((third) => third.x + widthOf(third))) - 6;
    if (widthOf(label) <= reach) continue;
    const bar = placeOf.get(node.id)!;
    const free = [label.y + STEP, label.y - STEP].find(
      (y) =>
        y >= Math.max(top, bar.y + ABOVE) &&
        y <= Math.min(bottom, bar.y + bar.h - BELOW) &&
        thirdLabels.every((third) => Math.abs(third.y - y) >= STEP) &&
        lastLabels.every((other) => other === label || Math.abs(other.y - y) >= STEP),
    );
    if (free !== undefined) {
      label.y = free;
      continue;
    }
    label.name = fit(node.label, reach, label.bold ? boldWidth : nameWidth);
    label.amount = fit(amountOf(node, 3), reach, amountWidth);
  }

  const press = (categoryId: string | undefined) => {
    if (!categoryId || !onCategory) return {};
    return {
      role: 'button' as const,
      tabIndex: 0,
      className: 'cursor-pointer',
      onClick: () => onCategory(categoryId),
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onCategory(categoryId);
        }
      },
    };
  };

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="block"
      role="img"
      aria-label={`${middle.label}: ${formatMinor(middle.minor, currency)}`}
      data-testid="business-chart"
    >
      {bands.map((band) => (
        <path key={band.key} d={band.d} fill={band.fill} style={{ fillOpacity: 'var(--flow-band-opacity)' }} aria-label={band.label} data-testid={`biz-band-${band.key}`} {...press(band.category)} />
      ))}
      {flow.columns.map((column, c) =>
        column.map((node) => {
          const place = placeOf.get(node.id)!;
          const label = labels.get(node.id);
          const tappable = node.tone === 'source' || node.tone === 'category' ? node.categoryId : undefined;
          return (
            <g
              key={node.id}
              data-testid={`biz-node-${node.id}`}
              aria-label={`${node.label}: ${formatMinor(node.minor, currency)}${node.share !== undefined ? `, ${shareText(node.share, node.minor)}` : ''}`}
              {...press(tappable)}
            >
              <rect x={xs[c]} y={place.y} width={BAR} height={Math.max(1.5, place.h)} rx={1.5} fill={colour(node)} data-column={c} data-h={place.h} />
              {label && label.name !== '' && (
                <>
                  <text x={label.x} y={label.y - 1} fontSize={NAME} fontWeight={label.bold ? 700 : 500} textAnchor={label.anchor} fill={label.red ? 'var(--mean-bad-ink)' : 'var(--ph-ink)'}>
                    {label.name}
                  </text>
                  <text x={label.x} y={label.y + 10} fontSize={AMOUNT} textAnchor={label.anchor} fill="var(--ph-ink-3)" className="tabular">
                    {label.amount}
                  </text>
                </>
              )}
            </g>
          );
        }),
      )}
    </svg>
  );
}

/**
 * The Business Overview page: the chart at the size it is given, then its lines, one row each with the figure on the
 * right, inside the same card.
 */
export function BusinessFlowPage({ flow, currency, onCategory }: { flow: BusinessFlow | null; currency: string; onCategory?: (categoryId: string) => void }) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const size = useShownSize(frame);
  return (
    // The card around it answers Enter and Space by folding its list; a bar's own keys stay the bar's.
    <div data-testid="business-flow" onKeyDown={(event) => event.stopPropagation()}>
      <div ref={setFrame} className="aspect-[340/270] w-full overflow-hidden">
        {flow && size && <BusinessFlowChart flow={flow} currency={currency} width={size.width} height={size.height} onCategory={onCategory} />}
      </div>
      {flow && flow.lines.length > 0 && (
        <div className="mt-2">
          {flow.lines.map((line) => (
            <div key={line.label} data-testid="business-line" className="flex min-h-7 items-center gap-3 border-t-[0.5px] border-[var(--ph-hair)] text-[13px]">
              <span className="text-[var(--ph-ink)]">{line.label}</span>
              <span className="tabular ml-auto whitespace-nowrap" style={{ color: LINE_COLOURS[line.tone] }}>
                {line.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

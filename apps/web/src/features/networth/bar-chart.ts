import { barThickness, type ChartShape } from '../../ui/chart-shape';
import { textWidth } from '../../ui/native';
import { spreadLabels } from '../transactions/ring-geometry';
import { type ChartPoint, type ChartTick, gridStep } from './value-chart';

/** One family's share of a month: what it is worth then. Nothing about how it is drawn. */
export interface BarSlice {
  key: string;
  minor: number;
}

/**
 * A month as the bars draw it: what it holds, what it owes, and the figure the two come to.
 *
 * The slices are handed over whole — every family of the assets and every kind of debt, zeros included — so a month is
 * stacked the same way as the month beside it. A month that could not be added up hands over nothing at all.
 */
export interface BarMonth {
  label: string;
  /** Null where the month has no figure, which is also the month with nothing to stack. */
  netWorthMinor: number | null;
  assets: readonly BarSlice[];
  liabilities: readonly BarSlice[];
}

/** One block of a stack: where it is drawn, and which side of the ledger it belongs to. */
export interface BarRect {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * Assets or debts, which is what it *is* rather than where it is drawn: an overdrawn pocket is an asset family worth
   * less than nothing, and it hangs under the line with what is owed.
   */
  side: 'asset' | 'liability';
  /** Which month it belongs to, by place. */
  month: number;
}

export interface BarOptions {
  width?: number;
  height?: number;
  left?: number;
  right?: number;
  /** Room above the drawing: where a reading is written, since nothing is written beside it. */
  top?: number;
  bottom?: number;
  /** How wide one month may get: the rest of the slot stays white, as a bar with air around it. */
  barWidth?: number;
  /** The chart shape (Settings › Categories › Colours): Thin stacks are narrower, centred in the same slot. */
  shape?: ChartShape;
}

/** One month's whole stack, top of what is owned to the foot of what is owed: what Pills rounds the ends of. */
export interface BarColumn {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BarGeometry {
  width: number;
  height: number;
  /** Where nothing is: the line the assets stand on and the debts hang from. */
  zeroY: number;
  /** A hairline a month, thinned to as many as read as a grid rather than as a fill. */
  guides: number[];
  /**
   * The amounts, ruled across the drawing: one line a round figure, above nothing and below it.
   *
   * Both sides are ruled at the same step, worked out from whichever side is taller, so a line above nothing and one
   * below it are the same distance in money — the two scales are not the same, and a grid that pretended otherwise
   * would be a grid that lies.
   */
  ticks: ChartTick[];
  /** Every block, assets first, in the order they are stacked. */
  rects: BarRect[];
  /** Each month's stack as one outline, for a month with any blocks. */
  columns: BarColumn[];
  /**
   * The figure over the stacks, one polyline per run of months that have one.
   *
   * A month with no figure breaks the line rather than being drawn as nothing, exactly as the line view does: what is
   * missing is the reading, not the month.
   */
  runs: string[];
  /** Where the figure sits, one point a month: what a tap reads, and where its dot is drawn. */
  points: (ChartPoint | null)[];
  /** The last month with a figure. */
  last: ChartPoint | null;
  plotRight: number;
  plotBottom: number;
}

/**
 * Months as stacked bars: what you own above nothing, what you owe below it, and the net worth over the two.
 *
 * The nothing line is not the middle of the drawing. It is placed by how much there is to draw on each side, so a month
 * owing three times what it holds gives the debts three times the room — the alternative is one side squashed against
 * the edge to keep a symmetry nobody is reading. The two sides are measured on their own scales for the same reason: a
 * shape of 1.5 billion standing on one of 1.4 billion is the point of the drawing, and two scales that agreed on a
 * maximum would make the debts look small.
 *
 * The figure is drawn where it falls between the two: assets up from nothing, debts down from it, so the net worth sits
 * at the level it is — above nothing when there is more than is owed, below it when there is not.
 */
export function barGeometry(months: readonly BarMonth[], options: BarOptions = {}): BarGeometry {
  const width = options.width ?? 390;
  const height = options.height ?? 230;
  const left = options.left ?? 6;
  const right = options.right ?? 6;
  const top = options.top ?? 14;
  const bottom = options.bottom ?? 12;
  const widest = options.barWidth ?? 34;
  const plotBottom = height - bottom;

  /*
   * A family worth less than nothing — an overdrawn pocket, money owed on a card the sheet counts as an asset — is not
   * dropped: it hangs under the line with what is owed, in its own family's colour, so the two stacks add up to the
   * figure drawn over them. A stack that quietly left it out would disagree with its own line.
   */
  const upTo = (slices: readonly BarSlice[]) => slices.reduce((total, slice) => total + Math.max(0, slice.minor), 0);
  const downTo = (month: BarMonth) =>
    month.liabilities.reduce((total, slice) => total + Math.max(0, slice.minor), 0) + month.assets.reduce((total, slice) => total + Math.max(0, -slice.minor), 0);
  const high = Math.max(0, ...months.map((month) => upTo(month.assets)));
  const low = Math.max(0, ...months.map(downTo));
  /*
   * The scale of a side nobody drew on is 1, not 0: a workspace holding nothing but debt still needs a line to hang it
   * from, and dividing by nothing is what would put that line in the middle of nowhere. The other side's room is what
   * it is; the empty one takes the pixels it was given and draws no blocks.
   */
  const upScale = Math.max(high, 1);
  const downScale = Math.max(low, 1);
  const zeroY = top + ((plotBottom - top) * upScale) / (upScale + downScale);
  const up = (minor: number) => (minor / upScale) * (zeroY - top);
  const down = (minor: number) => (minor / downScale) * (plotBottom - zeroY);

  // Never less than nothing: a gutter wider than the drawing leaves the bars no room, not a width inside out.
  const pitch = months.length === 0 ? 0 : Math.max(0, width - left - right) / months.length;
  const barWidth = barThickness(options.shape ?? 'pills', Math.min(widest, pitch * 0.62));

  const rects: BarRect[] = [];
  const columns: BarColumn[] = [];
  const points: (ChartPoint | null)[] = [];
  const centres: number[] = [];
  months.forEach((month, index) => {
    const centre = left + index * pitch + pitch / 2;
    centres.push(centre);
    const x = centre - barWidth / 2;
    let standing = zeroY;
    for (const slice of month.assets) {
      const block = up(Math.max(0, slice.minor));
      if (block <= 0) continue;
      standing -= block;
      rects.push({ key: slice.key, x, y: standing, width: barWidth, height: block, side: 'asset', month: index });
    }
    let hanging = zeroY;
    for (const slice of month.liabilities) {
      const block = down(Math.max(0, slice.minor));
      if (block <= 0) continue;
      rects.push({ key: slice.key, x, y: hanging, width: barWidth, height: block, side: 'liability', month: index });
      hanging += block;
    }
    // A family worth less than nothing, at the foot of what is owed: an overdrawn pocket is money you do not have.
    for (const slice of month.assets) {
      const block = down(Math.max(0, -slice.minor));
      if (block <= 0) continue;
      rects.push({ key: slice.key, x, y: hanging, width: barWidth, height: block, side: 'asset', month: index });
      hanging += block;
    }
    if (standing < hanging) columns.push({ index, x, y: standing, width: barWidth, height: hanging - standing });
    const net = month.netWorthMinor;
    points.push(net === null ? null : { x: centre, y: net >= 0 ? zeroY - up(net) : zeroY + down(-net), value: net, label: month.label });
  });

  const runs: string[] = [];
  let run: ChartPoint[] = [];
  const close = () => {
    if (run.length === 0) return;
    runs.push(run.map((point) => `${point.x},${point.y}`).join(' '));
    run = [];
  };
  for (const point of points) {
    if (point) run.push(point);
    else close();
  }
  close();

  // A line a month until a month is narrower than the gap beside it, as the line view thins them.
  const guideEvery = Math.max(1, Math.ceil(months.length / 12));
  const guides = centres.filter((_, index) => index % guideEvery === 0);

  /*
   * The amounts across the drawing. The step is one round figure chosen from the taller side, and the lines run out
   * from nothing: a third of the way up the assets, two thirds, and so on, as many as each side holds. Nothing itself
   * is not one of them — the zero line is drawn solid, and a dotted line on top of it is two lines saying one thing.
   */
  const grid = gridStep(Math.max(upScale, downScale) / 3);
  const ticks: ChartTick[] = [];
  for (let value = grid; value <= upScale; value += grid) ticks.push({ y: zeroY - up(value), value });
  for (let value = grid; value <= downScale; value += grid) ticks.push({ y: zeroY + down(value), value: -value });

  return {
    width,
    height,
    zeroY,
    guides,
    ticks,
    rects,
    columns,
    runs,
    points,
    last: [...points].reverse().find((point) => point !== null) ?? null,
    plotRight: width - right,
    plotBottom,
  };
}

/*
 * The newest month names its own parts (owner, 2 Dec 2026, K1): no key under the bars; beside the right-most stack, each
 * part's name in its colour, level with the middle of its block. Names that would touch are pushed apart, and never past
 * the drawing's top or foot.
 */

/** The names' type size, the least distance between two of them, and the air between the stack and its names. */
export const NAME_SIZE = 11;
export const NAME_GAP = 11;
export const NAME_AIR = 5;

/** One part's name beside the newest stack: where it starts, and the middle of the line it is written on. */
export interface StackName {
  key: string;
  label: string;
  x: number;
  y: number;
}

/**
 * The names beside the newest stack, and how far the longest runs past the drawing's right edge (nought or less when
 * they all fit), so the caller can make room for them by giving the bars less width. Only the families that month holds
 * are named.
 */
export function stackNames(
  chart: Pick<BarGeometry, 'columns' | 'rects' | 'width' | 'height'>,
  labelOf: (key: string) => string,
  // The names are semibold, which the regular-weight estimate runs short of: a tenth more keeps the longest whole.
  widthOf: (text: string) => number = (text) => textWidth(text, NAME_SIZE) * 1.1,
): { names: StackName[]; overflow: number } {
  const newest = chart.columns.at(-1);
  if (!newest) return { names: [], overflow: 0 };
  const parts = chart.rects
    .filter((rect) => rect.month === newest.index)
    .map((rect) => ({ key: rect.key, label: labelOf(rect.key), y: rect.y + rect.height / 2 }))
    .sort((a, b) => a.y - b.y);
  const x = newest.x + newest.width + NAME_AIR;
  const ys = spreadLabels(
    parts.map((part) => ({ y: part.y, right: true })),
    { gap: NAME_GAP, top: NAME_SIZE / 2, bottom: chart.height - NAME_SIZE / 2 },
  );
  const names = parts.map((part, index) => ({ key: part.key, label: part.label, x, y: ys[index]! }));
  const overflow = Math.max(-Infinity, ...names.map((name) => name.x + widthOf(name.label) - (chart.width - 2)));
  return { names, overflow: names.length === 0 ? 0 : overflow };
}

/**
 * The bars with room for the newest stack's names: drawn first with the usual gutter, then — when a name would run off
 * the right edge — again with that much more gutter on the right, so the bars get narrower rather than the names cut.
 */
export function barsWithNames(
  months: readonly BarMonth[],
  options: BarOptions,
  labelOf: (key: string) => string,
  widthOf?: (text: string) => number,
): { chart: BarGeometry; names: StackName[] } {
  let right = options.right ?? 6;
  let chart = barGeometry(months, { ...options, right });
  let named = stackNames(chart, labelOf, widthOf);
  /*
   * The bars keep at least half the drawing whatever the names ask: a name longer than that is cut at the edge rather
   * than squeezing the stacks to nothing.
   */
  const most = Math.max(right, (chart.width - (options.left ?? 6)) / 2);
  // Narrower bars move the newest stack left as well, so a second look settles what the first leaves over.
  for (let pass = 0; pass < 4 && named.overflow > 0.5 && right < most; pass += 1) {
    right = Math.min(most, right + named.overflow);
    chart = barGeometry(months, { ...options, right });
    named = stackNames(chart, labelOf, widthOf);
  }
  return { chart, names: named.names };
}

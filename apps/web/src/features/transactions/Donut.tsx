import { ChevronLeft } from 'lucide-react';
import { type ChartShape, useChartShape } from '../../ui/chart-shape';
import { textWidth } from '../../ui/native';
import { namedSlices, type RingLook, ringLook, ringSweeps, spreadLabels } from './ring-geometry';

export { pillSweeps } from './ring-geometry';

/** Where a point sits on a circle, measured clockwise from twelve. */
function point(cx: number, cy: number, r: number, angle: number): [number, number] {
  return [cx + r * Math.cos(angle - Math.PI / 2), cy + r * Math.sin(angle - Math.PI / 2)];
}

/** One ring of a donut: where a slice starts and stops on the circle. */
function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const [x1, y1] = point(cx, cy, r, from);
  const [x2, y2] = point(cx, cy, r, to);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
}

export interface DonutSlice {
  key: string;
  label: string;
  totalMinor: number;
  colour: string;
  /** The gathered rest ("N smaller categories", a category set): drawn in grey and never named against the ring. */
  grey?: boolean;
}

/** How wide a name is at the ring's 9.5-unit type, measured in the page's own font where it can be, else estimated. */
let pen: CanvasRenderingContext2D | null | undefined;
function nameWidth(text: string): number {
  if (pen === undefined) {
    try {
      pen = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
      if (pen) pen.font = `9.5px ${getComputedStyle(document.body).fontFamily}`;
    } catch {
      pen = null;
    }
  }
  return pen ? pen.measureText(text).width : textWidth(text, 9.5);
}

/** The name as it fits the room left: whole, cut with "…" when that leaves four letters, or not at all. */
function fitName(label: string, space: number): string {
  if (nameWidth(label) <= space) return label;
  for (let keep = label.length - 1; keep >= 4; keep -= 1) {
    const cut = `${label.slice(0, keep).trimEnd()}…`;
    if (nameWidth(cut) <= space) return cut;
  }
  return '';
}

/** One slice's arc, drawn the way its shape draws it. */
interface Arc {
  key: string;
  d: string;
  /** Where the slice's middle is, clockwise from twelve. */
  mid: number;
}

/** The slices as arcs on a circle round (cx, cy): a whole circle for a lone slice, else each in its own sweep. */
function ringArcs(slices: readonly DonutSlice[], totalMinor: number, look: RingLook, cx: number, cy: number): Arc[] {
  const sweeps = ringSweeps(
    slices.map((slice) => (totalMinor > 0 ? slice.totalMinor / totalMinor : 0)),
    look,
  );
  let at = 0;
  return slices.map((slice, index) => {
    const sweep = sweeps[index] ?? 0;
    // A slice that takes the whole circle cannot be an arc: its ends meet, and an arc of zero shows nothing.
    const whole = sweep >= Math.PI * 2 - 0.001;
    const inset = Math.min(look.cap, sweep / 2);
    const from = at + look.air / 2 + inset;
    const d = whole
      ? `${arc(cx, cy, look.radius, 0, Math.PI)} ${arc(cx, cy, look.radius, Math.PI, Math.PI * 2)}`
      : arc(cx, cy, look.radius, from, Math.max(from, at + look.air / 2 + sweep - inset));
    const mid = at + look.air / 2 + sweep / 2;
    at += sweep + look.air;
    return { key: slice.key, d, mid };
  });
}

/**
 * A small picture of the ring in one shape, no names and no middle: what the Colours page offers to tap (R2, owner
 * 28 Nov 2026; Chart shape, 2 Dec 2026).
 */
export function RingPicture({ slices, totalMinor, shape, size = 78 }: { slices: readonly DonutSlice[]; totalMinor: number; shape: ChartShape; size?: number }) {
  const look = ringLook(shape, slices.length, 'small');
  const arcs = ringArcs(slices, totalMinor, look, 45, 45);
  return (
    <svg viewBox="0 0 90 90" width={size} height={size} aria-hidden className="mx-auto block" data-testid={`ring-picture-${shape}`}>
      {arcs.map((drawn, index) => (
        <path key={drawn.key} d={drawn.d} stroke={slices[index]!.colour} strokeWidth={look.width} strokeLinecap={look.linecap} fill="none" data-shape={shape} />
      ))}
    </svg>
  );
}

/**
 * A month's spending as a ring: each category's share of the whole, with the figure that matters
 * in the middle.
 *
 * The ring is the share and the middle is the amount, because a picture of proportions cannot answer
 * "how much" and a number cannot answer "of what".
 */
export function Donut({
  slices,
  totalMinor,
  middle,
  label,
  under,
  onPick,
  onBack,
  shape,
}: {
  slices: readonly DonutSlice[];
  totalMinor: number;
  /** The amount in the middle, already formatted. */
  middle: string;
  /** What that amount is, above it. */
  label: string;
  /** A quieter line under it, usually how many transactions made it up. */
  under?: string;
  onPick?: (key: string) => void;
  /**
   * Given, the ring is one category's and the middle is the way back out of it: a button reading the category's name
   * behind a chevron, over the same amount. Without it the middle is plain writing, as a whole month's is.
   */
  onBack?: () => void;
  /** The shape to draw in; without it, the one this device keeps (Settings › Categories › Colours › Chart shape). */
  shape?: ChartShape;
}) {
  const kept = useChartShape();
  // The drawing is the ring plus what is written against it, so it is wider than it is tall: the names
  // need room at the sides, and cutting them to fit a square is what forces "Proper…" on a plain word.
  const size = 400;
  // Just tall enough for a name under the lowest label and a share over the highest: no air above the ring.
  const height = 290;
  const centre = size / 2;
  const middleOf = height / 2;
  const look = ringLook(shape ?? kept, slices.length);
  /** Where the ring's outer edge is. Nothing written against it may start inside this. */
  const edge = look.radius + look.width / 2;
  const arcs = ringArcs(slices, totalMinor, look, centre, middleOf);

  /*
   * The share and the name are written against the eight biggest categories (owner, 28 Nov 2026), never the grey slice
   * and with no share too small: a short line straight out from the slice, a small step sideways, the share above and the
   * name under it. Two on the same side that would touch are pulled apart, the lower one pushed down.
   */
  const named = namedSlices(slices);
  const placed = arcs
    .map((drawn, index) => ({ drawn, slice: slices[index]!, index }))
    .filter(({ index }) => named.has(index))
    .map(({ drawn, slice }) => {
      const [lx, ly] = point(centre, middleOf, edge + 4, drawn.mid);
      // Short enough that a name at the ring's side ("Entertainment" at nine o'clock) still fits whole.
      const [tx, ty] = point(centre, middleOf, edge + 18, drawn.mid);
      return { slice, lx, ly, tx, ty, right: Math.cos(drawn.mid - Math.PI / 2) >= 0 };
    });
  // The share's top is 10 units over the line and the name's foot 13 under it: neither may leave the drawing.
  const ys = spreadLabels(placed.map((label) => ({ y: label.ty, right: label.right })), { top: 11, bottom: height - 13 });
  const labels = placed.map((label, index) => ({ ...label, ty: ys[index]! }));

  /*
   * The middle, written in the drawing's own units when it is plain text and in the box's when it is the way back.
   *
   * A button cannot live inside the picture: the picture is one image to assistive tech, and anything inside it is
   * part of that image. So the way back is laid over the hole instead — the hole is 38% of the drawing's width — and
   * its type is measured against the box's width (10 drawing units are 2.5% of it), so it comes out the size the
   * drawn middle would have, and nothing about the ring changes size or place when a category opens or closes.
   */
  return (
    <div className="relative @container">
      <svg
        viewBox={`0 0 ${size} ${height}`}
        className="mx-auto block w-full"
        role="img"
        // Only what the middle says: the word "category" here would answer to a search for the field of that name.
        aria-label={`${middle} ${label}`}
      >
        {arcs.map((drawn, index) => {
          const slice = slices[index]!;
          return (
            <path
              key={drawn.key}
              d={drawn.d}
              stroke={slice.colour}
              strokeWidth={look.width}
              strokeLinecap={look.linecap}
              fill="none"
              data-shape={look.shape}
              className={onPick ? 'cursor-pointer' : undefined}
              onClick={onPick ? () => onPick(slice.key) : undefined}
            >
              <title>{slice.label}</title>
            </path>
          );
        })}
        {labels.map(({ slice, lx, ly, tx, ty, right }) => {
          const share = totalMinor > 0 ? Math.round((slice.totalMinor / totalMinor) * 100) : 0;
          const ex = right ? tx + 5 : tx - 5;
          const x = right ? ex + 3 : ex - 3;
          // The words run outwards from the ring and never back towards it: a name too long for the room left
          // is cut to fit, because moving it inwards would put it over the chart.
          const name = fitName(slice.label, right ? size - 3 - x : x - 3);
          return (
            <g key={`${slice.key}-label`} data-testid="ring-label">
              <polyline points={`${lx},${ly} ${tx},${ty} ${ex},${ty}`} stroke={slice.colour} strokeWidth={1.5} fill="none" />
              <text x={x} y={ty - 2} textAnchor={right ? 'start' : 'end'} className="fill-slate-900 text-[10px] font-semibold">
                {share}%
              </text>
              {name && (
                <text x={x} y={ty + 10} textAnchor={right ? 'start' : 'end'} className="fill-slate-500 text-[9.5px]">
                  {name}
                </text>
              )}
            </g>
          );
        })}
        {!onBack && (
          <>
            <text x={centre} y={middleOf - 12} textAnchor="middle" className="fill-slate-500 text-[10px]">
              {label}
            </text>
            <text x={centre} y={middleOf + 9} textAnchor="middle" className="fill-slate-900 text-[16px] font-bold">
              {middle}
            </text>
            {under && (
              <text x={centre} y={middleOf + 24} textAnchor="middle" className="fill-slate-500 text-[10px]">
                {under}
              </text>
            )}
          </>
        )}
      </svg>
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          aria-label="All categories"
          data-testid="ring-back"
          className="absolute top-1/2 left-1/2 flex aspect-square w-[38%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full text-center leading-none"
        >
          <span className="flex max-w-full items-center text-[2.5cqw] text-slate-500">
            <ChevronLeft aria-hidden className="-ml-[0.5em] h-[1.4em] w-[1.4em] shrink-0 text-[var(--ph-ink)]" />
            <span className="truncate">{label}</span>
          </span>
          <span className="mt-[1.1cqw] text-[4cqw] font-bold text-slate-900">{middle}</span>
          {under && <span className="mt-[1.1cqw] text-[2.5cqw] text-slate-500">{under}</span>}
        </button>
      )}
    </div>
  );
}

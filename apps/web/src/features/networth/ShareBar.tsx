import { barRadius, barThickness, cornerFor, useChartShape } from '../../ui/chart-shape';

export interface ShareSegment {
  key: string;
  label: string;
  minor: number;
  /** A kit-scale background class (Tailwind's scale is the kit's palette, so it follows dark mode). */
  className?: string;
  /** A colour to draw it in instead — a palette's, worked out by the caller. */
  colour?: string;
}

/** A thin bar split into each segment's share of the total. Nothing when there is no total to share. */
export function ShareBar({ segments, totalMinor }: { segments: ShareSegment[]; totalMinor: number }) {
  // The device's chart shape: Thin draws the bar thinner with square ends.
  const shape = useChartShape();
  if (totalMinor <= 0) return null;
  return (
    <div className="flex overflow-hidden bg-slate-100" style={{ height: barThickness(shape, 10), borderRadius: barRadius(shape, 99) }} data-shape={shape}>
      {segments.map((segment) => (
        <span
          key={segment.key}
          className={segment.className}
          style={{ width: `${(segment.minor / totalMinor) * 100}%`, background: segment.colour }}
          title={`${segment.label}: ${Math.round((segment.minor / totalMinor) * 100)}%`}
        />
      ))}
    </div>
  );
}

/** The bar's key: a swatch, the label and its share. */
export function ShareLegend({ segments, totalMinor }: { segments: ShareSegment[]; totalMinor: number }) {
  const shape = useChartShape();
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-footnote text-[var(--ph-ink-3)]">
      {segments.map((segment) => (
        <span key={segment.key} className="flex items-center gap-1.5">
          <i className={`h-2 w-2 ${segment.className ?? ''}`} style={{ background: segment.colour, borderRadius: cornerFor(shape, 2) }} />
          {segment.label} {totalMinor > 0 ? Math.round((segment.minor / totalMinor) * 100) : 0}%
        </span>
      ))}
    </div>
  );
}

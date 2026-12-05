import type { AccountRow } from '@expanses/db';
import { Info, Receipt } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useCategoryColours } from '../../lib/queries';
import { cx } from '../../ui';
import { barRadius, barThickness, pieceGap, useChartShape } from '../../ui/chart-shape';
import { type GroupChild, ROW_PAD_X, ROW_PAD_Y, rowHeight } from '../../ui/native';
import { categoryMark } from '../categories/CategoryIcon';
import { overStripes } from './over-bar';

export { overDark, overShareOf, overStripes } from './over-bar';

/** A bill with no category, and the "Other" heading or box over such bills (the Plan's Fixed budget, Spending's boxes). */
export const NO_CATEGORY: { icon: ReactNode; colour: string } = { icon: <Receipt size={15} strokeWidth={2.2} aria-hidden />, colour: 'var(--ph-ink-2)' };

/**
 * What a bar holds once it is past its limit (owner, 1 Dec 2026, O1): the bar's own colour up to the limit, a thin tick
 * in the card's colour at it, then the part over in the same colour, darker and striped. No new colour, no orange.
 * `share` is used ÷ limit, above 1. The limit sits at 1 ÷ `share` of the bar.
 */
export function OverFill({ share, colour }: { share: number; colour: string }) {
  // The device's chart shape: a round-ended fill and a 2px tick in Pills, a square one and a hairline tick in Thin.
  const shape = useChartShape();
  // Nothing to draw (nought, below nought, not a number): an empty bar, never a width it cannot hold.
  if (Number.isNaN(share) || share <= 0) return <span className="flex h-full w-full" data-testid="use-bar-over" />;
  // Up to the limit only: the own colour, no tick.
  if (share <= 1) {
    return (
      <span className="flex h-full w-full" data-testid="use-bar-over">
        <span className="block h-full" style={{ width: `${share * 100}%`, background: colour, borderRadius: barRadius(shape, 99) }} data-testid="use-bar-fill" />
      </span>
    );
  }
  // A limit of nought: no budget to reach, so no own-colour part and no tick — all of it is over.
  if (!Number.isFinite(share)) {
    return (
      <span className="flex h-full w-full" data-testid="use-bar-over">
        <span className="block h-full flex-1" style={{ background: overStripes(colour) }} data-testid="use-bar-past" />
      </span>
    );
  }
  const limit = (1 / share) * 100;
  return (
    <span className="flex h-full w-full" data-testid="use-bar-over">
      <span className="block h-full" style={{ width: `calc(${limit}% - ${pieceGap(shape, 2) / 2}px)`, background: colour }} data-testid="use-bar-fill" />
      <span className="block h-full shrink-0 bg-[var(--ph-surface)]" style={{ width: pieceGap(shape, 2) }} data-testid="use-bar-limit" />
      <span className="block h-full flex-1" style={{ background: overStripes(colour) }} data-testid="use-bar-past" />
    </span>
  );
}

/**
 * A thin bar of what is used: the tint, or the warn colour once it is full and past (or when `warn` says so).
 * With `colour` the bar is that colour whether fine or over — Budget's bars, which never say over with green, red or
 * orange (owner, 28 Nov 2026, S3c): past its limit it is `OverFill` (O1, 1 Dec 2026). With `segments` the one bar is
 * cut into consecutive parts from the left, each its own colour; `share` then only says how far the bar is read as full.
 */
export function UseBar({
  share,
  height = 4,
  label,
  warn = false,
  colour,
  segments,
}: {
  share: number;
  height?: number;
  label?: string;
  warn?: boolean;
  colour?: string;
  segments?: readonly { share: number; colour: string }[];
}) {
  const over = share > 1 || warn;
  // The device's chart shape: Thin draws the bar thinner with square ends.
  const shape = useChartShape();
  const thick = barThickness(shape, height);
  return (
    <span
      role={label ? 'progressbar' : undefined}
      aria-label={label}
      aria-valuenow={label && Number.isFinite(share) ? Math.round(share * 100) : undefined}
      aria-valuemin={label ? 0 : undefined}
      aria-valuemax={label ? 100 : undefined}
      aria-hidden={label ? undefined : true}
      className="block w-full overflow-hidden bg-[var(--ph-track)]"
      style={{ height: thick, borderRadius: barRadius(shape, 99) }}
      data-testid="use-bar"
      data-shape={shape}
    >
      {colour && !segments && share > 1 ? (
        <OverFill share={share} colour={colour} />
      ) : segments ? (
        <span className="flex h-full w-full">
          {segments.map((segment, index) => (
            <span key={index} className="block h-full" style={{ width: `${Math.min(1, Math.max(0, segment.share)) * 100}%`, background: segment.colour }} data-testid="use-bar-fill" />
          ))}
        </span>
      ) : (
        <span
          className="block h-full"
          style={{ width: `${Math.min(1, Math.max(0, share)) * 100}%`, background: colour ?? (over ? 'var(--mean-warn)' : 'var(--mean-good)'), borderRadius: barRadius(shape, 99) }}
          data-testid="use-bar-fill"
        />
      )}
    </span>
  );
}

/** A category's glyph and colour, as every list in the app draws it. */
export function useCategoryMarks(accounts: readonly AccountRow[]) {
  const chosen = useCategoryColours().data;
  return (id: string) => {
    const { Glyph, colour } = categoryMark(id, accounts, chosen);
    return { icon: <Glyph size={15} strokeWidth={2.2} aria-hidden />, colour };
  };
}

/** The ⓘ beside a label, which shows its explanation under the row. */
export function InfoButton({ label, open, onToggle }: { label: string; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-label={`About ${label}`}
      aria-expanded={open}
      onClick={onToggle}
      className="ph-focus ph-tap flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[var(--ph-ink-3)]"
    >
      <Info size={16} aria-hidden />
    </button>
  );
}

/**
 * "Label ⓘ … value ›": a figure row whose explanation waits behind its ⓘ. With `onOpen` the figure end opens it, so the
 * ⓘ stays a button of its own rather than a button inside a button.
 */
export function FigureRow({
  label,
  info,
  value,
  dim = false,
  onOpen,
  testId,
  position,
}: GroupChild & { label: string; info?: ReactNode; value: ReactNode; dim?: boolean; onOpen?: () => void; testId?: string }) {
  const [explained, setExplained] = useState(false);
  const tone = dim ? 'text-[var(--ph-ink-3)]' : 'text-[var(--ph-ink)]';
  const figure = (
    <span className={cx('tabular shrink-0 text-subheadline leading-[20px] whitespace-nowrap', tone)} data-testid={testId}>
      {value}
    </span>
  );
  return (
    <div className="relative">
      {position?.separator && (
        <span aria-hidden className="pointer-events-none absolute top-0 bg-[var(--ph-hair)]" style={{ height: 0.5, left: ROW_PAD_X, right: ROW_PAD_X }} />
      )}
      <div className="flex items-center gap-3" style={{ minHeight: rowHeight(false), padding: `${ROW_PAD_Y}px ${ROW_PAD_X}px` }}>
        <span className="flex min-w-0 flex-1 items-center gap-[6px]">
          <span className={cx('text-subheadline leading-[20px]', tone)}>{label}</span>
          {info && <InfoButton label={label} open={explained} onToggle={() => setExplained((was) => !was)} />}
        </span>
        {onOpen ? (
          <button type="button" onClick={onOpen} aria-label={label} className="ph-focus flex min-h-[32px] items-center gap-[8px]">
            {figure}
            <span aria-hidden className="shrink-0 text-body leading-none text-[var(--ph-chevron)]">
              {'›'}
            </span>
          </button>
        ) : (
          figure
        )}
      </div>
      {info && explained && <p className="px-[13px] pb-[8px] text-footnote leading-[16px] text-[var(--ph-ink-3)]">{info}</p>}
    </div>
  );
}

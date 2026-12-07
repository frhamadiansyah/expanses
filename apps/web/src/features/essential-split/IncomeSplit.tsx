import { formatMinor } from '@expanses/core';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../../ui';
import { barRadius, barThickness, pieceGap, swatchRadius, useChartShape } from '../../ui/chart-shape';
import { signedMoney, type SplitView } from './split-view';

/**
 * The guide behind the month: three pale zones as wide as the guide's shares, with the month's three parts drawn on top
 * as a thinner bar. No numbers and no marks: each colour is read against its own zone. It opens the guide.
 */
function ZoneBar({ view, faded, onGuide }: { view: SplitView; faded: (key: string) => boolean; onGuide: () => void }) {
  // The device's chart shape: Thin is a lower guide with a thinner bar on it, square-ended, hairline gaps.
  const shape = useChartShape();
  const zone = barThickness(shape, 18);
  const bar = barThickness(shape, 10);
  return (
    <button
      type="button"
      className="ph-focus relative mb-[8px] block w-full cursor-pointer"
      style={{ height: zone, borderRadius: barRadius(shape, zone) }}
      aria-label={`Guide ${view.guide}`}
      data-testid="split-guide"
      data-shape={shape}
      onClick={onGuide}
    >
      <span aria-hidden className="flex h-full w-full overflow-hidden" style={{ borderRadius: barRadius(shape, zone) }} data-testid="split-zones">
        {view.zones
          .filter((zone) => zone.width > 0)
          .map((zone, index) => (
            <i
              key={zone.key}
              className={cx('block h-full', index > 0 && 'border-[var(--ph-surface)]')}
              style={{ width: `${zone.width}%`, background: zone.colour, borderLeftWidth: index > 0 ? pieceGap(shape, 2) : undefined }}
            />
          ))}
      </span>
      {view.bar && (
        <span aria-hidden className="absolute flex" style={{ left: 4, right: 4, top: (zone - bar) / 2, height: bar, gap: pieceGap(shape, 2) }} data-testid="split-bar">
          {view.bar
            .filter((part) => part.width > 0)
            .map((part) => (
              <i
                key={part.key}
                className="block h-full transition-opacity"
                style={{ width: `${part.width}%`, background: part.colour, opacity: faded(part.key) ? 0.3 : 1, borderRadius: barRadius(shape, bar) }}
              />
            ))}
        </span>
      )}
    </button>
  );
}

/** One legend line: dot, name, share in its own column, amount, and a chevron's room so every amount ends in one place. */
function Line({ colour, label, percent, amount, amountCh, chevron, muted }: { colour: string; label: string; percent: string | null; amount: string; amountCh: number; chevron?: boolean; muted?: boolean }) {
  const shape = useChartShape();
  return (
    <>
      <span aria-hidden className="h-[10px] w-[10px] shrink-0" style={{ background: colour, borderRadius: swatchRadius(shape, 10) }} />
      <span className={cx('min-w-0 flex-1 truncate text-left', muted && 'text-[var(--ph-ink-3)]')}>{label}</span>
      <span className="tabular w-[44px] shrink-0 text-right text-subheadline text-[var(--ph-ink-3)]">{percent}</span>
      {/* As wide as the longest amount in the legend, so a short amount never pulls its share out of line. */}
      {/* Plain ink always: nothing here is said in a colour (owner, 1 Dec 2026, O1); "From earlier months" in grey (7 Dec 2026). */}
      <span className={cx('tabular shrink-0 text-right', muted ? 'text-[var(--ph-ink-3)]' : 'text-[var(--ph-ink)]')} style={{ minWidth: `${amountCh * 0.56}em` }}>
        {amount}
      </span>
      <span aria-hidden className="-ml-[4px] flex w-[14px] shrink-0 justify-end text-[var(--ph-chevron)]">
        {chevron && <ChevronRight size={14} strokeWidth={2.5} />}
      </span>
    </>
  );
}

/**
 * Cashflow's Income page 2: where the period's income went. Essential and Lifestyle filter the list below, as a ring
 * slice does — the picked row stays, the others fade, and the same row again lets go. When the workspace leaves events
 * out of Cashflow, what they cost in the period was taken off the income first: it is a row of its own under a line,
 * with no share and no part of the bar, leading to the event (or, for several, to the events list). What is not spent yet
 * is a grey fourth row and the bar's grey end (owner, 1 Dec 2026, D1).
 */
export function IncomeSplit({
  view,
  currency,
  active,
  onPick,
  onGuide,
}: {
  view: SplitView | null;
  currency: string;
  active?: 'essential' | 'lifestyle';
  onPick: (need: 'essential' | 'lifestyle' | undefined) => void;
  onGuide: () => void;
}) {
  if (!view) return <div className="aspect-[400/290] w-full" />;
  const faded = (key: string) => active !== undefined && key !== active;
  const rowClass = 'flex min-h-[34px] w-full items-center gap-[10px] py-[6px] text-subheadline leading-[20px] whitespace-nowrap';
  const apart = view.apart;
  // Every amount in the legend gets the longest one's width, so the shares stand in one straight column.
  const amountCh = Math.max(...[...view.rows.map((row) => row.amountMinor), ...(apart ? [apart.amountMinor] : [])].map((minor) => formatMinor(minor, currency).length));
  const apartLine: ReactNode = apart && <Line colour="var(--chart-trip)" label={apart.label} percent={null} amount={formatMinor(apart.amountMinor, currency)} amountCh={amountCh} chevron />;
  return (
    // The card around it answers Enter and Space by folding its list; a row's own keys stay the row's.
    <div className="flex aspect-[400/290] w-full flex-col justify-center px-1" data-testid="income-split" onKeyDown={(event) => event.stopPropagation()}>
      <p className="mb-[10px] text-center text-footnote leading-[17px] text-[var(--ph-ink-3)]" data-testid="income-split-headline">
        Where {formatMinor(view.incomeMinor, currency)} went
      </p>
      <ZoneBar view={view} faded={faded} onGuide={onGuide} />
      <div>
        {view.rows.map((row) => {
          const inner = <Line colour={row.colour} label={row.label} percent={row.percent} amount={signedMoney(row.amountMinor, (minor) => formatMinor(minor, currency))} amountCh={amountCh} muted={row.muted} />;
          const className = cx(rowClass, 'transition-opacity', faded(row.key) && 'opacity-40');
          return row.filters ? (
            <button
              key={row.key}
              type="button"
              className={cx(className, 'ph-focus cursor-pointer')}
              aria-pressed={active === row.key}
              data-testid={`split-row-${row.key}`}
              onClick={() => onPick(active === row.key ? undefined : (row.key as 'essential' | 'lifestyle'))}
            >
              {inner}
            </button>
          ) : (
            <div key={row.key} className={className} data-testid={`split-row-${row.key}`}>
              {inner}
            </div>
          );
        })}
      </div>
      {apart && (
        <div className="mt-[4px] border-t border-[var(--ph-hair)] pt-[4px]">
          {apart.kind === 'event' ? (
            <Link to="/events/$eventId" params={{ eventId: apart.eventId }} className={cx(rowClass, 'ph-focus')} data-testid="split-row-apart">
              {apartLine}
            </Link>
          ) : (
            <Link to="/events" className={cx(rowClass, 'ph-focus')} data-testid="split-row-apart">
              {apartLine}
            </Link>
          )}
        </div>
      )}
      {view.overspentMinor > 0 && (
        <p className="mt-[2px] text-footnote leading-[16px] text-[var(--ph-ink)]" data-testid="split-overspent">
          Spent {formatMinor(view.overspentMinor, currency)} more than earned
        </p>
      )}
    </div>
  );
}

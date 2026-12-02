import { formatMinor } from '@expanses/core';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx, Money } from '../../ui';
import { leftFigure } from '../budget/budget-tree';
import { barLook, useChartShape } from '../../ui/chart-shape';

const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/**
 * A category read as a share of the whole: one line, the share before the name, both figures in columns of their own.
 */
export function ShareLine({
  colour,
  name,
  amountMinor,
  wholeMinor,
  currency,
  chevron = true,
  figure,
}: {
  colour: string;
  name: string;
  amountMinor: number;
  wholeMinor: number;
  currency: string;
  chevron?: boolean;
  /** What stands at the end of the line instead of the plain figure — an event reads it against what was planned. */
  figure?: ReactNode;
}) {
  return (
    <span className="flex w-full items-center gap-2.5">
      <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colour }} aria-hidden />
      {/* Money back with a category of its own (Cashback & rewards) is no share of the spending: its column stays empty. */}
      <span className="tabular w-9 shrink-0 text-center text-footnote font-semibold">{amountMinor < 0 ? '' : `${share(amountMinor, wholeMinor)}%`}</span>
      <span className="min-w-0 flex-1 truncate text-subheadline font-medium">{name}</span>
      {figure ?? <Money minor={amountMinor} currency={currency} className="shrink-0 text-subheadline font-semibold" />}
      {chevron && <ChevronRight size={16} aria-hidden className="shrink-0 text-slate-300" />}
    </span>
  );
}

/**
 * A category read against what was set aside for it: what is left (or how far over) first, then what was spent and
 * the share of the figure set aside, against the two ends of the bar.
 */
export function CapLine({
  colour,
  name,
  amountMinor,
  capMinor,
  currency,
  chevron = true,
  noCap = 'no budget',
}: {
  colour: string;
  name: string;
  amountMinor: number;
  capMinor: number | null | undefined;
  currency: string;
  chevron?: boolean;
  /** What a line with nothing set aside says in the cap's place. */
  noCap?: string;
}) {
  const capBar = barLook(useChartShape(), 4);
  // No cap, no bar: a bar against nothing would only ask what it was measuring.
  const capped = capMinor != null && capMinor > 0;
  const over = capped && amountMinor > capMinor;
  return (
    <>
      {/*
        One style a line (owner, 27 Nov 2026): the figure and its "left" read as the name does, and the share as "Spent"
        does. The bar is the category's colour, over or not (owner, 28 Nov 2026, S3c): over is the "−" figure.
        No colour square: the gauge has no slices for it to name.
      */}
      <span className="flex w-full items-center gap-3">
        <span className="min-w-0 flex-1 truncate text-subheadline font-medium">{name}</span>
        {capped ? (
          // Over reads as the Budget page reads it (owner, 28 Nov 2026, 6.1b): a "−" figure, no word; the share says it is past.
          <span className="tabular shrink-0 text-subheadline font-medium">
            {over ? leftFigure(capMinor - amountMinor, (minor) => formatMinor(minor, currency)) : `${formatMinor(capMinor - amountMinor, currency)} left`}
          </span>
        ) : (
          <span className="shrink-0 text-footnote text-slate-500">{noCap}</span>
        )}
        {chevron && <ChevronRight size={16} aria-hidden className="shrink-0 text-slate-300" />}
      </span>
      <span className={cx('tabular mt-1 flex items-baseline gap-2 text-footnote text-slate-500', chevron ? 'mr-7' : 'mr-0')}>
        <span>Spent {formatMinor(amountMinor, currency)}</span>
        {capped && (
          <span className="ml-auto">
            {share(amountMinor, capMinor)}% of {formatMinor(capMinor, currency)}
          </span>
        )}
      </span>
      {capped && (
        <span className={cx('mt-2 block overflow-hidden bg-slate-100', chevron ? 'mr-7' : 'mr-0')} style={capBar.track}>
          <span className="block h-full" style={{ width: `${Math.min(1, amountMinor / capMinor) * 100}%`, background: colour, ...capBar.fill }} data-testid="cap-bar" />
        </span>
      )}
    </>
  );
}

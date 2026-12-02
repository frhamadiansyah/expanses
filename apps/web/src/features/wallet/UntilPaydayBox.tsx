import { formatMinor, type PaydayDay, stripColumns } from '@expanses/core';
import { Link } from '@tanstack/react-router';
import { cx } from '../../ui';
import { heroFigure } from '../../ui/native';
import { daysLeftLine, stripEnds } from './until-payday-model';
import type { UntilPaydayView } from './until-payday-queries';
import { cornerFor, pieceGap, useChartShape } from '../../ui/chart-shape';

/** A day's block, by how it went: within its share, over it, or still to come. */
const DAY_FILL: Record<PaydayDay['state'], string> = { under: 'var(--ph-day-under)', over: 'var(--ph-day-over)', ahead: 'var(--ph-day-ahead)' };

/** What the strip says to a screen reader, since its colours say it to the eye. */
export function stripSummary(days: readonly PaydayDay[]): string {
  const over = days.filter((day) => day.state === 'over').length;
  const under = days.filter((day) => day.state === 'under').length;
  const ahead = days.filter((day) => day.state === 'ahead').length;
  return [`${under} ${under === 1 ? 'day' : 'days'} within the day's amount`, `${over} over it`, `${ahead} still to come`].join(', ');
}

/**
 * The day strip (owner, 26 Nov 2026): one block a day from payday to the day before the next, in three rows — the last
 * may end short — green for a day spent within its share, soft red for one over it, grey for the days to come, and today
 * marked by a small dot (no outline, owner 26 Nov 2026). The period's first and last days under it; no legend. In a box
 * taller than it needs (Wallet's two pages share one height), the blocks grow to fill it rather than leave a gap.
 */
export function DayStrip({ days }: { days: readonly PaydayDay[] }) {
  // The device's chart shape: Thin blocks are square with hairline gaps.
  const shape = useChartShape();
  const [first, last] = stripEnds(days[0]!.on, days[days.length - 1]!.on);
  return (
    <div className="mt-[10px] flex flex-1 flex-col">
      <div
        role="img"
        aria-label={stripSummary(days)}
        className="grid flex-1"
        data-shape={shape}
        style={{ gap: pieceGap(shape, 4), gridTemplateColumns: `repeat(${stripColumns(days.length)}, minmax(0, 1fr))`, gridAutoRows: 'minmax(18px, 1fr)' }}
        data-testid="payday-strip"
      >
        {days.map((day) => (
          <i
            key={day.on}
            aria-hidden
            data-state={day.state}
            data-today={day.today || undefined}
            className="relative block min-h-[18px]"
            style={{ background: DAY_FILL[day.state], borderRadius: cornerFor(shape, 4) }}
          >
            {day.today && <span className="absolute top-1/2 left-1/2 h-[6px] w-[6px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--ph-ink-2)]" />}
          </i>
        ))}
      </div>
      <div className="mt-[5px] flex justify-between text-smallest leading-[14px] text-[var(--ph-ink-3)]">
        <span>{first}</span>
        <span>{last}</span>
      </div>
    </div>
  );
}

/** The hero: days left as the title, what is left, the day's amount from today, and the strip. */
export function PaydayHero({ view }: { view: UntilPaydayView }) {
  return (
    <div className="flex h-full flex-col" data-testid="payday-hero">
      <p className="text-caption leading-[16px] font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase" data-testid="payday-days-left">
        {daysLeftLine(view.daysLeft)}
      </p>
      <p className={cx('tabular truncate text-[26px] leading-[32px] font-bold tracking-[-0.02em]', view.leftMinor < 0 && 'text-[var(--ph-alarm-tone)]')} data-testid="payday-left">
        {heroFigure(view.leftMinor, view.currency).text}
      </p>
      <p className="text-subheadline leading-[19px] text-[var(--ph-ink-2)]" data-testid="payday-daily">
        <b className="font-semibold text-[var(--ph-ink)]">{formatMinor(view.dailyMinor, view.currency)} a day</b> from today
      </p>
      <DayStrip days={view.days} />
    </div>
  );
}

/** Before Until payday is set up: what it is, and the way to set it up. No figures, since there are none yet. */
export function PaydayPrompt({ onSetUp }: { onSetUp?: () => void }) {
  return (
    <div data-testid="payday-prompt">
      <p className="text-caption leading-[16px] font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">Until payday</p>
      <p className="mt-[6px] text-subheadline leading-[20px] text-[var(--ph-ink)]">A pot of money for flexible spending from one payday to the next, and what is left of it each day.</p>
      <p className="mt-[4px] text-footnote leading-[17px] text-[var(--ph-ink-3)]">Needs the payday and the pot.</p>
      <Link to="/wallet/payday/settings" search={{ from: 'wallet' }} onClick={onSetUp} className="ph-focus ph-tap mt-[10px] inline-block text-subheadline leading-[20px] font-semibold text-[var(--ph-tint)]" data-testid="payday-set-up">
        Set up
      </Link>
    </div>
  );
}

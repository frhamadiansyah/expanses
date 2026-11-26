import { formatMinor, type PaydayDay, stripColumns } from '@expanses/core';
import { Link } from '@tanstack/react-router';
import { cx } from '../../ui';
import { heroFigure } from '../../ui/native';
import { daysLeftLine, stripEnds } from './until-payday-model';
import type { UntilPaydayView } from './until-payday-queries';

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
 * ringed in ink. The period's first and last days under it; no legend.
 */
export function DayStrip({ days }: { days: readonly PaydayDay[] }) {
  const [first, last] = stripEnds(days[0]!.on, days[days.length - 1]!.on);
  return (
    <div className="mt-[10px]">
      <div role="img" aria-label={stripSummary(days)} className="grid gap-[4px]" style={{ gridTemplateColumns: `repeat(${stripColumns(days.length)}, minmax(0, 1fr))` }} data-testid="payday-strip">
        {days.map((day) => (
          <i
            key={day.on}
            aria-hidden
            data-state={day.state}
            data-today={day.today || undefined}
            className="block h-[18px] rounded-[4px]"
            style={{ background: DAY_FILL[day.state], boxShadow: day.today ? '0 0 0 2px var(--ph-ink)' : undefined }}
          />
        ))}
      </div>
      <div className="mt-[5px] flex justify-between text-[11px] leading-[14px] text-[var(--ph-ink-3)]">
        <span>{first}</span>
        <span>{last}</span>
      </div>
    </div>
  );
}

/** The hero: days left as the title, what is left, the day's amount from today, and the strip. */
export function PaydayHero({ view }: { view: UntilPaydayView }) {
  return (
    <div data-testid="payday-hero">
      <p className="text-[12px] leading-[16px] font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase" data-testid="payday-days-left">
        {daysLeftLine(view.daysLeft)}
      </p>
      <p className={cx('tabular truncate text-[26px] leading-[32px] font-bold tracking-[-0.02em]', view.leftMinor < 0 && 'text-[var(--ph-alarm)]')} data-testid="payday-left">
        {heroFigure(view.leftMinor, view.currency).text}
      </p>
      <p className="text-[14px] leading-[19px] text-[var(--ph-ink-2)]" data-testid="payday-daily">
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
      <p className="text-[12px] leading-[16px] font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">Until payday</p>
      <p className="mt-[6px] text-[15px] leading-[20px] text-[var(--ph-ink)]">A pot of money for flexible spending from one payday to the next, and what is left of it each day.</p>
      <p className="mt-[4px] text-[13px] leading-[17px] text-[var(--ph-ink-3)]">Needs the payday and the pot.</p>
      <Link to="/wallet/payday/settings" search={{ from: 'wallet' }} onClick={onSetUp} className="ph-focus ph-tap mt-[10px] inline-block text-[15px] leading-[20px] font-semibold text-[var(--ph-tint)]" data-testid="payday-set-up">
        Set up
      </Link>
    </div>
  );
}

import { addMonths, isoDate, monthOf, parsePeriod, periodMonthOf, type QuickRange, quickRange, weekOf, weeksOfMonth } from '@expanses/core';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import { Sheet } from '../../app/Sheet';
import { Button, cx } from '../../ui';
import { useMonthStart } from '../workspaces/queries';

/** The picker's tabs. Range holds both two chosen dates and all time, which were once tabs of their own. */
type Tab = 'week' | 'month' | 'quarter' | 'year' | 'range';

const TABS: { tab: Tab; label: string }[] = [
  { tab: 'week', label: 'Week' },
  { tab: 'month', label: 'Month' },
  { tab: 'quarter', label: 'Quarter' },
  { tab: 'year', label: 'Year' },
  { tab: 'range', label: 'Range' },
];

const QUICK: { choice: QuickRange; label: string }[] = [
  { choice: 'last-7-days', label: 'Last 7 days' },
  { choice: 'last-30-days', label: 'Last 30 days' },
  { choice: 'last-3-months', label: 'Last 3 months' },
  { choice: 'last-12-months', label: 'Last 12 months' },
  { choice: 'this-year', label: 'This year' },
  { choice: 'all', label: 'All time' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Years a Quarter page shows, one row each, and a Year page shows, in the months' 3 × 4 grid. */
const QUARTER_YEARS = 4;
const YEARS_PAGE = 12;

/**
 * Every tab's content stands in one block of one height, so the sheet never grows or shrinks on a tab: the Month
 * tab's — its stepper (36px and 12px under it) over the 3 × 4 grid of 44px months with 8px gaps (4 × 44 + 3 × 8 = 200).
 * Five weeks of 36px with 5px gaps make the same 200, so a fifth week ends where Oct / Nov / Dec do.
 */
const BLOCK = 'flex h-[248px] flex-col';

const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
/** "1 Nov 2026"; the empty string for anything that is not a date (a cleared field). */
const dayText = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${dayMonth(iso)} ${iso.slice(0, 4)}` : '');
/** "2 – 8 Nov", or "30 Nov – 6 Dec" when the week runs into the next month. */
const weekText = (from: string, to: string) => (from.slice(5, 7) === to.slice(5, 7) ? `${Number(from.slice(8))} – ${dayMonth(to)}` : `${dayMonth(from)} – ${dayMonth(to)}`);

/** The last year of the page that holds `year`, pages of `size` years ending on `newest`. */
const pageEnd = (year: number, newest: number, size: number) => (year >= newest ? newest : newest - Math.floor((newest - year) / size) * size);

/** A choice in one of the grids: dimmed when it lies wholly in the future, filled when it is the one showing. */
function Choice({ on, future, onClick, children, label }: { on: boolean; future: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      type="button"
      disabled={future}
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={cx('h-11 rounded-lg text-subheadline font-medium', on ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-800', future && 'opacity-35')}
    >
      {children}
    </button>
  );
}

function Stepper({
  label,
  onPrevious,
  onNext,
  nextDisabled,
  previousDisabled = false,
}: {
  label: string;
  onPrevious: () => void;
  onNext: () => void;
  nextDisabled: boolean;
  previousDisabled?: boolean;
}) {
  return (
    <div className="mb-3 flex h-9 shrink-0 items-center justify-between">
      <button
        type="button"
        aria-label="Earlier"
        disabled={previousDisabled}
        onClick={onPrevious}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 disabled:opacity-35"
      >
        <ChevronLeft size={18} aria-hidden />
      </button>
      <b className="text-subheadline" data-testid="period-stepper">
        {label}
      </b>
      <button
        type="button"
        aria-label="Later"
        disabled={nextDisabled}
        onClick={onNext}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 disabled:opacity-35"
      >
        <ChevronRight size={18} aria-hidden />
      </button>
    </div>
  );
}

/**
 * One end of a range: the label at the left and the day at the right in a pill of one fixed width, so From and To
 * line up whatever their days. The pill holds a real date field laid over it and made clear, so a tap brings the
 * phone's own date picker; the field is held to the pill's width, since iOS gives a date field a width of its own
 * that would otherwise push it past the sheet's edge.
 */
function DateEnd({ label, value, min, max, onChange }: { label: string; value: string; min?: string; max?: string; onChange: (iso: string) => void }) {
  const id = useId();
  return (
    <div className="flex h-11 items-center justify-between px-3.5 [&+&]:border-t [&+&]:border-slate-200">
      <label htmlFor={id} className="text-subheadline text-slate-900">
        {label}
      </label>
      <span className="relative flex h-8 w-[124px] shrink-0 items-center justify-center rounded-lg bg-slate-200/70 text-subheadline text-slate-900 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--ph-focus)]">
        <span aria-hidden data-testid={`range-${label.toLowerCase()}`}>
          {dayText(value)}
        </span>
        <input
          id={id}
          type="date"
          value={value}
          min={min}
          max={max}
          onChange={(event) => onChange(event.target.value)}
          onClick={(event) => {
            try {
              event.currentTarget.showPicker?.();
            } catch {
              // A browser that will not show its picker on a click still takes the keyboard.
            }
          }}
          className="absolute inset-0 h-full w-full min-w-0 cursor-pointer appearance-none rounded-lg text-body opacity-0 outline-none"
        />
      </span>
    </div>
  );
}

/**
 * Choosing the stretch of time Cashflow shows: a week, a month, a quarter, a year, or a range — two dates, a ready-made
 * stretch, or all of it.
 *
 * It opens on the kind already showing, so the common move — another month — is one tap, and any month back
 * is a year's arrow and a tap rather than a run of presses on the chart's arrows. Every tab stands at the Month tab's
 * height, so moving between them never moves the sheet.
 */
export function PeriodPicker({ value, years, onPick, onClose }: { value: string; years: readonly number[]; onPick: (value: string) => void; onClose: () => void }) {
  const today = isoDate();
  const monthStart = useMonthStart();
  // The workspace's month that holds today ("Month starts on"): from the 25th, 26 Dec is already January's.
  const thisMonth = periodMonthOf(today, monthStart);
  const thisYear = Number(today.slice(0, 4));
  // The month this week's Monday is in: a week is listed under the month it starts in, so it is the last month worth showing.
  const lastWeekMonth = monthOf(parsePeriod(weekOf(today))!.from!);
  const current = parsePeriod(value, monthStart);
  const [tab, setTab] = useState<Tab>(current == null ? 'month' : current.kind === 'all' || current.kind === 'custom' ? 'range' : current.kind);
  // The year a month grid is showing. A month is in its own name's year, though from the 25th January's first days are December's.
  const shownYear = Number((current?.kind === 'month' ? value : (current?.from ?? today)).slice(0, 4));
  const [year, setYear] = useState(shownYear);
  // The last year of the quarters' four and of the years' twelve; the newest page ends on this year.
  const [quarterEnd, setQuarterEnd] = useState(pageEnd(shownYear, thisYear, QUARTER_YEARS));
  const [yearEnd, setYearEnd] = useState(pageEnd(shownYear, thisYear, YEARS_PAGE));
  const startMonth = current?.kind === 'month' ? value : monthOf(current?.from ?? today);
  const [weekMonth, setWeekMonth] = useState(startMonth > lastWeekMonth ? lastWeekMonth : startMonth);
  const [from, setFrom] = useState(current?.kind === 'custom' ? current.from! : `${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(current?.kind === 'custom' ? current.to! : today);

  const pick = (next: string) => {
    onPick(next);
    onClose();
  };
  // The oldest year with a transaction: the Year pages go back no further than the page that holds it.
  const oldest = years[0] ?? thisYear;

  return (
    <Sheet title="Choose a period" onClose={onClose}>
      <div data-testid="period-picker">
        <div role="tablist" className="mb-3 flex gap-0.5 rounded-lg bg-slate-100 p-0.5">
          {TABS.map((item) => (
            <button
              key={item.tab}
              type="button"
              role="tab"
              aria-selected={tab === item.tab}
              onClick={() => setTab(item.tab)}
              className={cx('min-h-9 flex-1 rounded-md text-footnote font-medium', tab === item.tab ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500')}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className={BLOCK} data-testid="period-block">
          {tab === 'month' && (
            <>
              <Stepper label={String(year)} onPrevious={() => setYear(year - 1)} onNext={() => setYear(year + 1)} nextDisabled={year >= Number(thisMonth.slice(0, 4))} />
              <div className="grid grid-cols-3 gap-2">
                {MONTHS.map((name, index) => {
                  const month = `${year}-${String(index + 1).padStart(2, '0')}`;
                  return (
                    <Choice key={month} on={month === value} future={month > thisMonth} onClick={() => pick(month)}>
                      {name}
                    </Choice>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'week' && (
            <>
              <Stepper
                label={`${MONTHS_LONG[Number(weekMonth.slice(5)) - 1]} ${weekMonth.slice(0, 4)}`}
                onPrevious={() => setWeekMonth(addMonths(weekMonth, -1))}
                onNext={() => setWeekMonth(addMonths(weekMonth, 1))}
                nextDisabled={weekMonth >= lastWeekMonth}
              />
              <div className="grid gap-[5px]">
                {weeksOfMonth(weekMonth).map((week) => {
                  const on = week.value === value;
                  const future = week.from! > today;
                  return (
                    <button
                      key={week.value}
                      type="button"
                      disabled={future}
                      aria-pressed={on}
                      onClick={() => pick(week.value)}
                      data-testid="period-week"
                      className={cx('flex h-9 items-center justify-between rounded-lg px-3 text-subheadline', on ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-800', future && 'opacity-35')}
                    >
                      <span>{weekText(week.from!, week.to!)}</span>
                      <span className={cx('text-footnote', on ? 'text-white/70' : 'text-slate-500')}>Week {Number(week.value.slice(6))}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'quarter' && (
            <>
              <Stepper
                label={`${quarterEnd - QUARTER_YEARS + 1} – ${quarterEnd}`}
                onPrevious={() => setQuarterEnd(quarterEnd - QUARTER_YEARS)}
                onNext={() => setQuarterEnd(quarterEnd + QUARTER_YEARS)}
                nextDisabled={quarterEnd >= thisYear}
              />
              <div className="grid grid-cols-[44px_repeat(4,1fr)] items-center gap-2">
                {Array.from({ length: QUARTER_YEARS }, (_, index) => quarterEnd - QUARTER_YEARS + 1 + index).map((y) => [
                  <span key={y} className="text-footnote font-semibold text-slate-500">
                    {y}
                  </span>,
                  ...[1, 2, 3, 4].map((q) => {
                    const quarter = `${y}-Q${q}`;
                    return (
                      <Choice key={quarter} label={`Q${q} ${y}`} on={quarter === value} future={parsePeriod(quarter)!.from! > today} onClick={() => pick(quarter)}>
                        Q{q}
                      </Choice>
                    );
                  }),
                ])}
              </div>
            </>
          )}

          {tab === 'year' && (
            <>
              <Stepper
                label={`${yearEnd - YEARS_PAGE + 1} – ${yearEnd}`}
                onPrevious={() => setYearEnd(yearEnd - YEARS_PAGE)}
                onNext={() => setYearEnd(yearEnd + YEARS_PAGE)}
                previousDisabled={yearEnd - YEARS_PAGE + 1 <= oldest}
                nextDisabled={yearEnd >= thisYear}
              />
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: YEARS_PAGE }, (_, index) => yearEnd - YEARS_PAGE + 1 + index).map((y) => (
                  <Choice key={y} on={String(y) === value} future={y > thisYear} onClick={() => pick(String(y))}>
                    {y}
                  </Choice>
                ))}
              </div>
            </>
          )}

          {tab === 'range' && (
            <>
              <div className="overflow-hidden rounded-xl bg-slate-50">
                <DateEnd label="From" value={from} max={to} onChange={setFrom} />
                <DateEnd label="To" value={to} min={from} onChange={setTo} />
              </div>
              {/* A ready-made stretch is shown at once, as All time always was: one tap, no button. */}
              <div className="mt-2.5 grid grid-cols-3 gap-2">
                {QUICK.map(({ choice, label }) => {
                  const range = quickRange(choice, today);
                  return (
                    <button
                      key={choice}
                      type="button"
                      aria-pressed={range === value}
                      onClick={() => pick(range)}
                      className={cx('h-9 rounded-lg px-1 text-footnote', range === value ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-800')}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <Button className="mt-auto min-h-11 w-full rounded-xl text-subheadline font-semibold" disabled={!parsePeriod(`${from}..${to}`)} onClick={() => pick(`${from}..${to}`)}>
                Show this period
              </Button>
            </>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/** The years the picker offers: from the oldest transaction to this one, and at least this one. */
export function yearsSince(oldest: string | null): number[] {
  const thisYear = Number(isoDate().slice(0, 4));
  const first = oldest ? Math.min(Number(oldest.slice(0, 4)), thisYear) : thisYear;
  return Array.from({ length: thisYear - first + 1 }, (_, index) => first + index);
}


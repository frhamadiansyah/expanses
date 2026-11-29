import { dayMonth, feeDateFromDayMonth, monthName } from '@expanses/core';
import { useId, useState } from 'react';
import { type GroupChild } from '../../ui/native';
import { ROW_PAD_X, ROW_PAD_Y, rowHeight } from '../../ui/native/metrics';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
const monthShort = (m: number) => monthName(`2000-${String(m).padStart(2, '0')}`, 'short');

/**
 * "Charged on": a day and a month, no year ("15 Oct"). The value stays a full date, the latest such day on or before
 * `today`, so everything that reads the fee date rolls it forward as it always did. Empty until both are picked.
 */
export function FeeDayMonthRow({ value, today, onChange, position }: GroupChild & { value: string; today: string; onChange: (iso: string) => void }) {
  const id = useId();
  const fromValue = value ? { month: Number(value.slice(5, 7)), day: Number(value.slice(8, 10)) } : { month: 0, day: 0 };
  // Half a pick (one of the two) is kept here until the other arrives.
  const [partial, setPartial] = useState<{ month: number; day: number } | null>(null);
  const shown = value ? fromValue : (partial ?? fromValue);
  const pick = (next: { month: number; day: number }) => {
    if (next.month === 0 || next.day === 0) {
      setPartial(next);
      onChange('');
      return;
    }
    const iso = feeDateFromDayMonth(next.month, next.day, today);
    // A day the month does not have (31 Apr) is not taken.
    if (iso === undefined) return setPartial(next);
    setPartial(null);
    onChange(iso);
  };
  /*
   * Two visible pills, the day's and the month's, each its own native picker (owner, 26 Nov 2026). One hidden picker per
   * half of a single "Not set" line left a month picked with nothing to show for it, and no sign that the day was the
   * other half. A pill still waiting for its pick reads "Day" or "Month" in grey.
   */
  const pill = 'relative flex h-[32px] items-center justify-center gap-[4px] rounded-[8px] bg-[var(--ph-fill)] px-[10px] text-subheadline leading-[20px] md:text-subheadline';
  const overlay = 'absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0';
  const shade = (picked: boolean) => (picked ? 'text-[var(--ph-ink)]' : 'text-[var(--ph-ink-3)]');
  return (
    <div className="relative">
      {position?.separator && <div aria-hidden className="absolute top-0 right-0 h-px bg-[var(--ph-track)]" style={{ left: ROW_PAD_X }} />}
      <div className="flex items-center gap-3" style={{ minHeight: rowHeight(false), padding: `${ROW_PAD_Y}px ${ROW_PAD_X}px` }}>
        <span className="shrink-0 text-body leading-[22px] text-[var(--ph-ink)] md:text-subheadline md:leading-[20px]">Charged on</span>
        <span className="flex min-w-0 flex-1 items-center justify-end gap-[6px]" data-testid="fee-day-month" title={value ? dayMonth(value) : undefined}>
          <span className={pill}>
            <span aria-hidden className={`tabular ${shade(shown.day > 0)}`}>{shown.day > 0 ? shown.day : 'Day'}</span>
            <select id={id} aria-label="Charged on day" value={shown.day} onChange={(e) => pick({ ...shown, day: Number(e.target.value) })} className={overlay}>
              <option value={0}>Day</option>
              {DAYS.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </span>
          <span className={pill}>
            <span aria-hidden className={shade(shown.month > 0)}>{shown.month > 0 ? monthShort(shown.month) : 'Month'}</span>
            <select aria-label="Charged on month" value={shown.month} onChange={(e) => pick({ ...shown, month: Number(e.target.value) })} className={overlay}>
              <option value={0}>Month</option>
              {MONTHS.map((m) => (
                <option key={m} value={m}>{monthShort(m)}</option>
              ))}
            </select>
          </span>
        </span>
      </div>
    </div>
  );
}

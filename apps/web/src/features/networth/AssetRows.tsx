import { CURRENCIES, groupTypedAmount } from '@expanses/core';
import { type UIEvent, useEffect, useId, useRef, useState } from 'react';
import { Sheet } from '../../app/Sheet';
import { cx } from '../../ui';
import { type GroupChild, PickerRow, ROW_PAD_X, TAP } from '../../ui/native';
import { CurrencySheet } from '../transactions/CurrencySheet';
import { type AcquiredParts, daysIn, MONTHS } from './acquired';

const LABEL = 'shrink-0 text-body leading-[22px] md:text-subheadline md:leading-[20px] text-[var(--ph-ink)]';
/** 16 px below md, so iOS does not zoom the page when one of these takes focus — as every form row keeps. */
const FIELD = 'ph-focus rounded bg-transparent text-body leading-[22px] md:leading-[20px] text-[var(--ph-ink)] md:text-subheadline placeholder:text-[var(--ph-ink-3)]';

/** One line of a wheel, and how many show: the chosen one in the middle, two either side. */
const ITEM = 36;
const SHOWN = 5;

function Separator({ position }: GroupChild) {
  if (!position?.separator) return null;
  return <span aria-hidden className="pointer-events-none absolute top-0 bg-[var(--ph-hair)]" style={{ height: 0.5, left: ROW_PAD_X, right: ROW_PAD_X }} />;
}

/** "2021", "Mar 2021" or "14 Mar 2021": only what was picked, as the row reads it back. */
export function partsLabel(parts: AcquiredParts): string | null {
  if (parts.year.trim() === '') return null;
  const month = parts.month === '' ? null : MONTHS[Number(parts.month) - 1];
  return [parts.day || null, month, parts.year].filter(Boolean).join(' ');
}

/**
 * A wheel, as iOS draws a date picker's column: the lines scroll and snap, and the one resting in the middle band is
 * the answer. A line can also be tapped. It is a listbox, so a screen reader — and a test — can pick by name.
 */
export function Wheel({ label, items, value, onChange, disabled = false }: { label: string; items: { value: string; label: string }[]; value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const settle = useRef<number | undefined>(undefined);
  const index = Math.max(0, items.findIndex((item) => item.value === value));

  // A wheel closed mid-flick answers nothing afterwards.
  useEffect(() => () => window.clearTimeout(settle.current), []);

  // Brought to the chosen line whenever the answer changes from outside the scroll (opening, a tap, a column that let go).
  useEffect(() => {
    const el = list.current;
    if (el && Math.round(el.scrollTop / ITEM) !== index) el.scrollTo({ top: index * ITEM });
  }, [index]);

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    if (disabled) return;
    const el = e.currentTarget;
    window.clearTimeout(settle.current);
    // Read once the wheel has come to rest, so a flick through ten years answers once, with where it stopped — and the
    // wheel is laid onto that line exactly. Snapped here rather than by CSS scroll-snap, which rested a few pixels off
    // the band and showed one line while answering the one above.
    settle.current = window.setTimeout(() => {
      const at = Math.min(items.length - 1, Math.max(0, Math.round(el.scrollTop / ITEM)));
      if (el.scrollTop !== at * ITEM) el.scrollTo({ top: at * ITEM, behavior: 'smooth' });
      const item = items[at];
      if (item && item.value !== value) onChange(item.value);
    }, 120);
  };

  return (
    <div className={cx('relative flex-1', disabled && 'pointer-events-none opacity-40')}>
      {/* The middle band: the answer sits here. */}
      <span aria-hidden className="pointer-events-none absolute inset-x-[4px] rounded-[8px] bg-[var(--ph-fill)]" style={{ top: ITEM * 2, height: ITEM }} />
      <div
        ref={list}
        role="listbox"
        aria-label={label}
        aria-disabled={disabled || undefined}
        onScroll={onScroll}
        className="relative overflow-y-scroll [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ height: ITEM * SHOWN, paddingBlock: ITEM * 2 }}
      >
        {items.map((item) => (
          <div
            key={item.value}
            role="option"
            aria-selected={item.value === value}
            onClick={() => onChange(item.value)}
            className={cx(
              'flex cursor-pointer items-center justify-center text-[20px] tabular',
              item.value === value ? 'text-[var(--ph-ink)]' : 'text-[var(--ph-ink-3)]',
            )}
            style={{ height: ITEM }}
          >
            {item.label}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * When something was acquired, on one row that reads back only what was picked — "2021", "Mar 2021", "14 Mar 2021" —
 * and opens three wheels: the year, then the month and the day, both "—" unless known. The day waits for a month, and
 * a month or year that no longer holds the chosen day lets go of it. ✓ keeps the wheels; ✕ leaves the row as it was.
 */
export function AcquiredRow({ label = 'Acquired', value, onChange, position }: GroupChild & { label?: string; value: AcquiredParts; onChange: (next: AcquiredParts) => void }) {
  const [draft, setDraft] = useState<AcquiredParts | null>(null);
  const thisYear = new Date().getFullYear();
  const open = () => setDraft({ ...value, year: value.year.trim() === '' ? String(thisYear) : value.year });
  const change = (patch: Partial<AcquiredParts>) =>
    setDraft((current) => {
      // A wheel still settling after ✓ or ✕ must not open the sheet again.
      if (!current) return current;
      const next = { ...current, ...patch };
      if (next.month === '' || Number(next.day) > daysIn(next.year, next.month)) next.day = '';
      return next;
    });

  const years = Array.from({ length: thisYear - 1900 + 1 }, (_, i) => String(1900 + i)).map((year) => ({ value: year, label: year }));
  const months = [{ value: '', label: '—' }, ...MONTHS.map((name, i) => ({ value: String(i + 1), label: name }))];
  const days = draft ? [{ value: '', label: '—' }, ...Array.from({ length: daysIn(draft.year, draft.month) }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))] : [];

  return (
    <>
      <PickerRow label={label} value={partsLabel(value)} placeholder="Year" onOpen={open} position={position} />
      {draft && (
        <Sheet
          title={label}
          onClose={() => setDraft(null)}
          confirm={{
            label: 'Done',
            run: () => {
              onChange(draft);
              setDraft(null);
            },
          }}
        >
          <div className="flex gap-[4px] px-[8px] pb-[16px]">
            <Wheel label="Year" items={years} value={draft.year} onChange={(year) => change({ year })} />
            <Wheel label="Month" items={months} value={draft.month} onChange={(month) => change({ month })} />
            <Wheel label="Day" items={days} value={draft.day} onChange={(day) => change({ day })} disabled={draft.month === ''} />
          </div>
          <p className="px-[16px] pb-[12px] text-center text-footnote leading-[16px] text-[var(--ph-ink-3)]">
            Leave month and day at — when only the year is known.
          </p>
        </Sheet>
      )}
    </>
  );
}

/** "15 Jul 2026" for an ISO day, as the wheels' row reads it back. */
export function dayWheelLabel(iso: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
}

/**
 * A whole day on one row — "15 Jul 2026" — that opens the same three wheels as Acquired (owner, 8 Dec 2026: wheels, not
 * a calendar, for a bond's First coupon and Maturity date). Every wheel is a real answer: the day is exact. The years
 * run well past today, since a bond matures years ahead. `optional` puts "—" at the top of the year wheel, which leaves
 * the row empty. ✓ answers once, with the whole day; ✕ leaves the row as it was.
 */
export function DayWheelRow({
  label,
  value,
  onChange,
  optional = false,
  placeholder,
  info,
  position,
}: GroupChild & { label: string; value: string; onChange: (iso: string) => void; optional?: boolean; placeholder?: string; info?: string }) {
  const [draft, setDraft] = useState<AcquiredParts | null>(null);
  const today = new Date();
  const thisYear = today.getFullYear();
  const open = () => {
    const iso = dayWheelLabel(value) ? value : '';
    setDraft(
      iso
        ? { year: iso.slice(0, 4), month: String(Number(iso.slice(5, 7))), day: String(Number(iso.slice(8, 10))) }
        : { year: String(thisYear), month: String(today.getMonth() + 1), day: String(today.getDate()) },
    );
  };
  const change = (patch: Partial<AcquiredParts>) =>
    setDraft((current) => {
      if (!current) return current;
      const next = { ...current, ...patch };
      // A month or year without the chosen day keeps the month's last day instead.
      if (next.year !== '' && Number(next.day) > daysIn(next.year, next.month)) next.day = String(daysIn(next.year, next.month));
      return next;
    });

  const from = Math.min(1990, Number(value.slice(0, 4)) || 1990);
  const to = Math.max(thisYear + 40, Number(value.slice(0, 4)) || 0);
  const years = [
    ...(optional ? [{ value: '', label: '—' }] : []),
    ...Array.from({ length: to - from + 1 }, (_, i) => String(from + i)).map((year) => ({ value: year, label: year })),
  ];
  const months = MONTHS.map((name, i) => ({ value: String(i + 1), label: name }));
  const days = draft ? Array.from({ length: daysIn(draft.year || '2000', draft.month) }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })) : [];
  const pad = (n: string) => n.padStart(2, '0');

  return (
    <>
      <PickerRow label={label} value={dayWheelLabel(value)} placeholder={placeholder ?? 'None'} onOpen={open} position={position} info={info} />
      {draft && (
        <Sheet
          title={label}
          onClose={() => setDraft(null)}
          confirm={{
            label: 'Done',
            run: () => {
              const iso = draft.year === '' ? '' : `${draft.year}-${pad(draft.month)}-${pad(draft.day)}`;
              setDraft(null);
              if (iso !== value) onChange(iso);
            },
          }}
        >
          <div className="flex gap-[4px] px-[8px] pb-[16px]">
            <Wheel label="Day" items={days} value={draft.day} onChange={(day) => change({ day })} disabled={draft.year === ''} />
            <Wheel label="Month" items={months} value={draft.month} onChange={(month) => change({ month })} disabled={draft.year === ''} />
            <Wheel label="Year" items={years} value={draft.year} onChange={(year) => change({ year })} />
          </div>
        </Sheet>
      )}
    </>
  );
}

/**
 * An amount with its currency on one row, the symbol a space before the figure, in the same ink — "Rp 215.000.000" —
 * rather than a code with a chevron, and only once a figure is typed. The thousands are grouped as they are typed, as
 * the Buy and Sell sheets group theirs; a leading minus is kept. With `onCurrency` the symbol is the way to change it: a tap opens the same
 * currency list the transaction form uses. Without it, it only says which currency.
 */
export function MoneyRow({
  label,
  value,
  onChange,
  currency,
  base,
  onCurrency,
  placeholder,
  onBlur,
  position,
}: GroupChild & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Called when the figure is left, for a row that saves as it is changed. */
  onBlur?: () => void;
  currency: string;
  /** The workspace's currency, offered first in the list. */
  base?: string;
  onCurrency?: (code: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  const [picking, setPicking] = useState(false);
  const prompt = placeholder ?? 'Amount';
  const symbol = CURRENCIES.find((c) => c.code === currency)?.symbol ?? currency;
  const symbolText = 'shrink-0 text-body leading-[22px] md:leading-[20px] text-[var(--ph-ink)] md:text-subheadline';
  return (
    <div className="relative">
      <Separator position={position} />
      <div className="flex items-center gap-3" style={{ minHeight: TAP, padding: `0 ${ROW_PAD_X}px` }}>
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        {/* Symbol, a space, then the figure: "Rp 1.000.000" (owner, 23 Oct). */}
        <span className="flex min-w-0 flex-1 items-center justify-end gap-[0.25em]">
          {/* Only once there is a figure: an empty row reads as its prompt alone. */}
          {value.trim() === '' ? null : onCurrency ? (
            <button type="button" aria-label={`${label} currency: ${currency}`} onClick={() => setPicking(true)} className={cx('ph-focus rounded', symbolText)}>
              {symbol}
            </button>
          ) : (
            <span aria-label={`${label} currency: ${currency}`} className={symbolText}>
              {symbol}
            </span>
          )}
          {/*
           * As wide as what it shows, an unseen copy of the text setting the width, so the symbol sits a space from
           * the figure however long it is.
           */}
          <span className="inline-grid min-w-0 text-body tabular md:text-subheadline">
            <span aria-hidden className="invisible col-start-1 row-start-1 overflow-hidden whitespace-pre text-body leading-[22px] md:leading-[20px] tabular md:text-subheadline">
              {value || prompt}
            </span>
            <input
              id={id}
              value={value}
              onChange={(e) => {
                const typed = e.target.value;
                const grouped = groupTypedAmount(typed, currency, value);
                onChange(typed.trim().startsWith('-') ? `-${grouped}` : grouped);
              }}
              inputMode="decimal"
              placeholder={prompt}
              onBlur={onBlur}
              // One character wide on its own, so the unseen copy alone decides the width (an input is 20 by default).
              size={1}
              className={cx(FIELD, 'col-start-1 row-start-1 w-full min-w-0 text-right tabular')}
            />
          </span>
        </span>
      </div>
      {picking && onCurrency && (
        <CurrencySheet value={currency} accountCurrency={currency} baseCurrency={base ?? currency} onPick={onCurrency} onClose={() => setPicking(false)} />
      )}
    </div>
  );
}

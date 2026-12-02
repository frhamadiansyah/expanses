import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { amountInput } from '../../lib/grouped-field';
import { cx } from '../../ui';
import { blankFilter, type ColumnFilter, type ColumnFilters, dayLong, figureIssue, filterOn, type FilterOp, OP_WORD, OPS, pillText, type FilterWords, RELATIVES, togglePick, withOp } from './column-filters';
import {
  BASE_COLUMNS,
  COLUMN_KIND,
  COLUMN_TITLE,
  type DeskColumn,
  type DeskLayout,
  EXTRA_COLUMNS,
  freezeColumn,
  frozenColumns,
  hideColumn,
  isShown,
  LOCKED,
  moveColumn,
  setWidth,
  SORT_CHOICES,
  toggleColumn,
  visibleColumns,
} from './desk-columns';

/*
 * The Mac Cashflow table's titles (A4, owner 2026-12-02, docs/mockups/2026-12-02-mac-table-a4-live.html): the whole
 * title cell is one menu — a click or a right-click opens it, the cell shaded while it is open or under the pointer —
 * with the column's two sorts (✓ on the right of the one on), Hide column, Freeze column, Show column › and Reset. The
 * three-line icon at the right of every title opens the column's filter, grey while off and blue while on. Drag a
 * title to move its column (only a chip of its name follows the pointer, a blue line where it lands); drag a border
 * to change a width (one thin line down the whole table while over it), double-click it to fit.
 */

export interface ColumnSortState {
  column: DeskColumn;
  dir: 'asc' | 'desc';
}

/** A list filter's choices: their value, words, and what is drawn beside them. */
export interface ListChoice {
  value: string;
  label: string;
  icon?: ReactNode;
  meta?: string;
  indent?: boolean;
  keywords?: string;
}

const FUNNEL = (
  <svg viewBox="0 0 24 24" aria-hidden className="h-[15px] w-[15px] fill-none stroke-current" strokeWidth={1.7} strokeLinecap="round">
    <path d="M4 7h16M7.5 12h9M10.5 17h3" />
  </svg>
);

const MENU_ITEM = 'flex min-h-[24px] w-full items-center justify-between gap-[16px] rounded-[5px] px-[12px] py-[3px] text-left text-[13px] leading-[18px] whitespace-nowrap text-[var(--mk-ink)] hover:bg-[var(--mk-pill)]';
const PANEL = 'fixed z-[60] rounded-[9px] bg-[var(--mk-panel)] p-[5px] text-[13px] font-normal text-[var(--mk-ink)] shadow-[0_10px_30px_rgb(0_0_0/0.16),0_0_0_0.5px_rgb(0_0_0/0.1)]';

/** A panel at a place on screen, kept inside the window; closes on Esc and on a press outside it (and its `keep`). */
function Floating({
  at,
  label,
  role = 'dialog',
  onClose,
  keep,
  className,
  children,
  testId,
}: {
  at: { x: number; y: number; alignRight?: boolean };
  label: string;
  role?: 'dialog' | 'menu';
  onClose: () => void;
  /** Presses on these leave the panel open (the title or icon that opened it, which toggles it itself). */
  keep?: () => (Element | null)[];
  className?: string;
  children: ReactNode;
  testId?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(at.alignRight ? at.x - w : at.x, window.innerWidth - w - 8));
    const top = at.y + h > window.innerHeight - 8 ? Math.max(8, window.innerHeight - 8 - h) : at.y;
    setPlace({ left, top });
  }, [at.x, at.y, at.alignRight]);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const keepRef = useRef(keep);
  keepRef.current = keep;
  useEffect(() => {
    const away = (event: MouseEvent) => {
      const target = event.target as Node;
      if (box.current?.contains(target)) return;
      if (keepRef.current?.().some((el) => el?.contains(target))) return;
      closeRef.current();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key, true);
    };
  }, []);
  return createPortal(
    <div ref={box} role={role} aria-label={label} data-testid={testId} style={{ ...(place ?? { left: at.x, top: at.y, visibility: 'hidden' }), maxHeight: 'calc(100vh - 16px)' }} className={cx(PANEL, 'overflow-y-auto', className)}>
      {children}
    </div>,
    document.body,
  );
}

const TYPE_ICON: Record<'date' | 'text' | 'number' | 'list', ReactNode> = {
  date: (
    <svg viewBox="0 0 24 24" className="h-[14px] w-[14px] fill-none stroke-current" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M8 3v4M16 3v4" />
    </svg>
  ),
  text: <b className="text-[11px]">Aa</b>,
  number: <b className="text-[11px]">#</b>,
  list: (
    <svg viewBox="0 0 24 24" className="h-[14px] w-[14px] fill-none stroke-current" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <circle cx="4.5" cy="6" r="1.2" fill="currentColor" />
      <circle cx="4.5" cy="12" r="1.2" fill="currentColor" />
      <circle cx="4.5" cy="18" r="1.2" fill="currentColor" />
    </svg>
  ),
};
const EYE = (
  <svg viewBox="0 0 24 24" className="h-[15px] w-[15px] fill-none stroke-current" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
const EYE_OFF = (
  <svg viewBox="0 0 24 24" className="h-[15px] w-[15px] fill-none stroke-current" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
    <path d="M2 12s3.5-7 10-7c2 0 3.8.7 5.2 1.6M22 12s-3.5 7-10 7c-2 0-3.8-.7-5.2-1.6" />
    <path d="M4 4l16 16" />
  </svg>
);

/** Show column ›: every column in a fixed order — the five main ones, a line, the four extra — with an eye that flips. */
function ShowColumnMenu({ layout, onLayout, at }: { layout: DeskLayout; onLayout: (next: DeskLayout) => void; at: { x: number; y: number; menuLeft: number } }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // Beside the menu where the window has room (right, else left).
    const left = at.x + w <= window.innerWidth - 8 ? at.x : Math.max(8, at.menuLeft - 2 - w);
    const top = at.y + h > window.innerHeight - 8 ? Math.max(8, window.innerHeight - 8 - h) : at.y;
    setPlace({ left, top });
  }, [at.x, at.y, at.menuLeft]);
  const row = (column: DeskColumn) => {
    const shown = isShown(layout, column);
    const locked = LOCKED.has(column);
    return (
      <button
        key={column}
        type="button"
        role="menuitemcheckbox"
        aria-checked={shown}
        aria-disabled={locked || undefined}
        title={locked ? 'Always shown' : undefined}
        data-col-row={column}
        onClick={() => !locked && onLayout(toggleColumn(layout, column))}
        className={cx('flex h-[26px] w-full items-center gap-[8px] rounded-[5px] px-[8px] text-left text-[13px] whitespace-nowrap', locked ? 'cursor-default' : 'hover:bg-[var(--mk-pill)]')}
      >
        <span aria-hidden className="inline-flex w-[16px] justify-center text-[var(--mk-ink-3)]">{TYPE_ICON[COLUMN_KIND[column]]}</span>
        <span className="flex-1 pr-[18px]">{COLUMN_TITLE[column]}</span>
        <span aria-label={shown ? 'Shown' : 'Hidden'} className={cx('inline-flex', locked ? 'text-[var(--mk-ink-3)] opacity-45' : 'text-[var(--mk-ink-2)]')}>
          {shown ? EYE : EYE_OFF}
        </span>
      </button>
    );
  };
  return (
    <div ref={ref} role="menu" aria-label="Show column" style={place ?? { left: at.x, top: at.y, visibility: 'hidden' }} className={cx(PANEL, 'min-w-[200px]')}>
      {BASE_COLUMNS.map(row)}
      <div className="mx-[6px] my-[4px] h-px bg-[var(--mk-line)]" />
      {EXTRA_COLUMNS.map(row)}
    </div>
  );
}

/** A title's menu: its two sorts, Hide column, Freeze or Unfreeze column, Show column › and Reset. */
function ColumnMenu({
  column,
  at,
  anchor,
  layout,
  onLayout,
  sort,
  onSort,
  onReset,
  onClose,
}: {
  column: DeskColumn;
  at: { x: number; y: number };
  anchor: HTMLElement | null;
  layout: DeskLayout;
  onLayout: (next: DeskLayout) => void;
  sort: ColumnSortState;
  onSort: (sort: ColumnSortState) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const [sub, setSub] = useState<{ x: number; y: number; menuLeft: number } | null>(null);
  const subRow = useRef<HTMLButtonElement>(null);
  const openSub = () => {
    const r = subRow.current?.getBoundingClientRect();
    const menu = subRow.current?.closest('[role="menu"]')?.getBoundingClientRect();
    if (r && menu) setSub({ x: menu.right + 2, y: r.top - 5, menuLeft: menu.left });
  };
  const title = COLUMN_TITLE[column];
  const frozen = frozenColumns(layout).length > 0;
  const done = (next: DeskLayout) => {
    onLayout(next);
    onClose();
  };
  return (
    <Floating at={at} label={`${title} menu`} role="menu" onClose={onClose} keep={() => [anchor]} className="w-max min-w-[160px]">
      {SORT_CHOICES[COLUMN_KIND[column]].map((choice) => {
        const on = sort.column === column && sort.dir === choice.dir;
        return (
          <button
            key={choice.dir}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            onMouseEnter={() => setSub(null)}
            onClick={() => {
              onSort({ column, dir: choice.dir });
              onClose();
            }}
            className={cx(MENU_ITEM, on && 'font-semibold text-[var(--mk-blue)]')}
          >
            {choice.label}
            {on && <span aria-hidden>✓</span>}
          </button>
        );
      })}
      <div className="mx-[4px] my-[5px] h-px bg-[var(--mk-line)]" />
      {!LOCKED.has(column) && (
        <button type="button" role="menuitem" onMouseEnter={() => setSub(null)} onClick={() => done(hideColumn(layout, column))} className={MENU_ITEM}>
          Hide column
        </button>
      )}
      <button type="button" role="menuitem" onMouseEnter={() => setSub(null)} onClick={() => done(freezeColumn(layout, frozen ? null : column))} className={MENU_ITEM}>
        {frozen ? 'Unfreeze column' : 'Freeze column'}
      </button>
      <button ref={subRow} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub !== null} onMouseEnter={openSub} onClick={openSub} className={MENU_ITEM}>
        Show column<span aria-hidden className="ml-auto text-[15px] leading-none text-[var(--mk-ink-3)]">›</span>
      </button>
      <div className="mx-[4px] my-[5px] h-px bg-[var(--mk-line)]" />
      <button
        type="button"
        role="menuitem"
        onMouseEnter={() => setSub(null)}
        onClick={() => {
          onReset();
          onClose();
        }}
        className={MENU_ITEM}
      >
        Reset
      </button>
      {sub && <ShowColumnMenu layout={layout} onLayout={onLayout} at={sub} />}
    </Floating>
  );
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A small month calendar, Monday first: today ringed, the day picked filled. */
function Calendar({ month, onMonth, picked, today, onPick }: { month: string; onMonth: (month: string) => void; picked: string; today: string; onPick: (iso: string) => void }) {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1;
  const first = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const step = (by: number) => {
    const d = new Date(Date.UTC(y, m + by, 1));
    onMonth(d.toISOString().slice(0, 7));
  };
  return (
    <div role="group" aria-label="Calendar" className="mt-[6px] rounded-[10px] border border-[var(--mk-line)] bg-[var(--mk-panel)] px-[6px] pt-[6px] pb-[4px]">
      <div className="flex items-center justify-between px-[2px] pb-[4px]">
        <button type="button" aria-label="Previous month" onClick={() => step(-1)} className="flex h-[22px] w-[24px] items-center justify-center rounded-[6px] text-[var(--mk-ink-2)] hover:bg-[var(--mk-pill)]">
          <ChevronLeft size={14} aria-hidden />
        </button>
        <b className="text-[12.5px] font-semibold">
          {MONTH_NAMES[m]} {y}
        </b>
        <button type="button" aria-label="Next month" onClick={() => step(1)} className="flex h-[22px] w-[24px] items-center justify-center rounded-[6px] text-[var(--mk-ink-2)] hover:bg-[var(--mk-pill)]">
          <ChevronRight size={14} aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-px text-center">
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((w) => (
          <span key={w} className="py-[2px] text-[10.5px] font-semibold text-[var(--mk-ink-3)]">
            {w}
          </span>
        ))}
        {Array.from({ length: first }, (_, i) => (
          <span key={`b${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const iso = `${month}-${String(i + 1).padStart(2, '0')}`;
          const on = iso === picked;
          return (
            <button
              key={iso}
              type="button"
              aria-label={dayLong(iso)}
              aria-pressed={on}
              onClick={() => onPick(iso)}
              className={cx(
                'mx-auto h-[26px] w-[26px] rounded-full text-[12px]',
                on ? 'bg-[var(--mk-blue)] font-semibold text-white' : 'hover:bg-[var(--mk-pill)]',
                !on && iso === today && 'shadow-[inset_0_0_0_1.5px_var(--mk-blue)]',
              )}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The app's date field: a real day ("9 Dec 2026"), or its shape in light grey until one is picked; a calendar under it. */
function DateField({ value, label, open, onToggle }: { value: string; label: string; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open}
      onClick={onToggle}
      className={cx(
        'block h-[28px] w-full min-w-0 rounded-[6px] px-[8px] text-left text-[13px] tabular-nums',
        open ? 'bg-[var(--mk-panel)] outline-2 outline-[var(--mk-blue)]' : 'bg-[var(--mk-pill)] hover:bg-[var(--mk-pill-hover)]',
        value ? 'text-[var(--mk-ink)]' : 'text-[var(--mk-ink-3)]',
      )}
    >
      {value ? dayLong(value) : 'dd mmm yyyy'}
    </button>
  );
}

const FIELD = 'h-[28px] w-full min-w-0 rounded-[6px] bg-[var(--mk-pill)] px-[8px] text-[13px] text-[var(--mk-ink)] outline-none placeholder:text-[var(--mk-ink-3)] focus:outline-2 focus:outline-[var(--mk-blue)]';

/** The number field of a filter: grouped as typed, held plain. */
function NumberField({ value, label, placeholder, currency, negative, issue, onChange, autoFocus }: { value: string; label: string; placeholder: string; currency: string; negative: boolean; issue: string | null; onChange: (plain: string) => void; autoFocus?: boolean }) {
  const field = amountInput(value, currency, onChange, { negative });
  // A figure that cannot be used is marked, and filters nothing until it is put right (`figureIssue`).
  return (
    <input
      autoFocus={autoFocus}
      aria-label={label}
      aria-invalid={issue ? true : undefined}
      title={issue === 'below zero' ? 'Amount is never below zero' : issue ? 'Not a figure' : undefined}
      placeholder={placeholder}
      inputMode="decimal"
      autoComplete="off"
      value={field.value}
      onChange={field.onChange}
      className={cx(FIELD, 'text-right tabular-nums', issue && 'outline-2 outline-[var(--mk-t-red)] focus:outline-[var(--mk-t-red)]')}
    />
  );
}

/**
 * A column's filter (Notion's way): its name in grey and the condition as a small word that opens a menu of the
 * conditions its kind of data has; under them the value — words, a figure (two for Between), a day from a calendar or a
 * relative day, a list to tick — and at the foot Clear and how many rows are shown.
 */
export function FilterPopover({
  column,
  anchor,
  filter,
  onChange,
  onClear,
  onClose,
  choices,
  shown,
  currency,
  today,
}: {
  column: DeskColumn;
  anchor: HTMLElement;
  filter: ColumnFilter | undefined;
  onChange: (filter: ColumnFilter) => void;
  onClear: () => void;
  onClose: () => void;
  choices: readonly ListChoice[];
  /** How many rows the table shows with the filters as they are. */
  shown: number;
  currency: string;
  today: string;
}) {
  const f = filter ?? blankFilter(column);
  const kind = COLUMN_KIND[column];
  const title = COLUMN_TITLE[column];
  const [opOpen, setOpOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cal, setCal] = useState<{ field: 'v1' | 'v2'; month: string } | null>(null);
  const rect = anchor.getBoundingClientRect();
  const set = (next: Partial<ColumnFilter>) => onChange({ ...f, ...next });
  const setOp = (op: FilterOp) => {
    onChange(withOp(f, op));
    setOpOpen(false);
    setCal(null);
  };
  const words = query.trim().toLowerCase();
  const listed = choices.filter((choice) => !words || `${choice.label} ${choice.meta ?? ''} ${choice.keywords ?? ''}`.toLowerCase().includes(words));
  const needsValue = f.op !== 'empty' && f.op !== 'nempty';
  return (
    <Floating at={{ x: rect.right, y: rect.bottom + 8, alignRight: true }} label={`${title} filter`} onClose={onClose} keep={() => [anchor]} className="w-[292px] overflow-visible rounded-[12px] p-[10px]" testId="column-filter">
      <div className="relative mb-[8px] flex items-baseline gap-[4px]">
        <span className="mr-[2px] text-[12.5px] font-semibold text-[var(--mk-ink-2)]">{title}</span>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={opOpen}
          aria-label={`Condition: ${OP_WORD[f.op]}`}
          onClick={() => setOpOpen((was) => !was)}
          className={cx('inline-flex items-center gap-[4px] rounded-[5px] px-[6px] py-[2px] text-[13px] leading-[18px] whitespace-nowrap hover:bg-[var(--mk-pill)]', opOpen && 'bg-[var(--mk-pill)]')}
        >
          <span>{OP_WORD[f.op]}</span>
          <ChevronDown size={11} strokeWidth={2} aria-hidden className="text-[var(--mk-ink-2)]" />
        </button>
        {opOpen && (
          <div role="menu" aria-label="Condition" className="absolute top-[26px] left-0 z-[5] w-max min-w-[140px] rounded-[9px] bg-[var(--mk-panel)] p-[5px] text-[13px] shadow-[0_10px_30px_rgb(0_0_0/0.18),0_0_0_0.5px_rgb(0_0_0/0.12)]">
            {OPS[kind].map((op) => (
              <button key={op} type="button" role="menuitemradio" aria-checked={f.op === op} onClick={() => setOp(op)} className={cx(MENU_ITEM, f.op === op && 'font-semibold text-[var(--mk-blue)]')}>
                {OP_WORD[op]}
                {f.op === op && <span aria-hidden>✓</span>}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-[6px]">
        {kind === 'text' && needsValue && <input autoFocus aria-label={`${title} value`} placeholder="Type a value" autoComplete="off" value={f.v1} onChange={(event) => set({ v1: event.target.value })} onKeyDown={(event) => event.key === 'Enter' && onClose()} className={FIELD} />}
        {kind === 'number' && needsValue && (
          <div onKeyDown={(event) => event.key === 'Enter' && onClose()}>
            {f.op === 'between' ? (
              <div className="flex items-center gap-[6px]">
                <NumberField autoFocus label="From" placeholder="From" value={f.v1} currency={currency} negative issue={figureIssue(column, f.v1, currency)} onChange={(v1) => set({ v1 })} />
                <span className="text-[12px] text-[var(--mk-ink-2)]">and</span>
                <NumberField label="To" placeholder="To" value={f.v2} currency={currency} negative issue={figureIssue(column, f.v2, currency)} onChange={(v2) => set({ v2 })} />
              </div>
            ) : (
              <NumberField autoFocus label={title} placeholder={title} value={f.v1} currency={currency} negative issue={figureIssue(column, f.v1, currency)} onChange={(v1) => set({ v1 })} />
            )}
          </div>
        )}
        {kind === 'date' &&
          needsValue &&
          (f.op === 'relative' ? (
            <div role="menu" aria-label="Relative date">
              {RELATIVES.map((rel) => (
                <button key={rel.value} type="button" role="menuitemradio" aria-checked={f.rel === rel.value} onClick={() => set({ rel: rel.value })} className="flex w-full items-center gap-[8px] rounded-[6px] px-[6px] py-[4px] text-left whitespace-nowrap hover:bg-[var(--mk-pill)]">
                  <span aria-hidden className="w-[12px] text-[11px] font-bold text-[var(--mk-blue)]">
                    {f.rel === rel.value ? '✓' : ''}
                  </span>
                  {rel.label}
                </button>
              ))}
            </div>
          ) : (
            <>
              {f.op === 'between' ? (
                <div className="flex items-center gap-[6px]">
                  <DateField value={f.v1} label="From date" open={cal?.field === 'v1'} onToggle={() => setCal((was) => (was?.field === 'v1' ? null : { field: 'v1', month: (f.v1 || today).slice(0, 7) }))} />
                  <span className="text-[12px] text-[var(--mk-ink-2)]">and</span>
                  <DateField value={f.v2} label="To date" open={cal?.field === 'v2'} onToggle={() => setCal((was) => (was?.field === 'v2' ? null : { field: 'v2', month: (f.v2 || today).slice(0, 7) }))} />
                </div>
              ) : (
                <DateField value={f.v1} label="Date" open={cal?.field === 'v1'} onToggle={() => setCal((was) => (was ? null : { field: 'v1', month: (f.v1 || today).slice(0, 7) }))} />
              )}
              {cal && (
                <Calendar
                  month={cal.month}
                  onMonth={(month) => setCal({ ...cal, month })}
                  picked={f[cal.field]}
                  today={today}
                  onPick={(iso) => {
                    set({ [cal.field]: iso });
                    setCal(null);
                  }}
                />
              )}
            </>
          ))}
        {kind === 'list' && needsValue && (
          <>
            <input autoFocus aria-label="Find" placeholder="Find" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} className={FIELD} />
            <div role="group" aria-label={`${title} choices`} className="max-h-[262px] overflow-y-auto">
              {listed.map((choice) => {
                const on = f.vals.includes(choice.value);
                return (
                  <button
                    key={choice.value}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    onClick={() => onChange(togglePick(f, choice.value))}
                    className={cx('flex w-full items-center gap-[8px] rounded-[6px] px-[6px] py-[4px] text-left whitespace-nowrap hover:bg-[var(--mk-pill)]', choice.indent && 'pl-[20px]')}
                  >
                    {choice.icon}
                    <span className="min-w-0 truncate">{choice.label}</span>
                    {choice.meta && <span className="text-[11px] text-[var(--mk-ink-3)] tabular-nums">{choice.meta}</span>}
                    <span aria-hidden className="ml-auto w-[12px] text-right text-[11px] font-bold text-[var(--mk-blue)]">
                      {on ? '✓' : ''}
                    </span>
                  </button>
                );
              })}
              {listed.length === 0 && <p className="px-[6px] py-[4px] text-[12px] text-[var(--mk-ink-3)]">Nothing matches.</p>}
            </div>
          </>
        )}
      </div>
      <div className="mt-[8px] flex items-center justify-between border-t border-[var(--mk-line)] pt-[8px] text-[12.5px] text-[var(--mk-ink-2)]">
        <button type="button" onClick={onClear} className="py-[2px] text-[var(--mk-blue)]">
          Clear
        </button>
        <span data-testid="filter-count">
          {shown} {shown === 1 ? 'row' : 'rows'}
        </span>
      </div>
    </Floating>
  );
}

/** The filters on, as pills on the Transactions line (A4b): each says its column and filter whole; ✕ takes it off. */
export function FilterPills({ filters, order, words, onOpen, onClear }: { filters: ColumnFilters; order: readonly DeskColumn[]; words: FilterWords; onOpen: (column: DeskColumn, anchor: HTMLElement) => void; onClear: (column: DeskColumn) => void }) {
  const on = order.filter((column) => filterOn(column, filters[column], words.currency));
  if (on.length === 0) return null;
  return (
    <span role="group" aria-label="Filters on" className="flex min-w-0 flex-wrap justify-end gap-[6px]">
      {on.map((column) => (
        <span key={column} data-testid={`pill-${column}`} className="inline-flex items-center gap-[4px] rounded-full bg-[var(--mk-sel)] py-[3px] pr-[4px] pl-[11px] text-[12.5px] font-semibold text-[var(--mk-blue)] hover:brightness-[0.97]">
          <button type="button" onClick={(event) => onOpen(column, event.currentTarget.parentElement!)} className="text-left whitespace-normal">
            {pillText(column, filters[column]!, words)}
          </button>
          <button type="button" aria-label={`Clear the ${COLUMN_TITLE[column]} filter`} onClick={() => onClear(column)} className="rounded-full p-[3px] opacity-75 hover:opacity-100">
            <X size={11} strokeWidth={2.8} aria-hidden />
          </button>
        </span>
      ))}
    </span>
  );
}

/** How far each frozen column's cells stand from the table's left edge (its own cells are drawn sticky there). */
export function frozenStyle(layout: DeskLayout, lefts: Partial<Record<DeskColumn | 'lead', number>>): string {
  const frozen = frozenColumns(layout);
  if (frozen.length === 0) return '';
  const last = frozen[frozen.length - 1]!;
  const rule = (key: DeskColumn | 'lead', edge: boolean) =>
    `[data-desk-table] [data-col="${key}"]{position:sticky;left:${lefts[key] ?? 0}px;z-index:2;background:var(--mk-card)}` +
    `[data-desk-table] [aria-current="true"]>[data-col="${key}"]{background:var(--mk-sel)}` +
    (edge ? `[data-desk-table] [data-col="${key}"]{box-shadow:6px 0 6px -5px rgb(0 0 0/0.22);border-right:1px solid var(--mk-line)}` : '');
  return [rule('lead', false), ...frozen.map((column) => rule(column, column === last))].join('');
}

/**
 * The title row: the waiting rows' circle column, a title per column shown, the Record column. Owns the move and resize
 * gestures and the title menu; the filter popover is the page's, so a pill can open it too.
 */
export function DeskTableHead({
  layout,
  onLayout,
  sort,
  onSort,
  onReset,
  filters,
  onFilterIcon,
  filterOpenFor,
  table,
  className,
  headRef,
  fitWidth,
  currency,
}: {
  /** The workspace's money: what a number filter's figures are read in. */
  currency: string;
  layout: DeskLayout;
  onLayout: (next: DeskLayout) => void;
  sort: ColumnSortState;
  onSort: (sort: ColumnSortState) => void;
  onReset: () => void;
  filters: ColumnFilters;
  onFilterIcon: (column: DeskColumn, anchor: HTMLElement) => void;
  /** The column whose filter popover is open, if any: its icon stays lit. */
  filterOpenFor: DeskColumn | null;
  /** The table's box: what the resize and drop lines are drawn down. */
  table: RefObject<HTMLDivElement | null>;
  className?: string;
  headRef: (node: HTMLDivElement | null) => void;
  fitWidth: (column: DeskColumn) => number;
}) {
  const shown = visibleColumns(layout);
  const [menu, setMenu] = useState<{ column: DeskColumn; x: number; y: number; anchor: HTMLElement } | null>(null);
  const [line, setLine] = useState<{ x: number; kind: 'resize' | 'drop' } | null>(null);
  const [dragging, setDragging] = useState<DeskColumn | null>(null);
  const [resizing, setResizing] = useState(false);
  const lastGrip = useRef<{ column: DeskColumn | null; at: number }>({ column: null, at: 0 });
  const tableBox = () => table.current?.getBoundingClientRect();
  const openMenu = (column: DeskColumn, cell: HTMLElement) => {
    const r = cell.getBoundingClientRect();
    setMenu({ column, x: r.left, y: r.bottom + 4, anchor: cell });
  };
  const gripLine = (grip: HTMLElement) => {
    const box = tableBox();
    if (!box) return;
    const r = grip.getBoundingClientRect();
    setLine({ x: r.left + r.width / 2 - box.left - 0.5, kind: 'resize' });
  };
  const startResize = (event: React.PointerEvent, column: DeskColumn, cell: HTMLElement) => {
    event.preventDefault();
    event.stopPropagation();
    // A second press on the same border soon after: fit the column to its longest words.
    const now = Date.now();
    if (lastGrip.current.column === column && now - lastGrip.current.at < 450) {
      lastGrip.current = { column: null, at: 0 };
      onLayout(setWidth(layout, column, fitWidth(column)));
      return;
    }
    lastGrip.current = { column, at: now };
    setMenu(null);
    const x0 = event.clientX;
    const w0 = cell.getBoundingClientRect().width;
    let latest = layout;
    setResizing(true);
    const grip = event.currentTarget as HTMLElement;
    const move = (ev: PointerEvent) => {
      latest = setWidth(layout, column, w0 + ev.clientX - x0);
      onLayout(latest);
      requestAnimationFrame(() => gripLine(grip));
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      setResizing(false);
      setLine(null);
      document.body.classList.remove('desk-resizing');
    };
    document.body.classList.add('desk-resizing');
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };
  const startMove = (event: React.PointerEvent, column: DeskColumn, cell: HTMLElement) => {
    if (event.button !== 0 || event.ctrlKey) return;
    const x0 = event.clientX;
    const y0 = event.clientY;
    let moving = false;
    let chip: HTMLDivElement | null = null;
    let target: DeskColumn | null | undefined;
    const move = (ev: PointerEvent) => {
      if (!moving) {
        if (Math.abs(ev.clientX - x0) < 5 && Math.abs(ev.clientY - y0) < 5) return;
        moving = true;
        setMenu(null);
        setDragging(column);
        document.body.classList.add('desk-dragging');
        // Only a small chip of the title follows the pointer; the blue line says where the column lands.
        chip = document.createElement('div');
        chip.textContent = COLUMN_TITLE[column];
        chip.setAttribute('data-testid', 'column-chip');
        chip.className = 'pointer-events-none fixed z-[70] whitespace-nowrap rounded-[7px] bg-[var(--mk-panel)] px-[10px] py-[4px] text-[12.5px] font-semibold text-[var(--mk-ink)] shadow-[0_4px_14px_rgb(0_0_0/0.18),0_0_0_0.5px_rgb(0_0_0/0.1)]';
        document.body.appendChild(chip);
      }
      chip!.style.left = `${ev.clientX + 12}px`;
      chip!.style.top = `${ev.clientY - 14}px`;
      const cells = [...(cell.parentElement?.querySelectorAll<HTMLElement>('[data-head-col]') ?? [])];
      const box = tableBox();
      target = null;
      let x: number | null = null;
      for (const one of cells) {
        const r = one.getBoundingClientRect();
        if (ev.clientX < r.left + r.width / 2) {
          target = one.dataset.headCol as DeskColumn;
          x = r.left;
          break;
        }
      }
      if (x === null) x = cells[cells.length - 1]?.getBoundingClientRect().right ?? 0;
      if (box) setLine({ x: x - box.left - 1, kind: 'drop' });
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      if (!moving) {
        // A press that did not move is a click: the title's menu (a second click closes it).
        setMenu((was) => (was?.column === column ? null : (() => {
          const r = cell.getBoundingClientRect();
          return { column, x: r.left, y: r.bottom + 4, anchor: cell };
        })()));
        return;
      }
      chip?.remove();
      document.body.classList.remove('desk-dragging');
      setDragging(null);
      setLine(null);
      if (target !== undefined && target !== column) onLayout(moveColumn(layout, column, target));
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };
  const tableEl = table.current;
  return (
    <div ref={headRef} data-testid="table-head" role="row" className={className}>
      <span data-col="lead" />
      {shown.map((column) => {
        const title = COLUMN_TITLE[column];
        const on = filterOn(column, filters[column], currency);
        const open = menu?.column === column;
        const sorted = sort.column === column;
        return (
          <div
            key={column}
            data-col={column}
            data-head-col={column}
            role="columnheader"
            aria-sort={sorted ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
            className={cx(
              'group relative flex min-w-0 items-center py-[6px] pr-[32px] pl-[8px] select-none',
              open ? 'bg-[var(--mk-pill)] text-[var(--mk-ink)]' : !dragging && !resizing && 'hover:bg-[var(--mk-pill)] hover:text-[var(--mk-ink)]',
              dragging === column && 'opacity-40',
            )}
            onContextMenu={(event) => {
              event.preventDefault();
              openMenu(column, event.currentTarget);
            }}
          >
            {/* The whole cell is the title's button: a click opens its menu, a drag moves the column. */}
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={open}
              onPointerDown={(event) => startMove(event, column, event.currentTarget.parentElement as HTMLElement)}
              onClick={(event) => {
                // A keyboard's Return or Space (no pointer press before it) opens the menu here.
                if (event.detail === 0) openMenu(column, event.currentTarget.parentElement as HTMLElement);
              }}
              // Named apart from the column's own name (said by the title beside it), so a field called "Category" or
              // "Payment method" elsewhere on the page is never mistaken for it.
              aria-label="Column menu"
              aria-describedby={`desk-title-${column}`}
              data-head-menu={column}
              className="absolute inset-0 cursor-default rounded-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--mac-accent)]"
            />
            <span id={`desk-title-${column}`} className="pointer-events-none relative min-w-0 truncate">
              {title}
            </span>
            <button
              type="button"
              aria-label="Column filter"
              aria-describedby={`desk-title-${column}`}
              aria-pressed={on}
              title={`${title} filter`}
              data-filter-icon={column}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => onFilterIcon(column, event.currentTarget)}
              className={cx(
                'absolute top-1/2 right-[9px] z-[3] flex h-[22px] w-[22px] -translate-y-1/2 items-center justify-center rounded-[6px] hover:bg-[var(--mk-pill-hover)]',
                on ? 'text-[var(--mk-blue)] [&_svg]:stroke-[2.3]' : filterOpenFor === column ? 'text-[var(--mk-ink-2)]' : 'text-[var(--mk-ink-3)] hover:text-[var(--mk-ink-2)]',
              )}
            >
              {FUNNEL}
            </button>
            {/* The border: a drag changes the width, a double-click fits it. */}
            <span
              aria-hidden
              data-grip={column}
              title="Drag: width · Double-click: fit"
              onPointerDown={(event) => startResize(event, column, event.currentTarget.parentElement as HTMLElement)}
              onMouseEnter={(event) => !resizing && gripLine(event.currentTarget)}
              onMouseLeave={() => !resizing && setLine(null)}
              className="absolute top-0 -right-[5px] z-[4] h-full w-[10px] cursor-col-resize"
            />
          </div>
        );
      })}
      <span data-col="last" />
      {menu && (
        <ColumnMenu
          column={menu.column}
          at={{ x: menu.x, y: menu.y }}
          anchor={menu.anchor}
          layout={layout}
          onLayout={onLayout}
          sort={sort}
          onSort={onSort}
          onReset={onReset}
          onClose={() => setMenu(null)}
        />
      )}
      {line &&
        tableEl &&
        createPortal(
          <span
            aria-hidden
            data-testid={line.kind === 'drop' ? 'drop-line' : 'resize-line'}
            style={{ left: line.x, height: tableEl.scrollHeight }}
            className={cx('pointer-events-none absolute top-0 z-[8]', line.kind === 'drop' ? 'w-[2px] rounded-[1px] bg-[var(--mk-blue)] shadow-[0_0_0_2px_rgb(10_132_255/0.18)]' : 'w-px bg-[#8fb8ee]')}
          />,
          tableEl,
        )}
    </div>
  );
}

import { searchTokens } from '@expanses/core';
import { ChevronDown } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { cx } from '../../ui';

export interface ChipOption {
  value: string;
  label: string;
  /** Quieter text beside the label, such as a card's last four digits. */
  meta?: string;
  icon?: ReactNode;
  /** Words the option can also be found by, beyond its label and meta. */
  keywords?: string;
  indent?: boolean;
}

/**
 * Whether an icon-only filter carries the dot in its corner: only while the filter is on, so the dark icon and its dot
 * are the one sign that the list and the chart above it are narrowed (statement check S11). It used to be the count
 * of filters on; one icon is one filter, so the number said nothing the dot does not.
 */
export function chipDot(p: { active: boolean; iconOnly: boolean; count?: number }): boolean {
  return p.active && p.iconOnly && (p.count ?? 0) >= 1;
}

/**
 * A filter chip that opens a short list. A long list gets a box to type into, so a category or a card
 * is found by typing a few letters rather than scrolling.
 */
export function ChipMenu({
  name,
  value,
  options,
  onPick,
  searchable = false,
  active,
  shown,
  iconOnly = false,
  count,
  wideMenu = false,
  onOpen,
}: {
  /** What the chip filters, shown when nothing is picked and read by screen readers either way. */
  name: string;
  value: string;
  options: readonly ChipOption[];
  onPick: (value: string) => void;
  searchable?: boolean;
  /** Draws the chip filled, to say it is narrowing the list. */
  active: boolean;
  /** What the chip reads while something is picked. */
  shown?: ReactNode;
  /** Draws the chip as its icon alone: no name, no chevron. */
  iconOnly?: boolean;
  /**
   * How many filters this icon has on. Given and above zero, an active icon is drawn dark with a dot in its corner.
   * Left out, as the Sort icon leaves it, the chip keeps the white pill: sorting does not narrow anything.
   */
  count?: number;
  /** An icon's menu at a fixed width with its names cut short, rather than as wide as its longest: a list long enough to search. */
  wideMenu?: boolean;
  /** A chip that opens something of its own in the menu's place — a phone's sheet. The button is the same; the menu never shows. */
  onOpen?: () => void;
}) {
  const dot = chipDot({ active, iconOnly, count });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const tokens = searchTokens(query);
  const matching = options.filter((option) => {
    const text = `${option.label} ${option.meta ?? ''} ${option.keywords ?? ''}`.toLowerCase();
    return tokens.every((token) => text.includes(token));
  });

  function pick(option: ChipOption | undefined) {
    if (!option) return;
    onPick(option.value);
    setOpen(false);
  }

  function onKey(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setIndex((i) => Math.min(i + 1, matching.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setIndex((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      pick(matching[index]);
    }
  }

  return (
    <div ref={box} className="relative" onKeyDown={onKey}>
      {/*
       * The same shell the view and grouping switchers wear: one 32px grey track with a 28px pill resting in it, so
       * every control on this row is the same shape and the same height. There used to be a white chip with a
       * hairline ring here instead, and beside a switcher's soft grey it read as a different family of control.
       *
       * A pill that is set goes white with a shadow — the very way a chosen segment says it is chosen. Off, the pill
       * *is* the track, as an unchosen segment is: the grey is the shell, not a state.
       */}
      <div className="inline-flex items-center rounded-lg bg-slate-200 p-0.5">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => {
            if (onOpen) return onOpen();
            setOpen((was) => !was);
            setQuery('');
            setIndex(Math.max(0, options.findIndex((option) => option.value === value)));
          }}
          className={cx(
            'inline-flex max-w-64 items-center gap-1.5 rounded-md text-subheadline',
            // An icon sits beside a heading, so it is sized to the heading rather than to a row of named chips.
            iconOnly ? 'h-7 w-7 justify-center' : 'h-7 px-2.5',
            dot ? 'relative bg-slate-900 text-white shadow-sm' : active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900',
          )}
        >
          {/* Named in text rather than aria-label, so a form's own "Category" field keeps its label to itself. */}
          {shown ? (
            <>
              <span className="sr-only">{name}: </span>
              {shown}
            </>
          ) : (
            name
          )}
          {!iconOnly && <ChevronDown size={14} aria-hidden />}
          {dot && (
            // The dot is drawn, not read: the chip's name already says what it filters, and a screen reader's list
            // of options says which one is chosen.
            <span aria-hidden data-testid="filter-on" className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-[var(--ph-tint)] ring-2 ring-slate-200" />
          )}
        </button>
      </div>
      {open && !onOpen && (
        <div
          className={cx(
            // A chip at the right edge hangs its menu from that edge, or the menu runs off the screen.
            'absolute z-20 mt-1 max-w-[calc(100vw-2rem)] rounded-xl bg-white p-1 shadow-lg ring-1 ring-slate-200',
            // An icon's menu is only as wide as its longest choice — or a fixed width, names cut short, when it is a
            // long list with a search; a named chip keeps room to search in.
            iconOnly ? (wideMenu ? 'right-0 w-[260px]' : 'right-0 w-max min-w-40') : 'left-0 w-72',
          )}
        >
          {searchable && (
            <input
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setIndex(0);
              }}
              placeholder="Type to find"
              title={`Find in ${name.toLowerCase()}`}
              aria-controls={listId}
              className="mb-1 h-8 w-full rounded-lg border border-slate-300 px-2 text-subheadline focus:border-slate-900 focus:outline-none"
            />
          )}
          <ul id={listId} role="listbox" className="max-h-64 overflow-y-auto">
            {matching.length === 0 && <li className="px-2 py-2 text-footnote text-slate-500">Nothing matches.</li>}
            {matching.map((option, i) => (
              <li
                key={option.value}
                role="option"
                aria-selected={option.value === value}
                onMouseEnter={() => setIndex(i)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(option)}
                className={cx('flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-subheadline', i === index && 'bg-slate-100', option.indent && 'pl-6')}
              >
                <span className="w-3 text-footnote">{option.value === value ? '✓' : ''}</span>
                {option.icon}
                <span className="min-w-0 truncate">{option.label}</span>
                {option.meta && <span className="tabular ml-auto whitespace-nowrap text-footnote text-slate-500">{option.meta}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

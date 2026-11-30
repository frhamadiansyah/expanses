import { createContext, Fragment, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * How far the on-screen keyboard reaches up from the bottom of the window, read from the visual viewport — the
 * part of the page still showing above it. Zero where there is no keyboard, which on a desktop is always.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const measure = () => setInset(Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)));
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
    };
  }, []);
  return inset;
}

/** Less than this between the page's height and the part still showing is the browser's own bars, not a keyboard. */
const KEYBOARD_MIN_PX = 120;

/** Where a bar docked on the keyboard stands: `inset` for its `bottom`, and whether a keyboard is up at all. */
export interface KeyboardDock {
  inset: number;
  shown: boolean;
}

/**
 * The keyboard as a docked bar needs it, from the layout viewport's height (`document.documentElement.clientHeight`,
 * what `position: fixed` is laid out in) and the visual viewport (the part still showing, its top measured from the
 * layout viewport's). Not `window.innerHeight`: iOS 26's web view reports a height there that is neither, so
 * `useKeyboardInset` can read 0 with the keyboard up, or fall short of it. And `shown` is told apart from the inset:
 * with the page scrolled to its foot the keyboard's top is the layout viewport's foot, so the inset is 0 while the
 * keyboard is up.
 */
export function keyboardDock(layoutHeight: number, view: { offsetTop: number; height: number }): KeyboardDock {
  return {
    inset: Math.max(0, Math.round(layoutHeight - view.height - view.offsetTop)),
    shown: layoutHeight - view.height >= KEYBOARD_MIN_PX,
  };
}

/** `keyboardDock`, kept current as the keyboard moves, the page scrolls under it, or the window changes size. */
export function useKeyboardDock(): KeyboardDock {
  const [dock, setDock] = useState<KeyboardDock>({ inset: 0, shown: false });
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const measure = () => {
      const next = keyboardDock(document.documentElement.clientHeight, view);
      setDock((now) => (now.inset === next.inset && now.shown === next.shown ? now : next));
    };
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, []);
  return dock;
}

/**
 * How a sheet hears how much of its foot a strip over the keyboard covers: each strip drawn inside the sheet reports its
 * height (and its lift) under a key of its own, and 0 as it goes. The sheet's rows then make that much more room under
 * them, so a strip never hides the row below the field it serves (the budget sheet's Every, owner 27 Nov 2026).
 */
export const StripRoom = createContext<((strip: object, px: number) => void) | null>(null);

/**
 * One suggestion stacked above a strip's cells, a full-width line each: a mark, a name with a small grey line under it,
 * and a figure at the right (the budget sheet's recurring bills, owner 27 Nov 2026).
 */
export type StripSuggestion = { key: string; label: string; mark?: ReactNode; title: string; detail: string; figure: string; onPick: () => void };

export type StripCell = { key: string; label: string; title: ReactNode; detail?: string; /** A small grey line above the title, which then reads bold: the figure under its name. */ caption?: string; onPick: () => void };

/**
 * A strip over the keyboard offered the way iOS offers its own words there: up to three cells, each a line and a
 * small grey line under it. A tap takes the cell without the field losing focus. Drawn only on a phone; a desktop
 * has no keyboard for it to ride.
 */
export function KeyboardStrip({
  label,
  cells,
  scroll = false,
  lift = 0,
  suggestions = [],
}: {
  label: string;
  cells: readonly StripCell[];
  /** Lines stacked above the cells, read whole one under another; past three they scroll up and down. */
  suggestions?: readonly StripSuggestion[];
  /** Many short cells (a brand's bar sizes) in one row that scrolls sideways, rather than up to three sharing the width. */
  scroll?: boolean;
  /** How far above the keyboard it stands: a field docked on the keyboard (Cashflow's One line) keeps it over itself. */
  lift?: number;
}) {
  const inset = useKeyboardInset();
  const room = useContext(StripRoom);
  const bar = useRef<HTMLDivElement>(null);
  const showing = cells.length > 0 || suggestions.length > 0;
  useLayoutEffect(() => {
    const here = bar.current;
    if (!room || !here) return;
    const strip = {};
    // Read from the strip as drawn, so a desktop (where it is hidden) reports nothing and a phone its real height.
    const measure = () => room(strip, here.offsetHeight > 0 ? here.offsetHeight + lift : 0);
    measure();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watch?.observe(here);
    return () => {
      watch?.disconnect();
      room(strip, 0);
    };
  }, [room, lift, showing]);
  if (!showing) return null;
  const hold = { onPointerDown: (e: { preventDefault: () => void }) => e.preventDefault(), onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault() };
  const row = (
    <div className={`flex${scroll ? ' overflow-x-auto overscroll-x-contain' : ''}`}>
      {cells.map((cell, i) => (
        <Fragment key={cell.key}>
          {i > 0 && <span aria-hidden className="my-[10px] w-[0.5px] shrink-0 bg-[var(--ph-hair)]" />}
          <button
            type="button"
            role="option"
            aria-selected={false}
            aria-label={cell.label}
            // Down, not click: a click would take the focus off the field first and fold the keyboard away under the tap.
            // iOS moves the focus on the mouse-down it makes up from a touch, not on the pointer-down, so both are held:
            // with the field blurred, the strip left with it and the tap fell on nothing (Stockbit picked, "sto" kept).
            {...hold}
            onClick={cell.onPick}
            className={`ph-focus-inset flex min-h-[48px] flex-col items-center justify-center px-2 py-1 text-center active:bg-[var(--ph-fill)] ${scroll ? 'min-w-[56px] shrink-0' : 'min-w-0 flex-1'}`}
          >
            {cell.caption && <span className="w-full truncate text-smallest leading-[14px] text-[var(--ph-ink-3)]">{cell.caption}</span>}
            <span className={`w-full truncate text-subheadline leading-5 text-[var(--ph-ink)]${cell.caption ? ' tabular font-semibold' : ''}`}>{cell.title}</span>
            {cell.detail && <span className="w-full truncate text-smallest leading-[14px] text-[var(--ph-ink-3)]">{cell.detail}</span>}
          </button>
        </Fragment>
      ))}
    </div>
  );
  return createPortal(
    <div
      ref={bar}
      role="listbox"
      aria-label={label}
      className="fixed inset-x-0 z-50 flex flex-col border-t-[0.5px] border-[var(--ph-hair)] bg-[var(--ph-bar)] md:hidden"
      style={{
        bottom: inset + lift,
        backdropFilter: 'saturate(180%) blur(20px)',
        WebkitBackdropFilter: 'saturate(180%) blur(20px)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
        paddingBottom: inset === 0 && lift === 0 ? 'env(safe-area-inset-bottom)' : undefined,
      }}
    >
      {suggestions.length > 0 && (
        // Past three lines the list scrolls up and down, so nothing hides past the edge of the phone.
        <div className="flex max-h-[148px] flex-col gap-[5px] overflow-y-auto overscroll-y-contain px-[6px] pt-[6px] pb-[5px]" data-testid="strip-suggestions">
          {suggestions.map((item) => (
            <button
              key={item.key}
              type="button"
              role="option"
              aria-selected={false}
              aria-label={item.label}
              {...hold}
              onClick={item.onPick}
              className="ph-focus-inset flex min-h-[44px] w-full shrink-0 items-center gap-[8px] rounded-[9px] bg-[var(--ph-surface)] px-[10px] py-[5px] text-left active:bg-[var(--ph-fill)]"
            >
              {item.mark && <span className="shrink-0 text-[var(--ph-ink-3)]">{item.mark}</span>}
              <span className="min-w-0 flex-1 leading-[1.25]">
                <span className="block truncate text-footnote font-medium text-[var(--ph-ink)]">{item.title}</span>
                <span className="block truncate text-smallest text-[var(--ph-ink-3)]">{item.detail}</span>
              </span>
              <span className="tabular shrink-0 text-subheadline font-semibold text-[var(--ph-ink)]">{item.figure}</span>
            </button>
          ))}
        </div>
      )}
      {cells.length > 0 && <div className={suggestions.length > 0 ? 'border-t-[0.5px] border-[var(--ph-hair)]' : undefined}>{row}</div>}
    </div>,
    document.body,
  );
}

import { Check, ChevronLeft, Plus, Search, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { type PointerEvent, type RefObject, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActionMenu } from '../ui/native/ActionMenu';
import { StripRoom, useKeyboardDock, useKeyboardInset } from '../ui/native/KeyboardStrip';
import { KEYPAD_TYPING_ATTR, useKeypadDock } from './keypad-dock';
import { type Detent, landing, listDragHeight, listDragMovesSheet, wheelGrows } from './sheet-detents';
import { SHEET_SEARCH_ROOM, type SheetSearch } from './sheet-search';
import { usePhone, useSideways } from './use-phone';
import { useEscape } from './use-escape';

/** How many sheets are open, so the last one out is the one that gives the page its scrolling back. */
let open = 0;

/**
 * A panel that rises from the bottom of a phone, and sits as a plain dialog on a wider screen.
 *
 * It closes on the backdrop, on Escape, on the ✕ in its corner and, on a phone, by being pulled down — because a
 * sheet that traps someone on a touch screen has no back button to save them. With `dirty`, each of them asks first.
 *
 * Escape goes through `useEscape`, which answers the innermost thing open and nothing else: a keypad inside
 * this sheet takes the press, and the sheet keeps the draft it is holding.
 */
/** The fields that bring the keyboard: not dates, switches, choices or buttons. */
const TEXT_FIELDS = 'input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=date]):not([type=time]):not([type=range]):not([type=file]):not([type=button]):not([type=submit]), textarea';

/** Where iOS pans the page to a focused field: only there are the fields of a medium sheet held back until the sheet has grown. */
/**
 * The locked field a tap in a medium sheet was meant for: the field itself, the field a tapped label names, or the field
 * of the row tapped beside it (a form row's empty stretch focuses its field). Null when the tap was for no locked field.
 */
function lockedFieldOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const locked = (element: Element | null | undefined): HTMLElement | null => (element instanceof HTMLElement && element.dataset.sheetLock ? element : null);
  return locked(target) ?? locked(target.closest('label')?.control) ?? locked(target.closest('[data-text-row]')?.querySelector('[data-sheet-lock]'));
}

const IOS = typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/** How far a sheet's panel runs on below the keyboard's top, under the keys and their bar. */
const BELOW_KEYBOARD = 160;

/** How far a sheet without detents is pulled down before letting go closes it; a flick closes it from less. */
const PULL_CLOSES = 110;

/**
 * A round button in a sheet's header: ✕ or ‹ at the left, ✓ (and a list's ⌕ or ＋) at the right, all one look (owner,
 * 28 Nov 2026, 4b). The circle is the sheet's corner colour, which the sheet sets: a lit surface on a grouped sheet's
 * grey ground, the grey fill on a sheet that is white itself, so the circle always shows.
 */
export const SHEET_CIRCLE = 'ph-focus flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--sheet-corner)] text-[var(--ph-ink)] disabled:opacity-40';

export function Sheet({
  title,
  onClose,
  children,
  grouped = false,
  confirm,
  action,
  heading,
  closeHidden = false,
  back,
  tall = false,
  expanded = false,
  closeOnly = false,
  largeTitle = false,
  dirty = false,
  search,
}: {
  /**
   * The header without the ✓: the sheet's own last row records, as the listed Buy / Sell. Every header is now the one
   * look (✕ at the left, the title in the middle), so this only says there is no ✓ — kept so the callers read as before.
   */
  closeOnly?: boolean;
  /** Was a big left-aligned title with ✕ at the right (the currency list); now drawn in the one look like every sheet. */
  largeTitle?: boolean;
  /**
   * Something typed or chosen in the sheet has not been saved. Closing it then — pulled down, ✕, the scrim or Escape —
   * asks first, with Discard changes and Keep editing, as Apple's own sheets do; without it the sheet just closes.
   */
  dirty?: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /**
   * Lay the sheet on the kit's grouped ground rather than on a surface, so the white groups inside it read as
   * cards — the look the Add a transaction screens were approved in (Option B). A sheet of plain rows keeps the
   * surface.
   */
  grouped?: boolean;
  /**
   * A sheet that saves: ✕ at the left, the title in the middle and ✓ at the right, dim until it can save —
   * the same ✓ a pushed form carries, so the sheet needs no Save button at its foot.
   */
  confirm?: { label: string; disabled?: boolean; run: () => void };
  /** One more button in a plain sheet's header, just before its ✕ — a list sheet's ⌕. */
  action?: ReactNode;
  /** Drawn in the title's place in a plain sheet's header — a search field, which then moves nothing below it. */
  heading?: ReactNode;
  /**
   * The header's ✕ stands down — while a search is open, whose own ✕ is in its field, so the sheet never shows two
   * ✕ at once. The sheet still closes from the scrim, a swipe or Escape.
   */
  closeHidden?: boolean;
  /**
   * A step inside the sheet rather than a sheet of its own: ‹ in the ✕'s place goes back to where it came from,
   * named for a screen reader. With `confirm` the step saves; without it the step is one that picks — a search
   * whose row is the answer — and the ✓'s corner stays empty, so the title still sits in the middle.
   */
  back?: { label: string; run: () => void };
  /**
   * iOS detents: the sheet stands at a height of its own — medium (half the screen) or large — whatever it holds, so
   * switching a tab, searching or stepping inside it never moves its top edge. Dragging the grabber or the header
   * moves it between the two, and well below medium closes it. A short list leaves room below; a long one scrolls.
   */
  tall?: boolean;
  /** Go to large and stay there while true: a search that brings the keyboard, a form that needs the room. */
  expanded?: boolean;
  /**
   * A picker's search, on a phone only (owner, 1 Dec 2026): a pill at the sheet's foot rather than ⌕ in its corner. The
   * sheet then stands at half height with detents, and its list moves the sheet first: pushed up it lifts the sheet to
   * full height before it scrolls, pulled down from its top it brings the sheet back. A tap on the pill hides the title
   * row and brings the keyboard, with the pill on it and a round ✕ beside it that ends the search. A wide screen
   * ignores this, and keeps whatever search the caller draws.
   */
  search?: SheetSearch;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const phone = usePhone();
  const sideways = useSideways();
  // A wide screen (the Mac) draws every sheet as the v1 panel on the right (option C): the page stays in sight and in use.
  const wide = !phone && !sideways;
  /** The search at the foot: a phone's only. */
  const bottom = phone && search ? search : null;
  const searching = !!bottom?.active;
  const detents = (tall || !!search) && phone;
  const [detent, setDetent] = useState<Detent>(expanded ? 'large' : 'medium');
  const [dragged, setDragged] = useState<number | null>(null);
  /** How far a sheet without detents is being pulled down, while a finger is on its grabber or header. */
  const [pull, setPull] = useState<number | null>(null);
  /** Asking whether to throw away what was typed, after a close was asked for with `dirty` set. */
  const [asking, setAsking] = useState(false);
  const isDirty = useRef(dirty);
  isDirty.current = dirty;
  /** Every way out of the sheet comes here: with unsaved changes it asks first. */
  const requestClose = () => {
    if (isDirty.current) setAsking(true);
    else onClose();
  };
  useEffect(() => {
    if (expanded) setDetent('large');
  }, [expanded]);
  /*
   * A field in a medium sheet. At half height the keyboard would cover it, and iOS then pans the whole page up to show
   * it, taking the sheet away with it. So the way Paid with's search works is given to every typed field: a tap on it
   * first takes the sheet to large, and only once it stands there is the field focused and the keyboard brought; when
   * the field is left, the sheet comes back to medium. Until then the fields of a medium sheet are read-only, which
   * is what stops iOS focusing (and panning to) one before the sheet has made room. A field already focused as the
   * sheet opens (typing straight away) opens it at large instead.
   */
  const grown = useRef(false);
  useEffect(() => {
    if (!detents || !IOS) return;
    const here = panel.current;
    if (here && document.activeElement instanceof Element && here.contains(document.activeElement) && document.activeElement.matches(TEXT_FIELDS)) setDetent('large');
    // Once, as the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const here = panel.current;
    if (!here || !detents || !IOS) return;
    const fields = () => Array.from(here.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TEXT_FIELDS));
    if (detent === 'large') {
      for (const field of fields()) {
        if (field.dataset.sheetLock) {
          field.readOnly = false;
          delete field.dataset.sheetLock;
        }
      }
      return;
    }
    const lock = () => {
      for (const field of fields()) {
        if (document.activeElement !== field && !field.readOnly) {
          field.readOnly = true;
          field.dataset.sheetLock = '1';
        }
      }
    };
    lock();
    const watch = new MutationObserver(lock);
    watch.observe(here, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [detent, detents]);
  const px = (d: Detent) => (d === 'large' ? window.innerHeight * 0.92 : window.innerHeight * 0.5);
  /*
   * A phone sheet with no detents is pulled down to close, as every iOS sheet is: it follows the finger down from its
   * grabber or header, and let go far enough down (or flicked) it closes; let go sooner, it springs back.
   */
  const onPull = (e: PointerEvent<HTMLDivElement>) => {
    const d = { y: e.clientY, last: e.clientY, at: e.timeStamp, prevY: e.clientY, prevAt: e.timeStamp, moving: false };
    const move = (event: globalThis.PointerEvent) => {
      if (!d.moving && Math.abs(event.clientY - d.y) < 6) return;
      d.moving = true;
      d.prevY = d.last;
      d.prevAt = d.at;
      d.last = event.clientY;
      d.at = event.timeStamp;
      setPull(Math.max(0, event.clientY - d.y));
    };
    const up = (event: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!d.moving) return;
      const distance = event.clientY - d.y;
      const velocity = (d.last - d.prevY) / Math.max(1, d.at - d.prevAt);
      setPull(null);
      if (distance > PULL_CLOSES || (velocity > 0.5 && distance > 24)) requestClose();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!phone) return;
    if (!detents) {
      onPull(e);
      return;
    }
    const height = panel.current?.getBoundingClientRect().height ?? px(detent);
    const d = { y: e.clientY, start: height, last: e.clientY, at: e.timeStamp, prevY: e.clientY, prevAt: e.timeStamp, moving: false };
    // Followed on the window, so a finger that leaves the header mid-drag still drags; a tap on ⌕ or ✕ stays a tap,
    // since nothing happens until the finger has really moved.
    const move = (event: globalThis.PointerEvent) => {
      if (!d.moving && Math.abs(event.clientY - d.y) < 6) return;
      d.moving = true;
      d.prevY = d.last;
      d.prevAt = d.at;
      d.last = event.clientY;
      d.at = event.timeStamp;
      setDragged(Math.min(px('large') + 24, Math.max(80, d.start - (event.clientY - d.y))));
    };
    const up = (event: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!d.moving) return;
      const height = d.start - (event.clientY - d.y);
      // The last two samples give the speed the finger was moving at when it let go.
      const velocity = (d.last - d.prevY) / Math.max(1, d.at - d.prevAt);
      const to = landing({ height, velocity, medium: px('medium'), large: px('large') });
      setDragged(null);
      if (to === 'close') requestClose();
      else setDetent(expanded ? 'large' : to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  // Only a tap that both starts and ends on the scrim closes the sheet: a drag let go of outside the sheet does not.
  const scrimDown = useRef(false);

  /*
   * The search at the foot. A tap on its pill hides the title row and stands the sheet at large for the keyboard; its
   * round ✕ empties it, puts the keyboard away and brings the sheet back to the height it had before.
   */
  const searchField = useRef<HTMLInputElement>(null);
  const beforeSearch = useRef<Detent>('medium');
  const startSearch = () => {
    if (!bottom || bottom.active) return;
    beforeSearch.current = detent;
    setDetent('large');
    bottom.onActive(true);
  };
  const endSearch = () => {
    if (!bottom) return;
    bottom.onChange('');
    bottom.onActive(false);
    searchField.current?.blur();
    if (!expanded) setDetent(beforeSearch.current);
  };

  /*
   * A picker's list moves the sheet before it scrolls, as on iOS: at half height a push up lifts the sheet with the
   * finger, and past full height the same push scrolls the list on; at full height a pull down from the list's top
   * brings the sheet down, to half height or, pulled far enough, closed. Let go, it lands as a dragged grabber does.
   * A wheel turned down at half height grows it to full. While searching the list only scrolls, and any scroll puts
   * the keyboard away so the rows it covered can be reached. Read through a ref, so the listeners are added once.
   */
  const live = useRef({ detent, searching, expanded, close: requestClose });
  live.current = { detent, searching, expanded, close: requestClose };
  const hasBottom = bottom !== null;
  useEffect(() => {
    const here = panel.current;
    if (!here || !hasBottom) return;
    const notList = (target: EventTarget | null) => target instanceof Element && !!target.closest('[data-sheet-search], [data-testid="sheet-drag"]');
    const keyboardAway = () => {
      if (document.activeElement === searchField.current) searchField.current?.blur();
    };
    type Drag = { x: number; y: number; mode: 'undecided' | 'sheet' | 'list'; start: number; anchor: number; height: number; scroll: number; last: number; at: number; prevY: number; prevAt: number };
    let drag: Drag | null = null;
    const toSheet = (d: Drag, y: number) => {
      d.mode = 'sheet';
      d.start = here.getBoundingClientRect().height;
      d.anchor = y;
    };
    const start = (e: TouchEvent) => {
      const touch = e.touches[0];
      drag = e.touches.length === 1 && touch && !notList(e.target) ? { x: touch.clientX, y: touch.clientY, mode: 'undecided', start: 0, anchor: 0, height: 0, scroll: 0, last: touch.clientY, at: e.timeStamp, prevY: touch.clientY, prevAt: e.timeStamp } : null;
    };
    const move = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!drag || !touch) return;
      const { detent, searching } = live.current;
      if (searching) keyboardAway();
      if (drag.mode === 'undecided') {
        const dx = touch.clientX - drag.x;
        const dy = touch.clientY - drag.y;
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        if (Math.abs(dy) > Math.abs(dx) && !searching && listDragMovesSheet({ detent, scrollTop: here.scrollTop, dy })) toSheet(drag, touch.clientY);
        else drag.mode = 'list';
      } else if (drag.mode === 'list' && !searching && e.cancelable && here.scrollTop <= 0 && touch.clientY > drag.last) {
        // Scrolled back to the top and still pulled down: the sheet takes over from there.
        toSheet(drag, touch.clientY);
      }
      if (drag.mode === 'sheet') {
        if (e.cancelable) e.preventDefault();
        const next = listDragHeight({ start: drag.start, up: drag.anchor - touch.clientY, large: px('large') });
        drag.height = next.height;
        drag.scroll = next.scroll;
        setDragged(next.height);
        if (next.scroll > 0) here.scrollTop = next.scroll;
      }
      drag.prevY = drag.last;
      drag.prevAt = drag.at;
      drag.last = touch.clientY;
      drag.at = e.timeStamp;
    };
    const end = () => {
      const d = drag;
      drag = null;
      if (!d || d.mode !== 'sheet') return;
      const velocity = (d.last - d.prevY) / Math.max(1, d.at - d.prevAt);
      // Pushed on past full height, the list has scrolled: the sheet stays at full height under it.
      const to = d.scroll > 0 ? 'large' : landing({ height: d.height, velocity, medium: px('medium'), large: px('large') });
      setDragged(null);
      if (to === 'close') live.current.close();
      else setDetent(live.current.expanded ? 'large' : to);
    };
    const wheel = (e: WheelEvent) => {
      if (notList(e.target)) return;
      const { detent, searching } = live.current;
      if (searching) keyboardAway();
      else if (wheelGrows({ detent, deltaY: e.deltaY })) {
        e.preventDefault();
        setDetent('large');
      }
    };
    here.addEventListener('touchstart', start, { passive: true });
    here.addEventListener('touchmove', move, { passive: false });
    here.addEventListener('touchend', end);
    here.addEventListener('touchcancel', end);
    here.addEventListener('wheel', wheel, { passive: false });
    return () => {
      here.removeEventListener('touchstart', start);
      here.removeEventListener('touchmove', move);
      here.removeEventListener('touchend', end);
      here.removeEventListener('touchcancel', end);
      here.removeEventListener('wheel', wheel);
    };
    // px reads the window afresh each time; everything else comes through `live`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasBottom]);

  /*
   * The keyboard is the sheet's to make room for, not WebKit's. Left to itself, iOS scrolls the window to reveal a
   * field it focuses — but only a field its own heuristic agrees to reveal, and the window is not what holds the
   * sheet: the sheet is fixed to the bottom of the layout viewport, which the keyboard covers. A field WebKit chose
   * to reveal dragged the whole sheet up with the window; one it passed over left the sheet under the keyboard. The
   * currency code was one: a field one code wide that selects its own text as it takes the focus, beside an amount
   * field on the same row that WebKit did reveal.
   *
   * So the sheet's rows make room under them by however much of the window the keyboard still covers — what WebKit
   * already scrolled is not counted twice, since the inset is read from where the window was left — and a field
   * focused in it is scrolled into the sheet's own view. Every field in a sheet then behaves the same, whatever
   * kind of field it is. On a desktop there is no keyboard, the inset is zero, and nothing here moves.
   */
  const keyboard = useKeyboardInset();
  const view = typeof window === 'undefined' ? null : window.visualViewport;
  const riding = !detents && keyboard > 0 && view !== null && window.innerWidth < 768;

  /*
   * A strip of figures riding on the keyboard (KeyboardStrip) covers the sheet's foot too, above the keys: the budget
   * sheet's Every row sat under it (owner, 27 Nov 2026). Each strip drawn in this sheet reports its height, and the rows
   * make that much more room under them, so the sheet grows above the strip, or scrolls clear of it once it is as tall
   * as it can be.
   */
  const strips = useRef(new Map<object, number>());
  const [strip, setStrip] = useState(0);
  /*
   * The room changes only between taps. A strip comes and goes with a field's focus, which moves in the middle of a
   * tap (on its mouse-down): the sheet changing height there moved ✓ out from under the finger before the tap's click,
   * and Save budget did nothing. So a change waits until no press is held, and then until the tap has landed.
   */
  const pressed = useRef(false);
  const settling = useRef<number | undefined>(undefined);
  const settleStrip = useCallback(() => {
    if (pressed.current) return;
    window.clearTimeout(settling.current);
    settling.current = window.setTimeout(() => setStrip(Math.max(0, ...strips.current.values())), 0);
  }, []);
  const stripRoom = useCallback(
    (key: object, px: number) => {
      if (px > 0) strips.current.set(key, px);
      else strips.current.delete(key);
      settleStrip();
    },
    [settleStrip],
  );
  useEffect(() => {
    const down = () => {
      pressed.current = true;
    };
    const up = () => {
      pressed.current = false;
      settleStrip();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.clearTimeout(settling.current);
    };
  }, [settleStrip]);

  const reveal = (field: Element | null) => {
    if ((keyboard === 0 && strip === 0) || !(field instanceof HTMLElement) || field === panel.current || !panel.current?.contains(field)) return;
    // The search at the foot stands on the keyboard by itself; there is nothing to scroll to.
    if (field.closest('[data-sheet-search]')) return;
    // `nearest` moves the sheet's list only as far as the field needs. The panel's scroll padding is what the keyboard and
    // its strip cover, and the stylesheet's scroll margin keeps the row after the field in view as well.
    field.scrollIntoView({ block: 'nearest' });
  };
  useEffect(() => {
    // The keyboard arriving (or changing height) after the field took the focus: reveal the field once it has.
    reveal(document.activeElement);
    // Only the keyboard's height, and the strip's over it, decide this: the field is read fresh from the document each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyboard, strip]);

  /*
   * The phone's keypad is the app's own keyboard, and the browser does not count it as one: the visual viewport stays
   * whole while it is up, so `keyboard` reads 0. In a sheet at half height the dock then covered the amount it typed
   * into. So the sheet makes the same room for the dock (app/keypad-dock.ts): it stands at large, its rows run on under
   * the keys, and the figure being typed is scrolled clear of the dock's top. Measured against the dock itself, not
   * with `scrollIntoView`, which counts a row as in view while it sits under a fixed dock; and again once the sheet
   * has finished growing to large, which moves the row.
   */
  const dock = useKeypadDock();
  useEffect(() => {
    const here = panel.current;
    if (dock === 0 || !here) return;
    const clear = () => {
      const field = here.querySelector(`[${KEYPAD_TYPING_ATTR}]`);
      if (!(field instanceof HTMLElement)) return;
      const row = field.getBoundingClientRect();
      const top = window.innerHeight - dock;
      // A little air between the row and the keys, as iOS leaves above its own keyboard.
      const covered = row.bottom + 12 - top;
      if (covered > 0) here.scrollTop += covered;
      // Never scrolled up past the sheet's own top either.
      const above = here.getBoundingClientRect().top + 8 - row.top;
      if (above > 0) here.scrollTop -= above;
    };
    const frame = requestAnimationFrame(clear);
    const settled = window.setTimeout(clear, 340);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settled);
    };
  }, [dock]);
  /** What covers the foot of the screen: the keyboard, or the keypad in its place. */
  const covered = Math.max(keyboard, dock);
  /** How far up from the panel's foot its rows are hidden: under the keyboard (or past it) and under a strip on it. */
  const hidden = (riding ? BELOW_KEYBOARD : covered) + strip;
  /** The search pill's strip at the foot, which the rows also leave room for. */
  const footRoom = bottom ? SHEET_SEARCH_ROOM : 0;

  useEscape(requestClose);

  /*
   * While a sheet is open the page is not to move: the sheet is fixed to the layout viewport, so a page iOS has panned
   * up (to reveal a field it thinks the keyboard covers) carries the sheet up with it and away from its fields. The
   * pan is put back as soon as it is seen.
   */
  useEffect(() => {
    const view = window.visualViewport;
    if (!view || !IOS) return;
    const settle = () => {
      if (view.offsetTop > 0 || window.scrollY > 0) window.scrollTo(0, 0);
    };
    view.addEventListener('scroll', settle);
    view.addEventListener('resize', settle);
    window.addEventListener('scroll', settle);
    return () => {
      view.removeEventListener('scroll', settle);
      view.removeEventListener('resize', settle);
      window.removeEventListener('scroll', settle);
    };
  }, []);

  useEffect(() => {
    // The page behind must not scroll while a sheet is over it. Counted, so two sheets open at once
    // cannot leave the page locked when only one of them closes.
    open += 1;
    if (!wide) document.body.style.overflow = 'hidden';
    // The sheet takes the focus unless a field inside it already asked for it first (a cap typed straight away): this
    // effect runs after its children's autoFocus, and focusing the panel here would take the keyboard away again.
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    return () => {
      open -= 1;
      if (open <= 0) {
        open = 0;
        document.body.style.overflow = '';
      }
    };
    // Once, for as long as this sheet is on screen: the count is of sheets, not of renders.
  }, []);

  /** The header's left button: ‹ for a step that goes back, ✕ otherwise, none while a search field has its own ✕. */
  const left = back ? (
    <button type="button" onClick={back.run} aria-label={back.label} className={SHEET_CIRCLE}>
      <ChevronLeft size={22} aria-hidden />
    </button>
  ) : closeHidden ? null : (
    <button type="button" onClick={requestClose} aria-label="Close" className={SHEET_CIRCLE}>
      <X size={18} aria-hidden />
    </button>
  );

  if (wide) {
    return createPortal(
      <div
        ref={panel}
        role="dialog"
        aria-modal="false"
        aria-label={title}
        tabIndex={-1}
        data-testid="sheet-panel"
        className="mk mk-panel fixed top-[var(--desk-bar)] right-[14px] bottom-[14px] z-30 flex w-[410px] max-w-[calc(100vw-28px)] flex-col overflow-hidden rounded-[22px] bg-[var(--mk-panel)] text-[var(--mk-ink)] shadow-[var(--mk-panel-shadow)] outline-none"
      >
        <div className="flex shrink-0 items-start gap-[8px] px-[22px] pt-[20px] pb-[10px]">
          {back && (
            <button
              type="button"
              onClick={back.run}
              aria-label={back.label}
              className="-ml-[6px] flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[var(--mk-blue)] hover:bg-[var(--mk-pill)]"
            >
              <ChevronLeft size={20} aria-hidden />
            </button>
          )}
          {heading && !confirm && !back && !closeOnly && !largeTitle ? (
            <div className="min-w-0 flex-1">{heading}</div>
          ) : (
            <h2 className="min-w-0 flex-1 pt-[1px] text-[22px] leading-[28px] font-extrabold tracking-[-0.2px] break-words">{title}</h2>
          )}
          {!confirm && !back && !closeOnly && action}
          {!closeHidden && (
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close"
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[var(--mk-pill)] text-[var(--mk-ink-2)] hover:bg-[var(--mk-pill-hover)]"
            >
              <X size={15} aria-hidden />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-[22px] pb-[16px]">{children}</div>
        {confirm && (
          <div className="flex shrink-0 items-center justify-end gap-[10px] px-[22px] pt-[10px] pb-[16px]">
            <button type="button" onClick={requestClose} className="inline-flex h-[34px] items-center rounded-full bg-[var(--mk-pill)] px-[16px] text-[13.5px] font-semibold hover:bg-[var(--mk-pill-hover)]">
              Cancel
            </button>
            <button
              type="button"
              onClick={confirm.run}
              disabled={confirm.disabled}
              aria-label={confirm.label}
              className="inline-flex h-[34px] items-center rounded-full bg-[var(--mk-blue)] px-[18px] text-[13.5px] font-semibold text-white hover:bg-[var(--mk-blue-hover)] disabled:opacity-35"
            >
              {confirm.label}
            </button>
          </div>
        )}
        {asking && (
          <ActionMenu
            label="Unsaved changes"
            testId="discard-changes-menu"
            cancelLabel="Keep editing"
            choices={[{ key: 'discard', label: 'Discard changes', destructive: true, testId: 'discard-changes', run: onClose }]}
            onClose={() => setAsking(false)}
          />
        )}
      </div>,
      document.body,
    );
  }

  // Drawn into the body, not where the sheet is used: a page with a transformed ancestor (a card's page coming up, a
  // sliding column) would otherwise become the containing block of this fixed overlay, and the sheet would stop short
  // of the screen's edges.
  return createPortal(
    <div
      className="fixed inset-x-0 z-30 flex items-end justify-center bg-[var(--ph-scrim)] md:items-center"
      // A sheet as tall as its rows, with the keyboard up: the overlay is the part of the page showing above the keyboard
      // (the window may have been scrolled to reveal the field, which a fixed box does not follow) and runs on below it
      // by BELOW_KEYBOARD, which the panel fills, so its colour reaches under the keyboard's own top bar and no page shows.
      style={riding ? { top: view!.offsetTop, height: view!.height + BELOW_KEYBOARD } : { top: 0, bottom: 0 }}
      onPointerDown={(e) => {
        scrimDown.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && scrimDown.current) requestClose();
        scrimDown.current = false;
      }}
      role="presentation"
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        // Focus moving from one field to the next while the keyboard is already up: the next one is revealed too.
        onFocus={(event) => reveal(event.target)}
        onClickCapture={(event) => {
          const field = lockedFieldOf(event.target);
          if (!field) return;
          // A tap on a field of a medium sheet: the sheet stands up, and the field is unlocked and focused here, inside the
          // tap. iOS brings the keyboard only for a focus made while handling the tap itself: a focus from a timer
          // afterwards (as this once waited for the sheet to stand) left the field without a keyboard, so it could not be
          // typed in at all. Blurred first, since iOS may already have focused the read-only field, and a focus on an
          // element already focused does nothing.
          // The search at the foot is the sheet's own to end (its ✕): leaving its field by a scroll keeps the sheet up.
          if (!field.closest('[data-sheet-search]')) grown.current = true;
          setDetent('large');
          if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.readOnly = false;
          delete field.dataset.sheetLock;
          if (document.activeElement === field) field.blur();
          field.focus({ preventScroll: true });
        }}
        onBlur={(event) => {
          if (!grown.current) return;
          const next = event.relatedTarget;
          if (next instanceof Element && panel.current?.contains(next) && next.matches(TEXT_FIELDS)) return;
          // The field is left: the sheet comes back to medium, unless another field has taken the focus meanwhile.
          window.setTimeout(() => {
            const now = document.activeElement;
            if (now instanceof Element && panel.current?.contains(now) && now.matches(TEXT_FIELDS)) return;
            grown.current = false;
            if (!expanded) setDetent('medium');
          }, 120);
        }}
        className={`${detents ? (dragged === null ? 'transition-[height] duration-300 ease-out' : '') : `${tall ? 'h-[85dvh] md:h-[80dvh]' : ''} ${pull === null ? 'transition-transform duration-300 ease-out' : ''}`} ${detents ? '' : 'max-h-[85dvh]'} w-full ${bottom && detent === 'medium' && covered === 0 ? 'overflow-y-hidden' : 'overflow-y-auto'} ${bottom ? 'overscroll-y-contain' : ''} rounded-t-2xl ${grouped ? 'bg-[var(--ph-ground)]' : 'bg-[var(--ph-surface)]'} p-4 text-[var(--ph-ink)] shadow-xl outline-none md:max-w-2xl md:rounded-2xl`}
        style={{
          /*
           * The sheet keeps its place and its height when the keyboard comes, as an iOS sheet does: the keyboard rises
           * over its lower part, and the rows make room under them by the keyboard's height, so the last field can be
           * scrolled above it. Lifting the whole sheet onto the keyboard instead left a band of the page behind showing
           * between the two whenever the measured keyboard ran taller than the one drawn.
           */
          // A strip at the foot with no keyboard under it already counts the home indicator's room in its own height.
          // The search at the foot takes its own room too, so the list's last row can be scrolled clear of it.
          paddingBottom: hidden > 0 ? `calc(1rem + ${hidden + footRoom}px)` : `calc(1rem + ${footRoom}px + env(safe-area-inset-bottom))`,
          // What a field is scrolled clear of when it is revealed: the part of the panel the keyboard and the strip cover.
          scrollPaddingBottom: hidden + footRoom > 0 ? `${hidden + footRoom}px` : undefined,
          // Riding the keyboard, the sheet is never taller than the part of the window above it (and the room it runs on
          // below): a taller one went off the top of the screen, ✕ and ✓ with it, rather than scrolling.
          ...(riding ? { maxHeight: `min(85dvh, ${view!.height + BELOW_KEYBOARD - 8}px)` } : {}),
          // With the keyboard (or the keypad) up a sheet with detents stands at large, so what it holds has room above the keys.
          ...(detents ? { height: dragged ?? (detent === 'large' || covered > 0 ? '92dvh' : '50dvh') } : {}),
          // Pulled down by its grabber or header, a sheet without detents follows the finger.
          ...(pull ? { transform: `translateY(${pull}px)` } : {}),
          // The colour of the header's round buttons (SHEET_CIRCLE): they always stand off the sheet's own ground.
          ['--sheet-corner' as string]: grouped ? 'var(--ph-corner)' : 'var(--ph-fill)',
          // The sheet's own ground, which the rows fade to under the search pill at its foot.
          ['--sheet-ground' as string]: grouped ? 'var(--ph-ground)' : 'var(--ph-surface)',
        }}
        data-detent={detents ? detent : undefined}
      >
        {/* The grabber and the header are where the sheet is pulled: between its detents, or down to close, as on iOS. */}
        <div onPointerDown={onDown} className={phone ? 'touch-none' : undefined} data-testid="sheet-drag">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--ph-chevron)] md:hidden" aria-hidden />
          {/*
           * One header for every sheet (owner, 28 Nov 2026, 4b): ✕ at the left in a round button (‹ when the sheet is a
           * step that goes back), the title in the middle, and at the right ✓ for a sheet that saves, in the same round
           * button, or a list's ⌕ and ＋. A search field drawn in the title's place spans the header instead.
           */}
          {/* While the search at the foot is in use the title row goes, so the results start under the grabber. */}
          {!searching && (
          <div className="mb-3 flex min-h-11 items-center gap-2">
            {(left || !heading) && <div className={heading ? 'shrink-0' : 'flex flex-1 basis-0 items-center justify-start'}>{left}</div>}
            {heading ? (
              <div className="min-w-0 flex-1">{heading}</div>
            ) : (
              <h2 className="min-w-0 truncate text-center text-title">{title}</h2>
            )}
            <div className={heading ? 'flex shrink-0 items-center gap-2' : 'flex flex-1 basis-0 items-center justify-end gap-2'}>
              {action}
              {confirm && (
                <button type="button" onClick={confirm.run} disabled={confirm.disabled} aria-label={confirm.label} className={SHEET_CIRCLE}>
                  <Check size={20} aria-hidden />
                </button>
              )}
            </div>
          </div>
          )}
        </div>
        <StripRoom.Provider value={stripRoom}>{children}</StripRoom.Provider>
        {bottom && <FootSearch search={bottom} field={searchField} onStart={startSearch} onEnd={endSearch} />}
      </div>
      {asking && (
        <ActionMenu
          label="Unsaved changes"
          testId="discard-changes-menu"
          cancelLabel="Keep editing"
          choices={[{ key: 'discard', label: 'Discard changes', destructive: true, testId: 'discard-changes', run: onClose }]}
          onClose={() => setAsking(false)}
        />
      )}
    </div>,
    document.body,
  );
}

/**
 * Whether what a sheet's form holds has moved from what it opened with: the `dirty` a sheet passes, so closing it with
 * something typed asks first. The values are compared as they were on the sheet's first render, whatever happens later.
 */
export function useChanged(values: readonly unknown[]): boolean {
  const now = JSON.stringify(values);
  const first = useRef(now);
  return now !== first.current;
}

/** The see-through look the foot's pill and its round ✕ share. */
const GLASS = 'border-[0.5px] border-[var(--ph-hair)] bg-[var(--ph-chrome)] shadow-[0_2px_12px_rgb(0_0_0/0.10)] backdrop-blur-xl';

/**
 * The search at a picker sheet's foot on a phone (`Sheet`'s `search`): a see-through pill always there, floating over the
 * list, whose rows scroll on under it (owner's 2a, 1 Dec 2026). Tapped, it stands on the keyboard with a round ✕ beside
 * it that ends the search; an ⓧ inside it empties what is typed and keeps the keyboard.
 */
function FootSearch({ search, field, onStart, onEnd }: { search: SheetSearch; field: RefObject<HTMLInputElement | null>; onStart: () => void; onEnd: () => void }) {
  const { inset, shown } = useKeyboardDock();
  // A press on the ⓧ keeps the focus in the field, so the keyboard stays up while what was typed goes.
  const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();
  return (
    <div
      data-sheet-search
      className="pointer-events-none fixed inset-x-0 z-10 flex items-center gap-2 px-4 pt-2"
      style={{
        bottom: shown ? inset : 0,
        paddingBottom: shown ? 8 : 'calc(8px + env(safe-area-inset-bottom))',
        // The rows fade a little as they pass under the pill, as under an iOS floating bar.
        background: 'linear-gradient(to bottom, transparent, color-mix(in srgb, var(--sheet-ground) 70%, transparent))',
      }}
    >
      <label
        className={`pointer-events-auto flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full px-4 ${GLASS}`}
      >
        <Search size={17} className="shrink-0 text-[var(--ph-ink-3)]" aria-hidden />
        <input
          ref={field}
          type="search"
          value={search.value}
          onChange={(event) => search.onChange(event.target.value)}
          onFocus={onStart}
          placeholder={search.placeholder ?? 'Search'}
          aria-label={search.label}
          autoComplete="off"
          enterKeyHint={search.enterKeyHint ?? 'search'}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            // Enter runs the list's own answer to it, or else just puts the keyboard away over the results.
            if (search.onEnter) search.onEnter();
            else event.currentTarget.blur();
          }}
          className="min-w-0 flex-1 bg-transparent text-body text-[var(--ph-ink)] placeholder:text-[var(--ph-ink-3)] focus:outline-none [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-cancel-button]:appearance-none"
        />
        {search.value && (
          <button
            type="button"
            aria-label="Clear search"
            onPointerDown={keepFocus}
            onMouseDown={keepFocus}
            onClick={() => search.onChange('')}
            className="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center"
          >
            <span aria-hidden className="flex h-[17px] w-[17px] items-center justify-center rounded-full bg-[var(--ph-ink-3)] text-[var(--ph-surface)]">
              <X size={11} strokeWidth={3} />
            </span>
          </button>
        )}
      </label>
      {search.active && (
        <button
          type="button"
          aria-label="Close search"
          onClick={onEnd}
          className={`ph-focus pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--ph-ink)] ${GLASS}`}
        >
          <X size={18} aria-hidden />
        </button>
      )}
    </div>
  );
}

/**
 * ⌕ at the right of a list sheet's header on a wide screen: the way a search is asked for, so no field sits on the list
 * until then (Paid with, Select category). The same round button as the ✕. A phone has no ⌕: its search is the pill at
 * the sheet's foot (`Sheet`'s `search`).
 */
export function SheetSearchButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  const phone = usePhone();
  // While the search bar shows it stands in for the magnifier; the bar's own ✕ closes the search and brings this back.
  if (open || phone) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Search"
      aria-pressed={open}
      className={SHEET_CIRCLE}
    >
      <Search size={18} aria-hidden />
    </button>
  );
}

/** ＋ in a list sheet's header, before its ⌕: the way to make the thing the list is short of. The same round button. */
export function SheetAddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className={SHEET_CIRCLE}>
      <Plus size={20} aria-hidden />
    </button>
  );
}

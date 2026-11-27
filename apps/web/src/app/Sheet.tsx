import { Check, ChevronLeft, Plus, Search, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { type PointerEvent, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StripRoom, useKeyboardInset } from '../ui/native/KeyboardStrip';
import { KEYPAD_TYPING_ATTR, useKeypadDock } from './keypad-dock';
import { type Detent, landing } from './sheet-detents';
import { usePhone, useSideways } from './use-phone';
import { useEscape } from './use-escape';

/** How many sheets are open, so the last one out is the one that gives the page its scrolling back. */
let open = 0;

/**
 * A panel that rises from the bottom of a phone, and sits as a plain dialog on a wider screen.
 *
 * It closes on the backdrop, on Escape and on the button in its corner — three ways out, because a
 * sheet that traps someone on a touch screen has no back button to save them.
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
}: {
  /** The saving-sheet header (✕, centred title) without the ✓: the sheet's own last row records, as the listed Buy / Sell. */
  closeOnly?: boolean;
  /** A big left-aligned title with a round ✕ at the right, as an iOS list sheet draws its header (the currency list). */
  largeTitle?: boolean;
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
}) {
  const panel = useRef<HTMLDivElement>(null);
  const phone = usePhone();
  const sideways = useSideways();
  // A wide screen (the Mac) draws every sheet as the v1 panel on the right (option C): the page stays in sight and in use.
  const wide = !phone && !sideways;
  const detents = tall && phone;
  const [detent, setDetent] = useState<Detent>(expanded ? 'large' : 'medium');
  const [dragged, setDragged] = useState<number | null>(null);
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
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!detents) return;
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
      if (to === 'close') onClose();
      else setDetent(expanded ? 'large' : to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  // Only a tap that both starts and ends on the scrim closes the sheet: a drag let go of outside the sheet does not.
  const scrimDown = useRef(false);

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

  useEscape(onClose);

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
              onClick={onClose}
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
            <button type="button" onClick={onClose} className="inline-flex h-[34px] items-center rounded-full bg-[var(--mk-pill)] px-[16px] text-[13.5px] font-semibold hover:bg-[var(--mk-pill-hover)]">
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
        if (e.target === e.currentTarget && scrimDown.current) onClose();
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
          grown.current = true;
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
        className={`${detents ? (dragged === null ? 'transition-[height] duration-300 ease-out' : '') : tall ? 'h-[85dvh] md:h-[80dvh]' : ''} ${detents ? '' : 'max-h-[85dvh]'} w-full overflow-y-auto rounded-t-2xl ${grouped ? 'bg-[var(--ph-ground)]' : 'bg-[var(--ph-surface)]'} p-4 text-[var(--ph-ink)] shadow-xl outline-none md:max-w-2xl md:rounded-2xl`}
        style={{
          /*
           * The sheet keeps its place and its height when the keyboard comes, as an iOS sheet does: the keyboard rises
           * over its lower part, and the rows make room under them by the keyboard's height, so the last field can be
           * scrolled above it. Lifting the whole sheet onto the keyboard instead left a band of the page behind showing
           * between the two whenever the measured keyboard ran taller than the one drawn.
           */
          // A strip at the foot with no keyboard under it already counts the home indicator's room in its own height.
          paddingBottom: hidden > 0 ? `calc(1rem + ${hidden}px)` : 'calc(1rem + env(safe-area-inset-bottom))',
          // What a field is scrolled clear of when it is revealed: the part of the panel the keyboard and the strip cover.
          scrollPaddingBottom: hidden > 0 ? `${hidden}px` : undefined,
          // Riding the keyboard, the sheet is never taller than the part of the window above it (and the room it runs on
          // below): a taller one went off the top of the screen, ✕ and ✓ with it, rather than scrolling.
          ...(riding ? { maxHeight: `min(85dvh, ${view!.height + BELOW_KEYBOARD - 8}px)` } : {}),
          // With the keyboard (or the keypad) up a sheet with detents stands at large, so what it holds has room above the keys.
          ...(detents ? { height: dragged ?? (detent === 'large' || covered > 0 ? '92dvh' : '50dvh') } : {}),
        }}
        data-detent={detents ? detent : undefined}
      >
        {/* The grabber and the header are where the sheet is dragged between its detents, as on iOS. */}
        <div onPointerDown={onDown} className={detents ? 'touch-none' : undefined} data-testid="sheet-drag">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--ph-chevron)] md:hidden" aria-hidden />
        {largeTitle && !confirm && !back && !closeOnly ? (
          <div className="mb-3 flex min-h-11 items-center justify-between gap-3">
            <h2 className="flex-1 text-[34px] font-bold leading-[41px] tracking-[-0.01em]">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="ph-focus flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-[0.5px] border-[var(--ph-hair)] bg-[var(--ph-surface)] text-[var(--ph-ink)] shadow-sm"
            >
              <X size={20} strokeWidth={1.8} absoluteStrokeWidth aria-hidden />
            </button>
          </div>
        ) : confirm || back || closeOnly ? (
          <div className="mb-3 flex items-center gap-3">
            <button
              type="button"
              onClick={back ? back.run : onClose}
              aria-label={back ? back.label : 'Close'}
              className="ph-focus flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--ph-corner)] text-[var(--ph-ink)]"
            >
              {back ? <ChevronLeft size={22} aria-hidden /> : <X size={18} aria-hidden />}
            </button>
            <h2 className="flex-1 text-center text-base font-semibold">{title}</h2>
            {confirm ? (
              <button
                type="button"
                onClick={confirm.run}
                disabled={confirm.disabled}
                aria-label={confirm.label}
                className="ph-focus flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--ph-corner)] text-[var(--ph-ink)] disabled:opacity-40"
              >
                <Check size={20} aria-hidden />
              </button>
            ) : (
              <span aria-hidden className="h-11 w-11 shrink-0" />
            )}
          </div>
        ) : (
          <div className="-mt-1 mb-1 flex min-h-11 items-center justify-between gap-3">
            {heading ? <div className="min-w-0 flex-1">{heading}</div> : <h2 className="flex-1 text-base font-semibold">{title}</h2>}
            {/* The header's buttons sit side by side with no gap, as iOS bar buttons do: each is its own 44 px target. */}
            <div className="-mr-2 flex shrink-0 items-center">
              {action}
              {!closeHidden && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--ph-ink-3)] hover:bg-[var(--ph-fill)]"
                >
                  {/* Drawn larger than ⌕ on purpose: ✕ fills half its box, ⌕ three quarters, so at one size the ✕ looks
                      a third smaller. Same stroke in pixels on both. */}
                  <X size={24} strokeWidth={1.7} absoluteStrokeWidth aria-hidden />
                </button>
              )}
            </div>
          </div>
        )}
        </div>
        <StripRoom.Provider value={stripRoom}>{children}</StripRoom.Provider>
      </div>
    </div>,
    document.body,
  );
}

/**
 * ⌕ in a list sheet's header, beside its ✕: the way a search is asked for, so no field sits on the list until then
 * (Paid with, Select category). Drawn like the ✕, filled while the search is open.
 */
export function SheetSearchButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  // While the search bar shows it stands in for the magnifier; the bar's own ✕ closes the search and brings this back.
  if (open) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Search"
      aria-pressed={open}
      className={`flex h-11 w-11 items-center justify-center rounded-xl ${open ? 'bg-[var(--ph-fill)] text-[var(--ph-ink)]' : 'text-[var(--ph-ink-3)] hover:bg-[var(--ph-fill)]'}`}
    >
      <Search size={17} strokeWidth={1.7} absoluteStrokeWidth aria-hidden />
    </button>
  );
}

/** ＋ in a list sheet's header, before its ⌕: the way to make the thing the list is short of. Drawn like the ⌕. */
export function SheetAddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--ph-ink-3)] hover:bg-[var(--ph-fill)]">
      <Plus size={21} strokeWidth={1.7} absoluteStrokeWidth aria-hidden />
    </button>
  );
}

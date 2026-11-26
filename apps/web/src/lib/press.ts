/**
 * When a row shows it is pressed. CSS `:active` lights a row the moment a finger lands on it, before the phone knows
 * whether it is a tap or the start of a scroll, so every scroll through a list greyed the row under the finger
 * (owner, 26 Nov 2026). Here, as in the system's own lists:
 *
 * - a finger that stays still for `HOLD_MS` lights the row; one that moves more than `SLOP_PX`, or a scroll, puts it out;
 * - a quick tap that never moved flashes it for `FLASH_MS`, so a tap still answers;
 * - a mouse or pen lights it at once, as `:active` did.
 *
 * The row lit is the nearest one styled for it (an `active:` utility). The `active` variant in styles.css reads
 * `[data-pressed]`, which this sets and clears; nothing else sets it.
 */
export const HOLD_MS = 90;
export const FLASH_MS = 110;
export const SLOP_PX = 8;

const ATTR = 'data-pressed';

/** The nearest element styled to show a press, from what the pointer landed on. */
export function pressTarget(from: EventTarget | null): Element | null {
  if (!(from instanceof Element)) return null;
  const el = from.closest('[class*="active:"]');
  if (!el || el.closest('[disabled], [aria-disabled="true"]')) return null;
  return el;
}

export function installPress(root: Document = document): () => void {
  let lit: Element | null = null;
  let pending: { el: Element; x: number; y: number; timer: number } | null = null;
  let flash = 0;

  const light = (el: Element) => {
    if (lit && lit !== el) lit.removeAttribute(ATTR);
    lit = el;
    el.setAttribute(ATTR, '');
  };
  const out = () => {
    if (pending) window.clearTimeout(pending.timer);
    pending = null;
    if (lit) lit.removeAttribute(ATTR);
    lit = null;
  };

  const down = (e: PointerEvent) => {
    window.clearTimeout(flash);
    out();
    const el = pressTarget(e.target);
    if (!el) return;
    if (e.pointerType !== 'touch') return light(el);
    pending = { el, x: e.clientX, y: e.clientY, timer: window.setTimeout(() => pending && light(pending.el), HOLD_MS) };
  };
  // Moved past the slop before the hold ended: a scroll or a swipe, never a press. (Once lit, a scroll puts it out.)
  const move = (e: PointerEvent) => {
    if (pending && (Math.abs(e.clientX - pending.x) > SLOP_PX || Math.abs(e.clientY - pending.y) > SLOP_PX)) out();
  };
  const up = () => {
    if (pending) {
      // A quick tap that never moved: flash it so the tap is seen.
      const el = pending.el;
      window.clearTimeout(pending.timer);
      pending = null;
      light(el);
      flash = window.setTimeout(out, FLASH_MS);
      return;
    }
    out();
  };

  const opts = { capture: true, passive: true } as const;
  root.addEventListener('pointerdown', down, opts);
  root.addEventListener('pointermove', move, opts);
  root.addEventListener('pointerup', up, opts);
  root.addEventListener('pointercancel', out, opts);
  root.addEventListener('scroll', out, opts);
  window.addEventListener('blur', out);
  return () => {
    out();
    root.removeEventListener('pointerdown', down, opts);
    root.removeEventListener('pointermove', move, opts);
    root.removeEventListener('pointerup', up, opts);
    root.removeEventListener('pointercancel', out, opts);
    root.removeEventListener('scroll', out, opts);
    window.removeEventListener('blur', out);
  };
}

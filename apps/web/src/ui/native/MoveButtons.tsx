import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';

/**
 * The way to move a card without holding it: Move up and Move down (Move left and Move right along a strip), for a
 * screen reader and a keyboard — the hold's twin, as the old Reorder cards page had on every row. Out of sight until
 * one of them is focused; then both show as two small rounds in the card's top-right corner. A button that would move
 * the card past an end is dimmed and refuses.
 *
 * Moving a card redraws the cards in their new order, which can take a focused button out of the page and put it back;
 * focus is put back on the same button (or, at an end, on its twin) so a reader can press it again.
 */
export function MoveButtons({ name, first, last, across = false, onMove }: { name: string; first: boolean; last: boolean; across?: boolean; onMove: (by: -1 | 1) => void }) {
  const back = useRef<HTMLButtonElement>(null);
  const on = useRef<HTMLButtonElement>(null);
  const pressed = useRef<-1 | 1 | null>(null);
  useLayoutEffect(() => {
    const by = pressed.current;
    if (by === null) return;
    pressed.current = null;
    const wanted = by < 0 ? (first ? on : back) : last ? back : on;
    if (document.activeElement !== wanted.current) wanted.current?.focus({ preventScroll: true });
  });
  const [earlier, later] = across ? (['left', 'right'] as const) : (['up', 'down'] as const);
  const button =
    'ph-focus flex h-[30px] w-[30px] items-center justify-center rounded-full bg-[var(--ph-corner)] text-[var(--ph-ink)] disabled:opacity-40';
  const move = (by: -1 | 1) => {
    pressed.current = by;
    onMove(by);
  };
  return (
    <span
      data-hold-skip=""
      className="sr-only focus-within:not-sr-only focus-within:absolute focus-within:top-[6px] focus-within:right-[6px] focus-within:z-[1] focus-within:flex focus-within:gap-[6px]"
      style={{ pointerEvents: 'auto' }}
    >
      <button ref={back} type="button" className={button} aria-label={`Move ${name} ${earlier}`} disabled={first} onClick={() => move(-1)}>
        {across ? <ChevronLeft size={18} aria-hidden /> : <ChevronUp size={18} aria-hidden />}
      </button>
      <button ref={on} type="button" className={button} aria-label={`Move ${name} ${later}`} disabled={last} onClick={() => move(1)}>
        {across ? <ChevronRight size={18} aria-hidden /> : <ChevronDown size={18} aria-hidden />}
      </button>
    </span>
  );
}

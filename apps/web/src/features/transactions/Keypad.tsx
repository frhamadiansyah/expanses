import { Delete } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { setKeypadDock } from '../../app/keypad-dock';
import { useEscape } from '../../app/use-escape';
import { usePhone } from '../../app/use-phone';
import { cx } from '../../ui';
import type { RoundDirection } from '@expanses/core';
import { type KeypadBottom, type KeypadKey, keypadAction, keypadKeys } from './tx-form';

/**
 * The phone's dock: the only way an amount is typed on a touch screen, so it carries the arithmetic too.
 *
 * K5b (owner, 2 Dec 2026): the iPhone calculator's keys, in its order and its colours, on the page's own ground —
 * `⌫ C % ÷` / `7 8 9 ×` / `4 5 6 −` / `1 2 3 +` / `[bottom-left] 0 , =`. There is no header and no large figure: the
 * figure, and any sum being typed, is read in the form's own Amount row, which marks the field being typed with its
 * cursor (and fades the other of two figures), so the whole form down to Date stays in view above the keys.
 *
 * = runs `amountAfterDone` — the same reader, through the same `settledAmount`, that the desktop field runs on blur and
 * on Enter. It is called rather than re-implemented on purpose: two lines of `evaluateAmount` plus `minorToMajorString`
 * copied here is how a 100x error lives on the one path a unit test cannot reach.
 *
 * There is no Save key and no list of recent amounts. Saving belongs to the screen's own button, where it can
 * be read before it is pressed; a dock that saves is a dock that saves the wrong figure by the width of a thumb.
 *
 * There are three ways out: =, Escape, and tapping the page behind it (the figure's own row is part of the page). The
 * dock covers the Save button while it is open, so a keypad with no exit is a form with no exit.
 *
 * Escape closes the dock and stops there. The sheet this usually sits in listens for Escape too, and through
 * `useEscape` only the innermost listener answers: one press used to close both and lose the whole draft.
 *
 * Rendered only on a phone: on a desktop the arithmetic is in the amount field itself, and a keypad there
 * would be a second, weaker way to enter money.
 */
/** ⌫ C %: the calculator's light grey keys. */
const FUNCTIONS = new Set<KeypadKey>(['⌫', 'C', '%']);
/** ÷ × − + =: its orange ones. */
const OPERATORS = new Set<KeypadKey>(['÷', '×', '−', '+', '=']);

export function Keypad({
  value,
  currency,
  onChange,
  onClose,
  replaceFirst = false,
  onFirstKey,
  refund = false,
  bottom,
  fractional,
}: {
  value: string;
  currency: string;
  /** The field takes cents on a whole-unit currency (`MoneyFieldSpec.fractional`): the dock's comma is live. */
  fractional?: RoundDirection;
  /** A minus first may make the figure a refund: +/− puts it there, and = then works it out as money back. */
  refund?: boolean;
  /** The bottom-left key, said by the caller (`keypadBottom`): +/−, +/− disabled, or 000 / 00 by the currency. */
  bottom: KeypadBottom;
  onChange: (value: string) => void;
  onClose: () => void;
  /** The figure shown is a copy to type over: the first digit starts a new figure, an operator carries on from it. */
  replaceFirst?: boolean;
  onFirstKey?: () => void;
}) {
  const phone = usePhone();
  const dock = useRef<HTMLDivElement>(null);

  /*
   * How tall the dock stands, told to the sheet it opens in (app/keypad-dock.ts): the browser does not count it as a
   * keyboard, so without this a sheet at half height left the figure being typed under the keys. Measured as drawn,
   * and again if it changes height.
   */
  useLayoutEffect(() => {
    const here = dock.current;
    if (!phone || !here) return;
    const key = Symbol('keypad');
    const measure = () => setKeypadDock(key, window.innerHeight - here.getBoundingClientRect().top);
    measure();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    watch?.observe(here);
    return () => {
      watch?.disconnect();
      setKeypadDock(key, 0);
    };
  }, [phone]);

  // Called before the early return, so the hook order is the same whichever screen this is on, and enabled
  // only on a phone: a dock that is not drawn must not take Escape from the sheet it would have sat in.
  useEscape(onClose, phone);

  if (!phone) return null;

  // Every key, = included, goes through the one tested decision. Nothing is worked out here.
  const press = (key: KeypadKey) => {
    const starts = replaceFirst && /^[0-9,]/.test(key);
    if (replaceFirst) onFirstKey?.();
    const { text, close } = keypadAction(starts ? '' : value, currency, key, refund, fractional);
    if (text !== value) onChange(text);
    if (close) onClose();
  };

  return (
    <>
      {/* The page behind closes the dock, the way a sheet's backdrop does. */}
      <div className="fixed inset-0 z-30" onClick={onClose} role="presentation" />
      {/* K5b: on the page's own ground, no rule above it; the keys are what stands off it. */}
      <div
        ref={dock}
        data-testid="keypad"
        className="fixed inset-x-0 bottom-0 z-40 bg-[var(--ph-ground)] px-4 pt-2 pb-[max(8px,env(safe-area-inset-bottom))]"
        role="group"
        aria-label="Keypad"
      >
        <div className="grid grid-cols-[repeat(4,minmax(0,82px))] justify-center gap-x-[10px] gap-y-[9px]">
          {keypadKeys(currency, bottom, fractional).map(({ key, label, off }) => (
            <button
              key={key}
              type="button"
              // The accessible name is what is printed on the key (⌫ for the delete glyph): the e2e helpers tap keys by
              // name, and a test asserts that no key here is called Save.
              aria-label={label}
              data-key={key}
              disabled={off}
              onClick={() => press(key)}
              className={cx(
                'ph-focus-inset flex h-[62px] items-center justify-center rounded-full leading-none tabular active:brightness-[0.85] disabled:opacity-35',
                OPERATORS.has(key)
                  ? 'bg-[var(--ph-key-op)] text-[30px] text-[var(--ph-key-op-ink)]'
                  : FUNCTIONS.has(key)
                    ? 'bg-[var(--ph-key-fn)] text-[23px] text-[var(--ph-key-fn-ink)]'
                    : cx('bg-[var(--ph-key)] text-[var(--ph-key-ink)]', label.length > 1 ? 'text-[23px]' : 'text-[28px]'),
              )}
            >
              {key === '⌫' ? <Delete size={25} strokeWidth={1.6} aria-hidden /> : label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

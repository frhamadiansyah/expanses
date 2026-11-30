import { X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { setKeypadDock } from '../../app/keypad-dock';
import { useEscape } from '../../app/use-escape';
import { usePhone } from '../../app/use-phone';
import { cx } from '../../ui';
import type { RoundDirection } from '@expanses/core';
import { type KeypadKey, keypadAction, keypadKeys } from './tx-form';

/**
 * The phone's dock: the only way an amount is typed on a touch screen, so it carries the arithmetic too.
 *
 * DONE runs `amountAfterDone` — the same reader, through the same `settledAmount`, that the desktop field runs
 * on blur and on Enter. It is called rather than re-implemented on purpose: two lines of `evaluateAmount` plus
 * `minorToMajorString` copied here is how a 100x error lives on the one path a unit test cannot reach.
 *
 * There is no Save key and no list of recent amounts. Saving belongs to the screen's own button, where it can
 * be read before it is pressed; a dock that saves is a dock that saves the wrong figure by the width of a thumb.
 *
 * There are three ways out, as every sheet in the app has: the ✕ in its corner, Escape, and tapping the page
 * behind it. The dock covers the Save button while it is open, so a keypad with no exit is a form with no exit.
 *
 * Escape closes the dock and stops there. The sheet this usually sits in listens for Escape too, and through
 * `useEscape` only the innermost listener answers: one press used to close both and lose the whole draft.
 *
 * Rendered only on a phone: on a desktop the arithmetic is in the amount field itself, and a keypad there
 * would be a second, weaker way to enter money.
 */
/** The keys that are arithmetic rather than digits, drawn in the tint as B1 draws them. */
const OPERATORS = new Set<string>(['C', '÷', '×', '⌫', '−', '+']);

export function Keypad({
  value,
  currency,
  onChange,
  onClose,
  replaceFirst = false,
  onFirstKey,
  label,
  refund = false,
  fractional,
}: {
  value: string;
  currency: string;
  /** The field takes cents on a whole-unit currency (`MoneyFieldSpec.fractional`): the dock offers its comma. */
  fractional?: RoundDirection;
  /** A minus typed first may make the figure a refund: DONE then works it out as money back. */
  refund?: boolean;
  onChange: (value: string) => void;
  onClose: () => void;
  /** The figure shown is a copy to type over: the first digit starts a new figure, an operator carries on from it. */
  replaceFirst?: boolean;
  onFirstKey?: () => void;
  /** Which figure it is typing into, where a row has two: "Amount in USD", "Charged in IDR". */
  label?: string;
}) {
  const phone = usePhone();
  const dock = useRef<HTMLDivElement>(null);

  /*
   * How tall the dock stands, told to the sheet it opens in (app/keypad-dock.ts): the browser does not count it as a
   * keyboard, so without this a sheet at half height left the figure being typed under the keys. Measured as drawn,
   * and again if it changes height (a currency with a comma key has the same rows; a label makes the header taller).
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

  // Every key, DONE included, goes through the one tested decision. Nothing is worked out here.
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
      {/* B1's dock: rounded key tiles on the surface, the operators and DONE in the app's green. */}
      <div
        ref={dock}
        data-testid="keypad"
        className="fixed inset-x-0 bottom-0 z-40 border-t-[0.5px] border-[var(--ph-hair)] bg-[var(--ph-surface)] px-2 pb-[calc(12px+env(safe-area-inset-bottom))]"
        role="group"
        aria-label="Keypad"
      >
        <div className="flex items-center justify-between px-1">
          {label ? (
            <span data-testid="keypad-label" className="text-footnote font-semibold text-[var(--ph-tint)]">
              {label}
            </span>
          ) : (
            <span className="text-footnote text-[var(--ph-ink-3)]">{currency}</span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keypad"
            className="ph-focus flex h-9 w-9 items-center justify-center rounded-full text-[var(--ph-ink-3)]"
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="grid grid-cols-4 gap-[5px]">
          {keypadKeys(currency, fractional).map((key) => (
            <button
              key={key}
              type="button"
              // The accessible name is the character on the key: the e2e helper taps digits by name, and Task 18
              // asserts that no key here is called Save.
              aria-label={key}
              onClick={() => press(key)}
              className={cx(
                'ph-focus-inset flex h-12 items-center justify-center rounded-[10px] text-[20px] font-medium',
                key === 'DONE'
                  ? 'row-span-2 h-auto bg-[var(--ph-ink)] text-subheadline font-bold text-[var(--ph-surface)]'
                  : OPERATORS.has(key)
                    ? 'bg-[var(--ph-fill)] text-[var(--ph-ink-2)] active:bg-[var(--ph-track)]'
                    : 'bg-[var(--ph-fill)] text-[var(--ph-ink)] active:bg-[var(--ph-track)]',
              )}
            >
              {key}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

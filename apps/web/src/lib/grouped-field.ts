import { groupTypedAmount, groupTypedNumber, isSupportedCurrency } from '@expanses/core';
import type { ChangeEvent } from 'react';
import { figureFace } from '../features/accounts/pockets';

/*
 * A field that shows its figure grouped ("5.000.000", "16.250,5") while what it holds stays the plain figure it always
 * held ("5000000", "16250.5"), so every reader of that figure — `parseMajor`, `parseRate`, the keypad's evaluator —
 * reads it exactly as before. The same bargain the Move screen's fields make (`figureFace`, `figureFromTyped`).
 */

/** The plain figure behind a grouped face: the thousands dots out, the decimal comma a dot — "16.250,5" is "16250.5". */
export const plainFigure = (face: string): string => face.replace(/\./g, '').replace(',', '.');

/** A plain figure as its field shows it, minus and all: "16250.5" is "16.250,5", "-5000" is "-5.000". Anything else is shown as it stands. */
export function plainFace(plain: string): string {
  const negative = plain.startsWith('-');
  const face = figureFace(negative ? plain.slice(1) : plain, '');
  return negative ? `-${face}` : face;
}

/** A sum still being typed: an operator anywhere after a leading minus. */
const isSum = (text: string) => /[+\-−*/×÷xX]/.test(text.trim().replace(/^[-−]/, ''));

/**
 * What typing into an amount field that shows `face` leaves in its plain figure, grouped by `groupTypedAmount`.
 * `negative` keeps a minus typed first (a balance below nothing, a refund); `expressions` leaves a sum being typed
 * exactly as it stands for the evaluator to work out; `places` gives a field more cents than its currency has.
 */
export function typedAmount(typed: string, face: string, currency: string, options: { negative?: boolean; expressions?: boolean; places?: number } = {}): string {
  if (options.expressions && isSum(typed)) return typed;
  const body = typed.replace(/^\s*[-−]/, '');
  const minus = options.negative && body !== typed ? '-' : '';
  return minus + plainFigure(groupTypedAmount(body, currency, isSum(face) ? undefined : face.replace(/^-/, ''), options.places));
}

/** What typing into a rate field that shows `face` leaves in its plain figure: any number of decimals (`groupTypedNumber`). */
export const typedRate = (typed: string, face: string): string => plainFigure(groupTypedNumber(typed, face));

/** What typing into a count of points that shows `face` leaves in its plain figure: whole, digits only. */
export const typedCount = (typed: string, face: string): string => plainFigure(groupTypedNumber(typed, face, 0));

/** A count of points as its field shows it: "5000" is "5.000". */
export const countFace = (plain: string): string => groupTypedNumber(plain, undefined, 0);

/**
 * Puts the caret back among the same digits after a figure is regrouped, so a digit typed or deleted in the middle
 * of "1.250.000" does not send the caret to the end. Only when it was not at the end already: there the field's own
 * redraw leaves it where it belongs.
 */
export function keepCaret(input: HTMLInputElement, typed: string, at: number | null = input.selectionStart): void {
  if (at === null || at >= typed.length) return;
  const before = typed.slice(0, at);
  const digits = before.replace(/\D/g, '').length;
  // Just after a decimal mark typed: after the comma it became, not before it.
  const afterMark = /[.,]$/.test(before);
  // After the redraw this change makes, which React finishes before the event is done, and before anything else can
  // move the caret: a frame later would undo a selection made in between (a select-all to type over the figure).
  queueMicrotask(() => {
    if (document.activeElement !== input || input.value === typed) return;
    const shown = input.value;
    let seen = 0;
    let i = 0;
    while (i < shown.length && seen < digits) {
      if (/\d/.test(shown[i]!)) seen += 1;
      i += 1;
    }
    if (afterMark && shown[i] === ',') i += 1;
    try {
      input.setSelectionRange(i, i);
    } catch {
      // A field type with no caret: nothing to put back.
    }
  });
}

type FieldProps = { value: string; onChange: (event: ChangeEvent<HTMLInputElement>) => void };

const field = (face: string, change: (typed: string, face: string) => string, set: (plain: string) => void): FieldProps => ({
  value: face,
  onChange: (event) => {
    const typed = event.target.value;
    const at = event.target.selectionStart;
    set(change(typed, face));
    // Queued after the redraw `set` asks for, so it runs once the figure is drawn.
    keepCaret(event.target, typed, at);
  },
});

/** An amount input's `value` and `onChange` over the plain figure `plain`: shown grouped, held plain. */
export function amountInput(plain: string, currency: string, set: (plain: string) => void, options: { negative?: boolean; expressions?: boolean; places?: number } = {}): FieldProps {
  // No currency yet (no account picked): nothing to group by, so the figure is shown as typed.
  if (!isSupportedCurrency(currency)) return { value: plain, onChange: (event) => set(event.target.value) };
  const face = options.expressions && isSum(plain) ? plain : plainFace(plain);
  return field(face, (typed, shown) => typedAmount(typed, shown, currency, options), set);
}

/** An exchange rate input's `value` and `onChange` over its plain figure, which `parseRate` reads: shown grouped. */
export const rateInput = (plain: string, set: (plain: string) => void): FieldProps => field(plainFace(plain), typedRate, set);

/** A count of points' `value` and `onChange` over its plain digits: shown grouped. */
export const countInput = (plain: string, set: (plain: string) => void): FieldProps => field(countFace(plain), typedCount, set);

import { currencyInfo, groupTypedAmount, groupTypedNumber, groupTypedSum, isSupportedCurrency, plainSum, shownRate, typedRate } from '@expanses/core';
import type { ChangeEvent } from 'react';

export { priceDecimals } from '@expanses/core';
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

/**
 * An amount field's text as it shows it, whichever way its owner keeps it: a plain figure ("776000", "12.50") is
 * grouped, and text already grouped (`bareFigure`'s "776.000", "1.500,00" — `parseMajor` reads both) is shown as it
 * stands. A comma, or more than one dot, is grouped text; so is one dot with three digits after it where the field
 * takes fewer than three decimals, since no cents are three digits long there.
 */
export function amountFace(value: string, currency: string, places?: number): string {
  const body = value.replace(/^-/, '');
  if (!/^[\d.]*$/.test(body)) return value;
  const dots = body.split('.').length - 1;
  const decimals = places ?? currencyInfo(currency).exponent;
  if (dots > 1 || (dots === 1 && body.length - body.indexOf('.') - 1 === 3 && decimals < 3)) return value;
  return plainFace(value);
}

/** A sum still being typed: an operator anywhere after a leading minus, or a percentage (`10%`, worked out on =). */
const isSum = (text: string) => /[+\-−*/×÷xX%]/.test(text.trim().replace(/^[-−]/, ''));

type AmountOptions = { negative?: boolean; expressions?: boolean; places?: number };

/**
 * What typing into an amount field that shows `face` leaves in its plain figure, grouped by `groupTypedAmount`.
 * `negative` keeps a minus typed first (a balance below nothing, a refund); `expressions` lets a sum be typed, kept as
 * the plain expression the evaluator reads (`groupTypedSum`, `plainSum`); `places` gives a field more cents than its
 * currency has. `pasted` — from the input event — is the one change read whole; any other is read in the field's marks.
 */
export function typedAmount(typed: string, face: string, currency: string, options: AmountOptions = {}, pasted = false): string {
  if (options.expressions && isSum(typed)) return plainSum(groupTypedSum(typed, currency, face, options.places));
  const body = typed.replace(/^\s*[-−]/, '');
  const minus = options.negative && body !== typed ? '-' : '';
  return minus + plainFigure(groupTypedAmount(body, currency, face.replace(/^-/, ''), options.places, pasted));
}

/** A sum the field holds plain ("1234.5+2", "200000-10%"), as it shows it: each figure grouped in the field's marks ("1.234,5+2", "200.000-10%"). */
const sumFace = (plain: string): string =>
  plain
    .split(/([+\-−*/×÷xX])/)
    .map((part, i) => (i % 2 === 1 ? part : part.endsWith('%') ? `${plainFace(part.slice(0, -1))}%` : plainFace(part)))
    .join('');

/** What typing into a count of points that shows `face` leaves in its plain figure: whole, digits only. */
export const typedCount = (typed: string, face: string, pasted = false): string => plainFigure(groupTypedNumber(typed, face, 0, pasted));

/**
 * A count of points as its field shows it: "5000" is "5.000", and a comma typed stays ("50." is "50,"), so the next
 * digit is not taken for one more of the whole. A count given grouped ("12.345", as `formatPoints` writes it) is read
 * whole.
 */
export const countFace = (plain: string): string => (/^\d*\.?$/.test(plain) ? plainFace(plain) : groupTypedNumber(plain, undefined, 0));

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

/** Whether the change is a paste or a drop, by the input event: the one change read whole, never by the text's shape. */
export const isPaste = (event: ChangeEvent<HTMLInputElement>): boolean => /^insertFrom(Paste|Drop)$/.test((event.nativeEvent as InputEvent | undefined)?.inputType ?? '');

const field = (face: string, change: (typed: string, face: string, pasted: boolean) => string, set: (plain: string) => void): FieldProps => ({
  value: face,
  onChange: (event) => {
    const typed = event.target.value;
    const at = event.target.selectionStart;
    set(change(typed, face, isPaste(event)));
    // Queued after the redraw `set` asks for, so it runs once the figure is drawn.
    keepCaret(event.target, typed, at);
  },
});

/** An amount input's `value` and `onChange` over the plain figure `plain`: shown grouped, held plain. */
export function amountInput(plain: string, currency: string, set: (plain: string) => void, options: AmountOptions = {}): FieldProps {
  // No currency yet (no account picked): nothing to group by, so the figure is shown as typed.
  if (!isSupportedCurrency(currency)) return { value: plain, onChange: (event) => set(event.target.value) };
  const face = options.expressions && isSum(plain) ? sumFace(plain) : amountFace(plain, currency, options.places);
  return field(face, (typed, shown, pasted) => typedAmount(typed, shown, currency, options, pasted), set);
}

/**
 * An exchange rate input's `value` and `onChange` over its plain figure ("16250.5"), shown grouped ("16.250,5") by
 * core's `shownRate` / `typedRate`: every rate reader (`parseRate`, which reads a lone "16.500" as 16,5 — P2-I1) gets
 * the plain figure, never the face.
 */
export const rateInput = (plain: string, set: (plain: string) => void): FieldProps =>
  field(shownRate(plain), (typed) => typedRate(typed, plain), set);

/** A count of points' `value` and `onChange` over its plain digits: shown grouped. */
export const countInput = (plain: string, set: (plain: string) => void): FieldProps => field(countFace(plain), typedCount, set);

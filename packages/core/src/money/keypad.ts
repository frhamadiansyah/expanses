import { currencyInfo } from './currencies';
import { MoneyError, parseFractionalMajor, parseMajor, type RoundDirection } from './money';

/**
 * A figure as typed, in minor units — read by `parseMajor` and by nothing else.
 *
 * This function exists only to turn `parseMajor`'s MoneyError into "cannot be read". It must never inspect "."
 * or "," itself: which of them is a decimal point depends on the figure, not on a country, and `parseMajor`
 * (through `parseAtExponent` in money.ts) is the one place in the app that decides it. Re-implementing that rule
 * here is how a keypad ends up reading "10.50" as a thousand and fifty dollars.
 */
function figure(text: string, currency: string): number | null {
  return readable(() => parseMajor(text, currency));
}

/**
 * A figure as typed on a currency with no minor unit, in hundredths — read by `parseFractionalMajor`, which reads
 * the separators by `parseMajor`'s own rule and only lets two decimals through.
 */
function hundredthsFigure(text: string, currency: string): number | null {
  return readable(() => {
    const { minor, exactHundredths } = parseFractionalMajor(text, currency, 'down');
    return exactHundredths ?? minor * 100;
  });
}

/** A non-negative reading, or null when the text is not a figure. */
function readable(read: () => number): number | null {
  try {
    const value = read();
    return value < 0 ? null : value;
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}

/**
 * A plain count — how many of a thing, not an amount of money, so it is a whole number and never parsed as money.
 * Read straight to a BigInt: through a Number, a figure of some 309 digits became Infinity and `BigInt(Infinity)` threw
 * a RangeError, which is not a MoneyError and crashed the screen that was drawing the sum.
 */
function count(text: string): bigint | null {
  return /^\d+$/.test(text) ? BigInt(text) : null;
}

export interface AmountOptions {
  /** An expense's figure may start with a minus: money back. */
  refund?: boolean;
  /**
   * A currency with no minor unit (IDR, JPY, KRW) takes up to two decimals, rounded this way once the whole
   * expression is worked out: 'up' for an expense or a refund, 'down' for an income. Ignored for a currency with
   * decimals of its own.
   */
  fractional?: RoundDirection;
}

/**
 * What = works out, in minor units: a plain amount, or a sum of them with × and ÷ by a plain count, and percentages
 * the iPhone calculator's way (`combine`): 200.000 − 10% is 180.000.
 *
 * Null when it cannot be read or comes to nothing or less, so the amount row keeps whatever it had and the keypad
 * stays open. Rounded once at the end, so 100÷3 three times over is still the bill.
 *
 * `refund` lets an expense's figure start with a minus: money back, returned as a negative figure. Only the very
 * first character may be that minus, the expression after it is worked out as usual ("−500000+50000" is −450.000),
 * and it must come to less than nothing — a minus that works out to a purchase is not read. Income, a transfer and
 * a split line never pass it, so a leading minus there is refused as it always was.
 *
 * `fractional` lets a currency with no minor unit take decimals; the figure is rounded in its direction, and
 * `evaluateExact` gives the exact figure beside it.
 */
export function evaluateAmount(expression: string, currency: string, options: AmountOptions = {}): number | null {
  if (options.fractional) return evaluateExact(expression, currency, options)?.minor ?? null;
  const result = signed(expression, options, (normalised) => {
    const minor = evaluateTotal(normalised, currency);
    return minor === null ? null : { minor };
  });
  return result?.minor ?? null;
}

/**
 * What = works out, with the exact figure: `minor` is what `evaluateAmount` returns, and `exactHundredths` is the
 * magnitude of the whole expression in hundredths when `fractional` is set, the currency has no minor unit, a typed
 * figure has non-zero cents and the result is not a whole number of units; null otherwise.
 *
 * With no typed cents the expression is worked out exactly as without `fractional` (to the nearest unit, so
 * "100÷3" is 33 either way).
 *
 * The operands are summed exactly in hundredths and rounded once, at the end: "12.500,30+0,80" is 12.501,10, so
 * 12.502 rounded up, exact 1250110. A count after × or ÷ is still a whole number, and a quotient is taken to the
 * nearest hundredth before it is rounded to units.
 */
export function evaluateExact(expression: string, currency: string, options: AmountOptions = {}): { minor: number; exactHundredths: number | null } | null {
  const direction = options.fractional;
  const whole = (): { minor: number; exactHundredths: null } | null => {
    const minor = evaluateAmount(expression, currency, { refund: options.refund });
    return minor === null ? null : { minor, exactHundredths: null };
  };
  if (!direction || currencyInfo(currency).exponent !== 0) return whole();
  let typedCents = false;
  const exact = signed(expression, options, (normalised) => {
    const worked = combineExact(
      normalised,
      (text) => {
        const figure = hundredthsFigure(text, currency);
        if (figure !== null && figure % 100 !== 0) typedCents = true;
        return figure;
      },
      100,
    );
    if (worked === null) return null;
    // The exact figure is the nearest hundredth; the whole figure is rounded from the working itself, once, in the
    // direction — not from that hundredth, which would round a second time (99,9975 down is 99, not 100,00 down).
    const hundredths = nearest(worked);
    if (hundredths === null) return null;
    const minor = wholeIn(worked, direction);
    if (minor === null) return null;
    const magnitude = Math.abs(hundredths);
    return { minor, exactHundredths: magnitude % 100 === 0 ? null : magnitude };
  });
  // Only a typed figure with cents makes the expression exact. Without one — "100÷3" — it is worked out as it always
  // was, to the nearest unit, so a whole expression never rounds differently because decimals were allowed.
  return typedCents ? exact : whole();
}

/**
 * The expression's figure with its sign rules applied: a leading minus only for a refund, and then only when it
 * comes to less than nothing in minor units; otherwise more than nothing. `total` works the normalised expression
 * out.
 */
function signed<T extends { minor: number }>(expression: string, options: { refund?: boolean }, total: (normalised: string) => T | null): T | null {
  const normalised = expression.replace(/[×xX]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/\s+/g, '');
  if (options.refund && normalised.startsWith('-')) {
    const rest = normalised.slice(1);
    // "−" alone, "−−5" and "−+5" are not a refund of anything.
    if (!rest || /^[+\-*/]/.test(rest)) return null;
    // Read as nought less the rest: the minus belongs to the first figure, and what follows is ordinary arithmetic.
    const result = total(`0-${rest}`);
    return result !== null && result.minor < 0 ? result : null;
  }
  const result = total(normalised);
  return result !== null && result.minor > 0 ? result : null;
}

/** The expression's total in minor units, rounded once, whatever its sign; null when it cannot be read. */
function evaluateTotal(normalised: string, currency: string): number | null {
  return combine(normalised, (text) => figure(text, currency), 10 ** currencyInfo(currency).exponent);
}

/**
 * A figure worked on exactly: a numerator over a positive denominator, in BigInt. Every step of an expression is kept
 * as one, so a percentage or a quotient is never a float that lands a hair either side of a half; the one rounding is
 * at the end.
 */
interface Ratio {
  n: bigint;
  d: bigint;
}

const ratio = (n: bigint, d = 1n): Ratio => (d < 0n ? { n: -n, d: -d } : { n, d });
const plus = (a: Ratio, b: Ratio): Ratio => ratio(a.n * b.d + b.n * a.d, a.d * b.d);
const minus = (a: Ratio, b: Ratio): Ratio => ratio(a.n * b.d - b.n * a.d, a.d * b.d);
const times = (a: Ratio, b: Ratio): Ratio => ratio(a.n * b.n, a.d * b.d);
const over = (a: Ratio, b: Ratio): Ratio | null => (b.n === 0n ? null : ratio(a.n * b.d, a.d * b.n));

/** To the nearest whole unit, a true half away from zero (as `roundHalfAwayFromZero` rounds); null past the safe range. */
function nearest({ n, d }: Ratio): number | null {
  const size = n < 0n ? -n : n;
  let whole = size / d;
  if ((size % d) * 2n >= d) whole += 1n;
  const rounded = Number(n < 0n ? -whole : whole);
  return Number.isSafeInteger(rounded) ? (rounded === 0 ? 0 : rounded) : null;
}

/** A figure in hundredths as whole units, rounded `direction` straight from the exact working; the magnitude is rounded and the sign kept. */
function wholeIn({ n, d }: Ratio, direction: RoundDirection): number | null {
  const size = n < 0n ? -n : n;
  const unit = d * 100n;
  let whole = size / unit;
  if (direction === 'up' && size % unit !== 0n) whole += 1n;
  const rounded = Number(n < 0n ? -whole : whole);
  return Number.isSafeInteger(rounded) ? (rounded === 0 ? 0 : rounded) : null;
}

/**
 * A percentage as typed, "10%" or "2,5%" — the figure before the sign is a rate, so a dot or a comma in it is its
 * decimal mark (as a rate's always is) — as the fraction it stands for: 10% is 10/100. Null when the text is not one.
 */
function percentage(text: string): Ratio | null {
  const typed = /^(\d+)(?:[.,](\d+))?%$/.exec(text);
  if (!typed) return null;
  const decimals = typed[2] ?? '';
  return ratio(BigInt(`${typed[1]}${decimals}`), 100n * 10n ** BigInt(decimals.length));
}

/**
 * The expression worked out with `read` for each figure, rounded half away from zero once at the end, whatever its
 * sign; null when it cannot be read. `read` decides the unit — minor units, or hundredths — and `perMajor` is how many
 * of that unit make one major unit, which a lone percentage needs ("50%" is half of one).
 *
 * A percentage follows the iPhone calculator (owner, 2 Dec 2026): after + or − it is that share of everything before
 * it — 200.000 − 10% is 180.000, 100.000 + 10% is 110.000 — after × it is the share itself (200.000 × 10% is 20.000),
 * after ÷ it divides by the share (a ÷ b% is a ÷ (b/100)), and standing alone it is b/100 of one unit of money.
 */
function combine(normalised: string, read: (text: string) => number | null, perMajor: number): number | null {
  const worked = combineExact(normalised, read, perMajor);
  return worked === null ? null : nearest(worked);
}

/** `combine` before its one rounding: the expression's exact value, for a caller that rounds it its own way. */
function combineExact(normalised: string, read: (text: string) => number | null, perMajor: number): Ratio | null {
  if (!normalised || /^[+\-*/]/.test(normalised) || /[+\-*/]$/.test(normalised)) return null;
  const parts = normalised.split(/([+\-*/])/);
  const values: Ratio[] = [];
  const adds: string[] = [];
  /** Everything worked out so far: the terms before this one, added and taken away. */
  const sofar = (): Ratio => adds.reduce((total, operator, index) => (operator === '-' ? minus : plus)(total, values[index + 1]!), values[0] ?? ratio(0n));
  for (let i = 0; i < parts.length; i += 2) {
    const text = parts[i] ?? '';
    const operator = parts[i - 1];
    const share = text.endsWith('%') ? percentage(text) : null;
    if (text.endsWith('%') && share === null) return null;
    if (operator === '*' || operator === '/') {
      // The operand after × or ÷ is a count of things, so it is read as a whole number — or a percentage. Reading it
      // as money would multiply a dollar amount by 300 when the user typed 3.
      const whole = count(text);
      const by = share ?? (whole === null ? null : ratio(whole));
      if (by === null) return null;
      const last = values.length - 1;
      if (operator === '/') {
        const quotient = over(values[last]!, by);
        if (quotient === null) return null;
        values[last] = quotient;
      } else {
        values[last] = times(values[last]!, by);
      }
    } else if (share) {
      // After + or −, a share of what came before; first of all, a share of one unit of money.
      values.push(operator ? times(sofar(), share) : times(ratio(BigInt(perMajor)), share));
      if (operator) adds.push(operator);
    } else {
      const value = read(text);
      if (value === null) return null;
      values.push(ratio(BigInt(value)));
      if (operator) adds.push(operator);
    }
  }
  return sofar();
}

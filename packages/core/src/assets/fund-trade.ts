import { currencyInfo } from '../money/currencies';
import { MoneyError, parseFractionalMajor, parseMajor } from '../money/money';
import { divRound, formatUnits, parseUnits, PRICE_SCALE, UNITS_SCALE, unitsValueMinor } from './units';

/*
 * A buy or a sell of a mutual fund (reksadana) by amount, the way a fund app takes one: money in or out, and the units
 * it comes to at the NAV. Pure arithmetic; the trade itself is recorded as any other (recordTrade), with no fee.
 */

/** A fund's units are written to four decimal places, as the fund's registrar writes them. */
export const FUND_UNIT_DECIMALS = 4;

/** One ten-thousandth of a unit, in the millionths units are stored in: units round to a multiple of this. */
const UNIT_STEP_MICRO = 10 ** (6 - FUND_UNIT_DECIMALS);

/**
 * Units an amount comes to at a NAV: amount ÷ NAV, to four decimal places, a half rounded up. Worked in whole
 * numbers throughout: the amount in minor units, the NAV in millionths of one, the units back in millionths (always a
 * multiple of 100). Rp 1.000.000 at 1.843,2715 is 542,5137.
 */
export function fundUnitsMicro(amountMinor: number, priceMicro: number): number {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new RangeError('An amount is a whole number of minor units, zero or more');
  if (!Number.isSafeInteger(priceMicro) || priceMicro <= 0) throw new RangeError('A NAV is above zero');
  // units × 10⁴ = amount × PRICE_SCALE × 10⁴ ÷ priceMicro
  const tenThousandths = divRound(BigInt(amountMinor) * BigInt(PRICE_SCALE) * BigInt(UNITS_SCALE / UNIT_STEP_MICRO), BigInt(priceMicro));
  const unitsMicro = Number(tenThousandths) * UNIT_STEP_MICRO;
  if (!Number.isSafeInteger(unitsMicro)) throw new RangeError('That is too many units');
  return unitsMicro;
}

export interface FundTrade {
  unitsMicro: number;
  /** What changed hands, in minor units: the amount typed, or on a sell of All the units at the NAV. */
  grossMinor: number;
}

/** A buy of a typed amount; null until there is an amount above zero and a NAV. */
export function fundBuy(o: { amountMinor: number | null; priceMicro: number | null }): FundTrade | null {
  if (!o.amountMinor || o.amountMinor <= 0 || !o.priceMicro || o.priceMicro <= 0) return null;
  const unitsMicro = fundUnitsMicro(o.amountMinor, o.priceMicro);
  return unitsMicro > 0 ? { unitsMicro, grossMinor: o.amountMinor } : null;
}

export interface FundSell extends FundTrade {
  /** The units come to more than is held: refused. */
  tooMany: boolean;
}

/**
 * A sell of a typed amount, or of everything held. All sells every unit exactly — so the holding ends at zero — and
 * is worth the units at the NAV, to the minor unit. A typed amount whose units come to more than is held is refused
 * (`tooMany`). Null until there is an amount (or All), a NAV and something held.
 */
export function fundSell(o: { amountMinor: number | null; all: boolean; priceMicro: number | null; heldMicro: number }): FundSell | null {
  if (!o.priceMicro || o.priceMicro <= 0 || o.heldMicro <= 0) return null;
  if (o.all) return { unitsMicro: o.heldMicro, grossMinor: unitsValueMinor(o.heldMicro, o.priceMicro), tooMany: false };
  if (!o.amountMinor || o.amountMinor <= 0) return null;
  const unitsMicro = fundUnitsMicro(o.amountMinor, o.priceMicro);
  if (unitsMicro <= 0) return null;
  return { unitsMicro, grossMinor: o.amountMinor, tooMany: unitsMicro > o.heldMicro };
}

/** Units as a fund writes them: at least four decimal places, id-ID — 542,5137, 1.356,2481, 10,0000. */
export function fundUnitsText(unitsMicro: number): string {
  const text = formatUnits(unitsMicro);
  const [whole, fraction = ''] = text.split(',');
  return `${whole},${fraction.padEnd(FUND_UNIT_DECIMALS, '0')}`;
}

/** A NAV per unit as a fund writes it: at least four decimal places, id-ID — 1.843,2715. */
export function fundNavText(priceMicro: number, currency: string): string {
  const { exponent } = currencyInfo(currency);
  const major = Number(divRound(BigInt(priceMicro), BigInt(10 ** exponent)));
  return fundUnitsText(major);
}

/*
 * One rule for every field a figure is typed into (owner review and ruling, 1 Dec 2026). The field shows the app's
 * marks: a dot every three digits, which the field puts in itself, and a comma before the decimals. A comma typed is
 * always the decimal mark. A dot typed is the decimal point only in a currency that has cents (a dollar, a euro: an
 * English keypad offers only a dot, owner 28 Nov); in a whole-unit currency (the rupiah, the yen) and in a rate it is
 * ignored, so "250.000" typed by habit stays two hundred and fifty thousand. A second decimal mark is ignored.
 * A field that takes no decimals keeps the comma and two digits after it, which never join the whole: "250,00" is 250 when it is read, and
 * "250,75" is refused there (`parseMajor` / `parseGroupedMajor`: "IDR allows 0 decimal places"), never 25.075.
 *
 * A key typed or keys taken away follow that rule. Anything else — a paste, a whole figure given with no `previous` —
 * is read whole by the app's tolerant reader (`parseMajor` for money, `parseUnits` for a price), which reads
 * "1,500.00", "1.500,00" and "Rp 1.500.000" alike, and is then written in the field's own marks. A paste the reader
 * refuses leaves the field as it was.
 */

/**
 * A money amount as it is being typed, grouped in id-ID as it goes: "1000000" is "1.000.000", "1234,5" in dollars
 * "1.234,5". `previous` is the field's text before this change; `places` stands in for the currency's own cents where a
 * field takes another number of them (the one rupiah amount that takes cents passes 2).
 */
export function groupTypedAmount(raw: string, currency: string, previous?: string, places?: number): string {
  const own = currencyInfo(currency).exponent;
  const exponent = places ?? own;
  if (previous === undefined || !oneKey(previous, raw)) {
    const read = pastedAmount(raw, currency, exponent, own);
    if (read !== null) return read;
    if (previous !== undefined && /\d/.test(raw)) return previous;
  }
  // No cents of its own: the comma and two digits stay, read as the whole units they follow (or refused).
  return typedFace(keyedMarks(raw, previous, own > 0), exponent === 0 ? 2 : exponent);
}

/**
 * One key typed as a decimal mark, settled: a comma, or a dot where `dotIsDecimal`, becomes the field's comma; a dot
 * anywhere else is left for `typedFace` to drop; a second decimal mark, of either kind, is ignored.
 */
function keyedMarks(raw: string, previous: string | undefined, dotIsDecimal: boolean): string {
  if (previous === undefined) return raw;
  const added = insertedInto(previous, raw);
  if (!added || (added.text !== '.' && added.text !== ',')) return raw;
  if (previous.includes(',')) return previous;
  if (added.text === '.' && !dotIsDecimal) return previous;
  return `${raw.slice(0, added.at)},${raw.slice(added.at + 1)}`;
}

/** A figure typed by hand in the field's marks: the dots ignored, digits grouped, a comma and up to `places` decimals. */
function typedFace(raw: string, places: number): string {
  const comma = raw.indexOf(',');
  const whole = (comma >= 0 ? raw.slice(0, comma) : raw).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (comma < 0) return grouped;
  return `${grouped || '0'},${raw.slice(comma + 1).replace(/\D/g, '').slice(0, places)}`;
}

/** Digits in the field's marks, `places` of them decimals: 150000 at 2 is "1.500,00". */
function figureOf(scaled: number, places: number): string {
  const digits = String(Math.abs(scaled)).padStart(places + 1, '0');
  const whole = digits.slice(0, digits.length - places).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return places === 0 ? whole : `${whole},${digits.slice(digits.length - places)}`;
}

/** Text pasted or given whole, cut to the figure in it: "Rp 1.500.000" is "1.500.000". Null when there is none. */
function figureText(raw: string): string | null {
  const text = raw.trim().replace(/^[^\d.,]+/, '').replace(/[^\d.,]+$/, '').replace(/\s/g, '');
  return /^[\d.,]+$/.test(text) && /\d/.test(text) ? text : null;
}

/** A pasted amount read by `parseMajor` and written in the field's marks; null when it cannot be read. */
function pastedAmount(raw: string, currency: string, exponent: number, own: number): string | null {
  const text = figureText(raw);
  if (text === null) return raw.trim() === '' ? '' : null;
  try {
    if (exponent === own) {
      const minor = parseMajor(text, currency);
      // Cents written only when the figure has some, or was given with them ("1,500.00"): a lone "2" is 2, not 2,00.
      const withCents = own > 0 && (minor % 10 ** own !== 0 || /[.,]\d{1,2}$/.test(text));
      return withCents ? figureOf(minor, own) : figureOf(Math.trunc(minor / 10 ** own), 0);
    }
    // A rupiah field that takes cents: read to the hundredth, cents shown only when there are some.
    const { minor, exactHundredths } = parseFractionalMajor(text, currency, 'down');
    return exactHundredths === null ? figureOf(minor, 0) : figureOf(exactHundredths, exponent);
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}

/** Whether `next` is `previous` with one key typed into it, or with characters only taken away. */
function oneKey(previous: string, next: string): boolean {
  if (next === previous || onlyDeleted(previous, next)) return true;
  const added = insertedInto(previous, next);
  return added !== null && added.text.length === 1;
}

/**
 * A figure with decimals of its own — a price, a count of points — as it is being typed, by the same rule as an
 * amount: the dots are the field's, a comma is the decimal mark with up to `places` digits after it. A count
 * (`places` 0) keeps a comma typed but takes no digits after it, so nothing joins its whole. A paste is read whole by
 * `parseUnits`, or refused: "1,500.00" pasted as a price leaves the field as it was.
 */
export function groupTypedNumber(raw: string, previous?: string, places = Number.POSITIVE_INFINITY, currency?: string): string {
  if (previous === undefined || !oneKey(previous, raw)) {
    const read = pastedNumber(raw, places);
    if (read !== null) return read;
    if (previous !== undefined && /\d/.test(raw)) return previous;
  }
  // A price's dot is its decimal point only in a currency with cents; a count has none.
  return typedFace(keyedMarks(raw, previous, currency !== undefined && currencyInfo(currency).exponent > 0), places);
}

/** A pasted price or count read by `parseUnits`, in the field's marks: decimals as many as it has, up to `places`. */
function pastedNumber(raw: string, places: number): string | null {
  const text = figureText(raw);
  if (text === null) return raw.trim() === '' ? '' : null;
  try {
    const micro = parseUnits(text);
    const decimals = figureOf(micro, 6).split(',')[1]!.replace(/0+$/, '').slice(0, places === Number.POSITIVE_INFINITY ? 6 : places);
    const whole = figureOf(Math.floor(micro / 1_000_000), 0);
    return decimals ? `${whole},${decimals}` : whole;
  } catch {
    return null;
  }
}

/** What was put into `previous`, in one place and with nothing taken out, to make `next`; null for any other change. */
function insertedInto(previous: string, next: string): { at: number; text: string } | null {
  if (next.length <= previous.length) return null;
  let same = 0;
  while (same < previous.length && next[same] === previous[same]) same += 1;
  const tail = previous.slice(same);
  if (!next.endsWith(tail)) return null;
  return { at: same, text: next.slice(same, next.length - tail.length) };
}

/**
 * A plain figure already in an amount field, kept for another currency the field has moved to (a trade's holding
 * picked after the figure was typed): its digits stay as typed, grouping and all, and only cents the new currency
 * cannot hold are cut — "998,37" in rupiah is "998", "5,125" in dollars is "5,12". In a currency without cents a
 * last group of one or two digits after a dot or a comma is cents, as `parseMajor` reads it. Text that is not a plain
 * figure (a sum still being typed, "85+15") is left as it is for the field to work out.
 */
export function fitTypedCents(text: string, currency: string): string {
  if (!/^\s*-?[\d.,]*\s*$/.test(text)) return text;
  const { exponent } = currencyInfo(currency);
  if (exponent === 0) return text.replace(/[.,]\d{0,2}(\s*)$/, '$1');
  return text.replace(/,(\d*)(\s*)$/, (_, cents: string, tail: string) => `,${cents.slice(0, exponent)}${tail}`);
}

/** The most decimals a typed rate keeps: rates go to millionths and beyond (0,0000571). */
const RATE_DECIMALS = 8;

/**
 * An exchange rate as it is being typed, grouped as an amount is (`groupTypedAmount`): the whole part dotted every three
 * — "16.250" — and the decimals a rate has after one comma, "16.250,5". The decimal mark is found the way an amount's
 * is: a comma always; a dot when it was just typed, or when anything but three digits follow it.
 *
 * Only what the field shows. `parseRate` reads a lone "16.500" as 16,5 (P2-I1), so a field keeps the rate as
 * `plainRate` writes it ("16250.5") and shows it with `shownRate`: every reader of the rate is left as it was.
 */
export function groupTypedRate(raw: string, previous?: string): string {
  // A key typed: the dots are the field's own, a typed dot is ignored (a rate's quote is the rupiah, ruling 1 Dec
  // 2026), and the decimals go after a comma. Text pasted or given whole is read as before.
  const keyed = previous !== undefined && oneKey(previous, raw);
  const text = keyed ? keyedMarks(raw, previous, false) : raw;
  const mark = keyed ? text.indexOf(',') : rateMarkAt(text, previous);
  const whole = (mark >= 0 ? text.slice(0, mark) : text).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (mark < 0) return grouped;
  return `${grouped || '0'},${text.slice(mark + 1).replace(/\D/g, '').slice(0, RATE_DECIMALS)}`;
}

/**
 * Where a typed rate's decimal mark is, or -1. A comma always is one. A dot already in the field before this keystroke
 * was shown there as a thousands dot, so it stays one ("1.625" then a 0 is 16.250, not 1,6250); a dot typed or pasted
 * now is the decimal mark unless exactly three digits follow it, as in an amount. Taking characters away never makes one.
 */
function rateMarkAt(raw: string, previous: string | undefined): number {
  const comma = raw.lastIndexOf(',');
  if (comma >= 0) return comma;
  const dot = raw.lastIndexOf('.');
  if (dot < 0 || (previous !== undefined && onlyDeleted(previous, raw))) return -1;
  if (previous !== undefined && previous.slice(0, dot + 1) === raw.slice(0, dot + 1)) return -1;
  return raw.slice(dot + 1).replace(/\D/g, '').length === 3 ? -1 : dot;
}

/** A grouped rate (`groupTypedRate`) as the plain figure every rate reader takes: "16.250,5" is "16250.5". */
export function plainRate(grouped: string): string {
  return grouped.replace(/\./g, '').replace(',', '.');
}

/** A plain rate ("16250.5", as `plainRate` keeps it) as its field shows it: "16.250,5". */
export function shownRate(plain: string): string {
  return plain === '' ? '' : groupTypedRate(plain.replace('.', ','));
}

/**
 * One keystroke in a rate field: what was typed, grouped against what the field showed, kept plain. A field shows
 * `shownRate(value)` and sets `typedRate(text, value)`.
 */
export function typedRate(typed: string, plainBefore: string): string {
  return plainRate(groupTypedRate(typed, shownRate(plainBefore)));
}

/** Whether `next` is `previous` with some characters taken out of one place and nothing put in. */
function onlyDeleted(previous: string, next: string): boolean {
  if (next.length >= previous.length) return false;
  let same = 0;
  while (same < next.length && next[same] === previous[same]) same += 1;
  return previous.endsWith(next.slice(same));
}

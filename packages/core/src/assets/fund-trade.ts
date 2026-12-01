import { currencyInfo } from '../money/currencies';
import { divRound, formatUnits, PRICE_SCALE, UNITS_SCALE, unitsValueMinor } from './units';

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

/**
 * A money amount as it is being typed, grouped in id-ID as it goes: digits, a dot every three and — for a currency
 * with cents — one decimal comma with no more digits after it than the currency has. "1000000" is "1.000.000".
 * In a currency without cents, a trailing ",00" or ",0" is zero cents and is dropped.
 *
 * In a currency with cents the decimal mark is the last comma or dot typed (owner, 28 Nov 2026: an English keypad
 * offers only a dot, so "998.37" became 998). A comma always is one. A dot is one when no more digits follow it than
 * the currency has — but never exactly three, which is what follows a thousands dot: "1.234" stays one thousand two
 * hundred and thirty-four, while "998.", "998.37" and "1.234.5" are decimals. The text given back always writes the
 * decimal with a comma, as every amount field does, so "1234.5" is "1.234,5".
 *
 * `previous` is the field's text before this change. A change that only took characters away never turns a dot into
 * the decimal mark: deleting the 4 of "1.234" is 123, not 1,23.
 *
 * `places` stands in for the currency's own cents where a field takes another number of them: the one rupiah amount
 * that takes cents (a charge of 12.500,30) passes 2.
 */
export function groupTypedAmount(raw: string, currency: string, previous?: string, places?: number): string {
  const exponent = places ?? currencyInfo(currency).exponent;
  // A currency with no cents: a figure pasted with its zero cents ("50.000,00") keeps its whole units, rather than
  // the noughts joining them (5.000.000). Only noughts, one or two of them, after the last comma: "50,000" pasted
  // with an English thousands comma is still fifty thousand.
  const typed = exponent === 0 ? raw.replace(/,0{1,2}$/, '') : raw;
  const mark = exponent > 0 ? decimalMarkAt(typed, exponent, previous !== undefined && onlyDeleted(previous, typed)) : -1;
  const whole = (mark >= 0 ? typed.slice(0, mark) : typed).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (mark < 0) return grouped;
  const cents = typed.slice(mark + 1).replace(/\D/g, '').slice(0, exponent);
  return `${grouped || '0'},${cents}`;
}

/**
 * A figure with decimals of its own — an exchange rate, a price, a count of points — as it is being typed, grouped in
 * id-ID as an amount is: a dot every three, and one decimal comma with up to `places` digits after it (as many as are
 * typed by default; none for a whole count, whose decimals are dropped). "16250,5" is "16.250,5".
 *
 * A comma always is the decimal mark. A dot is one when it was just typed into what the field showed — an English
 * keypad offers only a dot — and every dot the field grouped with stays a thousands mark, so a digit typed after
 * "16.250" is 162.505. A figure not typed into the field's own text (given whole, or pasted over it) is read as
 * `parseUnits` reads one: its only dot is the decimal mark unless exactly three digits follow it — "16250.5" is
 * 16.250,5, "16.250" sixteen thousand two hundred and fifty. A change that only took characters away never turns a dot
 * into the decimal mark.
 *
 * The text given back is not what `parseRate` reads ("16.250" is 16,25 there): a rate field makes it plain first —
 * thousands dots out, the comma a dot.
 */
export function groupTypedNumber(raw: string, previous?: string, places = Number.POSITIVE_INFINITY): string {
  const mark = numberMarkAt(raw, previous);
  const whole = (mark >= 0 ? raw.slice(0, mark) : raw).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (mark < 0 || places <= 0) return grouped;
  return `${grouped || '0'},${raw.slice(mark + 1).replace(/\D/g, '').slice(0, places)}`;
}

/** Where the decimal mark of a typed figure stands, or -1 for none (`groupTypedNumber`). */
function numberMarkAt(raw: string, previous: string | undefined): number {
  const comma = raw.indexOf(',');
  if (comma >= 0) return comma;
  if (previous !== undefined) {
    if (onlyDeleted(previous, raw)) return -1;
    const added = insertedInto(previous, raw);
    if (added && added.text === '.') return added.at;
    if (added && !added.text.includes('.')) return -1;
  }
  const dot = raw.indexOf('.');
  if (dot < 0 || dot !== raw.lastIndexOf('.')) return -1;
  return raw.slice(dot + 1).replace(/\D/g, '').length === 3 ? -1 : dot;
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
  const mark = rateMarkAt(raw, previous);
  const whole = (mark >= 0 ? raw.slice(0, mark) : raw).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (mark < 0) return grouped;
  return `${grouped || '0'},${raw.slice(mark + 1).replace(/\D/g, '').slice(0, RATE_DECIMALS)}`;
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

/** Where the decimal mark of a typed amount in a currency with cents stands, or -1 for none (`groupTypedAmount`). */
function decimalMarkAt(typed: string, exponent: number, deleting: boolean): number {
  const comma = typed.lastIndexOf(',');
  const dot = typed.lastIndexOf('.');
  if (dot < comma || deleting) return comma;
  const after = typed.slice(dot + 1).replace(/\D/g, '').length;
  // A dot typed just now, with nothing after it yet: the decimal mark, unless a comma already is one ("12,5." is 12,5).
  if (after === 0) return comma >= 0 ? comma : dot;
  return after <= exponent && after !== 3 ? dot : comma;
}

/** Whether `next` is `previous` with some characters taken out of one place and nothing put in. */
function onlyDeleted(previous: string, next: string): boolean {
  if (next.length >= previous.length) return false;
  let same = 0;
  while (same < next.length && next[same] === previous[same]) same += 1;
  return previous.endsWith(next.slice(same));
}

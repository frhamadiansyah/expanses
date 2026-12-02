import { evaluateExact, parseMajor, parseRate } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { amountFace, amountInput, plainFace, priceDecimals, plainFigure, rateInput, typedAmount, typedCount } from './grouped-field';

/** Types `keys` one at a time into a field that shows `face(plain)`, as a person at a keyboard does. */
function typeInto(keys: string, change: (typed: string, face: string) => string, face: (plain: string) => string = plainFace) {
  let plain = '';
  for (const key of keys) plain = change(face(plain) + key, face(plain));
  return { plain, face: face(plain) };
}

/** Types `keys` one at a time into a rate field (`rateInput`), as a thumb does: what it holds, and what it shows. */
function typeRate(keys: string) {
  let plain = '';
  const set = (next: string) => (plain = next);
  for (const key of keys) {
    const { value, onChange } = rateInput(plain, set);
    const typed = value + key;
    onChange({ target: { value: typed, selectionStart: typed.length } } as never);
  }
  return { plain, face: rateInput(plain, set).value };
}

describe('a plain figure behind a grouped field', () => {
  it('makes a grouped face plain and back', () => {
    expect(plainFigure('5.000.000')).toBe('5000000');
    expect(plainFigure('16.250,5')).toBe('16250.5');
    expect(plainFigure('-1.234,')).toBe('-1234.');
    expect(plainFace('5000000')).toBe('5.000.000');
    expect(plainFace('16250.5')).toBe('16.250,5');
    expect(plainFace('-1234.')).toBe('-1.234,');
    expect(plainFace('')).toBe('');
    // Anything not a plain figure is shown as it stands: a sum being typed, a pasted cell.
    expect(plainFace('85000+15000')).toBe('85000+15000');
    expect(plainFace('Rp 50.000')).toBe('Rp 50.000');
  });

  it('groups an amount as it is typed and keeps the figure the save reads exact', () => {
    const idr = typeInto('5000000', (typed, face) => typedAmount(typed, face, 'IDR'));
    expect(idr).toEqual({ plain: '5000000', face: '5.000.000' });
    expect(parseMajor(idr.plain, 'IDR')).toBe(5_000_000);
    const usd = typeInto('1234,56', (typed, face) => typedAmount(typed, face, 'USD'));
    expect(usd).toEqual({ plain: '1234.56', face: '1.234,56' });
    expect(parseMajor(usd.plain, 'USD')).toBe(123_456);
    // A dot typed is the decimal point in dollars (ruling, 1 Dec 2026): "1.500" is 1,50; in rupiah it is the field's own.
    expect(typeInto('1.500', (typed, face) => typedAmount(typed, face, 'USD'))).toEqual({ plain: '1.50', face: '1,50' });
    expect(typeInto('250.000', (typed, face) => typedAmount(typed, face, 'IDR'))).toEqual({ plain: '250000', face: '250.000' });
    // A rupiah's "250,00" is 250 and never 25.000; "250,75" is refused by the reader, never 25.075.
    const rupiah = typeInto('250,00', (typed, face) => typedAmount(typed, face, 'IDR'));
    expect(rupiah).toEqual({ plain: '250.00', face: '250,00' });
    expect(parseMajor(rupiah.plain, 'IDR')).toBe(250);
    expect(() => parseMajor(typeInto('250,75', (typed, face) => typedAmount(typed, face, 'IDR')).plain, 'IDR')).toThrow();
    // A paste is read whole: "1,500.00" into a rupiah field is 1.500.
    expect(typedAmount('1,500.00', '', 'IDR', {}, true)).toBe('1500');
    // A three-decimal currency: plain, the dinar's 1234 is never read as 1,234.
    const kwd = typeInto('1234', (typed, face) => typedAmount(typed, face, 'KWD'));
    expect(kwd).toEqual({ plain: '1234', face: '1.234' });
    expect(parseMajor(kwd.plain, 'KWD')).toBe(1_234_000);
  });

  it('keeps a leading minus only where one may be typed', () => {
    expect(typedAmount('-5000', '-500', 'IDR', { negative: true })).toBe('-5000');
    expect(typedAmount('-', '', 'IDR', { negative: true })).toBe('-');
    expect(typedAmount('-5000', '-500', 'IDR')).toBe('5000');
  });

  it('leaves a sum being typed as it is, and works it out to the same figure', () => {
    // Kept as the plain expression the evaluator reads.
    expect(typedAmount('5.000.000+', '5.000.000', 'IDR', { expressions: true })).toBe('5000000+');
    expect(evaluateExact('5.000.000+250000', 'IDR')?.minor).toBe(5_250_000);
    // Back to a plain figure once the sum is taken away.
    expect(typedAmount('5.000.000', '5.000.000+', 'IDR', { expressions: true })).toBe('5000000');
    // A refund's minus is not a sum.
    expect(typedAmount('-5000', '-500', 'IDR', { expressions: true, negative: true })).toBe('-5000');
  });

  it('takes cents on a rupiah amount that allows them', () => {
    const typed = typeInto('12500,30', (t, face) => typedAmount(t, face, 'IDR', { places: 2 }));
    expect(typed).toEqual({ plain: '12500.30', face: '12.500,30' });
    expect(evaluateExact(typed.plain, 'IDR', { fractional: 'up' })).toEqual({ minor: 12_501, exactHundredths: 1_250_030 });
  });

  it('groups a rate and keeps it plain for parseRate', () => {
    const rate = typeRate('16250,5');
    expect(rate).toEqual({ plain: '16250.5', face: '16.250,5' });
    expect(parseRate(rate.plain)).toBe(16250.5);
    const whole = typeRate('16250');
    expect(whole).toEqual({ plain: '16250', face: '16.250' });
    expect(parseRate(whole.plain)).toBe(16250);
    expect(parseRate(typeRate('0,0000613').plain)).toBe(0.0000613);
  });

  it('groups a count of points, whole', () => {
    expect(typeInto('5000000', typedCount)).toEqual({ plain: '5000000', face: '5.000.000' });
    expect(typeInto('50.5', typedCount)).toEqual({ plain: '505', face: '505' });
  });

  it('shows an amount kept grouped by its owner as it stands, and groups one kept plain', () => {
    // A fund sheet keeps `bareFigure`'s grouped text; the Add form keeps the plain figure.
    expect(amountFace('776.000', 'IDR')).toBe('776.000');
    expect(amountFace('1.500,00', 'USD')).toBe('1.500,00');
    expect(amountFace('1.234.567', 'USD')).toBe('1.234.567');
    expect(amountFace('776000', 'IDR')).toBe('776.000');
    expect(amountFace('1500.00', 'USD')).toBe('1.500,00');
    expect(amountFace('12500.30', 'IDR', 2)).toBe('12.500,30');
    expect(amountFace('-500000', 'IDR')).toBe('-500.000');
    // A three-decimal currency's plain figure: its three decimals are cents, not a thousands group.
    expect(amountFace('1.234', 'KWD')).toBe('1,234');
  });
});

describe('re-review, 1 Dec 2026', () => {
  it('a selection replaced by one key is typing: "34" of US$1.234 replaced by 5 is 125', () => {
    expect(typedAmount('1.25', '1.234', 'USD')).toBe('125');
  });

  it('only a paste, by its input event, is read whole', () => {
    let held = '';
    const field = amountInput('', 'IDR', (plain) => (held = plain));
    field.onChange({ target: { value: '1,500.00', selectionStart: 8 }, nativeEvent: { inputType: 'insertFromPaste' } } as never);
    expect(held).toBe('1500');
    // The same text typed (or filled in) is read in the field's marks: the comma is rupiah cents, two at most.
    field.onChange({ target: { value: '1,500.00', selectionStart: 8 }, nativeEvent: { inputType: 'insertText' } } as never);
    expect(held).toBe('1.50');
  });

  it('a sum keeps the field’s marks out of what the evaluator reads: 1234 dinar then +1 is 1.235, not 2,234', () => {
    const sum = typeInto('1234+1', (typed, face) => typedAmount(typed, face, 'KWD', { expressions: true }), (plain) => amountInput(plain, 'KWD', () => undefined, { expressions: true }).value);
    expect(sum).toEqual({ plain: '1234+1', face: '1.234+1' });
    expect(evaluateExact(sum.plain, 'KWD')?.minor).toBe(1_235_000);
    // Dollars: a typed dot is the decimal point in each figure of the sum.
    const dollars = typeInto('1234.5+2.25', (typed, face) => typedAmount(typed, face, 'USD', { expressions: true }), (plain) => amountInput(plain, 'USD', () => undefined, { expressions: true }).value);
    expect(dollars).toEqual({ plain: '1234.5+2.25', face: '1.234,5+2,25' });
    expect(evaluateExact(dollars.plain, 'USD')?.minor).toBe(123_675);
    // Rupiah: the dot typed by habit is the field's.
    const rupiah = typeInto('85.000+15.000', (typed, face) => typedAmount(typed, face, 'IDR', { expressions: true }), (plain) => amountInput(plain, 'IDR', () => undefined, { expressions: true }).value);
    expect(rupiah).toEqual({ plain: '85000+15000', face: '85.000+15.000' });
    // Taking the sum away leaves the figure in the field's marks.
    expect(typedAmount('1.234', '1.234+', 'KWD', { expressions: true })).toBe('1234');
  });

  it('a percentage typed on the desktop is kept for the evaluator, as the keypad’s % is (owner, 2 Dec 2026)', () => {
    const field = (currency: string) => (plain: string) => amountInput(plain, currency, () => undefined, { expressions: true }).value;
    const off = typeInto('200000-10%', (typed, face) => typedAmount(typed, face, 'IDR', { expressions: true }), field('IDR'));
    expect(off).toEqual({ plain: '200000-10%', face: '200.000-10%' });
    expect(evaluateExact(off.plain, 'IDR')?.minor).toBe(180_000);
    const tip = typeInto('19,99+15%', (typed, face) => typedAmount(typed, face, 'USD', { expressions: true }), field('USD'));
    expect(tip).toEqual({ plain: '19.99+15%', face: '19,99+15%' });
    expect(evaluateExact(tip.plain, 'USD')?.minor).toBe(2299);
    // A % in the middle of a figure is a stray key, dropped; at its end it stays.
    expect(typedAmount('10%0', '100', 'IDR', { expressions: true })).toBe('100');
  });
});

describe('how many decimals a price field takes', () => {
  it('none for an IDX share or rupiah gold, four for a NAV, a bond’s % of par or a price in a currency with cents', () => {
    expect(priceDecimals('IDR')).toBe(0);
    expect(priceDecimals('IDR', 'nav')).toBe(4);
    expect(priceDecimals('IDR', 'percent')).toBe(4);
    expect(priceDecimals('USD')).toBe(4);
    expect(priceDecimals('JPY')).toBe(0);
  });
});


import { evaluateExact, parseMajor, parseRate } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { plainFace, plainFigure, typedAmount, typedCount, typedRate } from './grouped-field';

/** Types `keys` one at a time into a field that shows `face(plain)`, as a person at a keyboard does. */
function typeInto(keys: string, change: (typed: string, face: string) => string, face: (plain: string) => string = plainFace) {
  let plain = '';
  for (const key of keys) plain = change(face(plain) + key, face(plain));
  return { plain, face: face(plain) };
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
    const usd = typeInto('1234.56', (typed, face) => typedAmount(typed, face, 'USD'));
    expect(usd).toEqual({ plain: '1234.56', face: '1.234,56' });
    expect(parseMajor(usd.plain, 'USD')).toBe(123_456);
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
    expect(typedAmount('5.000.000+', '5.000.000', 'IDR', { expressions: true })).toBe('5.000.000+');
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
    const rate = typeInto('16250.5', typedRate);
    expect(rate).toEqual({ plain: '16250.5', face: '16.250,5' });
    expect(parseRate(rate.plain)).toBe(16250.5);
    const whole = typeInto('16250', typedRate);
    expect(whole).toEqual({ plain: '16250', face: '16.250' });
    expect(parseRate(whole.plain)).toBe(16250);
    expect(parseRate(typeInto('0,0000613', typedRate).plain)).toBe(0.0000613);
  });

  it('groups a count of points, whole', () => {
    expect(typeInto('5000000', typedCount)).toEqual({ plain: '5000000', face: '5.000.000' });
    expect(typeInto('50.5', typedCount)).toEqual({ plain: '505', face: '505' });
  });
});

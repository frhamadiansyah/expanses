import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluateAmount, evaluateExact, parseFractionalMajor, parseMajor } from '../src/index';

/*
 * Every figure the keypad reads is read by `parseMajor`, which is separator-agnostic: the last "." or "," followed
 * by 1..exponent digits is the decimal, every other one groups thousands. This file never states a second opinion
 * about separators — the first test below is the contract, and the rest are arithmetic on top of it.
 */
describe('what DONE works out', () => {
  // A single figure is exactly what the rest of the app would make of it. This is the whole of the convention:
  // if `evaluateAmount` and `parseMajor` ever part company, this test is the one that says so.
  it.each([
    ['85000', 'IDR'],
    ['85.000', 'IDR'],
    ['85,000', 'IDR'],
    ['1.234.567', 'IDR'],
    ['10.50', 'USD'],
    ['10,50', 'USD'],
    ['1,234.56', 'USD'],
    ['1.234,56', 'USD'],
    ['120', 'JPY'],
  ])('reads %s (%s) exactly as parseMajor does', (typed, currency) => {
    expect(evaluateAmount(typed, currency)).toBe(parseMajor(typed, currency));
  });

  it('adds and subtracts', () => {
    expect(evaluateAmount('120000+35000', 'IDR')).toBe(155_000);
    expect(evaluateAmount('100000−25000', 'IDR')).toBe(75_000);
    expect(evaluateAmount('100000-25000', 'IDR')).toBe(75_000);
    // Each operand is read by parseMajor, so a grouped figure adds up the same as a bare one.
    expect(evaluateAmount('120.000+35.000', 'IDR')).toBe(155_000);
    expect(evaluateAmount('10.50+2.25', 'USD')).toBe(1275);
  });

  it('multiplies and divides by a plain count, before it adds', () => {
    expect(evaluateAmount('85000×3', 'IDR')).toBe(255_000);
    expect(evaluateAmount('85000*3', 'IDR')).toBe(255_000);
    expect(evaluateAmount('450000÷4', 'IDR')).toBe(112_500);
    expect(evaluateAmount('10000+2000×3', 'IDR')).toBe(16_000);
    // The count is a count, not money: "3" after × is three of them, whatever the currency's exponent.
    expect(evaluateAmount('10.50×3', 'USD')).toBe(3150);
  });

  it('refuses a count that is not a whole number, rather than guessing what it meant', () => {
    expect(evaluateAmount('85000×2.5', 'IDR')).toBeNull();
    expect(evaluateAmount('85000÷1,5', 'IDR')).toBeNull();
  });

  it('rounds to the currency, away from zero', () => {
    expect(evaluateAmount('100÷3', 'IDR')).toBe(33);
    expect(evaluateAmount('10.00÷3', 'USD')).toBe(333);
    // 5÷2 = 2.5 exactly: floor would give 2, but "away from zero" rounds a true half up to 3.
    expect(evaluateAmount('5÷2', 'IDR')).toBe(3);
  });

  it('gives nothing back when it cannot be read, so the row keeps what it had', () => {
    expect(evaluateAmount('', 'IDR')).toBeNull();
    expect(evaluateAmount('85000+', 'IDR')).toBeNull();
    expect(evaluateAmount('abc', 'IDR')).toBeNull();
    expect(evaluateAmount('85000÷0', 'IDR')).toBeNull();
    // parseMajor throws on a figure with more decimals than the currency allows; DONE turns that into "not read"
    // rather than letting a MoneyError out of a keypad. (`parseMajor('100,50', 'IDR')` throws: IDR has no cents.)
    expect(() => parseMajor('100,50', 'IDR')).toThrow();
    expect(evaluateAmount('100,50', 'IDR')).toBeNull();
    // An amount is never negative: the sign is the mode, not the figure.
    expect(evaluateAmount('25000−85000', 'IDR')).toBeNull();
    expect(evaluateAmount('0', 'IDR')).toBeNull();
  });
});

describe('a refund typed with a leading minus', () => {
  it('reads a leading minus as a refund only when the caller allows one', () => {
    expect(evaluateAmount('−450000', 'IDR', { refund: true })).toBe(-450_000);
    expect(evaluateAmount('-450.000', 'IDR', { refund: true })).toBe(-450_000);
    // Without the option a leading minus is refused, as before: Income, Transfer and split lines.
    expect(evaluateAmount('−450000', 'IDR')).toBeNull();
    expect(evaluateAmount('−450000', 'IDR', { refund: false })).toBeNull();
  });

  it('works out an expression after the minus', () => {
    // Deposit 500.000 back less the 50.000 toll: −450.000.
    expect(evaluateAmount('−500000+50000', 'IDR', { refund: true })).toBe(-450_000);
    expect(evaluateAmount('−10.50×2', 'USD', { refund: true })).toBe(-2100);
  });

  it('still reads a plain figure as a purchase when refunds are allowed', () => {
    expect(evaluateAmount('450000', 'IDR', { refund: true })).toBe(450_000);
    expect(evaluateAmount('100000−25000', 'IDR', { refund: true })).toBe(75_000);
  });

  it('refuses a minus that does not come to money back, and a bare minus', () => {
    expect(evaluateAmount('−100+500', 'IDR', { refund: true })).toBeNull();
    expect(evaluateAmount('−', 'IDR', { refund: true })).toBeNull();
    expect(evaluateAmount('−0', 'IDR', { refund: true })).toBeNull();
    expect(evaluateAmount('−−5', 'IDR', { refund: true })).toBeNull();
    expect(evaluateAmount('+5', 'IDR', { refund: true })).toBeNull();
  });
});

describe('decimals on a currency with no minor unit, when the caller allows them', () => {
  const run = { numRuns: 300, seed: 20261014 } as const;

  it('sums the operands exactly in hundredths and rounds once, at the end', () => {
    // 12.500,30 + 0,80 = 12.501,10, rounded once. Rounding each operand first would give 12.500 + 0 = 12.500 for an
    // income, where the exact sum rounds down to 12.501.
    expect(evaluateExact('12.500,30+0,80', 'IDR', { fractional: 'up' })).toEqual({ minor: 12_502, exactHundredths: 1_250_110 });
    expect(evaluateAmount('12.500,30+0,80', 'IDR', { fractional: 'up' })).toBe(12_502);
    expect(evaluateExact('12.500,30+0,80', 'IDR', { fractional: 'down' })).toEqual({ minor: 12_501, exactHundredths: 1_250_110 });
    // 0,30 + 0,70 is one whole rupiah: no exact figure, and no rounding to do.
    expect(evaluateExact('0,30+0,70', 'IDR', { fractional: 'up' })).toEqual({ minor: 1, exactHundredths: null });
  });

  it('rounds an expense up and an income down', () => {
    expect(evaluateExact('12.500,30', 'IDR', { fractional: 'up' })).toEqual({ minor: 12_501, exactHundredths: 1_250_030 });
    expect(evaluateExact('12.345,67', 'IDR', { fractional: 'down' })).toEqual({ minor: 12_345, exactHundredths: 1_234_567 });
  });

  it('keeps × and ÷ counts whole', () => {
    expect(evaluateExact('12.500,30×2', 'IDR', { fractional: 'up' })).toEqual({ minor: 25_001, exactHundredths: 2_500_060 });
    expect(evaluateExact('12.500,30×2,5', 'IDR', { fractional: 'up' })).toBeNull();
    expect(evaluateExact('100,50÷2', 'IDR', { fractional: 'down' })).toEqual({ minor: 50, exactHundredths: 5025 });
  });

  it('reads a refund: the minor is negative and rounded up in size, the exact figure is positive', () => {
    expect(evaluateExact('−12.500,30', 'IDR', { refund: true, fractional: 'up' })).toEqual({ minor: -12_501, exactHundredths: 1_250_030 });
    expect(evaluateAmount('−12.500,30', 'IDR', { refund: true, fractional: 'up' })).toBe(-12_501);
    // Without the refund option a leading minus is still refused.
    expect(evaluateExact('−12.500,30', 'IDR', { fractional: 'up' })).toBeNull();
  });

  it('gives nothing back when the figure comes to nothing once rounded', () => {
    expect(evaluateExact('0,30', 'IDR', { fractional: 'down' })).toBeNull();
    expect(evaluateExact('0,30', 'IDR', { fractional: 'up' })).toEqual({ minor: 1, exactHundredths: 30 });
    expect(evaluateExact('', 'IDR', { fractional: 'up' })).toBeNull();
    expect(evaluateExact('12,5+', 'IDR', { fractional: 'up' })).toBeNull();
  });

  it('still refuses decimals when the option is absent, as it always did', () => {
    expect(evaluateAmount('12.500,30', 'IDR')).toBeNull();
    expect(evaluateExact('12.500,30', 'IDR')).toBeNull();
    expect(evaluateExact('12.500', 'IDR')).toEqual({ minor: 12_500, exactHundredths: null });
  });

  it('leaves a currency with decimals alone', () => {
    expect(evaluateExact('10.50+2.25', 'USD', { fractional: 'up' })).toEqual({ minor: 1275, exactHundredths: null });
    expect(evaluateAmount('10.00÷3', 'USD', { fractional: 'up' })).toBe(333);
  });

  it('rounds by direction only when a typed figure has cents; a whole expression is worked out as it always was', () => {
    // 100÷3 has no typed cents: 33 to the nearest rupiah, either way, and no exact figure.
    expect(evaluateExact('100÷3', 'IDR', { fractional: 'up' })).toEqual({ minor: 33, exactHundredths: null });
    expect(evaluateAmount('100÷3', 'IDR', { fractional: 'up' })).toBe(33);
    // 5÷2 is a true half: away from zero, not floored, even for an income.
    expect(evaluateExact('5÷2', 'IDR', { fractional: 'down' })).toEqual({ minor: 3, exactHundredths: null });
    expect(evaluateExact('−100÷3', 'IDR', { refund: true, fractional: 'up' })).toEqual({ minor: -33, exactHundredths: null });
    // A typed fraction anywhere in it, and the whole expression is exact: 100,30÷3 = 33,43 → 34 up.
    expect(evaluateExact('100,30÷3', 'IDR', { fractional: 'up' })).toEqual({ minor: 34, exactHundredths: 3343 });
    expect(evaluateExact('100÷3+0,10', 'IDR', { fractional: 'up' })).toEqual({ minor: 34, exactHundredths: 3343 });
    // Typed ",00" is no fraction.
    expect(evaluateExact('100,00÷3', 'IDR', { fractional: 'up' })).toEqual({ minor: 33, exactHundredths: null });
  });

  it('property: an expression with no typed cents gives the same result with fractional as without it', () => {
    const term = fc.tuple(fc.integer({ min: 0, max: 100_000_000 }), fc.constantFrom('', '×', '÷'), fc.integer({ min: 1, max: 12 }));
    fc.assert(
      fc.property(
        fc.array(fc.tuple(term, fc.constantFrom('+', '−')), { minLength: 1, maxLength: 4 }),
        fc.constantFrom('up' as const, 'down' as const),
        fc.boolean(),
        fc.boolean(),
        (terms, direction, refund, lead) => {
          const body = terms.map(([[n, op, k], sign], i) => `${i === 0 ? '' : sign}${n}${op ? `${op}${k}` : ''}`).join('');
          const text = refund && lead ? `−${body}` : body;
          const plain = evaluateAmount(text, 'IDR', { refund });
          expect(evaluateAmount(text, 'IDR', { refund, fractional: direction })).toBe(plain);
          expect(evaluateExact(text, 'IDR', { refund, fractional: direction })).toEqual(plain === null ? null : { minor: plain, exactHundredths: null });
        },
      ),
      run,
    );
  });

  it('property: a single figure reads as parseFractionalMajor reads it', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000_000_000 }), fc.integer({ min: 0, max: 99 }), fc.boolean(), (whole, cents, up) => {
        const text = `${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${String(cents).padStart(2, '0')}`;
        const direction = up ? 'up' : 'down';
        expect(evaluateExact(text, 'IDR', { fractional: direction })).toEqual(parseFractionalMajor(text, 'IDR', direction));
      }),
      run,
    );
  });

  it('property: a sum of decimal operands is the ceiling or floor of the exact total', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 1_000_000_000 }), { minLength: 1, maxLength: 5 }), fc.boolean(), (operands, up) => {
        const text = operands.map((h) => `${Math.floor(h / 100)},${String(h % 100).padStart(2, '0')}`).join('+');
        const exact = operands.reduce((a, b) => a + b, 0);
        const minor = up ? Math.ceil(exact / 100) : Math.floor(exact / 100);
        const result = evaluateExact(text, 'IDR', { fractional: up ? 'up' : 'down' });
        if (minor <= 0) expect(result).toBeNull();
        else expect(result).toEqual({ minor, exactHundredths: exact % 100 === 0 ? null : exact });
      }),
      run,
    );
  });

  it('property: a whole expression gives what evaluateAmount gave without the option, and no exact figure', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 1_000_000_000 }), { minLength: 1, maxLength: 4 }), fc.boolean(), (operands, up) => {
        const text = operands.join('+');
        expect(evaluateExact(text, 'IDR', { fractional: up ? 'up' : 'down' })).toEqual({ minor: evaluateAmount(text, 'IDR'), exactHundredths: null });
      }),
      run,
    );
  });
});

/*
 * % as the iPhone calculator has it (owner, 2 Dec 2026, P1): after + or − a share of what came before, after × the share
 * itself, after ÷ a division by the share, and alone b/100 of one unit. Invented figures.
 */
describe('a percentage', () => {
  it('takes a share off, or adds one on, after − and +', () => {
    expect(evaluateAmount('200000−10%', 'IDR')).toBe(180_000);
    expect(evaluateAmount('100000+10%', 'IDR')).toBe(110_000);
    expect(evaluateAmount('200.000-10%', 'IDR')).toBe(180_000);
    // The share is of everything before it, not of the last figure alone: 10% of 120.000.
    expect(evaluateAmount('100000+20000+10%', 'IDR')).toBe(132_000);
  });

  it('is the share itself after ×, and divides by the share after ÷', () => {
    expect(evaluateAmount('200000×10%', 'IDR')).toBe(20_000);
    expect(evaluateAmount('50000÷25%', 'IDR')).toBe(200_000);
    expect(evaluateAmount('50000÷0%', 'IDR')).toBeNull();
  });

  it('alone is b/100 of one unit of money', () => {
    expect(evaluateAmount('50%', 'USD')).toBe(50);
    expect(evaluateAmount('250%', 'IDR')).toBe(3);
    expect(evaluateAmount('0%', 'IDR')).toBeNull();
  });

  it('works in a currency with cents', () => {
    expect(evaluateAmount('19,99+15%', 'USD')).toBe(2299);
    expect(evaluateAmount('80.00−12,5%', 'USD')).toBe(7000);
    expect(evaluateAmount('10.00×7.5%', 'USD')).toBe(75);
  });

  it('rounds what it leaves over to the currency, once, half away from zero', () => {
    // 12.345 − 10% = 11.110,5: a true half, so 11.111 in rupiah.
    expect(evaluateAmount('12345−10%', 'IDR')).toBe(11_111);
    // 1.006 − 10% = 905,4: the nearest rupiah, as 100÷3 is worked out, with or without decimals allowed.
    expect(evaluateAmount('1006−10%', 'IDR')).toBe(905);
    expect(evaluateExact('1006−10%', 'IDR', { fractional: 'up' })).toEqual({ minor: 905, exactHundredths: null });
    // 10,05 × 10% = 1,005 dollars: 100,5 cents, rounded to 1,01.
    expect(evaluateAmount('10.05×10%', 'USD')).toBe(101);
  });

  it('follows the cents rule on a whole-unit currency: typed cents make it exact, rounded by direction', () => {
    // 12.500,30 + 10% = 13.750,33: up for an expense, down for an income.
    expect(evaluateExact('12.500,30+10%', 'IDR', { fractional: 'up' })).toEqual({ minor: 13_751, exactHundredths: 1_375_033 });
    expect(evaluateExact('12.500,30+10%', 'IDR', { fractional: 'down' })).toEqual({ minor: 13_750, exactHundredths: 1_375_033 });
  });

  it('keeps a refund a refund', () => {
    // Money back of 200.000, less 10%: −180.000.
    expect(evaluateAmount('−200000−10%', 'IDR', { refund: true })).toBe(-180_000);
    expect(evaluateAmount('−10%', 'IDR', { refund: true })).toBeNull();
  });

  it('refuses a percentage it cannot read', () => {
    expect(evaluateAmount('200000−%', 'IDR')).toBeNull();
    expect(evaluateAmount('200000−10%%', 'IDR')).toBeNull();
    expect(evaluateAmount('200000−10%5', 'IDR')).toBeNull();
    // A share first is b/100 of one rupiah, as a calculator would have it: 2.000, less 10.
    expect(evaluateAmount('200000%−10', 'IDR')).toBe(1990);
    expect(evaluateAmount('%', 'IDR')).toBeNull();
  });
});

describe('a figure too long to be a number (review, 2 Dec 2026)', () => {
  const huge = '9'.repeat(400);
  it('is never read, and never throws', () => {
    for (const expression of [`1×${huge}`, `1÷${huge}`, `${huge}`, `${huge}+1`, `1+${huge}%`, `${huge}×${huge}`]) {
      expect(() => evaluateAmount(expression, 'IDR')).not.toThrow();
      expect(() => evaluateAmount(expression, 'USD')).not.toThrow();
      expect(() => evaluateExact(expression, 'IDR', { fractional: 'up' })).not.toThrow();
      expect(evaluateAmount(expression, 'IDR')).toBeNull();
    }
  });
});

describe('a percentage on a field of whole units with cents (review, 2 Dec 2026)', () => {
  it('rounds once, straight to the final precision, in the chosen direction', () => {
    // 99,50 + 0,5% = 99,9975: down for an income is 99, not 100 by way of 100,00.
    expect(evaluateExact('99,50+0,5%', 'IDR', { fractional: 'down' })?.minor).toBe(99);
    // And up for an expense is 100.
    expect(evaluateExact('99,50+0,5%', 'IDR', { fractional: 'up' })?.minor).toBe(100);
    // 100,01 − 0,01% of it = 99,999999: up is 100, down is 99.
    expect(evaluateExact('100,01-0,01%', 'IDR', { fractional: 'up' })?.minor).toBe(100);
    expect(evaluateExact('100,01-0,01%', 'IDR', { fractional: 'down' })?.minor).toBe(99);
  });
});

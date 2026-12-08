import { describe, expect, it } from 'vitest';
import { adjustActual, adjustChoices, adjustDifference, adjustRoundsNote, adjustTitle, defaultAdjustAs, differenceWords } from './adjust-model';

describe('adjusting a balance', () => {
  it('names the sheet Adjust balance for every kind, and picks the likely cause by kind', () => {
    expect(adjustTitle).toBe('Adjust balance');
    expect(defaultAdjustAs('cash')).toBe('cashflow');
    expect(defaultAdjustAs('bank')).toBe('correction');
  });

  it('reads the difference from what was typed, in the account currency', () => {
    expect(adjustDifference('887.500', 'IDR', 932_500)).toBe(-45_000);
    expect(adjustDifference('', 'IDR', 932_500)).toBeNull();
    expect(adjustDifference('abc', 'IDR', 932_500)).toBeNull();
    expect(adjustDifference('10.50', 'USD', 1_000)).toBe(50);
  });

  it('says which way the figure moved and words the choices to match', () => {
    expect(differenceWords(-45_000, 'IDR').replace(/\s/g, ' ')).toBe('Rp 45.000 less');
    expect(differenceWords(2_000, 'IDR')).toMatch(/2\.000 more$/);
    expect(adjustChoices(-1).map((c) => c.label)).toEqual(['Spending I didn’t record', 'Just a correction']);
    expect(adjustChoices(1)[0]!.detail).toBe('Counts in Cashflow, as “Unrecorded income”');
    expect(adjustChoices(1)[1]!.detail).toBe('Fixes the balance; not counted as income');
  });

  it('takes cents on a whole-unit currency and sets the whole figure, rounded down (option A, 8 Dec 2026)', () => {
    // ₩214.330,18 as the bank app shows it: the field holds "214330.18".
    expect(adjustActual('214330.18', 'KRW')).toEqual({ minor: 214_330, exactHundredths: 21_433_018 });
    expect(adjustActual('214330.99', 'KRW')?.minor).toBe(214_330);
    expect(adjustActual('48210.5', 'JPY')?.minor).toBe(48_210);
    expect(adjustActual('1250000.75', 'IDR')?.minor).toBe(1_250_000);
    expect(adjustActual('214330', 'KRW')).toEqual({ minor: 214_330, exactHundredths: null });
    expect(adjustRoundsNote('214330.18', 'KRW')?.replace(/\s/g, ' ')).toBe('Rounds to ₩214.330');
    expect(adjustRoundsNote('214330', 'KRW')).toBeNull();
    expect(adjustRoundsNote('214330.00', 'KRW')).toBeNull();
  });

  it('a balance already at the whole figure matches: no difference, so nothing to save', () => {
    expect(adjustDifference('214330.18', 'KRW', 214_330)).toBe(0);
    expect(adjustDifference('214331.40', 'KRW', 214_330)).toBe(1);
  });

  it('a currency with cents of its own reads as before, with no note', () => {
    expect(adjustActual('10.50', 'USD')).toEqual({ minor: 1_050, exactHundredths: null });
    expect(adjustDifference('10.50', 'USD', 1_000)).toBe(50);
    expect(adjustRoundsNote('10.50', 'USD')).toBeNull();
  });
});

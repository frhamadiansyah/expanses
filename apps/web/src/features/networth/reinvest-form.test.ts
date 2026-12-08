import { describe, expect, it } from 'vitest';
import { reinvestSave } from './reinvest-form';

const none = { reinvestedMinor: null, reinvestedIntoAccountId: null };

describe('the Reinvested sheet’s ✓', () => {
  it('saves an amount up to the payment before tax, with or without a holding', () => {
    expect(reinvestSave({ amount: '61.500', into: 'ori' }, none, 61_500, 'IDR')).toEqual({ ready: true, amountMinor: 61_500, intoAccountId: 'ori' });
    expect(reinvestSave({ amount: '20.000', into: '' }, none, 61_500, 'IDR')).toEqual({ ready: true, amountMinor: 20_000, intoAccountId: null });
  });

  it('stays dim for more than the payment, for what is not a figure, and while nothing changed', () => {
    expect(reinvestSave({ amount: '61.501', into: 'ori' }, none, 61_500, 'IDR')).toEqual({ ready: false });
    expect(reinvestSave({ amount: 'abc', into: 'ori' }, none, 61_500, 'IDR')).toEqual({ ready: false });
    expect(reinvestSave({ amount: '', into: '' }, none, 61_500, 'IDR')).toEqual({ ready: false });
    expect(reinvestSave({ amount: '30.000', into: 'ori' }, { reinvestedMinor: 30_000, reinvestedIntoAccountId: 'ori' }, 61_500, 'IDR')).toEqual({ ready: false });
  });

  it('saves a new holding for the same amount, and an emptied amount that takes the marker off', () => {
    const saved = { reinvestedMinor: 30_000, reinvestedIntoAccountId: 'ori' };
    expect(reinvestSave({ amount: '30.000', into: 'sr' }, saved, 61_500, 'IDR')).toEqual({ ready: true, amountMinor: 30_000, intoAccountId: 'sr' });
    expect(reinvestSave({ amount: '', into: 'ori' }, saved, 61_500, 'IDR')).toEqual({ ready: true, amountMinor: 0, intoAccountId: 'ori' });
  });
});

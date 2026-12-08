import { describe, expect, it } from 'vitest';
import { FINAL_TAX_KEY, isWithheldTaxLine, tradeRowName, withheldTaxMinor } from '../src/index';

/*
 * Tax withheld at source (owner, 8 Dec 2026, option A "net"). Invented figures: Bond A 2029 pays 266.667 gross, 26.667
 * tax withheld, 240.000 reaches the bank.
 */

const line = (accountKind: string, amountMinor: number, accountSystemKey: string | null = null) => ({ accountKind, amountMinor, accountSystemKey });

describe('tax withheld on a payment', () => {
  const coupon = [line('asset', 240_000), line('expense', 26_667, FINAL_TAX_KEY), line('income', -266_667, 'income.investment')];

  it('is a final-tax line on a transaction that also has an income line', () => {
    expect(isWithheldTaxLine(coupon[1]!, coupon)).toBe(true);
    expect(withheldTaxMinor(coupon)).toBe(26_667);
  });

  it('is not a final tax paid on its own, with no income beside it', () => {
    const paid = [line('expense', 500_000, FINAL_TAX_KEY), line('asset', -500_000)];
    expect(isWithheldTaxLine(paid[0]!, paid)).toBe(false);
    expect(withheldTaxMinor(paid)).toBe(0);
  });

  it('is never any other line', () => {
    expect(isWithheldTaxLine(coupon[0]!, coupon)).toBe(false);
    expect(isWithheldTaxLine(coupon[2]!, coupon)).toBe(false);
    const other = [line('asset', 240_000), line('expense', 26_667, 'household.groceries'), line('income', -266_667)];
    expect(withheldTaxMinor(other)).toBe(0);
  });

  it('is not a sell’s tax: a realized gain is no income it is withheld from (sells undecided, 8 Dec 2026)', () => {
    const sell = [line('asset', 2_997_000), line('expense', 3_000, FINAL_TAX_KEY), line('asset', -2_500_000), line('income', -500_000, 'income.realized_gains')];
    expect(isWithheldTaxLine(sell[1]!, sell)).toBe(false);
    expect(withheldTaxMinor(sell)).toBe(0);
  });

  it('does not count an exchange gain as the income it came off', () => {
    const exchange = [line('asset', 100), line('expense', 10, FINAL_TAX_KEY), line('income', -110, 'income.exchange_gain')];
    expect(withheldTaxMinor(exchange)).toBe(0);
  });
});

describe('a trade’s row name', () => {
  it('names a coupon, a dividend and other income after the holding', () => {
    expect(tradeRowName({ kind: 'income', holdingName: 'Bond A 2029', assetKind: 'bond' })).toBe('Coupon · Bond A 2029');
    expect(tradeRowName({ kind: 'income', holdingName: 'Saham Contoh', assetKind: 'stock' })).toBe('Dividend · Saham Contoh');
    expect(tradeRowName({ kind: 'income', holdingName: 'Reksa Contoh', assetKind: 'fund' })).toBe('Income · Reksa Contoh');
    expect(tradeRowName({ kind: 'income', holdingName: 'Reksa Contoh', assetKind: null })).toBe('Income · Reksa Contoh');
  });

  it('names a sell after its holding, whatever the holding is (owner, 8 Dec 2026: a sell is a move)', () => {
    expect(tradeRowName({ kind: 'sell', holdingName: 'Contoh Tbk', assetKind: 'stock' })).toBe('Sell · Contoh Tbk');
    expect(tradeRowName({ kind: 'sell', holdingName: 'Bond A 2029', assetKind: 'bond' })).toBe('Sell · Bond A 2029');
    expect(tradeRowName({ kind: 'sell', holdingName: 'Emas Contoh', assetKind: null })).toBe('Sell · Emas Contoh');
  });

  it('leaves a buy and a change of units as they were', () => {
    expect(tradeRowName({ kind: 'buy', holdingName: 'Saham Contoh', assetKind: 'stock' })).toBeNull();
    expect(tradeRowName({ kind: 'unit_change', holdingName: 'Saham Contoh', assetKind: 'stock' })).toBeNull();
  });
});

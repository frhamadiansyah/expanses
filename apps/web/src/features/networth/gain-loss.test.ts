import type { AssetValueRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { gainLossFrom } from './gain-loss';

const value = (partial: Partial<AssetValueRow> & Pick<AssetValueRow, 'accountId' | 'name' | 'mode'>): AssetValueRow => ({
  planGroup: 'invest',
  subtype: 'investment',
  person: null,
  valueMinor: 0,
  costMinor: 0,
  source: 'price',
  asOf: null,
  currency: 'IDR',
  coretaxCode: null,
  stale: false,
  unitsMicro: null,
  ...partial,
});

// Invented holdings: none of these are anyone's real figures.
const gold = value({ accountId: 'gold', name: 'Antam gold bars', mode: 'market', costMinor: 17_400_000, valueMinor: 23_960_000 });
const bond = value({ accountId: 'bond', name: 'ORI027', mode: 'market', costMinor: 12_000_000, valueMinor: 11_820_000 });
const fund = value({ accountId: 'fund', name: 'Pasar uang fund', mode: 'amount', costMinor: 5_000_000, valueMinor: 5_160_000 });
const laptop = value({ accountId: 'laptop', name: 'Laptop', subtype: 'property', mode: 'snapshot', costMinor: 21_000_000, valueMinor: 13_500_000, source: 'valuation' });
const bank = value({ accountId: 'bank', name: 'Bank Jago', subtype: 'bank', mode: 'derived', costMinor: 3_000_000, valueMinor: 3_000_000, source: 'ledger' });

describe('gain and loss of what is held', () => {
  it('adds up the market and by-money holdings, biggest change first; a thing valued by estimate is apart and counted in nothing', () => {
    const result = gainLossFrom([bank, laptop, bond, fund, gold], 'IDR', {});
    expect(result.held.map((line) => [line.name, line.gainMinor])).toEqual([
      ['Antam gold bars', 6_560_000],
      ['ORI027', -180_000],
      ['Pasar uang fund', 160_000],
    ]);
    expect(result.total).toEqual({ costMinor: 34_400_000, valueMinor: 40_940_000, gainMinor: 6_540_000, missing: [], converted: false });
    expect(result.others.map((line) => [line.name, line.gainMinor])).toEqual([['Laptop', -7_500_000]]);
  });

  it('leaves out a holding sold out, a thing still at its cost, and money lent to a person', () => {
    const soldOut = value({ accountId: 'sold', name: 'BBRI', mode: 'market', costMinor: 0, valueMinor: 0 });
    const atCost = value({ accountId: 'car', name: 'Car', subtype: 'vehicle', mode: 'snapshot', costMinor: 90_000_000, valueMinor: 90_000_000, source: 'cost' });
    const lent = value({ accountId: 'lent', name: 'Owed by Rani', subtype: 'receivable', mode: 'snapshot', costMinor: 2_000_000, valueMinor: 1_000_000, person: 'Rani' });
    const result = gainLossFrom([soldOut, atCost, lent, gold], 'IDR', {});
    expect(result.held.map((line) => line.accountId)).toEqual(['gold']);
    expect(result.others).toEqual([]);
  });

  it('converts another currency to the base, and says no total while a rate is missing', () => {
    const usd = value({ accountId: 'aapl', name: 'AAPL', mode: 'market', currency: 'USD', costMinor: 10_000, valueMinor: 12_500 });
    const withRate = gainLossFrom([gold, usd], 'IDR', { USD: 16_000 });
    expect(withRate.total.gainMinor).toBe(6_560_000 + 400_000);
    expect(withRate.total.converted).toBe(true);
    const noRate = gainLossFrom([gold, usd], 'IDR', {});
    expect(noRate.total).toMatchObject({ gainMinor: null, missing: ['USD'] });
  });
});

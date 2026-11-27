import { describe, expect, it } from 'vitest';
import { addAssetSearch } from './add-asset-search';

describe('New asset’s place in the URL', () => {
  it('carries the account Trade’s Paid with had chosen', () => {
    expect(addAssetSearch({ from: 'trade', pay: 'acct-usd' })).toEqual({ from: 'trade', pay: 'acct-usd' });
  });

  it('drops an empty or odd account', () => {
    expect(addAssetSearch({ from: 'trade', pay: '' })).toEqual({ from: 'trade' });
    expect(addAssetSearch({ pay: 7 })).toEqual({});
  });
});

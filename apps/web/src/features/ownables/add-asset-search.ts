import { ASSET_FAMILIES } from '@expanses/core';
import type { PickerPlace } from './OwnablePicker';

export interface AddAssetSearch extends PickerPlace {
  /** Opened from Trade's ＋ New investment: once saved, the new holding's page opens, its buy already recorded. */
  from?: 'trade';
  /** The account Trade's Paid with had chosen, carried in so the new holding's purchase starts paid with it. */
  pay?: string;
  /** A charge under review being recorded as this buy (`charge-buy.ts`): it takes the buy as its record once saved. */
  charge?: string;
  /** The charge's figure, as typed, and its day: the purchase starts with them. */
  cost?: string;
  on?: string;
}

/** New asset's place in the URL, so Back from a screen it led to (Add a holding) returns to the same list. */
export const addAssetSearch = (search: Record<string, unknown>): AddAssetSearch => ({
  ...(ASSET_FAMILIES.some((f) => f.id === search.family) ? { family: search.family as PickerPlace['family'] } : {}),
  ...(typeof search.query === 'string' && search.query !== '' ? { query: search.query } : {}),
  ...(search.from === 'trade' ? { from: 'trade' as const } : {}),
  ...(typeof search.pay === 'string' && search.pay !== '' ? { pay: search.pay } : {}),
  ...(typeof search.charge === 'string' && search.charge !== '' ? { charge: search.charge } : {}),
  ...(typeof search.cost === 'string' && search.cost !== '' ? { cost: search.cost } : {}),
  ...(typeof search.on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(search.on) ? { on: search.on } : {}),
});

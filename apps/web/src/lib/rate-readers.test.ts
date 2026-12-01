import { parseRate } from '@expanses/core';
import { createDatabase, createWorkspace, findRate, migrate } from '@expanses/db';
import { createNodeExecutor } from '@expanses/db/node';
import { describe, expect, it } from 'vitest';
import { kmkRateOf } from '../features/coretax/KmkRates';
import { readPockets } from '../features/accounts/pockets';
import { rateInput } from './grouped-field';
import { openingRateFor, ratePreview, ratesForSave } from './rates';

/*
 * Every reader behind a rate field that groups as it is typed (`rateInput`) gets the plain figure, never the face:
 * "16250" typed is a rate of 16250, not the 16,25 `parseRate` would make of "16.250" (P2-I1). One test per reader.
 */

async function setup() {
  const database = createDatabase(createNodeExecutor());
  await migrate(database);
  const ws = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  return { database, ws };
}

/** Types `keys` one at a time into a rate field (`rateInput`): what it holds, and what it shows. */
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

const nothingHeld = async () => ({ rates: {} as Record<string, number> });

describe('a rate typed into a grouped field, as each reader reads it', () => {
  const typed = typeRate('16250');

  it('shows 16.250 and holds 16250', () => {
    expect(typed).toEqual({ plain: '16250', face: '16.250' });
  });

  it('parseRate (Move, a deposit proposal, Rate that day on a listed trade): 16250', () => {
    expect(parseRate(typed.plain)).toBe(16250);
    expect(parseRate(typeRate('16250,5').plain)).toBe(16250.5);
    // A dot typed is ignored in a rate (its quote is the rupiah): "16.250" is 16250, and decimals go after a comma.
    expect(parseRate(typeRate('16.250').plain)).toBe(16250);
  });

  it('openingRateFor (Add pocket, an account, a debt, a card, an asset, a sell, a trade’s day rates): 16250, stored so', async () => {
    const { database, ws } = await setup();
    expect(await openingRateFor({ database, ws, currency: 'USD', openedOn: '2026-11-02', openingBalanceMinor: 240_000, typed: typed.plain, resolveRates: nothingHeld })).toBe(16250);
    expect((await findRate(database, 'USD', 'IDR', '2026-11-02'))!.rate).toBe(16250);
  });

  it('a pocket’s rate goes through readPockets to the same reader unchanged', () => {
    expect(readPockets([{ currency: 'USD', balance: '2400.00', rate: typed.plain }])[0]!.typedRate).toBe('16250');
  });

  it('ratesForSave (a debt’s payment, a repayment, a goal’s money, a loan payment): 16250', async () => {
    const { database, ws } = await setup();
    const rates = await ratesForSave({ database, ws, currency: 'USD', occurredOn: '2026-11-02', amountMinor: 10_000, typed: typed.plain, resolveRates: nothingHeld, onMissing: () => undefined });
    expect(rates).toEqual({ USD: 16250 });
  });

  it('ratePreview, the hint under the field: reads 16.250', () => {
    expect(ratePreview(typed.plain, 'USD', 'IDR')).toBe('Reads as 1 USD = 16.250 IDR');
  });

  it('the KMK rate: 16250, and a decree’s decimals kept', () => {
    expect(kmkRateOf(typed.plain)).toBe(16250);
    expect(kmkRateOf(typeRate('15416,25').plain)).toBe(15416.25);
  });

  it('"16.500" typed key by key is 16500, the dot being the field’s; parseRate still reads a lone "16.500" as 16,5 (P2-I1)', () => {
    const typedOnce = typeRate('16.500');
    expect(typedOnce).toEqual({ plain: '16500', face: '16.500' });
    expect(parseRate(typedOnce.plain)).toBe(16500);
    // Stored or pasted text keeps its old reading.
    expect(parseRate('16.500')).toBe(16.5);
  });
});

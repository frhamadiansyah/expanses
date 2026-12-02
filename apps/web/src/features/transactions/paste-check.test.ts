import { describe, expect, it } from 'vitest';
import { addLabel, checkRows, checkTitle, rowsToAdd, withCategory, withPaid } from './paste-check';

// Invented rows: places, figures and dates are made up.
const TODAY = '2026-12-02';
const cells = (over: Partial<{ date: string; description: string; amount: string; paid: string; category: string }> = {}) => ({ date: '28/11', description: 'Bakery Roti', amount: '45.000', paid: 'Bank Harapan', category: '', ...over });
const values = (over: Partial<{ date: string; description: string; amount: string; accountId: string; cardId: string; categoryId: string }> = {}) => ({ date: '28 Nov', description: 'Bakery Roti', amount: '45.000', accountId: 'bank', cardId: '', categoryId: 'groceries', ...over });
const currencyOf = (accountId: string) => (accountId === 'usd-card' ? 'USD' : 'IDR');

describe('the paste check sheet', () => {
  it('reads each pasted row: its date, its amount in the payment method’s currency, ticked', () => {
    const [row] = checkRows([{ values: values(), mark: { guessed: { categoryId: 'groceries', how: 'history' } }, cells: cells() }], TODAY, currencyOf);
    expect(row).toMatchObject({ date: '2026-11-28', amountMinor: 45_000, currency: 'IDR', problems: [], ticked: true });
  });

  it('says ⚠ why a row cannot be read whole', () => {
    const rows = checkRows(
      [
        { values: values({ amount: '2O.OOO' }), mark: {}, cells: cells({ amount: '2O.OOO' }) },
        { values: values({ amount: '' }), mark: {}, cells: cells({ amount: '' }) },
        { values: values({ date: 'someday' }), mark: {}, cells: cells({ date: 'someday' }) },
        { values: values({ date: '' }), mark: {}, cells: cells({ date: '' }) },
        { values: values({ accountId: '' }), mark: { paid: 'Bank Lama' }, cells: cells({ paid: 'Bank Lama' }) },
        { values: values({ accountId: '' }), mark: {}, cells: cells({ paid: '' }) },
      ],
      TODAY,
      currencyOf,
    );
    expect(rows.map((row) => row.problems)).toEqual([['Amount not read: “2O.OOO”'], ['No amount'], ['Date not read: “someday”'], ['No date'], ['Payment method not found: “Bank Lama”'], ['No payment method']]);
    expect(rows.every((row) => row.ticked)).toBe(true);
  });

  it('takes a category picked as no longer guessed, and a payment method picked as read again', () => {
    const [row] = checkRows([{ values: values({ accountId: '' }), mark: { guessed: { categoryId: 'groceries', how: 'history' }, paid: 'Kartu' }, cells: cells({ paid: 'Kartu', amount: '12.50' }) }], TODAY, currencyOf);
    const picked = withCategory(row!, 'restaurants');
    expect(picked.values.categoryId).toBe('restaurants');
    expect(picked.mark.guessed).toBeUndefined();
    const paid = withPaid({ ...picked, values: { ...picked.values, amount: '12.50' } }, 'usd-card:card-1', TODAY, currencyOf);
    expect(paid.values).toMatchObject({ accountId: 'usd-card', cardId: 'card-1' });
    expect(paid.currency).toBe('USD');
    expect(paid.problems).toEqual([]);
    // What the row teaches stays: the pasted name will be remembered as the payment method picked once it is saved.
    expect(paid.mark.paid).toBe('Kartu');
  });

  it('lands only the rows still ticked, in the order pasted', () => {
    const rows = checkRows(
      ['A', 'B', 'C'].map((note) => ({ values: values({ description: note }), mark: {}, cells: cells({ description: note }) })),
      TODAY,
      currencyOf,
    );
    rows[1]!.ticked = false;
    expect(rowsToAdd(rows).map((row) => row.values.description)).toEqual(['A', 'C']);
    expect(addLabel(2)).toBe('Add 2 rows');
    expect(addLabel(1)).toBe('Add 1 row');
    expect(checkTitle(12)).toBe('Check 12 rows');
  });
});

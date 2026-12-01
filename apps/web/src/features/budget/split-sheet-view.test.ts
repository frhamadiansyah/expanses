import { essentialSplit } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { splitSheetView } from './split-sheet-view';

/*
 * The Mac Budget's Essential · Lifestyle · Debts & savings box reads the one split every other place reads (owner,
 * 1 Dec 2026, D1): shares of the take-home, Debts & savings what was put away or paid on debts, Not spent yet the rest in
 * grey. Invented figures: the mockup month.
 */
const needs = { rent: 'essential', cafe: 'lifestyle', loan: 'debts_savings' } as const;
const month = (putAwayMinor: number, extra = 0) =>
  essentialSplit({
    incomeMinor: 15_000_000,
    spending: [
      { accountId: 'rent', amountBaseMinor: 1_750_000 + extra },
      { accountId: 'cafe', amountBaseMinor: 280_000 },
      { accountId: 'loan', amountBaseMinor: 500_000 },
    ],
    needs,
    putAwayMinor,
  });

describe('the Mac split box', () => {
  it('reads the shared split: 12 · 2 · 10 and 76% not spent yet', () => {
    const view = splitSheetView(month(1_000_000), 0);
    expect(view.incomeMinor).toBe(15_000_000);
    expect(view.rows.map((row) => [row.key, row.percent, row.amountMinor])).toEqual([
      ['essential', '12%', 1_750_000],
      ['lifestyle', '2%', 280_000],
      ['debtsSavings', '10%', 1_500_000],
      ['notSpent', '76%', 11_470_000],
    ]);
    expect(view.bar!.notSpent).toBeCloseTo((11_470_000 / 15_000_000) * 100);
    expect(view.cashbackMinor).toBeNull();
  });

  it('shows Not spent yet below nought with no share, and no row at nought', () => {
    const over = splitSheetView(month(1_000_000, 13_000_000), 0);
    expect(over.rows.at(-1)).toEqual({ key: 'notSpent', percent: '—', amountMinor: -1_530_000 });
    const even = essentialSplit({ incomeMinor: 1_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 1_000_000 }], needs });
    expect(splitSheetView(even, 0).rows.map((row) => row.key)).toEqual(['essential', 'lifestyle', 'debtsSavings']);
  });

  it('keeps the month\'s cashback as its own line', () => {
    expect(splitSheetView(month(0), -75_000).cashbackMinor).toBe(-75_000);
  });

  it('has no shares and no bar with no take-home', () => {
    const none = essentialSplit({ incomeMinor: 0, spending: [{ accountId: 'rent', amountBaseMinor: 200_000 }], needs });
    const view = splitSheetView(none, 0);
    expect(view.bar).toBeNull();
    expect(view.rows.every((row) => row.percent === '—')).toBe(true);
  });
});

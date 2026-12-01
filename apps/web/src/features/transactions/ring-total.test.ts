import { describe, expect, it } from 'vitest';
import { ringTotalMinor } from './ring-total';

/*
 * The ring's total (owner, 1 Dec 2026): on Income, take-home — each top-level income category at nought at least, a child
 * below nought netting inside its parent — the same rule as the split. Spending is the plain sum. Invented figures.
 */
describe('ringTotalMinor', () => {
  it('reads pay 10.000.000 and Realized gains −500.000 as 10.000.000 on Income', () => {
    expect(ringTotalMinor('income', [10_000_000, -500_000])).toBe(10_000_000);
    // Investment income 2.000.000 less a 300.000 loss under it is one top-level total of 1.700.000.
    expect(ringTotalMinor('income', [10_000_000, 1_700_000])).toBe(11_700_000);
  });

  it('keeps spending\'s plain sum: a refund larger than a category still lowers the month', () => {
    expect(ringTotalMinor('expense', [2_000_000, -150_000])).toBe(1_850_000);
  });
});

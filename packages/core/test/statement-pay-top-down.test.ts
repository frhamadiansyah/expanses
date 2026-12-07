import { describe, expect, it } from 'vitest';
import { payTopDown } from '../src/statement/pay-top-down';

/*
 * The statement's Pay with an amount typed (owner, 7 Dec 2026, option A): the money pays the ticked purchases in the
 * statement's order, top down; the one where it runs out is paid in part; the rest are not paid. More than their total
 * pays them all, and the extra is an ordinary card payment. Money back ticked with them is taken off first.
 * Invented shops and figures (the mockup's).
 */

const THREE = [
  { id: 'sepatu', leftMinor: 450_000 },
  { id: 'kopi', leftMinor: 85_000 },
  { id: 'apotek', leftMinor: 215_000 },
];

describe('paying ticked purchases top down', () => {
  it('less than their total: paid, paid in part where the money runs out, the rest not paid', () => {
    expect(payTopDown(THREE, 500_000)).toEqual({
      shares: [
        { id: 'sepatu', paidMinor: 450_000, leftMinor: 0, outcome: 'paid' },
        { id: 'kopi', paidMinor: 50_000, leftMinor: 35_000, outcome: 'part' },
        { id: 'apotek', paidMinor: 0, leftMinor: 215_000, outcome: 'none' },
      ],
      totalMinor: 750_000,
      leftToPayMinor: 250_000,
      extraMinor: 0,
    });
  });

  it('runs out exactly at a purchase’s end: no part, the rest not paid', () => {
    expect(payTopDown(THREE, 535_000).shares.map((s) => s.outcome)).toEqual(['paid', 'paid', 'none']);
  });

  it('less than the first: only the first, in part', () => {
    expect(payTopDown(THREE, 100_000).shares).toEqual([
      { id: 'sepatu', paidMinor: 100_000, leftMinor: 350_000, outcome: 'part' },
      { id: 'kopi', paidMinor: 0, leftMinor: 85_000, outcome: 'none' },
      { id: 'apotek', paidMinor: 0, leftMinor: 215_000, outcome: 'none' },
    ]);
  });

  it('exactly the total: all paid, nothing left, nothing extra', () => {
    const out = payTopDown(THREE, 750_000);
    expect(out.shares.every((s) => s.outcome === 'paid')).toBe(true);
    expect(out).toMatchObject({ leftToPayMinor: 0, extraMinor: 0 });
  });

  it('more than the total: all paid, the rest extra', () => {
    const out = payTopDown(THREE, 800_000);
    expect(out.shares.every((s) => s.outcome === 'paid' && s.leftMinor === 0)).toBe(true);
    expect(out).toMatchObject({ leftToPayMinor: 0, extraMinor: 50_000 });
  });

  it('money back ticked with them is taken off first, then the same rule', () => {
    const out = payTopDown([{ id: 'a', leftMinor: 50_000 }, { id: 'back', leftMinor: -20_000 }, { id: 'b', leftMinor: 30_000 }], 40_000);
    expect(out.shares).toEqual([
      { id: 'a', paidMinor: 50_000, leftMinor: 0, outcome: 'paid' },
      { id: 'back', paidMinor: -20_000, leftMinor: 0, outcome: 'used' },
      { id: 'b', paidMinor: 10_000, leftMinor: 20_000, outcome: 'part' },
    ]);
    expect(out).toMatchObject({ totalMinor: 60_000, leftToPayMinor: 20_000, extraMinor: 0 });
  });

  it('one purchase is the same rule', () => {
    expect(payTopDown([{ id: 'sepatu', leftMinor: 450_000 }], 300_000)).toMatchObject({
      shares: [{ id: 'sepatu', paidMinor: 300_000, leftMinor: 150_000, outcome: 'part' }],
      leftToPayMinor: 150_000,
    });
  });

  it('what the shares pay always adds up to the payment, up to the total', () => {
    for (const pay of [1, 49_999, 450_000, 450_001, 535_000, 749_999, 750_000, 900_000]) {
      const out = payTopDown([...THREE, { id: 'back', leftMinor: -10_000 }], pay);
      const paid = out.shares.reduce((sum, s) => sum + s.paidMinor, 0);
      expect(paid).toBe(Math.min(pay, out.totalMinor));
      expect(out.shares.filter((s) => s.outcome === 'part').length).toBeLessThanOrEqual(1);
    }
  });
});

import type { FundMovePlan } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { removeFundAsk } from './remove-budget-fund';

/* Remove budget with a fund still on it (owner, 7 Dec 2026, C1). Invented figures. */

const plan = (over: Partial<FundMovePlan> = {}): FundMovePlan => ({
  claim: { amountId: 'a1', categoryId: 'c1', name: 'Car tax', accountId: 'acc', currency: 'IDR', heldMinor: 600_000, targetMinor: 2_400_000, paidInMonth: '2027-03', monthlyMinor: 200_000, line: null, billId: null, startsOn: null },
  accountName: 'City Savings',
  to: { kind: 'bill', name: 'Car tax' },
  hold: null,
  ...over,
});
const nbsp = (text: string) => text.replace(/ /g, ' ');

describe('removeFundAsk', () => {
  it('no fund to move: nothing to ask', () => {
    expect(removeFundAsk('Car tax', [])).toBeNull();
  });

  it('one fund: it moves to its bill first (mockup step 11)', () => {
    const ask = removeFundAsk('Car tax', [plan()])!;
    expect({ ...ask, text: nbsp(ask.text) }).toEqual({
      title: 'Remove Car tax budget?',
      text: 'Its sinking fund (Rp 600.000 reserved in City Savings) moves to the Car tax bill first.',
      action: 'Move fund and remove',
      close: 'Cancel',
    });
  });

  it('a fund going to a goal says so', () => {
    expect(nbsp(removeFundAsk('Car tax', [plan({ to: { kind: 'goal', name: 'Car tax' } })])!.text)).toBe('Its sinking fund (Rp 600.000 reserved in City Savings) moves to the Car tax goal first.');
  });

  it('kept in an account on the other phone: no way to remove here, it says where', () => {
    expect(removeFundAsk('Car tax', [plan({ to: null, hold: { kind: 'account', accountName: 'City Savings' } })])).toEqual({
      title: 'Remove Car tax budget?',
      text: 'Its sinking fund is kept in City Savings. Remove it on the phone that holds City Savings.',
      action: null,
      close: 'OK',
    });
  });

  it('waiting for a device to update: named', () => {
    expect(removeFundAsk('Car tax', [plan({ to: null, hold: { kind: 'behind', names: ['Mac'] } })])!.text).toBe('Update cicis on Mac first: its sinking fund moves to a bill before the budget goes.');
  });

  it('never says "you"', () => {
    const words = [plan(), plan({ hold: { kind: 'read-only' }, to: null }), plan({ hold: { kind: 'failed' }, to: null }), plan({ hold: { kind: 'account', accountName: null }, accountName: null, to: null })].map((each) => {
      const ask = removeFundAsk('Car tax', [each])!;
      return `${ask.title} ${ask.text} ${ask.action ?? ''} ${ask.close}`;
    });
    for (const text of words) expect(text).not.toMatch(/\byou(r)?\b/i);
  });
});

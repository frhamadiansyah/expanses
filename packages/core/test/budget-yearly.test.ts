import { describe, expect, it } from 'vitest';
import { amountSide, amountSideRead, billSide, budgetSide, dueMonthsIn, monthsLeftInYear, nearestBudgeted, sharePaid, timesInYear, yearlyReading, yearMonths, yearPeriod } from '../src/index';

/*
 * The Yearly budget's one rule (owner, 3 Dec 2026): by the day, week or month is monthly; every N months or a year is
 * monthly as a fund's set-aside when it has a sinking fund, and on the Yearly budget page when it has none. Invented
 * figures throughout.
 */

const fund = { accountId: 'savings', startedMonth: '2027-01', openingMinor: 0 };
const amount = (frequency: 'daily' | 'weekly' | 'monthly' | 'months', extra: { share?: unknown; fund?: unknown; copiedFromTemplateId?: string | null } = {}) => ({
  frequency,
  share: extra.share ?? null,
  fund: extra.fund ?? null,
  copiedFromTemplateId: extra.copiedFromTemplateId ?? null,
});

describe('one rule for a budget amount', () => {
  it('a day, a week and a month are monthly', () => {
    expect(amountSide(amount('daily'))).toBe('monthly');
    expect(amountSide(amount('weekly'))).toBe('monthly');
    expect(amountSide(amount('monthly'))).toBe('monthly');
  });

  it('every N months or a year without a fund is yearly; with one it is set aside month by month', () => {
    expect(amountSide(amount('months'))).toBe('yearly');
    expect(amountSide(amount('months', { fund }))).toBe('set-aside');
  });

  it('a % is a month’s figure, so monthly', () => {
    expect(amountSide(amount('months', { share: { basis: 'take-home', bp: 1000 } }))).toBe('monthly');
  });

  it('turning the fund on or off moves the amount', () => {
    const off = amount('months');
    const on = { ...off, fund };
    expect([amountSide(off), amountSide(on), amountSide({ ...on, fund: null })]).toEqual(['yearly', 'set-aside', 'yearly']);
    expect(budgetSide([off])).toBe('yearly');
    expect(budgetSide([on])).toBe('monthly');
  });

  it('a budget of both kinds splits: 232.600 a month and 1.998.000 a year', () => {
    expect(budgetSide([amount('monthly'), amount('months')])).toBe('split');
    expect(budgetSide([amount('monthly'), amount('weekly')])).toBe('monthly');
    expect(budgetSide([amount('months'), amount('months')])).toBe('yearly');
  });
});

describe('where a bill belongs', () => {
  const yearlyBill = { id: 'insurance', notMonthly: true };
  const monthlyBill = { id: 'phone', notMonthly: false };

  it('5A (owner, 4 Dec 2026): a bill not monthly goes by its own sinking fund — with one Set aside, without one Yearly', () => {
    const saving = { ...yearlyBill, ownFund: true };
    expect(billSide(saving, null)).toBe('set-aside');
    expect(billSide(saving, { amounts: [amount('monthly')] })).toBe('set-aside');
    expect(billSide(saving, { amounts: [amount('months')] })).toBe('set-aside');
    expect(billSide(yearlyBill, null)).toBe('yearly');
    expect(billSide(yearlyBill, { amounts: [amount('monthly')] })).toBe('yearly');
    expect(billSide(monthlyBill, null)).toBe('monthly');
  });

  it('under a Yearly budget, every bill of it is yearly', () => {
    expect(billSide(yearlyBill, { amounts: [amount('months')] })).toBe('yearly');
    expect(billSide(monthlyBill, { amounts: [amount('months')] })).toBe('yearly');
  });

  it('under a split budget, a yearly bill is yearly and a monthly bill stays monthly', () => {
    const split = { amounts: [amount('monthly'), amount('months')] };
    expect(billSide(yearlyBill, split)).toBe('yearly');
    expect(billSide(monthlyBill, split)).toBe('monthly');
  });

  it('a yearly bill a fund pays is set aside (counted once, as Set aside)', () => {
    expect(billSide(yearlyBill, { amounts: [amount('months', { fund })] })).toBe('set-aside');
    expect(billSide(yearlyBill, { amounts: [amount('monthly'), amount('months', { fund })] })).toBe('set-aside');
  });

  it('goes with the amount it was copied into', () => {
    const budget = { amounts: [amount('months', { fund, copiedFromTemplateId: 'tax' }), amount('months', { copiedFromTemplateId: 'insurance' }), amount('monthly')] };
    expect(billSide({ id: 'tax', notMonthly: true }, budget)).toBe('set-aside');
    expect(billSide({ id: 'insurance', notMonthly: true }, budget)).toBe('yearly');
  });
});

describe('the budget year', () => {
  it('is the twelve months of the year, following the month start', () => {
    expect(yearMonths('2027')).toHaveLength(12);
    expect(yearPeriod('2027')).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    // Months starting on the 25th: January 2027 is 25 Dec 2026 – 24 Jan 2027.
    expect(yearPeriod('2027', 25)).toEqual({ from: '2026-12-25', to: '2027-12-24' });
  });

  it('counts each amount’s due months, or 12 ÷ N for one spread over the months', () => {
    const halfYearly = { frequency: 'months' as const, every: 6, startsIn: '2026-01' };
    expect(dueMonthsIn(halfYearly, '2027')).toEqual(['2027-01', '2027-07']);
    expect(timesInYear(halfYearly, '2027')).toBe(2);
    expect(timesInYear({ frequency: 'months', every: 12, startsIn: '2025-06' }, '2027')).toBe(1);
    expect(timesInYear({ frequency: 'months', every: 3, startsIn: null }, '2027')).toBe(4);
    expect(dueMonthsIn({ frequency: 'months', every: 3, startsIn: null }, '2027')).toEqual([]);
  });

  it('says the months left after this one', () => {
    expect(monthsLeftInYear('2027', '2027-04')).toBe(8);
    expect(monthsLeftInYear('2027', '2027-12')).toBe(0);
    expect(monthsLeftInYear('2027', '2028-02')).toBe(0);
    expect(monthsLeftInYear('2027', '2026-11')).toBe(12);
  });
});

describe('Paid, Still to pay and Left after yearly costs', () => {
  it('shares what was paid over the amounts in the order they fall due, never below nought', () => {
    const paid = sharePaid(
      [
        { key: 'jul', yearMinor: 3_000_000, firstDue: '2027-07' },
        { key: 'mar', yearMinor: 6_000_000, firstDue: '2027-03' },
      ],
      7_000_000,
    );
    expect(paid).toEqual([
      { key: 'jul', yearMinor: 3_000_000, paidMinor: 1_000_000, stillMinor: 2_000_000 },
      { key: 'mar', yearMinor: 6_000_000, paidMinor: 6_000_000, stillMinor: 0 },
    ]);
    // Paid more than it comes to: the last takes the rest, and nothing is still to pay.
    expect(sharePaid([{ key: 'a', yearMinor: 1_000_000, firstDue: '2027-01' }], 1_200_000)).toEqual([{ key: 'a', yearMinor: 1_000_000, paidMinor: 1_200_000, stillMinor: 0 }]);
  });

  it('reads against the typed yearly income (Y2): 35.000.000 − 6.000.000 − 21.000.000 = 8.000.000', () => {
    expect(yearlyReading({ expectedMinor: 35_000_000, receivedMinor: 20_000_000, paidMinor: 6_000_000, stillToPayMinor: 21_000_000 })).toEqual({
      baseMinor: 35_000_000,
      fromReceived: false,
      paidMinor: 6_000_000,
      stillToPayMinor: 21_000_000,
      leftMinor: 8_000_000,
    });
  });

  it('with no yearly income typed, reads against what came in so far', () => {
    const reading = yearlyReading({ expectedMinor: 0, receivedMinor: 20_000_000, paidMinor: 6_000_000, stillToPayMinor: 21_000_000 });
    expect(reading.fromReceived).toBe(true);
    expect(reading.baseMinor).toBe(20_000_000);
    expect(reading.leftMinor).toBe(-7_000_000);
  });
});

describe('the nearest budget', () => {
  it('is a category’s own, else the nearest one above it', () => {
    const categories = [
      { id: 'insurance', parentId: null },
      { id: 'life', parentId: 'insurance' },
      { id: 'car', parentId: 'insurance' },
      { id: 'food', parentId: null },
    ];
    const near = nearestBudgeted(categories, new Set(['insurance', 'car']));
    expect(Object.fromEntries(near)).toEqual({ insurance: 'insurance', life: 'insurance', car: 'car' });
  });
});

describe('one read of a month (review 4 Dec 2026, finding 4)', () => {
  it('a month its fund marked stays the fund’s once the fund is set back to None (Way 2); any other month by the rule', () => {
    const off = { frequency: 'months' as const, share: null, fund: null };
    expect(amountSideRead({ ...off, fundRead: { month: { markMinor: 200_000 } } })).toBe('set-aside');
    expect(amountSideRead({ ...off, fundRead: { month: null } })).toBe('yearly');
    expect(amountSideRead({ ...off, fundRead: null })).toBe('yearly');
    expect(amountSideRead({ ...off, fund: { accountId: 'savings' } })).toBe('set-aside');
    expect(amountSideRead({ frequency: 'monthly', share: null, fund: null, fundRead: { month: { markMinor: 1 } } })).toBe('monthly');
  });
});

describe('an amount copied from a bill saving up in its own fund (review, 4 Dec 2026)', () => {
  it('follows the bill: set aside, never yearly', () => {
    expect(amountSide({ frequency: 'months', share: null, fund: null, billFund: true })).toBe('set-aside');
    expect(amountSide({ frequency: 'months', share: null, fund: null })).toBe('yearly');
  });
});

describe('P4: the Every list decides Monthly or Yearly (owner, 5 Dec 2026)', () => {
  const months = (extra: { side?: 'monthly' | null; fund?: unknown; copiedFromTemplateId?: string | null } = {}) => ({ ...amount('months', extra), side: extra.side ?? null });

  it('"every N months" is the Monthly budget’s; "N times a year" (and everything set before: no side) the Yearly budget’s', () => {
    expect(amountSide(months({ side: 'monthly' }))).toBe('monthly');
    expect(amountSide(months())).toBe('yearly');
    expect(amountSide({ ...amount('months') })).toBe('yearly');
  });

  it('a sinking fund still wins, whatever the Every', () => {
    expect(amountSide(months({ side: 'monthly', fund }))).toBe('set-aside');
  });

  it('a budget of a monthly amount and "every 3 months" is monthly, not split', () => {
    expect(budgetSide([amount('monthly'), months({ side: 'monthly' })])).toBe('monthly');
    expect(budgetSide([amount('monthly'), months()])).toBe('split');
  });

  it('a bill picked as "every N months" is the Monthly budget’s under no budget, a monthly one or a split one; a fund still wins; a Yearly budget keeps its category', () => {
    const bill = { id: 'b', notMonthly: true, side: 'monthly' as const };
    expect(billSide(bill, null)).toBe('monthly');
    expect(billSide({ ...bill, side: null }, null)).toBe('yearly');
    expect(billSide({ ...bill, ownFund: true }, null)).toBe('set-aside');
    expect(billSide(bill, { amounts: [amount('monthly'), months()] })).toBe('monthly');
    expect(billSide(bill, { amounts: [months()] })).toBe('yearly');
  });
});

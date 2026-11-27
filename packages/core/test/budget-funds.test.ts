import { describe, expect, it } from 'vitest';
import { type BudgetFundFacts, budgetFundLine, budgetFundMonth, budgetFundWalk, fundPaidInMonth, pinFundMonths, steadyMonthlyMinor } from '../src/index';

/*
 * A budget's sinking fund (owner, 27 Nov 2026, mockup "Sinking funds"). After school club: 1.500.000 every 6 months,
 * paid in January and July; set up on 27 November 2026, saving in an account. Every figure is invented.
 */
const club: BudgetFundFacts = { amountMinor: 1_500_000, every: 6, startsIn: '2027-01', startedMonth: '2026-11', currency: 'IDR' };
const nothing = () => 0;

describe('a budget fund', () => {
  it('marks nothing in the month it was set up in, then 750.000 in December and January, then 250.000 a month for July', () => {
    expect(budgetFundMonth(club, '2026-11', nothing)).toBeNull();
    const paidInJanuary = (month: string) => (month === '2027-01' ? 1_500_000 : 0);
    const walk = budgetFundWalk(club, '2027-07', paidInJanuary);
    expect(walk.map((m) => [m.month, m.markMinor])).toEqual([
      ['2026-12', 750_000],
      ['2027-01', 750_000],
      ['2027-02', 250_000],
      ['2027-03', 250_000],
      ['2027-04', 250_000],
      ['2027-05', 250_000],
      ['2027-06', 250_000],
      ['2027-07', 250_000],
    ]);
    expect(walk[0]).toMatchObject({ dueMonth: '2027-01', heldMinor: 750_000, paidMinor: 0 });
    // January: 1.500.000 held, the payment takes it all, and the fund starts again for July.
    expect(walk[1]).toMatchObject({ dueMonth: '2027-01', paidMinor: 1_500_000, heldMinor: 0 });
    expect(walk[2]).toMatchObject({ dueMonth: '2027-07', heldMinor: 250_000 });
  });

  it('pays no more than it holds: anything over is plain spending, and paid less leaves the rest for the next round', () => {
    const over = budgetFundMonth(club, '2027-01', (month) => (month === '2027-01' ? 1_800_000 : 0))!;
    expect(over).toMatchObject({ paidMinor: 1_500_000, heldMinor: 0 });
    const under = budgetFundWalk(club, '2027-02', (month) => (month === '2027-01' ? 1_200_000 : 0));
    expect(under[1]).toMatchObject({ paidMinor: 1_200_000, heldMinor: 300_000 });
    // 1.200.000 left over 6 months.
    expect(under[2]!.markMinor).toBe(200_000);
  });

  it('pays only in a month it is due: spending in December is the month\'s own', () => {
    const december = budgetFundMonth(club, '2026-12', () => 400_000)!;
    expect(december).toMatchObject({ paidMinor: 0, heldMinor: 750_000 });
  });

  it('a month never paid keeps what it holds for the next round', () => {
    const walk = budgetFundWalk(club, '2027-02', nothing);
    expect(walk[1]!.heldMinor).toBe(1_500_000);
    expect(walk[2]!.markMinor).toBe(0);
  });

  it('says its grey line: the first round while it needs more, else the steady figure and the month it is paid in', () => {
    expect(budgetFundLine(club, '2026-11', nothing)).toEqual({ kind: 'catch-up', monthlyMinor: 750_000, untilMonth: '2027-01', thenMinor: 250_000 });
    const july = { ...club, startedMonth: '2027-01' };
    expect(budgetFundLine(july, '2027-01', nothing)).toEqual({ kind: 'steady', monthlyMinor: 250_000, dueMonth: '2027-07' });
    expect(steadyMonthlyMinor(club)).toBe(250_000);
  });

  it('says the month it is paid in: this round\'s, or the next once paid', () => {
    const paid = budgetFundMonth(club, '2027-01', () => 1_500_000)!;
    expect(fundPaidInMonth(club, paid)).toBe('2027-07');
    const notYet = budgetFundMonth(club, '2027-01', nothing)!;
    expect(fundPaidInMonth(club, notYet)).toBe('2027-01');
  });

  it('a yearly amount set up right after its month saves twelve months', () => {
    const tax: BudgetFundFacts = { amountMinor: 3_600_000, every: 12, startsIn: '2027-08', startedMonth: '2026-08', currency: 'IDR' };
    const first = budgetFundMonth(tax, '2026-09', nothing)!;
    expect(first).toMatchObject({ markMinor: 300_000, dueMonth: '2027-08' });
  });
});

describe('a budget fund kept as it was', () => {
  const paidInJanuary = (month: string) => (month === '2027-01' ? 1_500_000 : 0);

  it('carries over what a bill\'s own fund had saved', () => {
    const carried = { ...club, openingMinor: 500_000 };
    // 1.000.000 left over December and January.
    expect(budgetFundWalk(carried, '2027-01', paidInJanuary).map((m) => m.markMinor)).toEqual([500_000, 500_000]);
  });

  it('a raised amount in March leaves December to February as they were, and saves the rest from March', () => {
    const pinned = pinFundMonths(club, '2027-03', paidInJanuary);
    expect(pinned).toEqual({
      '2026-12': { markMinor: 750_000, due: false },
      '2027-01': { markMinor: 750_000, due: true },
      '2027-02': { markMinor: 250_000, due: false },
    });
    const raised = { ...club, amountMinor: 2_400_000, pinned };
    const walk = budgetFundWalk(raised, '2027-07', paidInJanuary);
    expect(walk.slice(0, 3).map((m) => [m.markMinor, m.paidMinor])).toEqual([
      [750_000, 0],
      [750_000, 1_500_000],
      [250_000, 0],
    ]);
    // 2.150.000 left over March to July.
    expect(walk[3]).toMatchObject({ month: '2027-03', markMinor: 430_000 });
  });

  it('ended, it keeps the months it marked and marks nothing after', () => {
    const pinned = pinFundMonths(club, '2027-02', paidInJanuary);
    const ended = { ...club, startedMonth: null, pinned };
    expect(budgetFundMonth(ended, '2026-12', paidInJanuary)).toMatchObject({ markMinor: 750_000 });
    expect(budgetFundMonth(ended, '2027-01', paidInJanuary)).toMatchObject({ markMinor: 750_000, paidMinor: 1_500_000 });
    expect(budgetFundMonth(ended, '2027-02', paidInJanuary)).toBeNull();
  });
});

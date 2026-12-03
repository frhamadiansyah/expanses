import { describe, expect, it } from 'vitest';
import {
  amountAverageMinor,
  amountMonthMinor,
  amountOfLegacy,
  amountsAverageMinor,
  amountsMonthMinor,
  billAsAmount,
  type BudgetAmount,
  budgetMonthMinor,
  dueMonthsOfYear,
  isDueIn,
  legacyOf,
  monthPeriod,
  readsAsAverage,
  resolveCaps,
  roundPlanMinor,
  sameLegacy,
} from '../src/index';

/*
 * A budget made of several amounts, each with its own repeat (owner, 27 Nov 2026, mockup D). After school club:
 * 250.000 every month and 1.500.000 every 6 months from January 2026 (January and July). Invented figures.
 */

const base = { share: null, every: null, startsOn: null, startsIn: null } as const;
const monthly = (amountMinor: number): BudgetAmount => ({ ...base, amountMinor, frequency: 'monthly' });
const everyMonths = (amountMinor: number, every: number, startsIn: string | null): BudgetAmount => ({ ...base, amountMinor, frequency: 'months', every, startsIn });
const at = (month: string) => [month, monthPeriod(month)] as const;

const club = [monthly(250_000), everyMonths(1_500_000, 6, '2026-01')];

describe('a month of a budget made of amounts', () => {
  it('counts After school club as 250.000 in November and 1.750.000 in January and July', () => {
    expect(amountsMonthMinor(club, ...at('2026-11'))).toBe(250_000);
    expect(amountsMonthMinor(club, ...at('2027-01'))).toBe(1_750_000);
    expect(amountsMonthMinor(club, ...at('2026-07'))).toBe(1_750_000);
    expect(amountsMonthMinor(club, ...at('2026-01'))).toBe(1_750_000);
    for (const month of ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-08', '2026-12']) expect(amountsMonthMinor(club, ...at(month))).toBe(250_000);
  });

  it('reads its average month as 250.000 + 1.500.000 ÷ 6 = 500.000', () => {
    expect(amountsAverageMinor(club)).toBe(500_000);
    expect(readsAsAverage(club)).toBe(true);
  });

  it('counts every few months forwards and back from Starts in: January 2026 also falls in July 2025 and January 2025', () => {
    const futsal = everyMonths(1_500_000, 6, '2026-01');
    expect(isDueIn(futsal, '2025-07')).toBe(true);
    expect(isDueIn(futsal, '2025-01')).toBe(true);
    expect(isDueIn(futsal, '2025-12')).toBe(false);
    expect(dueMonthsOfYear(6, '2026-01')).toEqual([1, 7]);
  });

  it('starts every 6 months from June in June and December', () => {
    const june = everyMonths(1_000_000, 6, '2026-06');
    expect(dueMonthsOfYear(6, '2026-06')).toEqual([6, 12]);
    expect(amountMonthMinor(june, ...at('2026-06'))).toBe(1_000_000);
    expect(amountMonthMinor(june, ...at('2026-12'))).toBe(1_000_000);
    expect(amountMonthMinor(june, ...at('2027-06'))).toBe(1_000_000);
    expect(amountMonthMinor(june, ...at('2026-07'))).toBe(0);
    expect(amountMonthMinor(june, ...at('2027-01'))).toBe(0);
  });

  it('counts every 2 and 3 months in their own months', () => {
    expect(dueMonthsOfYear(2, '2026-02')).toEqual([2, 4, 6, 8, 10, 12]);
    expect(dueMonthsOfYear(3, '2026-11')).toEqual([2, 5, 8, 11]);
    expect(amountMonthMinor(everyMonths(900_000, 3, '2026-11'), ...at('2027-02'))).toBe(900_000);
    expect(amountMonthMinor(everyMonths(900_000, 3, '2026-11'), ...at('2027-01'))).toBe(0);
    expect(amountAverageMinor(everyMonths(900_000, 3, '2026-11'))).toBe(300_000);
  });

  it('counts a year once, in the month it starts in, and reads it as a twelfth on average', () => {
    const insurance = everyMonths(2_400_000, 12, '2026-03');
    expect(dueMonthsOfYear(12, '2026-03')).toEqual([3]);
    expect(amountMonthMinor(insurance, ...at('2027-03'))).toBe(2_400_000);
    expect(amountMonthMinor(insurance, ...at('2026-11'))).toBe(0);
    expect(amountAverageMinor(insurance)).toBe(200_000);
    expect(readsAsAverage([insurance])).toBe(true);
  });

  it('keeps a quarter or a year from before amounts spread over every month, as it always read', () => {
    const spreadYear = everyMonths(1_200_000, 12, null);
    expect(amountMonthMinor(spreadYear, ...at('2026-11'))).toBe(100_000);
    expect(amountMonthMinor(spreadYear, ...at('2027-03'))).toBe(100_000);
    expect(amountMonthMinor(everyMonths(3_000_000, 3, null), ...at('2026-11'))).toBe(1_000_000);
    // One spread amount reads as it always did, in its own unit.
    expect(readsAsAverage([spreadYear])).toBe(false);
  });

  it('counts a leap February by its 29 days, and a week by its Mondays, exactly as Budget C does', () => {
    const cafe: BudgetAmount = { ...base, amountMinor: 50_000, frequency: 'daily' };
    expect(amountMonthMinor(cafe, ...at('2028-02'))).toBe(1_450_000);
    expect(amountMonthMinor(cafe, ...at('2027-02'))).toBe(1_400_000);
    // A year from February 2028 falls in February 2029 too, a year with no 29th.
    expect(amountMonthMinor(everyMonths(600_000, 12, '2028-02'), ...at('2029-02'))).toBe(600_000);

    const pocket: BudgetAmount = { ...base, amountMinor: 100_000, frequency: 'weekly', every: 1 };
    const token: BudgetAmount = { ...base, amountMinor: 1_000_000, frequency: 'weekly', every: 3, startsOn: '2026-11-03' };
    for (const month of ['2026-11', '2026-12', '2027-02', '2028-02']) {
      const period = monthPeriod(month);
      expect(amountMonthMinor(cafe, month, period)).toBe(budgetMonthMinor(50_000, { frequency: 'daily', everyWeeks: null, startsOn: null }, period, null));
      expect(amountMonthMinor(pocket, month, period)).toBe(budgetMonthMinor(100_000, { frequency: 'weekly', everyWeeks: null, startsOn: null }, period, null));
      expect(amountMonthMinor(token, month, period)).toBe(budgetMonthMinor(1_000_000, { frequency: 'weekly', everyWeeks: 3, startsOn: '2026-11-03' }, period, null));
    }
    expect(amountMonthMinor(pocket, ...at('2026-11'))).toBe(500_000);
    expect(amountMonthMinor(token, ...at('2026-11'))).toBe(2_000_000);
    // A week follows its bill's dates when the category has one by the same weeks.
    expect(amountMonthMinor(pocket, '2026-11', monthPeriod('2026-11'), ['2026-11-04', '2026-11-18'])).toBe(200_000);
  });

  it('counts a month by its own days when the month starts on the 25th', () => {
    const period = monthPeriod('2026-11', 25);
    const cafe: BudgetAmount = { ...base, amountMinor: 10_000, frequency: 'daily' };
    expect(amountsMonthMinor([cafe, everyMonths(1_500_000, 6, '2026-11')], '2026-11', period)).toBe(310_000 + 1_500_000);
  });

  it('reads a day, a week and every few weeks on average as before', () => {
    expect(amountAverageMinor({ ...base, amountMinor: 50_000, frequency: 'daily' })).toBe(1_520_833);
    expect(amountAverageMinor({ ...base, amountMinor: 120_000, frequency: 'weekly', every: 1 })).toBe(520_000);
    expect(amountAverageMinor({ ...base, amountMinor: 1_200_000, frequency: 'weekly', every: 3, startsOn: '2026-11-03' })).toBe(1_733_333);
    expect(readsAsAverage([{ ...base, amountMinor: 120_000, frequency: 'weekly', every: 1 }])).toBe(false);
    expect(readsAsAverage([monthly(800_000)])).toBe(false);
  });
});

describe('a % amount', () => {
  const share: BudgetAmount = { ...base, amountMinor: 1_000_000, frequency: 'monthly', share: { basis: 'take-home', bp: 1000 } };

  it('keeps the figure it was saved at for a reader that cannot resolve it, and adds this month’s share once resolved', () => {
    expect(amountMonthMinor(share, ...at('2026-11'))).toBe(1_000_000);
    const resolved = resolveCaps(
      [{ categoryId: 'club', planMinor: amountsMonthMinor([monthly(250_000)], ...at('2026-11')), overrideMinor: null, share: null, shareParts: [{ share: share.share!, savedMinor: 1_000_000 }] }],
      () => null,
      12_000_000,
      'IDR',
    );
    expect(resolved.get('club')).toEqual({ planMinor: 1_450_000, amountMinor: 1_450_000 });
  });

  it('takes a % of its parent’s figure this month, or the figure it was saved at with no parent budget', () => {
    const caps = [
      { categoryId: 'edu', planMinor: amountsMonthMinor(club, ...at('2027-01')), overrideMinor: null, share: null },
      { categoryId: 'books', planMinor: 0, overrideMinor: null, share: null, shareParts: [{ share: { basis: 'parent' as const, bp: 1000 }, savedMinor: 50_000 }] },
      { categoryId: 'lonely', planMinor: 20_000, overrideMinor: null, share: null, shareParts: [{ share: { basis: 'parent' as const, bp: 1000 }, savedMinor: 30_000 }] },
    ];
    const parentOf = (id: string) => (id === 'books' ? 'edu' : id === 'lonely' ? 'nowhere' : null);
    const resolved = resolveCaps(caps, parentOf, 0, 'IDR');
    expect(resolved.get('books')?.planMinor).toBe(175_000);
    expect(resolved.get('lonely')?.planMinor).toBe(50_000);
  });

  it('lets this month’s own figure win over every amount', () => {
    const resolved = resolveCaps([{ categoryId: 'club', planMinor: 250_000, overrideMinor: 0, share: null, shareParts: [] }], () => null, 0, 'IDR');
    expect(resolved.get('club')).toEqual({ planMinor: 250_000, amountMinor: 0 });
  });
});

describe('the columns from before amounts, kept in step', () => {
  it('writes one amount exactly as it was written before', () => {
    expect(legacyOf([monthly(800_000)])).toEqual({ amountMinor: 800_000, unit: null, share: null });
    expect(legacyOf([{ ...base, amountMinor: 100_000, frequency: 'weekly', every: 1 }])).toEqual({
      amountMinor: 433_333,
      unit: { frequency: 'weekly', amountAsSetMinor: 100_000, everyWeeks: null, startsOn: null },
      share: null,
    });
    expect(legacyOf([{ ...base, amountMinor: 1_000_000, frequency: 'weekly', every: 3, startsOn: '2026-11-03' }]).unit).toEqual({
      frequency: 'weekly',
      amountAsSetMinor: 1_000_000,
      everyWeeks: 3,
      startsOn: '2026-11-03',
    });
    expect(legacyOf([everyMonths(3_000_000, 3, null)]).unit?.frequency).toBe('quarterly');
    expect(legacyOf([everyMonths(1_200_000, 12, '2026-03')])).toEqual({ amountMinor: 100_000, unit: { frequency: 'yearly', amountAsSetMinor: 1_200_000, everyWeeks: null, startsOn: null }, share: null });
    const share: BudgetAmount = { ...base, amountMinor: 1_000_000, frequency: 'monthly', share: { basis: 'parent', bp: 2550 } };
    expect(legacyOf([share])).toEqual({ amountMinor: 1_000_000, unit: null, share: { basis: 'parent', bp: 2550 } });
  });

  it('writes several amounts as one monthly figure, their average month', () => {
    expect(legacyOf(club)).toEqual({ amountMinor: 500_000, unit: null, share: null });
    // Every 6 months alone had no unit before: a month of its average.
    expect(legacyOf([everyMonths(1_500_000, 6, '2026-01')])).toEqual({ amountMinor: 250_000, unit: null, share: null });
  });

  it('reads every shape from before back as the one amount it is, and round-trips it', () => {
    const shapes: BudgetAmount[] = [
      monthly(800_000),
      { ...base, amountMinor: 50_000, frequency: 'daily' },
      { ...base, amountMinor: 100_000, frequency: 'weekly', every: 1 },
      { ...base, amountMinor: 1_000_000, frequency: 'weekly', every: 3, startsOn: '2026-11-03' },
      everyMonths(3_000_000, 3, null),
      everyMonths(1_200_000, 12, null),
      { ...base, amountMinor: 1_000_000, frequency: 'monthly', share: { basis: 'take-home', bp: 1000 } },
    ];
    for (const shape of shapes) {
      expect(amountOfLegacy(legacyOf([shape]))).toEqual(shape);
      expect(sameLegacy(legacyOf([amountOfLegacy(legacyOf([shape]))]), legacyOf([shape]))).toBe(true);
    }
    expect(sameLegacy(legacyOf(club), legacyOf([monthly(500_000)]))).toBe(true);
    // Every week is kept as no gap, and a gap of 1 says the same.
    const week = { amountMinor: 433_333, unit: { frequency: 'weekly' as const, amountAsSetMinor: 100_000, everyWeeks: null, startsOn: null }, share: null };
    expect(sameLegacy(week, { ...week, unit: { ...week.unit, everyWeeks: 1 } })).toBe(true);
    expect(sameLegacy(week, { ...week, unit: { ...week.unit, everyWeeks: 2 } })).toBe(false);
    expect(sameLegacy(legacyOf(club), legacyOf([monthly(600_000)]))).toBe(false);
  });
});

describe('a bill read as a budget amount set the same way (Plan without dates, owner 3 Dec 2026)', () => {
  it('averages a bill as a budget: monthly as it is, every N months ÷ N, a year ÷ 12, every N weeks × 52 ÷ (12·N)', () => {
    const average = (repeat: 'monthly' | 'yearly' | 'months' | 'weeks', every: number | null, amountMinor: number) => amountAverageMinor(billAsAmount({ amountMinor, repeat, every }));
    expect(average('monthly', null, 380_000)).toBe(380_000);
    expect(average('yearly', null, 2_400_000)).toBe(200_000);
    expect(average('months', 6, 1_500_000)).toBe(250_000);
    expect(average('weeks', 3, 900_000)).toBe(1_300_000);
    expect(average('weeks', 1, 350_000)).toBe(1_516_667);
    // The same figure a budget of 1.003.500 every 3 weeks comes to.
    const budget: BudgetAmount = { amountMinor: 1_003_500, share: null, frequency: 'weekly', every: 3, startsOn: '2026-11-03', startsIn: null };
    expect(average('weeks', 3, 1_003_500)).toBe(amountAverageMinor(budget));
    expect(roundPlanMinor(average('weeks', 3, 1_003_500), 'IDR')).toBe(1_450_000);
  });

  it('rounds a figure as the Plan tab shows it: to 1.000 with no cents, to the whole unit with cents', () => {
    expect(roundPlanMinor(1_516_667, 'IDR')).toBe(1_517_000);
    expect(roundPlanMinor(43_333, 'USD')).toBe(43_300);
  });
});

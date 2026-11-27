import { monthPeriod } from '@expanses/core';
import type { BudgetMonth, BudgetRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { withAmounts } from './test-rows';
import { AMOUNT_UNITS, amountRepeatOf, amountUnitOf, amountUnitWord, BUDGET_UNITS, dueSentence, everyLine, monthFigureOf, monthWords, startsInChoices, perMonthPreview, repeatLine, repeatOfUnit, unitOf, unitWord } from './frequency-form';

const NOV: BudgetMonth = { period: monthPeriod('2026-11'), bills: {} };
const DEC: BudgetMonth = { period: monthPeriod('2026-12'), bills: {} };

describe('the month row', () => {
  it('reads the typed figure with parseMajor and converts it once', () => {
    // Without the month's days, a week is its average month; a year is a twelfth of it.
    expect(perMonthPreview('500.000', 'weekly', 'IDR')).toBe(2_166_667);
    expect(perMonthPreview('10,00', 'weekly', 'USD')).toBe(4_333);
    expect(perMonthPreview('2.400.000', 'yearly', 'IDR')).toBe(200_000);
  });

  it('counts a day or a week in the month on screen (Budget C)', () => {
    const at = (month: BudgetMonth, startsOn: string | null = null) => ({ month, categoryId: 'pocket', startsOn });
    expect(perMonthPreview('100.000', 'weekly', 'IDR', at(NOV))).toBe(500_000);
    expect(perMonthPreview('100.000', 'weekly', 'IDR', at(DEC))).toBe(400_000);
    expect(perMonthPreview('50.000', 'daily', 'IDR', at(NOV))).toBe(1_500_000);
    expect(perMonthPreview('1.000.000', 'weeks-3', 'IDR', at(NOV, '2026-11-03'))).toBe(2_000_000);
    expect(perMonthPreview('1.000.000', 'weeks-3', 'IDR', at(DEC, '2026-11-03'))).toBe(1_000_000);
    // A year is never counted.
    expect(perMonthPreview('2.400.000', 'yearly', 'IDR', at(NOV))).toBe(200_000);
  });

  it("follows the category's bill by the same weeks", () => {
    const month: BudgetMonth = { ...NOV, bills: { power: [{ name: 'Electricity', everyWeeks: 3, dates: ['2026-11-03'] }] } };
    expect(monthFigureOf(1_000_000, 'weeks-3', { month, categoryId: 'power', startsOn: '2026-11-02' })).toBe(1_000_000);
    // Another gap keeps its own dates: 2, 16, 30 Nov.
    expect(monthFigureOf(500_000, 'weeks-2', { month, categoryId: 'power', startsOn: '2026-11-02' })).toBe(1_500_000);
  });

  it('shows nothing while the figure cannot be read', () => {
    expect(perMonthPreview('', 'weekly', 'IDR')).toBeNull();
    expect(perMonthPreview('abc', 'weekly', 'IDR')).toBeNull();
    expect(perMonthPreview('10,50', 'weekly', 'IDR')).toBeNull();
  });
});

describe('the Every list', () => {
  it('offers a day, a week, every 2 to 8 weeks, a month, a quarter and a year', () => {
    expect(BUDGET_UNITS.map(unitWord)).toEqual(['Day', 'Week', '2 weeks', '3 weeks', '4 weeks', '5 weeks', '6 weeks', '7 weeks', '8 weeks', 'Month', 'Quarter', 'Year']);
  });

  it('turns a stored budget into its choice and back', () => {
    expect(unitOf('weekly', 3)).toBe('weeks-3');
    expect(unitOf('weekly', 1)).toBe('weekly');
    expect(unitOf('monthly', null)).toBe('monthly');
    expect(repeatOfUnit('weeks-3')).toEqual({ frequency: 'weekly', everyWeeks: 3 });
    expect(repeatOfUnit('daily')).toEqual({ frequency: 'daily', everyWeeks: null });
  });
});

describe('the second line on the Budget page', () => {
  const row = (patch: Partial<BudgetRow>): BudgetRow => withAmounts({
    id: 'b',
    categoryAccountId: 'c',
    planMinor: 0,
    amountMinor: 0,
    overridden: false,
    frequency: 'monthly',
    amountAsSetMinor: 2_000_000,
    everyWeeks: null,
    startsOn: null,
    share: null,
    ...patch,
  });

  it('says the amount and how it repeats, nothing more', () => {
    expect(repeatLine(row({ frequency: 'weekly', everyWeeks: 1, amountAsSetMinor: 100_000 }), 'IDR')).toBe('100.000 a week');
    expect(repeatLine(row({ frequency: 'daily', amountAsSetMinor: 50_000 }), 'IDR')).toBe('50.000 a day');
    expect(repeatLine(row({ frequency: 'weekly', everyWeeks: 3, startsOn: '2026-11-03', amountAsSetMinor: 1_000_000 }), 'IDR')).toBe('1.000.000 every 3 weeks');
  });

  it('is not there for a month, a quarter, a year, a %, or no budget', () => {
    expect(repeatLine(row({}), 'IDR')).toBeNull();
    expect(repeatLine(row({ frequency: 'quarterly' }), 'IDR')).toBeNull();
    expect(repeatLine(row({ frequency: 'yearly' }), 'IDR')).toBeNull();
    expect(repeatLine(row({ share: { basis: 'take-home', bp: 1000 } }), 'IDR')).toBeNull();
    expect(repeatLine(undefined, 'IDR')).toBeNull();
  });
});

describe('an amount’s Every (budget amounts, 27 Nov 2026)', () => {
  it('lists day, week, every 2–8 weeks, month, every 2, 3 or 6 months and year', () => {
    expect(AMOUNT_UNITS.map(amountUnitWord)).toEqual(['Day', 'Week', '2 weeks', '3 weeks', '4 weeks', '5 weeks', '6 weeks', '7 weeks', '8 weeks', 'Month', '2 months', '3 months', '6 months', 'Year']);
    for (const unit of AMOUNT_UNITS) expect(amountUnitOf(amountRepeatOf(unit))).toBe(unit);
    expect(amountRepeatOf('yearly')).toEqual({ frequency: 'months', every: 12 });
  });

  it('says each amount’s line and the months it falls in', () => {
    const base = { share: null, startsOn: null } as const;
    expect(everyLine({ ...base, frequency: 'monthly', every: null, startsIn: null })).toBe('Every month');
    expect(everyLine({ ...base, frequency: 'months', every: 6, startsIn: '2026-01' })).toBe('Every 6 months · Jan, Jul');
    expect(everyLine({ ...base, frequency: 'months', every: 12, startsIn: '2026-03' })).toBe('Every year · March');
    expect(everyLine({ ...base, frequency: 'months', every: 3, startsIn: null })).toBe('Every 3 months, spread over the months');
    expect(everyLine({ ...base, frequency: 'weekly', every: 3, startsIn: null })).toBe('Every 3 weeks');
    expect(dueSentence(6, '2026-01')).toBe('Due in January and July.');
    expect(dueSentence(3, '2026-02')).toBe('Due in February, May, August and November.');
    expect(dueSentence(12, '2026-03')).toBe('Due in March each year.');
    expect(monthWords('2026-01')).toBe('January 2026');
    expect(startsInChoices('2026-11', null)).toHaveLength(25);
    expect(startsInChoices('2026-11', null)[0]).toBe('2025-11');
    expect(startsInChoices('2026-11', '2020-01')[0]).toBe('2020-01');
  });
});

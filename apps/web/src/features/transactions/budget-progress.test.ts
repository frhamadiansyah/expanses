import type { BudgetLine } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { budgetProgress, capReadings } from './budget-progress';

const line = (over: Partial<BudgetLine> & { id: string }): BudgetLine => ({
  name: over.id,
  ownMinor: 0,
  totalMinor: 0,
  capMinor: null,
  overMinor: 0,
  children: [],
  ...over,
});

describe('budgetProgress', () => {
  it('adds up the caps and what was spent under them', () => {
    const progress = budgetProgress([
      line({ id: 'food', capMinor: 2_500_000, totalMinor: 2_980_500, overMinor: 480_500 }),
      line({ id: 'home', capMinor: 3_000_000, totalMinor: 2_415_000 }),
    ]);
    expect(progress).toEqual({ capsMinor: 5_500_000, spentMinor: 5_395_500, overCount: 1, any: true });
  });

  it('counts only the outermost cap, so a child is never counted twice', () => {
    const progress = budgetProgress([
      line({
        id: 'food',
        capMinor: 2_500_000,
        totalMinor: 2_000_000,
        children: [line({ id: 'coffee', capMinor: 400_000, totalMinor: 500_000, overMinor: 100_000 })],
      }),
    ]);
    expect(progress.capsMinor).toBe(2_500_000);
    expect(progress.spentMinor).toBe(2_000_000);
    // The child is still over its own tighter cap, and says so.
    expect(progress.overCount).toBe(1);
  });

  it('leaves spending with no cap over it out of the measure', () => {
    const progress = budgetProgress([
      line({ id: 'food', capMinor: 2_500_000, totalMinor: 1_000_000 }),
      line({ id: 'health', totalMinor: 1_219_717 }),
    ]);
    expect(progress.spentMinor).toBe(1_000_000);
    expect(progress.capsMinor).toBe(2_500_000);
  });

  it('says there is nothing to measure when no budget is set', () => {
    expect(budgetProgress([line({ id: 'health', totalMinor: 900_000 })])).toEqual({
      capsMinor: 0,
      spentMinor: 0,
      overCount: 0,
      any: false,
    });
  });
});

describe('capReadings', () => {
  // The owner's month (27 Nov 2026): Groceries budgeted under Household, Food & beverage on the parent, Fuel cost under Transportation.
  const month = [
    line({
      id: 'household',
      ownMinor: 0,
      totalMinor: 1_550_000,
      children: [
        line({ id: 'groceries', capMinor: 5_000_000, ownMinor: 1_250_000, totalMinor: 1_250_000 }),
        line({ id: 'supplies', ownMinor: 300_000, totalMinor: 300_000 }),
      ],
    }),
    line({
      id: 'food',
      capMinor: 2_000_000,
      totalMinor: 850_000,
      children: [line({ id: 'restaurants', ownMinor: 650_000, totalMinor: 650_000 }), line({ id: 'cafe', ownMinor: 200_000, totalMinor: 200_000 })],
    }),
    line({
      id: 'transport',
      totalMinor: 1_820_000,
      children: [
        line({ id: 'fuel', capMinor: 1_500_000, ownMinor: 1_700_000, totalMinor: 1_700_000, overMinor: 200_000 }),
        line({ id: 'ride', ownMinor: 120_000, totalMinor: 120_000 }),
      ],
    }),
  ];

  it('measures a parent with no budget by only the spending its budgeted children cover', () => {
    const readings = capReadings(month);
    expect(readings.household).toEqual({ capMinor: 5_000_000, spentMinor: 1_250_000 });
    expect(readings.transport).toEqual({ capMinor: 1_500_000, spentMinor: 1_700_000 });
  });

  it('measures a parent with its own budget by everything under it', () => {
    expect(capReadings(month).food).toEqual({ capMinor: 2_000_000, spentMinor: 850_000 });
  });

  it('gives a category with no budget at or under it no reading', () => {
    const readings = capReadings(month);
    expect(readings.supplies).toBeUndefined();
    expect(readings.ride).toBeUndefined();
    expect(readings.restaurants).toBeUndefined();
  });

  it('adds up to the gauge headline across the top rows', () => {
    const readings = capReadings(month);
    const top = ['household', 'food', 'transport'].map((id) => readings[id]!);
    const progress = budgetProgress(month);
    expect(top.reduce((sum, r) => sum + r.capMinor, 0)).toBe(progress.capsMinor);
    expect(top.reduce((sum, r) => sum + r.spentMinor, 0)).toBe(progress.spentMinor);
    expect(progress).toEqual({ capsMinor: 8_500_000, spentMinor: 3_800_000, overCount: 1, any: true });
  });

  it('sums several budgeted children and reaches a budget deeper down', () => {
    const readings = capReadings([
      line({
        id: 'top',
        totalMinor: 900_000,
        children: [
          line({ id: 'a', capMinor: 400_000, totalMinor: 300_000 }),
          line({ id: 'mid', totalMinor: 600_000, children: [line({ id: 'b', capMinor: 500_000, totalMinor: 450_000 }), line({ id: 'c', totalMinor: 150_000 })] }),
        ],
      }),
    ]);
    expect(readings.top).toEqual({ capMinor: 900_000, spentMinor: 750_000 });
    expect(readings.mid).toEqual({ capMinor: 500_000, spentMinor: 450_000 });
  });

  it('counts a tighter budget inside a budgeted parent once, under the parent', () => {
    const readings = capReadings([line({ id: 'food', capMinor: 2_500_000, totalMinor: 2_000_000, children: [line({ id: 'coffee', capMinor: 400_000, totalMinor: 500_000 })] })]);
    expect(readings.food).toEqual({ capMinor: 2_500_000, spentMinor: 2_000_000 });
    expect(readings.coffee).toEqual({ capMinor: 400_000, spentMinor: 500_000 });
  });
});

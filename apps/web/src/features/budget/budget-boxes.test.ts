import type { BudgetLine } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { boxFigure, boxLines, budgetCount, ringDash } from './budget-boxes';
import { budgetGroups, sumsOf } from './budget-tree';

function line(id: string, ownMinor: number, capMinor: number | null, children: BudgetLine[] = []): BudgetLine {
  const totalMinor = children.reduce((total, child) => total + child.totalMinor, ownMinor);
  return { id, name: id, ownMinor, totalMinor, capMinor, overMinor: capMinor !== null && totalMinor > capMinor ? totalMinor - capMinor : 0, children };
}

const capped = (row: BudgetLine) => row.capMinor !== null;
const ids = (rows: readonly BudgetLine[]) => rows.map((row) => row.id);
const dots = (minor: number) => minor.toLocaleString('id-ID');

// Invented figures.
const home = line('Home', 0, null, [line('Groceries', 1_300_000, 4_000_000), line('Cleaning', 200_000, 1_000_000, [line('Detergent', 90_000, 150_000)])]);
const meals = line('Meals', 600_000, 2_000_000, [line('Coffee', 420_000, 350_000), line('Snacks', 80_000, null)]);
const gym = line('Gym', 300_000, 300_000);

describe('a parent box', () => {
  const [gymBox, homeBox, mealsBox] = budgetGroups([home, meals, gym], capped, new Map());

  it('lists every budget under the parent flat, in tree order, and never the parent’s own budget', () => {
    // No category list given: A–Z, each budget before those under it.
    expect(ids(boxLines(homeBox!))).toEqual(['Cleaning', 'Detergent', 'Groceries']);
    // Meals has its own budget: it is the box's figure, and Snacks has no budget.
    expect(ids(boxLines(mealsBox!))).toEqual(['Coffee']);
    // A parent budget with nothing under it is the box alone.
    expect(boxLines(gymBox!)).toEqual([]);
  });

  it('adds up the outer budgets only: an own budget holds those under it', () => {
    expect(sumsOf(homeBox!.outer)).toMatchObject({ capMinor: 5_000_000, spentMinor: 1_590_000 });
    expect(sumsOf(mealsBox!.outer)).toMatchObject({ capMinor: 2_000_000, spentMinor: 1_100_000 });
  });

  it('reads the share inside the ring and "of" the budget under what is left', () => {
    const figure = boxFigure(sumsOf(homeBox!.outer), dots);
    expect(figure).toEqual({ over: false, fraction: 1_590_000 / 5_000_000, limit: null, percent: '32%', ofLine: 'of 5.000.000' });
  });

  it('once over, says the share in the grey line and fills the ring, the budget ending at budget ÷ spent', () => {
    const figure = boxFigure(sumsOf([line('Coffee', 420_000, 350_000)]), dots);
    expect(figure).toEqual({ over: true, fraction: 1, limit: 350_000 / 420_000, percent: '120%', ofLine: '120% of 350.000' });
  });

  it('spent to the rupiah is full and not over', () => {
    expect(boxFigure(sumsOf([gym]), dots)).toMatchObject({ over: false, fraction: 1, percent: '100%', ofLine: 'of 300.000' });
  });

  it('a refund that leaves less than nothing spent reads as an empty ring', () => {
    expect(boxFigure(sumsOf([line('Gifts', -50_000, 200_000)]), dots)).toMatchObject({ over: false, fraction: 0, percent: '0%' });
  });

  it('a budget of nothing with spending is over, with no share to give, and all of its ring is the part over', () => {
    expect(boxFigure(sumsOf([line('Books', 75_000, 0)]), dots)).toEqual({ over: true, fraction: 0, limit: 0, percent: '0%', ofLine: 'of 0' });
  });
});

describe('the ring and the fold line', () => {
  it('dashes the arc as far as the share', () => {
    const round = 2 * Math.PI * 14;
    expect(ringDash(0.25, 14)).toBe(`${round / 4} ${round}`);
    expect(ringDash(3, 14)).toBe(`${round} ${round}`);
  });

  it('counts the budgets folded away', () => {
    expect(budgetCount(1)).toBe('1 budget');
    expect(budgetCount(4)).toBe('4 budgets');
  });
});

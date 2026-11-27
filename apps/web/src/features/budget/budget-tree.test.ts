import type { BudgetLine } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { readFolded, writeFolded } from './budget-fold';
import { budgetGroups, categoryRank, inTreeOrder, leftFigure, MINUS, noBudgetGroups, sumsOf } from './budget-tree';

function line(id: string, ownMinor: number, capMinor: number | null, children: BudgetLine[] = []): BudgetLine {
  const totalMinor = children.reduce((total, child) => total + child.totalMinor, ownMinor);
  return { id, name: id, ownMinor, totalMinor, capMinor, overMinor: capMinor !== null && totalMinor > capMinor ? totalMinor - capMinor : 0, children };
}

const capped = (row: BudgetLine) => row.capMinor !== null;
const ids = (rows: readonly BudgetLine[]) => rows.map((row) => row.id);

// Invented figures: a November with seven budgets under four parents, as the mockup's section 2.
const education = line('Education', 0, null, [line('School catering', 800_000, 800_000), line('After school club', 0, 250_000)]);
const food = line('Food & beverage', 0, null, [line('Restaurants', 900_000, 1_000_000), line('Groceries', 1_250_000, 5_000_000), line('Cafe & dessert', 350_000, 300_000)]);
const household = line('Household', 0, null, [line('Utilities', 900_000, 1_500_000)]);
const transport = line('Transport', 0, null, [line('Fuel', 1_700_000, 1_500_000), line('Parking', 40_000, null)]);
const tree = [transport, household, food, education];

describe('the budget tree order', () => {
  it("follows the category list's order, not A–Z and not how much is used", () => {
    // The category editor put Transport first and Food & beverage before Education; Restaurants sits first among its siblings.
    const rank = categoryRank(['Transport', 'Fuel', 'Food & beverage', 'Restaurants', 'Cafe & dessert', 'Groceries', 'Education', 'School catering', 'After school club', 'Household', 'Utilities'].map((id) => ({ id })));
    const groups = budgetGroups(tree, capped, rank);
    expect(groups.map((group) => group.root.id)).toEqual(['Transport', 'Food & beverage', 'Education', 'Household']);
    expect(ids(groups[1]!.lines)).toEqual(['Restaurants', 'Cafe & dessert', 'Groceries']);
    expect(ids(groups[2]!.lines)).toEqual(['School catering', 'After school club']);
  });

  it('reads A–Z where the list says nothing, and a parent with nothing budgeted is left out', () => {
    const groups = budgetGroups([...tree, line('Gifts', 500_000, null)], capped, new Map());
    expect(groups.map((group) => group.root.id)).toEqual(['Education', 'Food & beverage', 'Household', 'Transport']);
    expect(ids(groups[1]!.lines)).toEqual(['Cafe & dessert', 'Groceries', 'Restaurants']);
    // Parking has no budget: it is not a row.
    expect(ids(groups[3]!.lines)).toEqual(['Fuel']);
  });

  it('does not move when money is spent', () => {
    const before = budgetGroups(tree, capped, new Map()).flatMap((group) => ids(group.lines));
    const spentMore = [line('Education', 0, null, [line('School catering', 800_000, 800_000), line('After school club', 900_000, 250_000)]), food, household, transport];
    expect(budgetGroups(spentMore, capped, new Map()).flatMap((group) => ids(group.lines))).toEqual(before);
  });

  it('walks every depth, each parent before its children', () => {
    const deep = line('Household', 0, null, [line('Utilities', 0, 1_500_000, [line('Electricity token', 600_000, 700_000), line('Water', 300_000, null)])]);
    expect(inTreeOrder([deep], new Map()).map(({ line: row }) => row.id)).toEqual(['Household', 'Utilities', 'Electricity token', 'Water']);
    const [group] = budgetGroups([deep], capped, new Map());
    expect(ids(group!.lines)).toEqual(['Utilities', 'Electricity token']);
    // Electricity token's budget is inside Utilities': only Utilities is added up.
    expect(ids(group!.outer)).toEqual(['Utilities']);
    // Household has no budget of its own: it keeps the grey heading.
    expect(group!.own).toBe(false);
  });
});

describe('a parent with a budget of its own', () => {
  it('with nothing budgeted under it, is one row of its own', () => {
    const own = line('Food & beverage', 0, 2_000_000, [line('Groceries', 850_000, null)]);
    const [group] = budgetGroups([own], capped, new Map());
    expect(group!.single).toBe(true);
    expect(group!.own).toBe(true);
    expect(ids(group!.lines)).toEqual(['Food & beverage']);
  });

  it('with budgets under it, is the head of its group (3b), its name once, and the only one added up when folded', () => {
    const own = line('Food & beverage', 0, 2_000_000, [line('Groceries', 1_250_000, 1_500_000), line('Restaurants', 300_000, null)]);
    const [group] = budgetGroups([own], capped, new Map());
    expect(group!.single).toBe(false);
    // Its own row heads the group; no grey heading draws the name a second time.
    expect(group!.own).toBe(true);
    expect(ids(group!.lines)).toEqual(['Food & beverage', 'Groceries']);
    expect(ids(group!.outer)).toEqual(['Food & beverage']);
    // The parent's own figure once: 2.000.000 budgeted, 1.550.000 spent (Groceries and Restaurants both inside it).
    expect(sumsOf(group!.outer)).toEqual({ spentMinor: 1_550_000, capMinor: 2_000_000, leftMinor: 450_000, percent: 78 });
  });
});

describe('the folded sums', () => {
  const groups = budgetGroups(tree, capped, new Map());
  const sums = (name: string) => sumsOf(groups.find((group) => group.root.id === name)!.outer);

  it("adds up a parent's budgets: spent, budgeted, what is left and the share used", () => {
    expect(sums('Education')).toEqual({ spentMinor: 800_000, capMinor: 1_050_000, leftMinor: 250_000, percent: 76 });
    expect(sums('Food & beverage')).toEqual({ spentMinor: 2_500_000, capMinor: 6_300_000, leftMinor: 3_800_000, percent: 40 });
  });

  it('reads over as a whole below nought, and counts only spending a budget covers', () => {
    // Parking spent 40.000 with no budget: it is not in Transport's folded figure.
    expect(sums('Transport')).toEqual({ spentMinor: 1_700_000, capMinor: 1_500_000, leftMinor: -200_000, percent: 113 });
    expect(leftFigure(-200_000, (minor) => minor.toLocaleString('id-ID'))).toBe(`${MINUS}200.000`);
    expect(leftFigure(0, (minor) => minor.toLocaleString('id-ID'))).toBe('0');
  });

  it('shares nothing of a budget of nothing', () => {
    expect(sumsOf([line('Gifts', 100_000, 0)]).percent).toBe(0);
  });
});

describe('the fold on this device', () => {
  const memory = () => {
    const kept = new Map<string, string>();
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), kept };
  };

  it('starts all open, and keeps what was folded', () => {
    const storage = memory();
    expect(readFolded(storage).size).toBe(0);
    writeFolded(new Set(['transport', 'education']), storage);
    expect([...readFolded(storage)].sort()).toEqual(['education', 'transport']);
    writeFolded(new Set(), storage);
    expect(storage.kept.size).toBe(0);
  });

  it('reads something it does not know as all open', () => {
    expect(readFolded({ getItem: () => '{nope' }).size).toBe(0);
    expect(readFolded({ getItem: () => '"one"' }).size).toBe(0);
  });
});

describe('No budget yet in the budgeted list\'s tree (owner, 27 Nov 2026, mockup section 6)', () => {
  // Household: Supplies 300.000 with no budget, Groceries budgeted, 120.000 booked on Household itself. Shopping:
  // Clothing 450.000 and Electronics 200.000. Health care: 170.000 on itself only. Transportation: all budgeted.
  const shop = line('Shopping', 0, null, [line('Electronics', 200_000, null), line('Clothing', 450_000, null), line('Gifts', 0, null)]);
  const home = line('Household', 120_000, null, [line('Groceries', 1_250_000, 5_000_000), line('Supplies', 300_000, null)]);
  const health = line('Health care', 170_000, null, [line('Medicine', 0, null)]);
  const fuel = line('Transportation', 0, null, [line('Fuel cost', 1_700_000, 1_500_000)]);
  const rank = categoryRank(['Household', 'Groceries', 'Supplies', 'Transportation', 'Fuel cost', 'Health care', 'Medicine', 'Shopping', 'Clothing', 'Electronics', 'Gifts'].map((id) => ({ id })));
  const groups = noBudgetGroups([shop, health, fuel, home], rank);

  it('lists the parents in the category list\'s order, a budget\'s spending left to it', () => {
    expect(groups.map((group) => group.root.id)).toEqual(['Household', 'Health care', 'Shopping']);
  });

  it('adds a parent\'s own spending to its heading, never as a row of its own', () => {
    const household = groups[0]!;
    expect(household.spentMinor).toBe(420_000);
    expect(household.rows.map((row) => [row.line.id, row.spentMinor])).toEqual([['Supplies', 300_000]]);
  });

  it('gives a parent whose only spending is its own no rows: one plain row', () => {
    expect(groups[1]).toMatchObject({ spentMinor: 170_000, rows: [] });
  });

  it('lists the sub-categories that spent, in the category list\'s order, their sum the heading', () => {
    expect(groups[2]!.rows.map((row) => row.line.id)).toEqual(['Clothing', 'Electronics']);
    expect(groups[2]!.spentMinor).toBe(650_000);
  });
});

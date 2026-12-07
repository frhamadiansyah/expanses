import type { BudgetLine } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { boxFigure, boxLines, boxOfLine, boxSums, budgetCount, OTHER_BOX, ringDash, spendingBoxes } from './budget-boxes';
import type { OwnLine } from './spending-bills';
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
    expect(figure).toEqual({ over: false, none: false, fraction: 1_590_000 / 5_000_000, limit: null, percent: '32%', ofLine: 'of 5.000.000' });
  });

  it('once over, says the share in the grey line and fills the ring, the budget ending at budget ÷ spent', () => {
    const figure = boxFigure(sumsOf([line('Coffee', 420_000, 350_000)]), dots);
    expect(figure).toEqual({ over: true, none: false, fraction: 1, limit: 350_000 / 420_000, percent: '120%', ofLine: '120% of 350.000' });
  });

  it('spent to the rupiah is full and not over', () => {
    expect(boxFigure(sumsOf([gym]), dots)).toMatchObject({ over: false, fraction: 1, percent: '100%', ofLine: 'of 300.000' });
  });

  it('a refund that leaves less than nothing spent reads as an empty ring', () => {
    expect(boxFigure(sumsOf([line('Gifts', -50_000, 200_000)]), dots)).toMatchObject({ over: false, fraction: 0, percent: '0%' });
  });

  it('a budget of nothing with spending is over, with no share to give, and all of its ring is the part over', () => {
    expect(boxFigure(sumsOf([line('Books', 75_000, 0)]), dots)).toEqual({ over: true, none: false, fraction: 0, limit: 0, percent: '0%', ofLine: 'of 0' });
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

describe('Spending boxes with bills (owner, 5 Dec 2026)', () => {
  const lineOf = (over: Partial<BudgetLine> & { id: string }): BudgetLine => ({ name: over.id, ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children: [], ...over });
  const fuel = lineOf({ id: 'fuel', capMinor: 1_000_000, totalMinor: 360_000 });
  const carTax = lineOf({ id: 'cartax' });
  const transport = lineOf({ id: 'transport', children: [fuel, carTax] });
  const power = lineOf({ id: 'power', children: [lineOf({ id: 'electricity' })] });
  const own = (over: Partial<OwnLine> & { categoryId: string | null; kind: OwnLine['kind'] }): OwnLine => ({ key: over.name ?? over.categoryId ?? 'none', billId: over.categoryId ?? 'none', name: over.categoryId ?? 'none', monthMinor: 0, usedMinor: 0, leftMinor: 0, share: 0, dueOn: null, ...over });
  const rank = new Map([['power', 0], ['transport', 1], ['electricity', 2], ['fuel', 3], ['cartax', 4]]);

  it('a box for a parent with only lines of its own, in the category order; Transport adds its set-aside: 740.000 of 1.200.000', () => {
    const groups = budgetGroups([power, transport], (line) => line.capMinor !== null, rank);
    const boxes = spendingBoxes(groups, [own({ categoryId: 'cartax', kind: 'aside', monthMinor: 200_000, usedMinor: 100_000, leftMinor: 100_000 }), own({ categoryId: 'electricity', kind: 'bill', monthMinor: 600_000, leftMinor: 600_000, dueOn: '2026-12-22' })], [power, transport], rank);
    expect(boxes.map((box) => [box.root.id, box.group !== null, box.own.map((row) => row.categoryId)])).toEqual([
      ['power', false, ['electricity']],
      ['transport', true, ['cartax']],
    ]);
    expect(boxSums(boxes[1]!, new Map())).toEqual({ spentMinor: 460_000, capMinor: 1_200_000, leftMinor: 740_000, percent: 38 });
    const figure = boxFigure(boxSums(boxes[0]!, new Map()), String);
    expect(boxOfLine(boxes[0]!, figure, new Map(), (day) => day.slice(8))).toBe('to pay · due 22');
    expect(boxOfLine(boxes[1]!, boxFigure(boxSums(boxes[1]!, new Map()), String), new Map(), (day) => day)).toBe('of 1200000');
  });

  it('a line whose category is only in the whole tree (a Yearly budget category) sits in its parent box; one with none, under Other, last', () => {
    // Car tax is the Yearly budget's: the month's tree leaves it out, the whole tree has it under Transport.
    const monthly = lineOf({ id: 'transport', children: [fuel] });
    const health = lineOf({ id: 'health', children: [lineOf({ id: 'insurance' })] });
    const all = [power, transport, health];
    const groups = budgetGroups([power, monthly], (line) => line.capMinor !== null, rank);
    const boxes = spendingBoxes(
      groups,
      [
        own({ categoryId: null, kind: 'bill', name: 'Rent', monthMinor: 500_000, leftMinor: 500_000 }),
        own({ categoryId: 'cartax', kind: 'aside', monthMinor: 200_000, leftMinor: 200_000 }),
        own({ categoryId: 'insurance', kind: 'aside', monthMinor: 100_000, leftMinor: 100_000 }),
        own({ categoryId: 'gone', kind: 'bill', name: 'Old', monthMinor: 50_000, leftMinor: 50_000 }),
      ],
      [power, monthly],
      rank,
      all,
    );
    expect(boxes.map((box) => [box.root.id, box.group !== null, box.own.map((row) => row.name)])).toEqual([
      ['transport', true, ['cartax']],
      ['health', false, ['insurance']],
      [OTHER_BOX.id, false, ['Old', 'Rent']],
    ]);
    expect(boxes.at(-1)!.root.name).toBe('Other');
  });

  describe('A1 (owner, 5 Dec 2026): a box of one fund line', () => {
    const government = lineOf({ id: 'government', children: [lineOf({ id: 'motor' })] });
    const protection = lineOf({ id: 'protection', children: [lineOf({ id: 'health' })] });
    const boxOf = (row: OwnLine) => spendingBoxes([], [row], [government, protection], new Map())[0]!;

    it('1 · a normal month: 287.200 of 587.200, 51%', () => {
      const box = boxOf(own({ categoryId: 'motor', kind: 'aside', monthMinor: 587_200, usedMinor: 300_000, leftMinor: 287_200, share: 300_000 / 587_200 }));
      const sums = boxSums(box, new Map());
      expect(sums).toEqual({ spentMinor: 300_000, capMinor: 587_200, leftMinor: 287_200, percent: 51 });
      expect(boxFigure(sums, dots)).toMatchObject({ over: false, percent: '51%', ofLine: 'of 587.200' });
    });

    it('2 · reserved more than its month: 0 of 587.200, the ring stops at 100%, never over', () => {
      const box = boxOf(own({ categoryId: 'motor', kind: 'aside', monthMinor: 587_200, usedMinor: 587_200, leftMinor: 0, share: 1 }));
      const sums = boxSums(box, new Map());
      expect(sums).toEqual({ spentMinor: 587_200, capMinor: 587_200, leftMinor: 0, percent: 100 });
      expect(boxFigure(sums, dots)).toEqual({ over: false, none: false, fraction: 1, limit: null, percent: '100%', ofLine: 'of 587.200' });
    });

    it('3 · fully saved: 0 of the round’s 1.200.000, 100%, its grey line the "of"', () => {
      const box = boxOf(own({ categoryId: 'health', kind: 'aside', monthMinor: 1_200_000, usedMinor: 1_200_000, leftMinor: 0, share: 1 }));
      const sums = boxSums(box, new Map());
      expect(sums).toEqual({ spentMinor: 1_200_000, capMinor: 1_200_000, leftMinor: 0, percent: 100 });
      const figure = boxFigure(sums, dots);
      expect(figure).toEqual({ over: false, none: false, fraction: 1, limit: null, percent: '100%', ofLine: 'of 1.200.000' });
      expect(boxOfLine(box, figure, new Map(), (day) => day)).toBe('of 1.200.000');
    });
  });
});

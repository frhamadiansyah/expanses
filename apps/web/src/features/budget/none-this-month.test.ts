import type { BudgetLine } from '@expanses/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BudgetBoxes, budgetLineBar } from './BudgetBoxes';
import { boxFigure, boxSums, lineSums, NONE_FIGURE, noBudgetLabel, noBudgetThisMonth, spendingBoxes } from './budget-boxes';
import { budgetGroups, leftFigure } from './budget-tree';
import type { LineFigures } from './spending-bills';

/*
 * A budget with nothing budgeted this month (owner, 7 Dec 2026, option 3 in docs/mockups/2026-12-07-open-questions.html
 * section B): a budget by weeks none of whose weeks fall in the month has a month of 0. With nothing spent it reads "–" on
 * a full bar in its own colour, never "0 left" on an empty grey bar — the words a used-up budget reads on a full bar.
 * Invented figures.
 */

function line(id: string, ownMinor: number, capMinor: number | null, children: BudgetLine[] = []): BudgetLine {
  const totalMinor = children.reduce((total, child) => total + child.totalMinor, ownMinor);
  return { id, name: id, ownMinor, totalMinor, capMinor, overMinor: capMinor !== null && totalMinor > capMinor ? totalMinor - capMinor : 0, children };
}

const dots = (minor: number) => minor.toLocaleString('id-ID');
const figureOf = (row: BudgetLine, inside?: LineFigures) => {
  const sums = lineSums(row, inside);
  return noBudgetThisMonth(sums) ? NONE_FIGURE : leftFigure(sums.leftMinor, dots);
};

const club = line('After-school club', 0, 0);
const pocket = line('Pocket money', 45_000, 0);
const groceries = line('Groceries', 1_750_000, 1_750_000);
const snacks = line('Snacks', 0, 320_000);

describe('a budget of nothing this month', () => {
  it('nothing spent: "–" and a full bar', () => {
    expect(NONE_FIGURE).toBe('–');
    expect(noBudgetThisMonth(lineSums(club))).toBe(true);
    expect(figureOf(club)).toBe('–');
    expect(budgetLineBar(club)).toEqual({ spent: 1, reserved: 0 });
  });

  it('something spent: over, as before', () => {
    expect(noBudgetThisMonth(lineSums(pocket))).toBe(false);
    expect(figureOf(pocket)).toBe('−45.000');
    expect(budgetLineBar(pocket).spent).toBe(Number.POSITIVE_INFINITY);
  });

  it('a budget used up exactly still reads 0 on a full bar', () => {
    expect(noBudgetThisMonth(lineSums(groceries))).toBe(false);
    expect(figureOf(groceries)).toBe('0');
    expect(budgetLineBar(groceries)).toEqual({ spent: 1, reserved: 0 });
  });

  it('a budget with nothing spent yet is as before: all of it left, an empty bar', () => {
    expect(noBudgetThisMonth(lineSums(snacks))).toBe(false);
    expect(figureOf(snacks)).toBe('320.000');
    expect(budgetLineBar(snacks)).toEqual({ spent: 0, reserved: 0 });
  });

  it('read with what is inside it: a bill still to pay changes nothing; anything spent or reserved is not "none"', () => {
    const due: LineFigures = { capMinor: 0, spentMinor: 0, reservedMinor: 0, asideMinor: 0, leftMinor: 0, pendingMinor: 150_000, dueOn: '2026-12-20' };
    expect(figureOf(club, due)).toBe('–');
    expect(budgetLineBar(club, due)).toEqual({ spent: 1, reserved: 0 });
    const reserved: LineFigures = { ...due, reservedMinor: 60_000, asideMinor: 60_000, leftMinor: -60_000 };
    expect(noBudgetThisMonth(lineSums(club, reserved))).toBe(false);
    expect(budgetLineBar(club, reserved).reserved).toBe(Number.POSITIVE_INFINITY);
  });

  it('says so to a screen reader, impersonally', () => {
    expect(noBudgetLabel('After-school club')).toBe('After-school club, no budget this month');
    expect(noBudgetLabel('After-school club')).not.toMatch(/\byou/i);
  });
});

describe('a parent box all of whose budgets have nothing this month', () => {
  it('is "none" too; one with any budget or spending is not', () => {
    const kids = line('Kids', 0, null, [club, line('Tutoring', 0, 0)]);
    const [box] = spendingBoxes(budgetGroups([kids], (row) => row.capMinor !== null, new Map()), [], [kids], new Map());
    const figure = boxFigure(boxSums(box!, new Map()), dots);
    expect(figure.none).toBe(true);
    expect(figure.over).toBe(false);
    expect(boxFigure({ spentMinor: 45_000, capMinor: 0, leftMinor: -45_000, percent: 0 }, dots).none).toBe(false);
    expect(boxFigure({ spentMinor: 0, capMinor: 320_000, leftMinor: 320_000, percent: 0 }, dots).none).toBe(false);
    expect(boxFigure({ spentMinor: 1_750_000, capMinor: 1_750_000, leftMinor: 0, percent: 100 }, dots).none).toBe(false);
  });
});

describe('the boxes as drawn', () => {
  const colour = '#ff9500';
  const draw = (root: BudgetLine) => {
    const boxes = spendingBoxes(budgetGroups([root], (row) => row.capMinor !== null, new Map()), [], [root], new Map());
    return renderToStaticMarkup(
      createElement(BudgetBoxes, {
        boxes,
        folded: new Set<string>(),
        markOf: () => ({ icon: null, colour }),
        format: dots,
        inside: new Map(),
        rowText: (row: BudgetLine) => {
          const none = noBudgetThisMonth(lineSums(row));
          return { title: row.name, figure: figureOf(row), under: '', aside: '', label: none ? noBudgetLabel(row.name) : row.name };
        },
        groupText: (box) => ({ title: box.root.name, figure: 'box', under: '', aside: '', label: box.root.name }),
        ownText: (row) => ({ title: row.name, figure: '', under: '', aside: '', label: row.name }),
        ofLine: (_box, figure) => figure.ofLine,
        onOpen: () => {},
        onOwn: () => {},
      }),
    );
  };
  /** One line's button, from its test id to the end of its bar. */
  const lineHtml = (html: string, name: string) => {
    const start = html.indexOf(`data-testid="line-${name}"`);
    const button = html.lastIndexOf('<button', start);
    return html.slice(button, html.indexOf('</button>', start));
  };

  it('a line with nothing this month: "–" in plain ink and a full bar in its own colour, said as no budget this month', () => {
    const html = lineHtml(draw(line('Kids', 0, null, [club, groceries])), 'After-school club');
    expect(html).toContain('aria-label="After-school club, no budget this month"');
    expect(html).toMatch(/text-\[var\(--ph-ink\)\]" data-testid="budget-figure">–</);
    expect(html).toMatch(/width:100%;background:#ff9500/);
  });

  it('a used-up line keeps its 0 and its full bar; a fresh one its empty bar', () => {
    const html = draw(line('Kids', 0, null, [club, groceries, snacks]));
    expect(lineHtml(html, 'Groceries')).toMatch(/data-testid="budget-figure">0</);
    expect(lineHtml(html, 'Groceries')).toMatch(/width:100%;background:#ff9500/);
    expect(lineHtml(html, 'Snacks')).toMatch(/width:0%;background:#ff9500/);
  });

  it('a parent box of nothing this month: its ring all in its colour, no share inside it', () => {
    const html = draw(line('Kids', 0, null, [club, line('Tutoring', 0, 0)]));
    expect(html).toContain('data-none="true"');
    expect(html).toContain('data-testid="box-ring-full"');
    expect(html).not.toContain('data-testid="box-ring-percent"');
    expect(html).not.toContain('data-testid="box-ring-triangle"');
  });

  it('a parent box with a budget keeps its share in the ring', () => {
    const html = draw(line('Kids', 0, null, [club, snacks]));
    expect(html).not.toContain('data-none');
    expect(html).toContain('data-testid="box-ring-percent"');
  });
});

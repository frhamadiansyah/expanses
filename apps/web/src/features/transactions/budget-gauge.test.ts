import { formatMinor } from '@expanses/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { daysLeft } from '../budget/budget-view';
import { BudgetGauge, leftWords } from './BudgetGauge';
import type { BudgetProgress } from './budget-progress';

/*
 * The month gauge's words (owner, 7 Dec 2026, docs/mockups/2026-12-07-open-questions.html section A, option a): the days
 * join the big figure's own line — "Left to spend for 25 days" — and the third figure under the arc is the bills still to
 * pay. Days are the Budget page's own, today counted (owner, 27 Nov 2026), so the two cannot drift apart. Invented figures.
 */

const LEFT = 'Left to spend';

describe("the big figure's words on a month", () => {
  it('count today, as the Budget page does', () => {
    expect(leftWords(LEFT, '2026-11', '2026-11-27')).toBe('Left to spend for 4 days');
    expect(daysLeft('2026-11', '2026-11-27')).toBe(4);
  });

  it('read "today" on the month’s last day, and all its days on the first', () => {
    expect(leftWords(LEFT, '2026-11', '2026-11-30')).toBe('Left to spend today');
    expect(leftWords(LEFT, '2026-11', '2026-11-29')).toBe('Left to spend for 2 days');
    expect(leftWords(LEFT, '2026-11', '2026-11-01')).toBe('Left to spend for 30 days');
    expect(leftWords(LEFT, '2026-10', '2026-10-01')).toBe('Left to spend for 31 days');
  });

  it("follow the workspace's month start", () => {
    // From the 25th, November runs 25 Oct – 24 Nov.
    expect(leftWords(LEFT, '2026-11', '2026-11-24', 25)).toBe('Left to spend today');
    expect(leftWords(LEFT, '2026-11', '2026-10-25', 25)).toBe('Left to spend for 31 days');
    expect(leftWords(LEFT, '2026-11', '2026-11-16', 25)).toBe(`Left to spend for ${daysLeft('2026-11', '2026-11-16', 25)} days`);
  });

  it('have no days for a month already past, and every day for one still to come', () => {
    expect(leftWords(LEFT, '2026-10', '2026-11-27')).toBe('Left to spend');
    expect(leftWords(LEFT, '2026-12', '2026-11-27')).toBe('Left to spend for 31 days');
  });
});

/** The gauge's text, tags stripped: each element's text on its own, in the order drawn. */
function draw(props: Parameters<typeof BudgetGauge>[0]) {
  const html = renderToStaticMarkup(createElement(BudgetGauge, props));
  const words = /<text[^>]*>([^<]*)<\/text>/.exec(html)?.[1] ?? '';
  const figures = [...html.matchAll(/<b[^>]*>([^<]*)<\/b><span[^>]*>([^<]*)<\/span>/g)].map(([, value, label]) => [label, value]);
  const said = /aria-label="([^"]*)"/.exec(html)?.[1] ?? '';
  return { html, words, figures, said };
}

const money = (minor: number) => formatMinor(minor, 'IDR');
const month: BudgetProgress = { capsMinor: 12_000_000, spentMinor: 5_200_000, billsToPayMinor: 2_300_000, overCount: 0, any: true };

describe('the month gauge', () => {
  it('reads Budgeted, Spent and Bills to pay under the arc, with no swatch, and the days in the figure’s words', () => {
    const { words, figures, said } = draw({ progress: month, currency: 'IDR', month: '2026-12', today: '2026-12-07' });
    expect(words).toBe('Left to spend for 25 days');
    expect(figures).toEqual([
      ['Budgeted', money(12_000_000)],
      ['Spent', money(5_200_000)],
      ['Bills to pay', money(2_300_000)],
    ]);
    expect(said).toBe(`${money(4_500_000)} left to spend for 25 days, ${money(2_300_000)} of bills still to pay`);
  });

  it('reads the bills as 0 when there are none to pay', () => {
    const { figures, said } = draw({ progress: { ...month, billsToPayMinor: undefined }, currency: 'IDR', month: '2026-12', today: '2026-12-31' });
    expect(figures.at(-1)).toEqual(['Bills to pay', money(0)]);
    expect(said).toBe(`${money(6_800_000)} left to spend today`);
  });

  it('has no days on a month already past', () => {
    const { words, figures } = draw({ progress: { ...month, billsToPayMinor: 0 }, currency: 'IDR', month: '2026-11', today: '2026-12-07' });
    expect(words).toBe('Left to spend');
    expect(figures.at(-1)).toEqual(['Bills to pay', money(0)]);
  });

  it('over budget: no days anywhere, "Over budget by" said', () => {
    const { words, said, html } = draw({ progress: { ...month, spentMinor: 11_000_000 }, currency: 'IDR', month: '2026-12', today: '2026-12-07' });
    expect(words).toBe('Left to spend');
    expect(said).toBe(`Over budget by ${money(1_300_000)}`);
    expect(html).not.toMatch(/days|today/);
  });

  it('never has the old Left in month figure', () => {
    expect(draw({ progress: month, currency: 'IDR', month: '2026-12', today: '2026-12-07' }).html).not.toContain('Left in month');
  });
});

describe('an event’s gauge, handed its own third figure', () => {
  it('reads as it always has: its own words, its own third figure, no days', () => {
    const words = { left: 'Left of the plan', over: 'Over the plan by', set: 'Planned', spent: 'Spent' };
    const { words: line, figures, said } = draw({
      progress: { capsMinor: 9_000_000, spentMinor: 4_000_000, overCount: 0, any: true },
      currency: 'IDR',
      month: '2026-12',
      today: '2026-12-07',
      words,
      last: { label: 'Still to pay', value: money(1_500_000) },
    });
    expect(line).toBe('Left of the plan');
    expect(figures).toEqual([
      ['Planned', money(9_000_000)],
      ['Spent', money(4_000_000)],
      ['Still to pay', money(1_500_000)],
    ]);
    expect(said).toBe(`${money(5_000_000)} left of the plan`);
  });
});

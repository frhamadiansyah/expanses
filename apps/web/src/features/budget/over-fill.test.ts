import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { capsByNeed, essentialSplit, needsPlan } from '@expanses/core';
import { needsBoxRows } from '../essential-split/split-view';
import { OverFill, overShareOf, UseBar } from './budget-rows';

/*
 * A bar past its limit (owner, 1 Dec 2026, O1), and a limit of nought (owner review, 1 Dec 2026): with nothing budgeted,
 * the whole bar is the part over — darker and striped, with no tick — never a made-up limit halfway.
 */
const bar = (share: number) => renderToStaticMarkup(createElement(UseBar, { share, colour: 'var(--ph-ink-3)', label: 'Spent of the budget' }));

describe('UseBar past its limit', () => {
  it('draws its own colour to the limit, a tick, then the part over', () => {
    const html = bar(9_100_000 / 8_500_000);
    expect(html).toContain('data-testid="use-bar-limit"');
    expect(html).toContain('data-testid="use-bar-past"');
  });

  it('with a limit of nought: all of it the part over, no tick, no halfway mark', () => {
    const html = bar(overShareOf(2_030_000, 0));
    expect(html).toContain('data-testid="use-bar-past"');
    expect(html).not.toContain('use-bar-limit');
    expect(html).not.toContain('data-testid="use-bar-fill"');
    expect(html).not.toContain('50%');
    expect(html).not.toContain('Infinity');
  });

  it('reads used ÷ limit, nothing used as nought, and a limit of nought as wholly over', () => {
    expect(overShareOf(1_500_000, 1_000_000)).toBe(1.5);
    expect(overShareOf(0, 0)).toBe(0);
    expect(overShareOf(300_000, 0)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('a limit below nought, and any share at all (re-review, 1 Dec 2026)', () => {
  it('reads a plan of nought or less as a limit of nought: used is all over, nothing used is nought', () => {
    expect(overShareOf(0, -1_000_000)).toBe(0);
    expect(overShareOf(250_000, -1_000_000)).toBe(Number.POSITIVE_INFINITY);
    expect(overShareOf(Number.NaN, 1_000_000)).toBe(0);
  });

  it('never draws a width it cannot: nought, below nought, NaN and Infinity', () => {
    for (const share of [0, -2, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0.4, 1, 3]) {
      const html = renderToStaticMarkup(createElement(OverFill, { share, colour: 'var(--chart-debts)' }));
      expect(html, String(share)).not.toMatch(/Infinity|NaN|calc\(-/);
    }
    // Nothing to draw: an empty bar, no tick, no part over.
    const empty = renderToStaticMarkup(createElement(OverFill, { share: 0, colour: 'var(--chart-debts)' }));
    expect(empty).not.toContain('use-bar-past');
    expect(empty).not.toContain('use-bar-limit');
  });

  it('the box: a Debts & savings plan below nought is a limit of nought', () => {
    // Take-home 10.000.000; Essential caps 8.000.000, Lifestyle 3.000.000: the plan is −1.000.000.
    const needs = { rent: 'essential', dining: 'lifestyle' } as const;
    const caps = capsByNeed([{ id: 'rent', capMinor: 8_000_000, children: [] }, { id: 'dining', capMinor: 3_000_000, children: [] }], needs);
    const idle = essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 1_000_000 }], needs });
    const empty = needsBoxRows(needsPlan(idle, caps, 10_000_000))[2]!;
    expect(empty).toMatchObject({ plannedMinor: -1_000_000, warn: false, overShare: null, fill: 0 });
    const saved = essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 1_000_000 }], needs, putAwayMinor: 400_000 });
    const over = needsBoxRows(needsPlan(saved, caps, 10_000_000))[2]!;
    expect(over).toMatchObject({ warn: true, overShare: Number.POSITIVE_INFINITY });
    const html = renderToStaticMarkup(createElement(OverFill, { share: over.overShare!, colour: over.colour }));
    expect(html).toContain('use-bar-past');
    expect(html).not.toContain('use-bar-limit');
  });
});

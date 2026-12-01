import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { overShareOf, UseBar } from './budget-rows';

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

import { DEFAULT_SPENDING_GUIDE, essentialSplit } from '@expanses/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IncomeSplit } from './IncomeSplit';
import { splitView } from './split-view';

// Invented: 10.000.000 in, 9.000.000 essential, 3.000.000 put away from earlier money — 2.000.000 below nought.
const split = essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 9_000_000 }], needs: { rent: 'essential' }, putAwayMinor: 3_000_000 });

describe('Income page 2', () => {
  it('names a minus only putting money away made "From earlier months", grey, with a real minus (owner, 7 Dec 2026)', () => {
    const html = renderToStaticMarkup(createElement(IncomeSplit, { view: splitView(split, DEFAULT_SPENDING_GUIDE), currency: 'IDR', onPick: () => {}, onGuide: () => {} }));
    expect(html).toContain('From earlier months');
    expect(html).not.toContain('Not spent yet');
    expect(html).toMatch(/text-\[var\(--ph-ink-3\)\]">From earlier months/);
    expect(html).toMatch(/text-\[var\(--ph-ink-3\)\]"[^>]*>−Rp\s2\.000\.000/);
    expect(html).not.toMatch(/-Rp/);
    expect(html).not.toMatch(/warn/);
  });

  it('writes Not spent yet below nought with a real minus, in plain ink, when more was spent than came in (owner review, 1 Dec 2026)', () => {
    const over = essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 12_000_000 }], needs: { rent: 'essential' } });
    const html = renderToStaticMarkup(createElement(IncomeSplit, { view: splitView(over, DEFAULT_SPENDING_GUIDE), currency: 'IDR', onPick: () => {}, onGuide: () => {} }));
    expect(html).toContain('Not spent yet');
    expect(html).toMatch(/text-\[var\(--ph-ink\)\]"[^>]*>−Rp\s2\.000\.000/);
    expect(html).not.toContain('From earlier months');
  });
});

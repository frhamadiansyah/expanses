import { describe, expect, it } from 'vitest';
import {
  CATEGORY_COLOURS,
  CATEGORY_PALETTES,
  categoryPalette,
  categoryVisual,
  DEFAULT_CATEGORIES,
  isCategoryPaletteId,
  liftForDark,
  PALETTE_KEY_ORDER,
  paletteColourFor,
  UNKNOWN_VISUAL,
} from '../src/index';

describe('category palettes', () => {
  it('has four palettes of seventeen colours each, iPhone colours first', () => {
    expect(CATEGORY_PALETTES.map((p) => p.id)).toEqual(['iphone', 'balanced', 'soft', 'nusantara']);
    for (const palette of CATEGORY_PALETTES) {
      expect(palette.light).toHaveLength(17);
      expect(palette.dark).toHaveLength(17);
      expect(new Set(palette.light).size).toBe(17);
    }
    expect(categoryPalette('nope').id).toBe('iphone');
    expect(isCategoryPaletteId('soft')).toBe(true);
    expect(isCategoryPaletteId('nordic')).toBe(false);
  });

  it('hands every built-in spending category a colour, in the fixed order', () => {
    const roots = DEFAULT_CATEGORIES.filter((c) => c.kind === 'expense').map((c) => c.key);
    expect([...PALETTE_KEY_ORDER].sort()).toEqual([...roots].sort());
    const nusantara = { palette: 'nusantara' as const, dark: false };
    expect(paletteColourFor('food_beverage', null, nusantara)).toBe('#283f7a');
    expect(paletteColourFor('education', null, nusantara)).toBe('#7fb3d5');
    expect(paletteColourFor('transportation', null, nusantara)).toBe('#9fb0c8');
    expect(paletteColourFor('miscellaneous', null, nusantara)).toBe('#7d5a50');
    expect(paletteColourFor('business', null, nusantara)).toBe('#7a7a7a');
    expect(categoryVisual('household.groceries', 'household', { palette: 'balanced', dark: false }).colour).toBe('#59a14f');
  });

  it('keeps today’s defaults as the iPhone colours on a light page', () => {
    expect(CATEGORY_COLOURS.food_beverage).toBe('#ff3b30');
    expect(CATEGORY_COLOURS.transportation).toBe('#00c7be');
    expect(categoryVisual('utilities', 'utilities').colour).toBe('#32ade6');
  });

  it('uses iOS’s own dark colours for the iPhone palette and lifts the rest', () => {
    const iphone = categoryPalette('iphone');
    expect(iphone.dark[0]).toBe('#ff453a');
    expect(iphone.dark[5]).toBe('#0a84ff');
    expect(iphone.dark[8]).toBe('#ff6fae');
    // #5f6b7a is not one of iOS's: lifted by the rule.
    expect(iphone.dark[16]).toBe(liftForDark('#5f6b7a'));
    expect(categoryVisual('food_beverage', 'food_beverage', { palette: 'iphone', dark: true }).colour).toBe('#ff453a');
  });

  it('lifts a dark colour toward white for a dark page, and leaves a light one', () => {
    // Nusantara's navy: lightness ≈ 0.25 → k = min(0.55, 0.30 × 1.1 + 0.1) ≈ 0.43.
    const lifted = liftForDark('#283f7a');
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(lifted.slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(0x28);
    expect(g).toBeGreaterThan(0x3f);
    expect(b).toBeGreaterThan(0x7a);
    expect(lifted).toBe('#8592b4');
    expect(liftForDark('#ff9ec8')).toBe('#ff9ec8');
    expect(categoryPalette('nusantara').dark[0]).toBe(lifted);
    expect(categoryPalette('soft').dark[2]).toBe('#ff9ec8');
  });

  it('keeps income and the fixed expenses in their own colours whatever the palette', () => {
    const look = { palette: 'nusantara' as const, dark: true };
    expect(categoryVisual('income.salary', 'income.salary', look).colour).toBe(CATEGORY_COLOURS.income);
    expect(categoryVisual(null, null, look, { id: 'side-gig', income: true }).colour).toBe(CATEGORY_COLOURS.income);
    expect(categoryVisual('expense.exchange_loss', 'expense.exchange_loss', look).colour).toBe('#475569');
    expect(categoryVisual('uncategorised', 'uncategorised', look).colour).toBe(UNKNOWN_VISUAL.colour);
  });

  it('gives a category the owner made a palette colour of its own, the same every time', () => {
    const look = { palette: 'soft' as const, dark: false };
    const once = categoryVisual(null, null, look, { id: 'pets-1' }).colour;
    expect(categoryPalette('soft').light).toContain(once);
    expect(categoryVisual(null, null, look, { id: 'pets-1' }).colour).toBe(once);
    // Nothing to go by at all: the unknown slate, as before.
    expect(categoryVisual(null, null, look).colour).toBe(UNKNOWN_VISUAL.colour);
  });
});

describe('Nusantara, blue first (owner, 28 Nov 2026, B2+)', () => {
  const nusantara = categoryPalette('nusantara');

  it('gives the built-in categories its colours in this order', () => {
    expect(nusantara.light).toEqual([
      '#283f7a', '#7fb3d5', '#1f6f8b', '#9fb0c8', '#d9a441', '#2e8b72', '#c0623b', '#6b4c8a', '#5f7a3a', '#8b3a3a', '#c9a227', '#b5838d', '#9c6b3f', '#4a5d23', '#a0522d', '#7d5a50', '#7a7a7a',
    ]);
  });

  it('no longer holds steel or slate, and every colour is its own', () => {
    expect(nusantara.light).not.toContain('#3a7ca5');
    expect(nusantara.light).not.toContain('#556b8d');
    expect(new Set(nusantara.light).size).toBe(nusantara.light.length);
  });

  it('keeps the two light blues as they are at night, and lifts the navy', () => {
    const at = (hex: string) => nusantara.dark[nusantara.light.indexOf(hex)];
    expect(at('#7fb3d5')).toBe('#7fb3d5');
    expect(at('#9fb0c8')).toBe('#9fb0c8');
    expect(at('#283f7a')).not.toBe('#283f7a');
  });
});

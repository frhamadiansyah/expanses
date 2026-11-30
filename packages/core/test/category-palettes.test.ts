import { describe, expect, it } from 'vitest';
import {
  CATEGORY_COLOURS,
  CATEGORY_PALETTES,
  categoryPalette,
  categoryVisual,
  chartRoles,
  DEFAULT_CATEGORIES,
  eventColours,
  INCOME_KEY_ORDER,
  isCategoryPaletteId,
  liftForDark,
  PALETTE_KEY_ORDER,
  paletteColourFor,
  PASSIVE_INCOME_KEY,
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

  it('gives each income category a money-in colour of the palette, and keeps the fixed expenses in their own (1b)', () => {
    const look = { palette: 'nusantara' as const, dark: true };
    const moneyIn = chartRoles(look).sources;
    expect(categoryVisual('income.salary', 'income.salary', look).colour).toBe(moneyIn[0]);
    expect(categoryVisual('income.freelance', 'income.freelance', look).colour).toBe(moneyIn[1]);
    expect(categoryVisual('income.bonus', 'income.bonus', look).colour).toBe(moneyIn[2]);
    // One the owner made: a money-in colour too, the same every time.
    const own = categoryVisual(null, null, look, { id: 'side-gig', income: true }).colour;
    expect(moneyIn).toContain(own);
    expect(categoryVisual(null, null, look, { id: 'side-gig', income: true }).colour).toBe(own);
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

describe('event colours', () => {
  const look = (palette: (typeof CATEGORY_PALETTES)[number]['id'], dark = false) => ({ palette, dark });

  it('takes the first ten colours that are not grey, reversed, less the trip and the bad colour', () => {
    expect(eventColours(look('iphone'), 8)).toEqual(['#a2845e', '#ff5fa2', '#af52de', '#5856d6', '#007aff', '#32ade6', '#34c759', '#ff9500']);
    // Soft: teal is its trip colour, so Hotel (second) takes lavender (1b).
    expect(eventColours(look('soft'), 5)).toEqual(['#c04ac0', '#b07cf0', '#c98a5a', '#94a647', '#96c8f0']);
    // Nusantara: maroon is its bad colour, so the biggest slice takes olive (2b).
    expect(eventColours(look('nusantara'), 5)).toEqual(['#5f7a3a', '#6b4c8a', '#c0623b', '#2e8b72', '#d9a441']);
  });

  it('never hands out a grey, the trip colour or the bad colour, in any palette, light or dark', () => {
    for (const palette of CATEGORY_PALETTES) {
      for (const dark of [false, true]) {
        const roles = dark ? palette.chart.dark : palette.chart.light;
        const colours = dark ? palette.dark : palette.light;
        const greys = palette.greys.map((hex) => colours[palette.light.indexOf(hex)]);
        const handed = eventColours(look(palette.id, dark), 10);
        for (const hex of handed) {
          expect(greys).not.toContain(hex);
          expect(hex).not.toBe(roles.trip);
          expect(hex).not.toBe(roles.bad);
          expect(colours).toContain(hex);
        }
      }
    }
  });

  it('marks each palette’s greys, and reverses its first ten', () => {
    expect(categoryPalette('iphone').greys).toEqual(['#8e8e93', '#5f6b7a']);
    expect(categoryPalette('balanced').greys).toEqual(['#bab0ac', '#79706e']);
    expect(categoryPalette('soft').greys).toEqual(['#9aa0a6']);
    expect(categoryPalette('nusantara').greys).toEqual(['#7a7a7a']);
    for (const palette of CATEGORY_PALETTES) {
      const firstTen = palette.light.filter((hex) => !palette.greys.includes(hex)).slice(0, 10);
      const handed = eventColours(look(palette.id), 10);
      // In the reversed order: each comes from further up the palette than the one before it.
      const places = handed.slice(0, firstTen.length - 2).map((hex) => firstTen.indexOf(hex));
      expect(places.every((at, i) => i === 0 || at < places[i - 1]!)).toBe(true);
    }
  });

  it('starts again from the first once a palette runs out, and draws the dark shade on a dark page', () => {
    const all = eventColours(look('iphone'), 8);
    expect(eventColours(look('iphone'), 10).slice(8)).toEqual(all.slice(0, 2));
    expect(eventColours(look('iphone', true), 1)).toEqual([categoryPalette('iphone').dark[9]]);
    expect(eventColours(look('iphone'), 0)).toEqual([]);
  });
});

describe('income colour order', () => {
  it('holds every built-in income category but Investment income; Profit payout and Personal sales come last, so no older one changes colour', () => {
    const income = DEFAULT_CATEGORIES.filter((category) => category.kind === 'income' && category.key !== PASSIVE_INCOME_KEY).map((category) => category.key);
    expect([...INCOME_KEY_ORDER].sort()).toEqual([...income].sort());
    expect(INCOME_KEY_ORDER.slice(-2)).toEqual(['income.profit_payout', 'income.personal_sales']);
  });
});

describe('Investment income', () => {
  it('wears the palette’s passive income colour, light and dark; no other income category looks like it', () => {
    for (const palette of CATEGORY_PALETTES) {
      expect(categoryVisual(PASSIVE_INCOME_KEY, PASSIVE_INCOME_KEY, { palette: palette.id, dark: false }).colour).toBe(palette.chart.light.income);
      expect(categoryVisual(PASSIVE_INCOME_KEY, PASSIVE_INCOME_KEY, { palette: palette.id, dark: true }).colour).toBe(palette.chart.dark.income);
      // A category of the owner's own under it is drawn in its colour too.
      expect(categoryVisual(null, PASSIVE_INCOME_KEY, { palette: palette.id, dark: false }).colour).toBe(palette.chart.light.income);
      // No other income category looks like it.
      for (const key of INCOME_KEY_ORDER) {
        for (const dark of [false, true]) {
          const look = { palette: palette.id, dark };
          expect(categoryVisual(key, key, look).colour).not.toBe(chartRoles(look).income);
          expect(chartRoles(look).sources).toContain(categoryVisual(key, key, look).colour);
        }
      }
    }
    expect(CATEGORY_COLOURS[PASSIVE_INCOME_KEY]).toBe(categoryPalette('iphone').chart.light.income);
  });
});

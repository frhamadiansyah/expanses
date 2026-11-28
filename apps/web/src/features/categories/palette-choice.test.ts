import { CATEGORY_COLOURS, categoryPalette } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { flowBarColours } from '../transactions/MoneyFlow';
import type { FlowNode } from '../transactions/money-flow';
import { categoryMark, categoryMarkColour } from './CategoryIcon';
import { CATEGORY_PALETTE_KEY, currentCategoryLook, readCategoryPalette, writeCategoryPalette } from './palette-choice';

const row = (id: string, parentId: string | null, systemKey: string | null, kind: 'expense' | 'income' = 'expense') =>
  ({ id, parentId, systemKey, icon: null, name: id, kind, subtype: 'category', archivedAt: null }) as AccountRow;

/** A storage that holds what it is given, as localStorage does. */
function memory(): Storage {
  const held = new Map<string, string>();
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
    clear: () => held.clear(),
    key: () => null,
    get length() {
      return held.size;
    },
  };
}

describe('the palette this device keeps', () => {
  it('reads iPhone colours until another is picked, and keeps the pick', () => {
    const storage = memory();
    expect(readCategoryPalette(storage)).toBe('iphone');
    writeCategoryPalette('nusantara', storage);
    expect(storage.getItem(CATEGORY_PALETTE_KEY)).toBe('nusantara');
    expect(readCategoryPalette(storage)).toBe('nusantara');
    writeCategoryPalette('iphone', storage);
    expect(storage.getItem(CATEGORY_PALETTE_KEY)).toBeNull();
  });

  it('reads anything it does not know as iPhone colours', () => {
    const storage = memory();
    storage.setItem(CATEGORY_PALETTE_KEY, 'nordic');
    expect(readCategoryPalette(storage)).toBe('iphone');
    expect(readCategoryPalette({ getItem: () => { throw new Error('blocked'); } })).toBe('iphone');
  });

  it('draws in iPhone colours on a light page with nothing chosen', () => {
    expect(currentCategoryLook()).toEqual({ palette: 'iphone', dark: false });
  });
});

describe('a category mark in the chosen palette', () => {
  const accounts = [
    row('food', null, 'food_beverage'),
    row('resto', 'food', 'food_beverage.restaurants'),
    row('school', null, 'education'),
    row('pets', null, null),
    row('vet', 'pets', null),
    row('pay', null, 'income.salary', 'income'),
    row('side', null, null, 'income'),
  ];
  const nusantara = { palette: 'nusantara' as const, dark: false };

  it('takes its top-level category’s colour from the palette, in the fixed order', () => {
    expect(categoryMark('resto', accounts, undefined, nusantara).colour).toBe('#283f7a');
    expect(categoryMark('school', accounts, undefined, nusantara).colour).toBe('#2e8b72');
    expect(categoryMarkColour('food', accounts, undefined, { palette: 'balanced', dark: false })).toBe('#4e79a7');
  });

  it('takes the dark set on a dark page', () => {
    expect(categoryMark('resto', accounts, undefined, { palette: 'iphone', dark: true }).colour).toBe('#ff453a');
    expect(categoryMark('resto', accounts, undefined, { palette: 'nusantara', dark: true }).colour).toBe(categoryPalette('nusantara').dark[0]);
  });

  it('keeps a colour picked by hand whatever the palette', () => {
    for (const look of [nusantara, { palette: 'soft' as const, dark: true }]) {
      expect(categoryMark('resto', accounts, { food: '#7c3aed' }, look).colour).toBe('#7c3aed');
    }
  });

  it('gives a category of the owner’s own a palette colour by its id, its children the same', () => {
    const colour = categoryMark('pets', accounts, undefined, nusantara).colour;
    expect(categoryPalette('nusantara').light).toContain(colour);
    expect(categoryMark('vet', accounts, undefined, nusantara).colour).toBe(colour);
  });

  it('keeps income in the income colour, the owner’s own income categories too', () => {
    expect(categoryMark('pay', accounts, undefined, nusantara).colour).toBe(CATEGORY_COLOURS.income);
    expect(categoryMark('side', accounts, undefined, nusantara).colour).toBe(CATEGORY_COLOURS.income);
  });
});

describe('the money flow’s bars', () => {
  const node = (key: string, kind: FlowNode['kind'], extra: Partial<FlowNode> = {}): FlowNode => ({ key, name: key, amountMinor: 1, kind, ...extra });

  it('draws a category in its own colour, and keeps the tokens for everything that is not a category', () => {
    const colours = flowBarColours(
      [
        node('src:pay', 'source', { categoryId: 'pay' }),
        node('src:side', 'source', { categoryId: 'side' }),
        node('part:essential', 'part', { part: 'essential' }),
        node('cat:food', 'category', { categoryId: 'food' }),
        node('cat:school', 'category', { categoryId: 'school' }),
        node('cat:set', 'category', { categoryId: null }),
        node('others', 'others'),
        node('savings', 'savings'),
        node('not-spent', 'notSpent'),
      ],
      (id) => `colour-of-${id}`,
    );
    expect(colours.get('cat:food')).toBe('colour-of-food');
    expect(colours.get('cat:school')).toBe('colour-of-school');
    expect(colours.get('cat:set')).toBe('var(--flow-others)');
    expect(colours.get('others')).toBe('var(--flow-others)');
    expect(colours.get('src:pay')).toBe('var(--flow-src-1)');
    expect(colours.get('src:side')).toBe('var(--flow-src-2)');
    expect(colours.get('part:essential')).toBe('var(--flow-essential)');
    expect(colours.get('savings')).toBe('var(--flow-savings)');
    expect(colours.get('not-spent')).toBe('var(--flow-not-spent)');
  });

  it('matches the category’s mark, so the bar and the icon agree', () => {
    const accounts = [row('food', null, 'food_beverage')];
    const look = { palette: 'soft' as const, dark: false };
    const colours = flowBarColours([node('cat:food', 'category', { categoryId: 'food' })], (id) => categoryMarkColour(id, accounts, undefined, look));
    expect(colours.get('cat:food')).toBe(categoryMark('food', accounts, undefined, look).colour);
    expect(colours.get('cat:food')).toBe('#ff8a1a');
  });
});

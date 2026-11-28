import { categoryPalette } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { OTHER_COLOUR } from '../transactions/category-colours';
import { eventColourOf } from './event-colours';

describe('a shared event’s category colours', () => {
  const categories = [{ categoryId: 'flights' }, { categoryId: 'hotel' }, { categoryId: 'food' }];

  it('hands out the events rule by list order, grey for none', () => {
    const soft = eventColourOf(categories, { palette: 'soft', dark: false });
    expect([soft('flights'), soft('hotel'), soft('food')]).toEqual(['#c04ac0', '#b07cf0', '#c98a5a']);
    expect(soft(null)).toBe(OTHER_COLOUR);
    expect(soft('elsewhere')).toBe(OTHER_COLOUR);
  });

  it('never draws one in the trip colour or the bad colour', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ categoryId: `c${i}` }));
    for (const palette of ['iphone', 'balanced', 'soft', 'nusantara'] as const) {
      const colourOf = eventColourOf(many, { palette, dark: false });
      const { trip, bad } = categoryPalette(palette).chart.light;
      for (const c of many) expect([trip, bad]).not.toContain(colourOf(c.categoryId));
    }
  });
});

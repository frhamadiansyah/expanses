import { BUSINESS_GROUPS, CATEGORY_ICONS, TRANSFER_VISUAL, UNKNOWN_VISUAL, WORK_GROUPS } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { ICONS } from './CategoryIcon';

describe('category icons', () => {
  it('draws every icon the category data names', () => {
    const names = new Set([...Object.values(CATEGORY_ICONS), TRANSFER_VISUAL.icon, UNKNOWN_VISUAL.icon]);
    expect([...names].filter((name) => !ICONS[name])).toEqual([]);
  });

  it('draws every icon the business list names', () => {
    expect([...BUSINESS_GROUPS, ...WORK_GROUPS].filter((c) => !ICONS[c.icon]).map((c) => c.icon)).toEqual([]);
  });
});

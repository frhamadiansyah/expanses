import { describe, expect, it } from 'vitest';
import { BUSINESS_CATEGORIES, BUSINESS_GROUPS, businessGroupsFor, DEFAULT_CATEGORY_KEYS, defaultCountsAs } from '../src/index';

const NAME_RULE = /^\S+( & \S+)?( \S+)?$/;

describe('BUSINESS_GROUPS', () => {
  const all = BUSINESS_GROUPS.flatMap((g) => [g, ...g.children]);

  it('has unique keys, none clashing with a default key', () => {
    const keys = all.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((key) => DEFAULT_CATEGORY_KEYS.has(key))).toEqual([]);
  });

  it('keeps names short and keys under biz. / income.', () => {
    for (const c of all) expect(c.name, c.name).toMatch(NAME_RULE);
    for (const g of BUSINESS_GROUPS) expect(g.key.startsWith(g.kind === 'income' ? 'income.biz_' : 'biz.')).toBe(true);
  });

  it('offers the right groups per kind', () => {
    const keys = (kind: 'products' | 'services' | 'both') => businessGroupsFor(kind).map((g) => g.key);
    for (const k of ['biz.product_cost', 'biz.selling_delivery', 'biz.client_purchases']) {
      expect(keys('services')).not.toContain(k);
      expect(keys('products')).toContain(k);
    }
    expect(keys('products')).not.toContain('biz.service_cost');
    expect(keys('services')).toContain('biz.service_cost');
    expect(keys('both')).toHaveLength(BUSINESS_GROUPS.length);
  });

  it('knows each category\'s default Counts as', () => {
    expect(defaultCountsAs('biz.client_purchases.cancelled_orders')).toBe('opex');
    expect(defaultCountsAs('biz.client_purchases.client_items')).toBe('pass_through');
    expect(defaultCountsAs('biz.taxes.income_tax')).toBe('tax');
    expect(defaultCountsAs('biz.product_cost')).toBe('cogs');
    expect(defaultCountsAs('income.biz_client_payments')).toBe('pass_through');
    expect(defaultCountsAs('income.biz_sales')).toBeNull();
    expect(defaultCountsAs('nope')).toBeNull();
    expect(defaultCountsAs(null)).toBeNull();
  });

  it('keeps a flat top-level view', () => {
    expect(BUSINESS_CATEGORIES).toHaveLength(BUSINESS_GROUPS.length);
  });
});

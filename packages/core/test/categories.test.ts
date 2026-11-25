import { describe, expect, it } from 'vitest';
import { CATEGORY_ICONS, currencyInfo, DEFAULT_CATEGORIES, DEFAULT_CATEGORY_KEYS, DEFAULT_CATEGORY_MCCS, FORMER_DEFAULT_NAMES, ON_DEMAND_CATEGORY_KEYS } from '../src/index';

describe('default categories', () => {
  const allKeys = DEFAULT_CATEGORIES.flatMap((c) => [c.key, ...(c.children ?? []).map((child) => child.key)]);

  it('gives every default category and child a unique key', () => {
    expect(new Set(allKeys).size).toBe(allKeys.length);
    expect(DEFAULT_CATEGORY_KEYS.size).toBe(allKeys.length);
  });

  it('includes the keys catalogue exclusions need', () => {
    for (const key of [
      'utilities.electricity',
      'utilities.water_sanitation',
      'utilities.gas_energy',
      'government_taxes',
      'gift_giving',
      'donation.charity',
      'donation.obligation',
      'miscellaneous.fees_charges',
      'protection.health_insurance',
      'property.real_estate',
      'transportation',
      'travel',
      'business',
    ]) {
      expect(DEFAULT_CATEGORY_KEYS.has(key), key).toBe(true);
    }
  });

  it('prefixes child keys with their parent key', () => {
    for (const category of DEFAULT_CATEGORIES) {
      for (const child of category.children ?? []) expect(child.key.startsWith(`${category.key}.`), child.key).toBe(true);
    }
  });

  it('names every default, so a workspace can be matched by name where it has no key', () => {
    const names = DEFAULT_CATEGORIES.flatMap((c) => [c.name, ...(c.children ?? []).map((child) => child.name)]);
    for (const name of ['Household', 'Groceries', 'Food and beverage', 'Restaurants', 'Utilities', 'Electricity', 'Water & sanitation', 'Donation', 'Charity', 'Miscellaneous', 'Membership fee', 'Salary, wage, or pay', 'Freelance & consulting', 'Affiliate commission', 'Side business and selling', 'Other Income']) {
      expect(names, name).toContain(name);
    }
    expect(new Set(names).size, 'names are unique, so a match is never ambiguous').toBe(names.length);
  });

  it('keeps the names renamed defaults had, for defaults only and never one a default carries now', () => {
    const names = new Set(DEFAULT_CATEGORIES.flatMap((c) => [c.name, ...(c.children ?? []).map((child) => child.name)]));
    expect(FORMER_DEFAULT_NAMES).toEqual({ 'income.salary': ['Salary'], 'income.bonus': ['Bonus'], 'income.gifts': ['Gifts Received'] });
    for (const [key, former] of Object.entries(FORMER_DEFAULT_NAMES)) {
      expect(DEFAULT_CATEGORY_KEYS.has(key), key).toBe(true);
      for (const name of former) expect(names.has(name), name).toBe(false);
    }
  });

  it('offers Top-ups under Miscellaneous like any other child, with its MCC and an icon of its own', () => {
    const miscellaneous = DEFAULT_CATEGORIES.find((category) => category.key === 'miscellaneous')!;
    expect(miscellaneous.kind).toBe('expense');
    expect(miscellaneous.children!.filter((child) => child.key === 'miscellaneous.top_ups')).toEqual([{ key: 'miscellaneous.top_ups', name: 'Top-ups' }]);
    expect(DEFAULT_CATEGORY_KEYS.has('miscellaneous.top_ups')).toBe(true);
    expect(DEFAULT_CATEGORY_MCCS['miscellaneous.top_ups']).toBe('5999');
    expect(CATEGORY_ICONS['miscellaneous.top_ups']).toBe('wallet-cards');
  });

  it('offers Early childhood then Development fees as the last children of Education, each with its MCC and icon', () => {
    const education = DEFAULT_CATEGORIES.find((category) => category.key === 'education')!;
    expect(education.children!.slice(-2)).toEqual([
      { key: 'education.early_childhood', name: 'Early childhood' },
      { key: 'education.development_fees', name: 'Development fees' },
    ]);
    expect(DEFAULT_CATEGORY_KEYS.has('education.development_fees')).toBe(true);
    expect(DEFAULT_CATEGORY_MCCS['education.development_fees']).toBe('8299');
    expect(CATEGORY_ICONS['education.development_fees']).toBe('building');
    expect(DEFAULT_CATEGORY_KEYS.has('education.early_childhood')).toBe(true);
    expect(DEFAULT_CATEGORY_MCCS['education.early_childhood']).toBe('8351');
    expect(CATEGORY_ICONS['education.early_childhood']).toBe('baby');
  });

  it('offers Platform fee under Miscellaneous, with an icon and no MCC, and every default key unique with a parent that exists', () => {
    const miscellaneous = DEFAULT_CATEGORIES.find((category) => category.key === 'miscellaneous')!;
    expect(miscellaneous.children!.filter((child) => child.key === 'miscellaneous.platform_fee')).toEqual([{ key: 'miscellaneous.platform_fee', name: 'Platform fee' }]);
    expect(DEFAULT_CATEGORY_MCCS['miscellaneous.platform_fee']).toBeUndefined();
    expect(CATEGORY_ICONS['miscellaneous.platform_fee']).toBe('receipt-text');
    const keys = DEFAULT_CATEGORIES.flatMap((category) => [category.key, ...(category.children ?? []).map((child) => child.key)]);
    expect(new Set(keys).size).toBe(keys.length);
    for (const category of DEFAULT_CATEGORIES) for (const child of category.children ?? []) expect(child.key.startsWith(`${category.key}.`), child.key).toBe(true);
  });

  it('keeps only Refunds made on first need, and never a key that is also a default', () => {
    expect([...ON_DEMAND_CATEGORY_KEYS]).toEqual(['miscellaneous.refunds']);
    for (const key of ON_DEMAND_CATEGORY_KEYS) expect(DEFAULT_CATEGORY_KEYS.has(key), key).toBe(false);
  });
});

describe('currencies', () => {
  it('supports TWD with exponent 2', () => {
    expect(currencyInfo('TWD').exponent).toBe(2);
  });
});

describe('addendum categories', () => {
  it('keeps real estate and business, which card rules name', () => {
    expect(DEFAULT_CATEGORY_KEYS.has('property.real_estate')).toBe(true);
    expect(DEFAULT_CATEGORY_KEYS.has('business')).toBe(true);
    const property = DEFAULT_CATEGORIES.find((c) => c.key === 'property');
    expect(property?.children?.find((c) => c.key === 'property.real_estate')?.name).toBe('Real estate');
    expect(DEFAULT_CATEGORIES.find((c) => c.key === 'business')?.name).toBe('Business & Invoices');
  });
});

describe('MCC addendum categories', () => {
  it('files sports and fitness under personal care, where it now belongs', () => {
    const personal = DEFAULT_CATEGORIES.find((c) => c.key === 'personal_care');
    expect(personal?.children?.find((c) => c.key === 'personal_care.sports_fitness')?.name).toBe('Sports & fitness');
  });
});

import { describe, expect, it } from 'vitest';
import { CARD_CASHBACK, CATEGORY_ICONS, currencyInfo, DEFAULT_CATEGORIES, DEFAULT_CATEGORY_KEYS, DEFAULT_CATEGORY_MCCS, FORMER_DEFAULT_NAMES, ON_DEMAND_CATEGORY_KEYS, RETIRED_DEFAULT_CATEGORIES } from '../src/index';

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
    for (const name of ['Household', 'Groceries', 'Food & beverage', 'Restaurants', 'Utilities', 'Electricity', 'Water & sanitation', 'Donation', 'Charity', 'Miscellaneous', 'Membership fee', 'Salary & wages', 'Gifts & grants', 'Freelance & consulting', 'Affiliate commission', 'Business earnings', 'Profit payout', 'Personal sales', 'Other income']) {
      expect(names, name).toContain(name);
    }
    expect(new Set(names).size, 'names are unique, so a match is never ambiguous').toBe(names.length);
  });

  it('keeps the names renamed defaults had, for defaults only and never one a default carries now', () => {
    const names = new Set(DEFAULT_CATEGORIES.flatMap((c) => [c.name, ...(c.children ?? []).map((child) => child.name)]));
    expect(FORMER_DEFAULT_NAMES).toEqual({
      'income.salary': ['Salary', 'Salary, wage, or pay'],
      'income.bonus': ['Bonus', 'Bonus and benefits'],
      'income.gifts': ['Gifts Received', 'Gifts, awards, and grants', 'Gifts, awards, or grants'],
      'transportation.vehicle_maintenance': ['Vehicle maintenance'],
      business: ['Business & Invoices'],
      'income.investment': ['Investment Income'],
      'income.realized_gains': ['Realized Gains'],
      'income.cashback': ['Cashback & Rewards'],
      'income.other': ['Other Income'],
      'income.side_business': ['Side business and selling', 'Side business & selling'],
      food_beverage: ['Food and beverage'],
      'education.courses_lessons': ['Courses/lessons'],
    });
    for (const [key, former] of Object.entries(FORMER_DEFAULT_NAMES)) {
      expect(DEFAULT_CATEGORY_KEYS.has(key), key).toBe(true);
      for (const name of former) expect(names.has(name), name).toBe(false);
    }
  });

  it('lists Transportation as Maintenance & repair, Auto care, then the rest, with Auto repair retired into the first', () => {
    const transportation = DEFAULT_CATEGORIES.find((category) => category.key === 'transportation')!;
    expect(transportation.children!.map((child) => child.name)).toEqual(['Maintenance & repair', 'Auto care', 'Fuel cost', 'Parking & tolls', 'Ride hailing', 'Public transport']);
    expect(transportation.children![0]!.key).toBe('transportation.vehicle_maintenance');
    expect(DEFAULT_CATEGORY_KEYS.has('transportation.auto_repair')).toBe(false);
    expect(RETIRED_DEFAULT_CATEGORIES).toEqual({ 'transportation.auto_repair': { name: 'Auto repair', mergedInto: 'transportation.vehicle_maintenance' } });
    expect(DEFAULT_CATEGORY_MCCS['transportation.auto_care']).toBe('7542');
    expect(CATEGORY_ICONS['transportation.auto_care']).toBe('car-front');
    // A book that still holds Auto repair keeps its look.
    expect(CATEGORY_ICONS['transportation.auto_repair']).toBe('hammer');
  });

  it('lists the Personal income defaults in the owner’s order (30 Nov 2026), keys unchanged, each at most two words', () => {
    const income = DEFAULT_CATEGORIES.filter((category) => category.kind === 'income');
    expect(income.map((category) => [category.key, category.name])).toEqual([
      ['income.salary', 'Salary & wages'],
      ['income.bonus', 'Bonus & benefits'],
      ['income.investment', 'Investment income'],
      ['income.realized_gains', 'Realized gains'],
      ['income.cashback', 'Cashback & rewards'],
      ['income.gifts', 'Gifts & grants'],
      ['income.freelance', 'Freelance & consulting'],
      ['income.affiliate', 'Affiliate commission'],
      ['income.side_business', 'Business earnings'],
      ['income.profit_payout', 'Profit payout'],
      ['income.personal_sales', 'Personal sales'],
      ['income.other', 'Other income'],
    ]);
    // "&" joins two words; it is not a third.
    for (const { name } of income) expect(name.split(' ').filter((word) => word !== '&').length, name).toBeLessThanOrEqual(2);
    expect(CATEGORY_ICONS['income.profit_payout']).toBe('shopping-bag');
    expect(CATEGORY_ICONS['income.personal_sales']).toBe('tag');
  });

  it('names every built-in category in sentence case: only the first word starts with a capital', () => {
    const names = [...DEFAULT_CATEGORIES.flatMap((c) => [c.name, ...(c.children ?? []).map((child) => child.name)]), CARD_CASHBACK.name];
    expect(names.filter((name) => name.split(/[\s/]+/).slice(1).some((word) => /^[A-Z]/.test(word)))).toEqual([]);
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
    expect(DEFAULT_CATEGORIES.find((c) => c.key === 'business')?.name).toBe('Business & invoices');
  });
});

describe('MCC addendum categories', () => {
  it('files sports and fitness under personal care, where it now belongs', () => {
    const personal = DEFAULT_CATEGORIES.find((c) => c.key === 'personal_care');
    expect(personal?.children?.find((c) => c.key === 'personal_care.sports_fitness')?.name).toBe('Sports & fitness');
  });
});

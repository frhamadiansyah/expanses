/** How a business expense is counted in profit reports. Income "Client payments" is the only pass-through income. */
export type CountsAs = 'cogs' | 'opex' | 'tax' | 'pass_through';
/** What a Business workspace sells, which decides which starter groups it is offered. */
export type BusinessKind = 'products' | 'services' | 'both';

export interface StarterGroup {
  /** Stable identifier, never shown. Income keys sit under `income.` so they take the income colour. */
  key: string;
  name: string;
  /** A name in the bundled icon set (`ICONS` in the web app's CategoryIcon). */
  icon: string;
  kind: 'expense' | 'income';
  countsAs: CountsAs | null;
  for: 'products' | 'services' | 'all';
  children: { key: string; name: string; countsAs?: CountsAs }[];
}

/** Lower-case snake form of a name: "Parts & materials" becomes "parts_materials". */
export function snakeKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

type ChildSpec = string | [name: string, countsAs: CountsAs];

function expenseGroup(
  name: string,
  icon: string,
  countsAs: CountsAs,
  forKind: StarterGroup['for'],
  children: ChildSpec[],
): StarterGroup {
  const key = `biz.${snakeKey(name)}`;
  return {
    key,
    name,
    icon,
    kind: 'expense',
    countsAs,
    for: forKind,
    children: children.map((child) => {
      const [childName, own] = typeof child === 'string' ? [child, undefined] : child;
      return own ? { key: `${key}.${snakeKey(childName)}`, name: childName, countsAs: own } : { key: `${key}.${snakeKey(childName)}`, name: childName };
    }),
  };
}

function incomeGroup(name: string, icon: string, forKind: StarterGroup['for'], countsAs: CountsAs | null = null, snake = snakeKey(name)): StarterGroup {
  return { key: `income.biz_${snake}`, name, icon, kind: 'income', countsAs, for: forKind, children: [] };
}

/**
 * The starter list offered once to a Business workspace: country-neutral groups a small business files its money
 * under, each with a default Counts as. Added to a workspace's book by `applyCategoryStart`; the owner renames, moves
 * and archives them like any other category.
 */
export const BUSINESS_GROUPS: readonly StarterGroup[] = [
  expenseGroup('Product cost', 'package', 'cogs', 'products', [
    'Goods bought',
    'Raw materials',
    'Inbound shipping',
    'Import duties',
    'Outsourced production',
    'Stock write-offs',
  ]),
  expenseGroup('Client purchases', 'shopping-bag', 'pass_through', 'products', [
    'Client items',
    'Client duties',
    'Client alterations',
    ['Cancelled orders', 'opex'],
  ]),
  expenseGroup('Service cost', 'wrench', 'cogs', 'services', [
    'Parts & materials',
    'Helpers & subcontractors',
    'Client travel',
    'Delivery & pickup',
    'Rental upkeep',
    'Venue hire',
    'Equipment hire',
  ]),
  expenseGroup('Selling & delivery', 'truck', 'opex', 'products', [
    'Packaging',
    'Customer shipping',
    'Marketplace fees',
    'Vouchers & discounts',
    'Returns & damages',
  ]),
  expenseGroup('Marketing', 'presentation', 'opex', 'all', [
    'Online ads',
    'Influencers & affiliates',
    'Photos & content',
    'Promotions & samples',
    'Client hospitality',
    'Printing',
  ]),
  expenseGroup('Place & running', 'building-2', 'opex', 'all', [
    'Rent',
    'Storage space',
    'Utilities',
    'Internet & phone',
    'Software & subscriptions',
    'Tools & equipment',
    'Office supplies',
    'Repairs & maintenance',
  ]),
  expenseGroup('People', 'users', 'opex', 'all', [
    'Salaries',
    'Freelancers',
    'Bonuses & allowances',
    'Staff insurance',
    'Training & courses',
  ]),
  expenseGroup('Fees & admin', 'file-text', 'opex', 'all', [
    'Payment fees',
    'Bank charges',
    'Currency fees',
    'Professional fees',
    'Licences & permits',
    'Business insurance',
  ]),
  expenseGroup('Business travel', 'plane', 'opex', 'all', [
    'Local transport',
    'Fuel & parking',
    'Flights & trains',
    'Lodging',
    'Meals',
    'Extra baggage',
  ]),
  expenseGroup('Taxes', 'landmark', 'tax', 'all', ['Income tax', 'Other taxes']),
  expenseGroup('Other', 'circle-ellipsis', 'opex', 'all', []),
  incomeGroup('Sales', 'store', 'products'),
  incomeGroup('Service fees', 'hand-coins', 'services'),
  incomeGroup('Rental income', 'key-round', 'services'),
  incomeGroup('Client payments', 'banknote', 'products', 'pass_through'),
  incomeGroup('Commissions & affiliate', 'heart-handshake', 'all', null, 'commissions_affiliate'),
  incomeGroup('Shipping charges', 'truck', 'products'),
  incomeGroup('Interest', 'percent', 'all'),
  incomeGroup('Other income', 'circle-plus', 'all', null, 'other'),
];

function workGroup(name: string, icon: string, children: string[]): StarterGroup {
  const key = `work.${snakeKey(name)}`;
  return {
    key,
    name,
    icon,
    kind: 'expense',
    countsAs: null,
    for: 'all',
    children: children.map((child) => ({ key: `${key}.${snakeKey(child)}`, name: child })),
  };
}

/** The starter list for a Work workspace (expenses claimed back from an employer). No income, no Counts as. */
export const WORK_GROUPS: readonly StarterGroup[] = [
  workGroup('Transport', 'plane', ['Flights', 'Train & bus', 'Taxi & ride-hailing', 'Fuel & tolls']),
  workGroup('Stay & meals', 'bed', ['Lodging', 'Meals', 'Laundry']),
  workGroup('Work tools', 'laptop', ['Phone & internet', 'Office supplies', 'Printing']),
  workGroup('Client costs', 'gift', ['Client entertainment', 'Client gifts']),
  workGroup('Fees & other', 'circle-ellipsis', ['Visa & permits', 'Extra baggage', 'Other']),
];

/** The groups a Business of this kind is offered: products and services each add their own to the shared ones. */
export function businessGroupsFor(kind: BusinessKind): StarterGroup[] {
  if (kind === 'both') return [...BUSINESS_GROUPS];
  return BUSINESS_GROUPS.filter((group) => group.for === 'all' || group.for === kind);
}

const COUNTS_AS_BY_KEY: ReadonlyMap<string, CountsAs | null> = (() => {
  const map = new Map<string, CountsAs | null>();
  for (const group of BUSINESS_GROUPS) {
    map.set(group.key, group.countsAs);
    for (const child of group.children) map.set(child.key, child.countsAs ?? group.countsAs);
  }
  return map;
})();

/** The Counts as a category starts with, from its system key; null for income (bar Client payments), Work and unknown keys. */
export function defaultCountsAs(systemKey: string | null): CountsAs | null {
  return (systemKey && COUNTS_AS_BY_KEY.get(systemKey)) || null;
}

export interface BusinessCategory {
  key: string;
  name: string;
  kind: 'expense' | 'income';
  icon: string;
}

/** Flat top-level view of the starter groups (groups and income), until the category start learns the tree. */
export const BUSINESS_CATEGORIES: readonly BusinessCategory[] = BUSINESS_GROUPS.map(({ key, name, kind, icon }) => ({ key, name, kind, icon }));

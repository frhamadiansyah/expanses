import { formatMinor, parseLooseAmount } from '@expanses/core';
import { COLUMN_KIND, COLUMN_TITLE, type ColumnKind, type DeskColumn } from './desk-columns';

/*
 * The Mac Cashflow table's filters (A4, owner 2026-12-02): one per column, opened from the three-line icon on its
 * title and shaped by the kind of data it holds, Notion's way — Note's text, Amount's and Balance's numbers, Date's
 * days, and the lists of Category, Payment method, Workspace, Event and Goal. Every filter on narrows the rows (AND);
 * each one on is a pill on the Transactions line (A4b).
 */

export type TextOp = 'contains' | 'ncontains' | 'is' | 'isnot' | 'starts' | 'empty' | 'nempty';
export type NumberOp = 'eq' | 'ne' | 'gt' | 'lt' | 'ge' | 'le' | 'between' | 'empty';
export type DateOp = 'is' | 'before' | 'after' | 'onbefore' | 'onafter' | 'between' | 'relative';
export type ListOp = 'anyof' | 'noneof' | 'empty';
export type FilterOp = TextOp | NumberOp | DateOp | ListOp;
export type Relative = 'today' | 'yesterday' | 'past7' | 'thismonth' | 'lastmonth';

/** One column's filter: its condition and what it is compared with. Dates are YYYY-MM-DD; numbers are typed text. */
export interface ColumnFilter {
  op: FilterOp;
  v1: string;
  v2: string;
  /** A list's picks: category ids, `acct:`/`card:` keys, a workspace's, event's or goal's id. */
  vals: string[];
  rel: Relative | '';
}

export type ColumnFilters = Partial<Record<DeskColumn, ColumnFilter>>;

export const OPS: Record<ColumnKind, readonly FilterOp[]> = {
  text: ['contains', 'ncontains', 'is', 'isnot', 'starts', 'empty', 'nempty'],
  number: ['eq', 'ne', 'gt', 'lt', 'ge', 'le', 'between', 'empty'],
  date: ['is', 'before', 'after', 'onbefore', 'onafter', 'between', 'relative'],
  list: ['anyof', 'noneof', 'empty'],
};

/** The condition as a word, lower case as Notion writes it. */
export const OP_WORD: Record<FilterOp, string> = {
  contains: 'contains',
  ncontains: 'does not contain',
  is: 'is',
  isnot: 'is not',
  starts: 'starts with',
  empty: 'is empty',
  nempty: 'is not empty',
  eq: '=',
  ne: '≠',
  gt: '>',
  lt: '<',
  ge: '≥',
  le: '≤',
  between: 'between',
  before: 'before',
  after: 'after',
  onbefore: 'on or before',
  onafter: 'on or after',
  relative: 'is relative',
  anyof: 'is any of',
  noneof: 'is none of',
};

export const RELATIVES: readonly { value: Relative; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'past7', label: 'Past 7 days' },
  { value: 'thismonth', label: 'This month' },
  { value: 'lastmonth', label: 'Last month' },
];

/** A column's filter as it opens: its first condition, nothing typed or picked (and no day: a date has no default). */
export function blankFilter(column: DeskColumn): ColumnFilter {
  return { op: OPS[COLUMN_KIND[column]][0]!, v1: '', v2: '', vals: [], rel: '' };
}

/** What a row holds in each column, read the way its cell shows it. */
export interface FilterRow {
  date: string;
  description: string;
  /** The Amount cell's figure, without its sign, and its currency. */
  amount: { minor: number; currency: string } | null;
  balance: { minor: number; currency: string } | null;
  /** The values a list column's filter can name the row by: a category with every category above it, say. */
  lists: Partial<Record<DeskColumn, readonly string[]>>;
}

const isoAdd = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const monthEnd = (ym: string) => {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** The first and last day a relative date covers, counted from `today`. Months are calendar months. */
export function relativeRange(rel: Relative, today: string): [string, string] {
  switch (rel) {
    case 'today':
      return [today, today];
    case 'yesterday': {
      const day = isoAdd(today, -1);
      return [day, day];
    }
    case 'past7':
      return [isoAdd(today, -6), today];
    case 'thismonth':
      return [`${today.slice(0, 7)}-01`, monthEnd(today.slice(0, 7))];
    case 'lastmonth': {
      const last = isoAdd(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
      return [`${last}-01`, monthEnd(last)];
    }
  }
}

const readNumber = (text: string, currency: string) => (text.trim() ? parseLooseAmount(text, currency) : null);

/** Whether the filter narrows anything yet: a condition that needs a value says nothing until it has one. */
export function filterOn(column: DeskColumn, filter: ColumnFilter | undefined): boolean {
  if (!filter) return false;
  const kind = COLUMN_KIND[column];
  if (filter.op === 'empty' || filter.op === 'nempty') return true;
  if (kind === 'text') return filter.v1.trim() !== '';
  if (kind === 'number') return filter.op === 'between' ? filter.v1.trim() !== '' || filter.v2.trim() !== '' : filter.v1.trim() !== '';
  if (kind === 'date') return filter.op === 'relative' ? filter.rel !== '' : filter.op === 'between' ? !!(filter.v1 || filter.v2) : !!filter.v1;
  return filter.vals.length > 0;
}

/** The columns whose filter is on, in the table's order of the columns. */
export function filtersOn(filters: ColumnFilters, order: readonly DeskColumn[]): DeskColumn[] {
  return order.filter((column) => filterOn(column, filters[column]));
}

/** Whether one row passes one column's filter (a filter not on passes every row). */
export function passesFilter(column: DeskColumn, filter: ColumnFilter | undefined, row: FilterRow, today: string): boolean {
  if (!filter || !filterOn(column, filter)) return true;
  const kind = COLUMN_KIND[column];
  if (kind === 'text') {
    const s = row.description.trim().toLowerCase();
    const q = filter.v1.trim().toLowerCase();
    switch (filter.op) {
      case 'contains':
        return s.includes(q);
      case 'ncontains':
        return !s.includes(q);
      case 'is':
        return s === q;
      case 'isnot':
        return s !== q;
      case 'starts':
        return s.startsWith(q);
      case 'empty':
        return s === '';
      case 'nempty':
        return s !== '';
      default:
        return true;
    }
  }
  if (kind === 'number') {
    const cell = column === 'balance' ? row.balance : row.amount;
    if (filter.op === 'empty') return cell === null;
    if (cell === null) return false;
    const x = cell.minor;
    const a = readNumber(filter.v1, cell.currency);
    const b = readNumber(filter.v2, cell.currency);
    if (filter.op === 'between') return (a === null || x >= a) && (b === null || x <= b);
    if (a === null) return true;
    switch (filter.op) {
      case 'eq':
        return x === a;
      case 'ne':
        return x !== a;
      case 'gt':
        return x > a;
      case 'lt':
        return x < a;
      case 'ge':
        return x >= a;
      case 'le':
        return x <= a;
      default:
        return true;
    }
  }
  if (kind === 'date') {
    const d = row.date;
    // A row with no date yet (a draft not read) matches no date asked for.
    if (!d) return false;
    if (filter.op === 'relative') {
      const [from, to] = relativeRange(filter.rel as Relative, today);
      return d >= from && d <= to;
    }
    if (filter.op === 'between') return (!filter.v1 || d >= filter.v1) && (!filter.v2 || d <= filter.v2);
    switch (filter.op) {
      case 'is':
        return d === filter.v1;
      case 'before':
        return d < filter.v1;
      case 'after':
        return d > filter.v1;
      case 'onbefore':
        return d <= filter.v1;
      case 'onafter':
        return d >= filter.v1;
      default:
        return true;
    }
  }
  const values = row.lists[column] ?? [];
  if (filter.op === 'empty') return values.length === 0;
  const hit = values.some((value) => filter.vals.includes(value));
  return filter.op === 'noneof' ? !hit : hit;
}

/** Every filter on, together (AND). */
export function passesFilters(filters: ColumnFilters, row: FilterRow, today: string): boolean {
  return (Object.keys(filters) as DeskColumn[]).every((column) => passesFilter(column, filters[column], row, today));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "9 Dec 2026": the app's date field's way of saying a day. */
export const dayLong = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** How a filter is said: the figures in a column's currency, a list's picks by their names. */
export interface FilterWords {
  currency: string;
  nameOf: (column: DeskColumn, value: string) => string;
}

function money(text: string, currency: string): string {
  const minor = readNumber(text, currency);
  return minor === null ? text.trim() : formatMinor(minor, currency);
}

/**
 * The pill on the Transactions line (A4b): the column's name and its filter, whole — "Category: Groceries, Travel",
 * "Amount: ≥ Rp 100.000", "Date: Past 7 days", "Note: contains “coffee”".
 */
export function pillText(column: DeskColumn, filter: ColumnFilter, words: FilterWords): string {
  const kind = COLUMN_KIND[column];
  const title = COLUMN_TITLE[column];
  if (filter.op === 'empty') return `${title}: is empty`;
  if (filter.op === 'nempty') return `${title}: is not empty`;
  if (kind === 'text') return `${title}: ${OP_WORD[filter.op]} “${filter.v1.trim()}”`;
  if (kind === 'number') {
    if (filter.op === 'between') {
      const a = filter.v1.trim();
      const b = filter.v2.trim();
      return `${title}: ${a && b ? `${money(a, words.currency)} – ${money(b, words.currency)}` : a ? `≥ ${money(a, words.currency)}` : `≤ ${money(b, words.currency)}`}`;
    }
    return `${title}: ${OP_WORD[filter.op]} ${money(filter.v1, words.currency)}`;
  }
  if (kind === 'date') {
    if (filter.op === 'relative') return `${title}: ${RELATIVES.find((one) => one.value === filter.rel)?.label ?? ''}`;
    if (filter.op === 'between') return `${title}: ${filter.v1 && filter.v2 ? `${dayLong(filter.v1)} – ${dayLong(filter.v2)}` : filter.v1 ? `from ${dayLong(filter.v1)}` : `until ${dayLong(filter.v2)}`}`;
    return `${title}: ${OP_WORD[filter.op]} ${dayLong(filter.v1)}`;
  }
  const names = filter.vals.map((value) => words.nameOf(column, value)).join(', ');
  return `${title}: ${filter.op === 'noneof' ? 'not ' : ''}${names}`;
}

/** The ink of the Filter button's dot and the empty table's Clear: whether any column's filter is on. */
export const anyFilterOn = (filters: ColumnFilters) => (Object.keys(filters) as DeskColumn[]).some((column) => filterOn(column, filters[column]));

/** A filter with its condition changed: what was typed stays where it still means something; a day is never guessed. */
export function withOp(filter: ColumnFilter, op: FilterOp): ColumnFilter {
  return { ...filter, op, rel: op === 'relative' ? filter.rel : '' };
}

/** A list filter's pick turned on or off. */
export function togglePick(filter: ColumnFilter, value: string): ColumnFilter {
  return { ...filter, vals: filter.vals.includes(value) ? filter.vals.filter((one) => one !== value) : [...filter.vals, value] };
}

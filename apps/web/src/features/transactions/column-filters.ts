import { addMonths, formatMinor, type MonthStartDay, monthPeriod, parseMajor, periodMonthOf } from '@expanses/core';
import { COLUMN_KIND, COLUMN_TITLE, type ColumnKind, type DeskColumn } from './desk-columns';

/*
 * The Mac Cashflow table's filters (A4, owner 2026-12-02): one per column, opened from the three-line icon on its
 * title and shaped by the kind of data it holds, Notion's way — Note's text, Amount's and Balance's numbers, Date's
 * days, and the lists of Category, Payment method, Workspace, Event and Goal. Every filter on narrows the rows (AND);
 * each one on is a pill on the Transactions line (A4b).
 */

export type TextOp = 'contains' | 'ncontains' | 'is' | 'isnot' | 'starts' | 'empty' | 'nempty';
export type NumberOp = 'eq' | 'ne' | 'gt' | 'lt' | 'ge' | 'le' | 'between' | 'empty';
export type DateOp = 'is' | 'before' | 'after' | 'onbefore' | 'onafter' | 'between' | 'relative' | 'empty';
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
  date: ['is', 'before', 'after', 'onbefore', 'onafter', 'between', 'relative', 'empty'],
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
  /** Null: the row has none (a waiting row). Undefined: not read yet — a Balance filter lets the row through meanwhile. */
  balance?: { minor: number; currency: string } | null;
  /** The values a list column's filter can name the row by: a category with every category above it, say. */
  lists: Partial<Record<DeskColumn, readonly string[]>>;
}

const isoAdd = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
/**
 * The first and last day a relative date covers, counted from `today`. This month and Last month are the workspace's
 * months (`monthStart`, "Month starts on"), the same periods the page itself shows.
 */
export function relativeRange(rel: Relative, today: string, monthStart: MonthStartDay = 1): [string, string] {
  switch (rel) {
    case 'today':
      return [today, today];
    case 'yesterday': {
      const day = isoAdd(today, -1);
      return [day, day];
    }
    case 'past7':
      return [isoAdd(today, -6), today];
    case 'thismonth': {
      const period = monthPeriod(periodMonthOf(today, monthStart), monthStart);
      return [period.from, period.to];
    }
    case 'lastmonth': {
      const period = monthPeriod(addMonths(periodMonthOf(today, monthStart), -1), monthStart);
      return [period.from, period.to];
    }
  }
}

/** A typed figure in minor units: "Rp" and spaces left out, a minus (- or −) kept. Null when it is not a figure. */
export function readFigure(text: string, currency: string): number | null {
  let s = text.trim().replace(/\u2212/g, '-');
  const negative = s.startsWith('-');
  s = s.replace(/^-\s*/, '').replace(/^[^\d.,]+/, '').replace(/[^\d.,]+$/, '');
  if (!s) return null;
  try {
    const minor = parseMajor(s, currency);
    return negative && minor !== 0 ? -minor : minor;
  } catch {
    return null;
  }
}

/**
 * Why a figure typed in a number filter cannot be used: words that are no figure, or — in Amount, whose cells say a
 * figure without its sign — one below zero. Balance takes any figure: a card owed reads below zero. Null when it reads.
 */
export function figureIssue(column: DeskColumn, text: string, currency: string): 'not a figure' | 'below zero' | null {
  if (!text.trim()) return null;
  const minor = readFigure(text, currency);
  if (minor === null) return 'not a figure';
  if (column === 'amount' && minor < 0) return 'below zero';
  return null;
}

/** A side of a number filter as it is applied: null when left empty or when it cannot be used (`figureIssue`). */
const readNumber = (column: DeskColumn, text: string, currency: string) => (text.trim() && !figureIssue(column, text, currency) ? readFigure(text, currency) : null);

/** A real day, YYYY-MM-DD with a month and a day that exist. */
function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

/**
 * Whether the filter narrows anything yet: a condition that needs a value says nothing until it has one, and a figure
 * that cannot be used (`figureIssue`, read in `currency`) narrows nothing either — its field says why.
 */
export function filterOn(column: DeskColumn, filter: ColumnFilter | undefined, currency: string): boolean {
  if (!filter) return false;
  const kind = COLUMN_KIND[column];
  if (filter.op === 'empty' || filter.op === 'nempty') return true;
  if (kind === 'text') return filter.v1.trim() !== '';
  if (kind === 'number') {
    if (figureIssue(column, filter.v1, currency) || (filter.op === 'between' && figureIssue(column, filter.v2, currency))) return false;
    return filter.op === 'between' ? filter.v1.trim() !== '' || filter.v2.trim() !== '' : filter.v1.trim() !== '';
  }
  if (kind === 'date') return filter.op === 'relative' ? filter.rel !== '' : filter.op === 'between' ? !!(filter.v1 || filter.v2) : !!filter.v1;
  return filter.vals.length > 0;
}

/** The columns whose filter is on, in the table's order of the columns. */
export function filtersOn(filters: ColumnFilters, order: readonly DeskColumn[], currency: string): DeskColumn[] {
  return order.filter((column) => filterOn(column, filters[column], currency));
}

/** Whether one row passes one column's filter (a filter not on passes every row). */
export function passesFilter(column: DeskColumn, filter: ColumnFilter | undefined, row: FilterRow, today: string, monthStart: MonthStartDay = 1): boolean {
  const own = column === 'balance' ? row.balance?.currency : row.amount?.currency;
  if (!filter || !filterOn(column, filter, own ?? 'USD')) return true;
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
    // Balances still being read: the row is let through rather than every row hidden.
    if (cell === undefined) return true;
    if (filter.op === 'empty') return cell === null;
    if (cell === null) return false;
    const x = cell.minor;
    const a = readNumber(column, filter.v1, cell.currency);
    const b = readNumber(column, filter.v2, cell.currency);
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
    // A row whose date was never read (a waiting row's words) matches no day asked for — never by comparing its words —
    // and only "is empty" finds it.
    const d = isDay(row.date) ? row.date : '';
    if (filter.op === 'empty') return d === '';
    if (!d) return false;
    if (filter.op === 'relative') {
      const [from, to] = relativeRange(filter.rel as Relative, today, monthStart);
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
export function passesFilters(filters: ColumnFilters, row: FilterRow, today: string, monthStart: MonthStartDay = 1): boolean {
  return (Object.keys(filters) as DeskColumn[]).every((column) => passesFilter(column, filters[column], row, today, monthStart));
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
  const minor = readFigure(text, currency);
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
export const anyFilterOn = (filters: ColumnFilters, currency: string) => (Object.keys(filters) as DeskColumn[]).some((column) => filterOn(column, filters[column], currency));

/** A filter with its condition changed: what was typed stays where it still means something; a day is never guessed. */
export function withOp(filter: ColumnFilter, op: FilterOp): ColumnFilter {
  return { ...filter, op, rel: op === 'relative' ? filter.rel : '' };
}

/** A list filter's pick turned on or off. */
export function togglePick(filter: ColumnFilter, value: string): ColumnFilter {
  return { ...filter, vals: filter.vals.includes(value) ? filter.vals.filter((one) => one !== value) : [...filter.vals, value] };
}

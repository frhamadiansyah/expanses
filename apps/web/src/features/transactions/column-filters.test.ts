import { formatMinor } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { anyFilterOn, blankFilter, type ColumnFilter, filterOn, filtersOn, type FilterRow, passesFilter, passesFilters, pillText, relativeRange, togglePick, withOp } from './column-filters';

// Invented rows: places, figures and dates are made up.
const TODAY = '2026-12-09';
const row = (over: Partial<FilterRow> = {}): FilterRow => ({
  date: '2026-12-04',
  description: 'Groceries at Toko Sinar',
  amount: { minor: 412_500, currency: 'IDR' },
  balance: { minor: 18_088_000, currency: 'IDR' },
  lists: { category: ['cat-groceries', 'cat-food'], paid: ['acct:harapan'], workspace: ['family'], event: [], goal: [] },
  ...over,
});
const f = (over: Partial<ColumnFilter>): ColumnFilter => ({ op: 'contains', v1: '', v2: '', vals: [], rel: '', ...over });

describe('Note: a text filter', () => {
  it('reads each condition in any case', () => {
    const r = row();
    expect(passesFilter('description', f({ op: 'contains', v1: 'TOKO' }), r, TODAY)).toBe(true);
    expect(passesFilter('description', f({ op: 'ncontains', v1: 'toko' }), r, TODAY)).toBe(false);
    expect(passesFilter('description', f({ op: 'is', v1: 'groceries at toko sinar' }), r, TODAY)).toBe(true);
    expect(passesFilter('description', f({ op: 'isnot', v1: 'groceries at toko sinar' }), r, TODAY)).toBe(false);
    expect(passesFilter('description', f({ op: 'starts', v1: 'groc' }), r, TODAY)).toBe(true);
    expect(passesFilter('description', f({ op: 'starts', v1: 'toko' }), r, TODAY)).toBe(false);
    expect(passesFilter('description', f({ op: 'empty' }), r, TODAY)).toBe(false);
    expect(passesFilter('description', f({ op: 'empty' }), row({ description: '  ' }), TODAY)).toBe(true);
    expect(passesFilter('description', f({ op: 'nempty' }), r, TODAY)).toBe(true);
  });

  it('narrows nothing until a value is typed', () => {
    expect(filterOn('description', f({ op: 'contains', v1: '  ' }))).toBe(false);
    expect(passesFilter('description', f({ op: 'is', v1: '' }), row(), TODAY)).toBe(true);
  });
});

describe('Amount and Balance: number filters', () => {
  it('compares the figure the cell shows, typed as a cell takes it', () => {
    const r = row();
    expect(passesFilter('amount', f({ op: 'eq', v1: '412.500' }), r, TODAY)).toBe(true);
    expect(passesFilter('amount', f({ op: 'ne', v1: '412500' }), r, TODAY)).toBe(false);
    expect(passesFilter('amount', f({ op: 'gt', v1: '400.000' }), r, TODAY)).toBe(true);
    expect(passesFilter('amount', f({ op: 'lt', v1: '400.000' }), r, TODAY)).toBe(false);
    expect(passesFilter('amount', f({ op: 'ge', v1: '412.500' }), r, TODAY)).toBe(true);
    expect(passesFilter('amount', f({ op: 'le', v1: '412.499' }), r, TODAY)).toBe(false);
  });

  it('takes Between with one side left open', () => {
    const r = row();
    expect(passesFilter('amount', f({ op: 'between', v1: '100.000', v2: '500.000' }), r, TODAY)).toBe(true);
    expect(passesFilter('amount', f({ op: 'between', v1: '500.000', v2: '' }), r, TODAY)).toBe(false);
    expect(passesFilter('amount', f({ op: 'between', v1: '', v2: '500.000' }), r, TODAY)).toBe(true);
    expect(filterOn('amount', f({ op: 'between' }))).toBe(false);
  });

  it('reads Balance, and a row with no balance (a waiting row) as empty', () => {
    expect(passesFilter('balance', f({ op: 'gt', v1: '18.000.000' }), row(), TODAY)).toBe(true);
    expect(passesFilter('balance', f({ op: 'gt', v1: '1' }), row({ balance: null }), TODAY)).toBe(false);
    expect(passesFilter('balance', f({ op: 'empty' }), row({ balance: null }), TODAY)).toBe(true);
  });
});

describe('Date: a date filter', () => {
  it('reads each condition, and Between open at one side', () => {
    const r = row();
    expect(passesFilter('date', f({ op: 'is', v1: '2026-12-04' }), r, TODAY)).toBe(true);
    expect(passesFilter('date', f({ op: 'before', v1: '2026-12-04' }), r, TODAY)).toBe(false);
    expect(passesFilter('date', f({ op: 'after', v1: '2026-12-03' }), r, TODAY)).toBe(true);
    expect(passesFilter('date', f({ op: 'onbefore', v1: '2026-12-04' }), r, TODAY)).toBe(true);
    expect(passesFilter('date', f({ op: 'onafter', v1: '2026-12-05' }), r, TODAY)).toBe(false);
    expect(passesFilter('date', f({ op: 'between', v1: '2026-12-01', v2: '2026-12-04' }), r, TODAY)).toBe(true);
    expect(passesFilter('date', f({ op: 'between', v1: '2026-12-05' }), r, TODAY)).toBe(false);
    expect(passesFilter('date', f({ op: 'between', v2: '2026-12-05' }), r, TODAY)).toBe(true);
  });

  it('starts with no day and filters nothing until one is picked', () => {
    expect(blankFilter('date')).toEqual({ op: 'is', v1: '', v2: '', vals: [], rel: '' });
    expect(filterOn('date', blankFilter('date'))).toBe(false);
    expect(filterOn('date', f({ op: 'relative' }))).toBe(false);
  });

  it('works out the relative days from today', () => {
    expect(relativeRange('today', TODAY)).toEqual([TODAY, TODAY]);
    expect(relativeRange('yesterday', TODAY)).toEqual(['2026-12-08', '2026-12-08']);
    expect(relativeRange('past7', TODAY)).toEqual(['2026-12-03', TODAY]);
    expect(relativeRange('thismonth', TODAY)).toEqual(['2026-12-01', '2026-12-31']);
    expect(relativeRange('lastmonth', TODAY)).toEqual(['2026-11-01', '2026-11-30']);
    expect(relativeRange('lastmonth', '2027-01-15')).toEqual(['2026-12-01', '2026-12-31']);
    expect(relativeRange('lastmonth', '2027-03-31')).toEqual(['2027-02-01', '2027-02-28']);
    expect(passesFilter('date', f({ op: 'relative', rel: 'past7' }), row(), TODAY)).toBe(true);
    expect(passesFilter('date', f({ op: 'relative', rel: 'lastmonth' }), row(), TODAY)).toBe(false);
  });
});

describe('Category, Payment method, Workspace, Event, Goal: list filters', () => {
  it('is any of, none of, or empty; a parent category takes its children', () => {
    const r = row();
    expect(passesFilter('category', f({ op: 'anyof', vals: ['cat-food'] }), r, TODAY)).toBe(true);
    expect(passesFilter('category', f({ op: 'anyof', vals: ['cat-travel'] }), r, TODAY)).toBe(false);
    expect(passesFilter('category', f({ op: 'noneof', vals: ['cat-travel', 'cat-pharmacy'] }), r, TODAY)).toBe(true);
    expect(passesFilter('paid', f({ op: 'noneof', vals: ['acct:harapan'] }), r, TODAY)).toBe(false);
    expect(passesFilter('event', f({ op: 'empty' }), r, TODAY)).toBe(true);
    expect(passesFilter('goal', f({ op: 'empty' }), row({ lists: { goal: ['g1'] } }), TODAY)).toBe(false);
  });

  it('ticks and unticks a pick', () => {
    const one = togglePick(f({ op: 'anyof' }), 'a');
    expect(one.vals).toEqual(['a']);
    expect(togglePick(one, 'a').vals).toEqual([]);
  });
});

describe('filters together', () => {
  it('narrows by every filter on at once (AND)', () => {
    const filters = { description: f({ op: 'contains', v1: 'toko' }), amount: f({ op: 'gt', v1: '500.000' }) };
    expect(passesFilters(filters, row(), TODAY)).toBe(false);
    expect(passesFilters(filters, row({ amount: { minor: 600_000, currency: 'IDR' } }), TODAY)).toBe(true);
    expect(anyFilterOn(filters)).toBe(true);
    expect(anyFilterOn({ description: f({ v1: '' }) })).toBe(false);
    expect(filtersOn({ amount: filters.amount, description: filters.description }, ['date', 'description', 'amount'])).toEqual(['description', 'amount']);
  });

  it('keeps the value and drops a relative day when the condition changes', () => {
    expect(withOp(f({ op: 'relative', rel: 'today', v1: '2026-12-01' }), 'is')).toEqual(f({ op: 'is', v1: '2026-12-01' }));
  });
});

describe('the pills on the Transactions line', () => {
  const words = { currency: 'IDR', nameOf: (_: string, value: string) => ({ 'cat-food': 'Food', 'cat-travel': 'Travel', 'acct:harapan': 'Bank Harapan' })[value] ?? value };
  it('say the column and its filter whole', () => {
    expect(pillText('category', f({ op: 'anyof', vals: ['cat-food', 'cat-travel'] }), words)).toBe('Category: Food, Travel');
    expect(pillText('paid', f({ op: 'noneof', vals: ['acct:harapan'] }), words)).toBe('Payment method: not Bank Harapan');
    expect(pillText('event', f({ op: 'empty' }), words)).toBe('Event: is empty');
    expect(pillText('description', f({ op: 'contains', v1: ' coffee ' }), words)).toBe('Note: contains “coffee”');
    expect(pillText('amount', f({ op: 'ge', v1: '100000' }), words)).toBe(`Amount: ≥ ${formatMinor(100_000, 'IDR')}`);
    expect(pillText('amount', f({ op: 'between', v1: '100000', v2: '1.000.000' }), words)).toBe(`Amount: ${formatMinor(100_000, 'IDR')} – ${formatMinor(1_000_000, 'IDR')}`);
    expect(pillText('amount', f({ op: 'between', v2: '50000' }), words)).toBe(`Amount: ≤ ${formatMinor(50_000, 'IDR')}`);
    expect(pillText('date', f({ op: 'relative', rel: 'past7' }), words)).toBe('Date: Past 7 days');
    expect(pillText('date', f({ op: 'onafter', v1: '2026-12-02' }), words)).toBe('Date: on or after 2 Dec 2026');
    expect(pillText('date', f({ op: 'between', v1: '2026-12-02' }), words)).toBe('Date: from 2 Dec 2026');
  });
});

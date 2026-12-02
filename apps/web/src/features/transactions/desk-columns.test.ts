import { describe, expect, it } from 'vitest';
import {
  defaultLayout,
  freezeColumn,
  frozenColumns,
  gridTemplate,
  hideColumn,
  layoutChanged,
  layoutKey,
  loadLayout,
  moveColumn,
  readLayout,
  saveLayout,
  setWidth,
  showColumn,
  tableMinWidth,
  toggleColumn,
  visibleColumns,
} from './desk-columns';

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe('the Mac Cashflow table’s columns', () => {
  it('opens with the five main columns and nothing frozen', () => {
    const layout = defaultLayout();
    expect(visibleColumns(layout)).toEqual(['date', 'description', 'category', 'paid', 'amount']);
    expect(frozenColumns(layout)).toEqual([]);
    expect(layoutChanged(layout)).toBe(false);
  });

  it('moves a column before another, or to the end', () => {
    let layout = moveColumn(defaultLayout(), 'amount', 'description');
    expect(visibleColumns(layout)).toEqual(['date', 'amount', 'description', 'category', 'paid']);
    layout = moveColumn(layout, 'date', null);
    expect(visibleColumns(layout)).toEqual(['amount', 'description', 'category', 'paid', 'date']);
    expect(moveColumn(layout, 'date', 'date')).toBe(layout);
  });

  it('hides a column but never Date or Amount, and shows it back where it stood', () => {
    let layout = hideColumn(defaultLayout(), 'category');
    expect(visibleColumns(layout)).toEqual(['date', 'description', 'paid', 'amount']);
    expect(hideColumn(layout, 'date')).toBe(layout);
    expect(hideColumn(layout, 'amount')).toBe(layout);
    layout = showColumn(layout, 'category');
    expect(visibleColumns(layout)).toEqual(['date', 'description', 'category', 'paid', 'amount']);
  });

  it('shows an extra column at the right end the first time, and toggles it off and on in place', () => {
    let layout = moveColumn(defaultLayout(), 'description', null);
    layout = toggleColumn(layout, 'balance');
    expect(visibleColumns(layout)).toEqual(['date', 'category', 'paid', 'amount', 'description', 'balance']);
    layout = toggleColumn(moveColumn(layout, 'balance', 'category'), 'balance');
    expect(visibleColumns(layout)).not.toContain('balance');
    layout = toggleColumn(layout, 'balance');
    expect(visibleColumns(layout)).toEqual(['date', 'balance', 'category', 'paid', 'amount', 'description']);
    expect(toggleColumn(layout, 'date')).toBe(layout);
  });

  it('freezes the left edge up to a column, and lets go when that column is hidden', () => {
    let layout = freezeColumn(defaultLayout(), 'description');
    expect(frozenColumns(layout)).toEqual(['date', 'description']);
    layout = moveColumn(layout, 'category', 'date');
    expect(frozenColumns(layout)).toEqual(['category', 'date', 'description']);
    layout = hideColumn(layout, 'description');
    expect(layout.frozen).toBeNull();
    expect(freezeColumn(layout, 'workspace').frozen).toBeNull();
  });

  it('keeps a width no narrower than a column can be read in', () => {
    expect(setWidth(defaultLayout(), 'description', 12).widths.description).toBe(60);
    expect(setWidth(defaultLayout(), 'description', 240.6).widths.description).toBe(241);
  });

  it('draws today’s shares until a width is set, and gives Record the rest once every column has one', () => {
    expect(gridTemplate(defaultLayout(), 'wide')).toBe('1.75rem 6.5rem minmax(0,2fr) minmax(0,1.7fr) minmax(0,1.2fr) 8rem 4.5rem');
    expect(gridTemplate(defaultLayout(), 'peek')).toBe('1.75rem 6.25rem minmax(0,1.6fr) minmax(0,1.4fr) minmax(0,1fr) 7.25rem 4.25rem');
    let layout = defaultLayout();
    for (const column of ['description', 'category', 'paid'] as const) layout = setWidth(layout, column, 200);
    expect(gridTemplate(layout, 'wide')).toBe('1.75rem 6.5rem 200px 200px 200px 8rem minmax(4.5rem,1fr)');
    expect(tableMinWidth(layout)).toBeGreaterThan(tableMinWidth(defaultLayout()));
  });

  it('is kept per workspace on this device, and Reset (the table’s own layout) keeps nothing', () => {
    const store = memoryStore();
    const layout = freezeColumn(showColumn(setWidth(defaultLayout(), 'description', 300), 'event'), 'description');
    saveLayout('family', layout, store);
    expect(store.data.has(layoutKey('family'))).toBe(true);
    expect(loadLayout('family', store)).toEqual(layout);
    expect(loadLayout('business', store)).toEqual(defaultLayout());
    saveLayout('family', defaultLayout(), store);
    expect(store.data.has(layoutKey('family'))).toBe(false);
  });

  it('reads anything broken or unknown back as the table’s own layout', () => {
    expect(readLayout('not json')).toEqual(defaultLayout());
    expect(readLayout(null)).toEqual(defaultLayout());
    const odd = readLayout(JSON.stringify({ order: ['amount', 'nope', 'date', 'date'], hidden: ['date', 'goal', 'category'], widths: { description: 10, nope: 4 }, frozen: 'category' }));
    expect(odd.order).toEqual(['amount', 'date', 'description', 'category', 'paid']);
    expect(odd.hidden).toEqual(['category']);
    expect(odd.widths).toEqual({ description: 60 });
    expect(odd.frozen).toBeNull();
  });
});

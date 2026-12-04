import { describe, expect, it } from 'vitest';
import { BUDGET_PAGE_KEY, readBudgetPage, writeBudgetPage } from './budget-page-pref';

/** The Budget page this device opens on (owner, 3 Dec 2026): monthly first, then the last one picked. */
describe('the page a device opens on', () => {
  const store = () => {
    const held = new Map<string, string>();
    return { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value), removeItem: (key: string) => void held.delete(key), held };
  };

  it('is the monthly page until the yearly one is picked, then that one', () => {
    const storage = store();
    expect(readBudgetPage(storage)).toBe('monthly');
    writeBudgetPage('yearly', storage);
    expect(storage.held.get(BUDGET_PAGE_KEY)).toBe('yearly');
    expect(readBudgetPage(storage)).toBe('yearly');
    writeBudgetPage('monthly', storage);
    expect(readBudgetPage(storage)).toBe('monthly');
  });

  it('reads as the monthly page when storage refuses or holds something else', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(readBudgetPage(broken)).toBe('monthly');
    expect(() => writeBudgetPage('yearly', broken)).not.toThrow();
    expect(readBudgetPage({ getItem: () => 'weekly' })).toBe('monthly');
    expect(readBudgetPage(undefined)).toBe('monthly');
  });
});

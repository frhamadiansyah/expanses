import { and, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { listAccounts, listBudgets, removeBudget, saveBudget } from '../../src/index';
import { budgets } from '../../src/schema-budget';
import { type Device, Household, skipsOf } from './household';

vi.setConfig({ testTimeout: 60_000 });

/*
 * Way 2 (owner, 26 Nov 2026) between two phones sharing a workspace: a change on one phone keeps the months already
 * over at their old figure on both, through the overrides that already travel — no new field, so no version gate.
 * Invented figures; "today" is 26 Nov 2026.
 */

const TODAY = '2026-11-26';

const figureOn = async (d: Device, categoryId: string, month: string) =>
  (await listBudgets(d.database, d.ws, month)).find((row) => row.categoryAccountId === categoryId);

describe('a budget change in a shared workspace', () => {
  it('keeps the past months on both phones, and either phone can change it again', async () => {
    const home = new Household();
    const wife = await home.device('Wife', undefined, 'IDR');
    const husband = await home.device('Husband', undefined, 'IDR');
    await home.share(wife);
    await home.join(husband, wife);
    await home.settle();
    const groceries = (await listAccounts(wife.database, wife.ws)).find((a) => a.systemKey === 'household.groceries')!.id;

    await saveBudget(wife.database, wife.ws, { categoryAccountId: groceries, amountMinor: 4_500_000 }, TODAY);
    // Made in September, as a budget set months ago would have been.
    await wife.database.db.update(budgets).set({ createdAt: '2026-09-03T08:00:00.000Z' }).where(and(eq(budgets.workspaceId, wife.ws.workspaceId), eq(budgets.categoryAccountId, groceries)));
    await home.settle();

    await saveBudget(wife.database, wife.ws, { categoryAccountId: groceries, amountMinor: 5_000_000 }, TODAY);
    await home.settle();

    for (const d of [wife, husband]) {
      expect((await figureOn(d, groceries, '2026-09'))?.amountMinor).toBe(4_500_000);
      expect((await figureOn(d, groceries, '2026-10'))?.amountMinor).toBe(4_500_000);
      expect(await figureOn(d, groceries, '2026-11')).toMatchObject({ amountMinor: 5_000_000, overridden: false });
    }

    // The other phone changes it again: the kept months stay as they were, this month moves on both.
    await saveBudget(husband.database, husband.ws, { categoryAccountId: groceries, amountMinor: 5_500_000 }, TODAY);
    await home.settle();
    for (const d of [wife, husband]) {
      expect((await figureOn(d, groceries, '2026-10'))?.amountMinor).toBe(4_500_000);
      expect((await figureOn(d, groceries, '2026-11'))?.amountMinor).toBe(5_500_000);
    }

    // Removed: the budget and its months go on both, as before.
    await removeBudget(wife.database, wife.ws, groceries, '2026-11', TODAY);
    await home.settle();
    for (const d of [wife, husband]) expect(await figureOn(d, groceries, '2026-10')).toBeUndefined();

    expect(await skipsOf(husband.database)).toEqual([]);
    expect(await skipsOf(wife.database)).toEqual([]);
  });
});

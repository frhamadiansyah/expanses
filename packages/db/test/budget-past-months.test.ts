import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  budgetSheetFor,
  budgetTakeHome,
  createAccount,
  listBudgets,
  planDebtPayments,
  postTransaction,
  removeBudget,
  saveBudget,
  saveBudgets,
  saveExpectedIncome,
  setBudgetOverride,
  setIncomeOverride,
  schema,
} from '../src/index';
import type { Database, WorkspaceContext } from '../src/index';
import { budgetOverrides, budgets } from '../src/schema-budget';
import { setupDb } from './helpers';

/*
 * Way 2 (owner, 26 Nov 2026): a budget change counts from this month on — the months already over keep the figure they
 * had, kept as each month's own figure (an override), nothing new to fill in. And take-home option A: with no take-home
 * typed, the plan reads last month's income. Invented figures; "today" is 26 Nov 2026.
 */

const TODAY = '2026-11-26';

async function withCategories() {
  const { database, ws } = await setupDb();
  const food = await createAccount(database, ws, { name: 'Food', kind: 'expense', subtype: 'category', currency: null });
  const coffee = await createAccount(database, ws, { name: 'Coffee', kind: 'expense', subtype: 'category', currency: null, parentId: food.id });
  return { database, ws, food, coffee };
}

/** Says the budget was made on that day, as one made months ago would be. */
async function madeOn(database: Database, ws: WorkspaceContext, categoryId: string, day: string) {
  await database.db
    .update(budgets)
    .set({ createdAt: `${day}T08:00:00.000Z` })
    .where(and(eq(budgets.workspaceId, ws.workspaceId), eq(budgets.categoryAccountId, categoryId)));
}

const figureIn = async (database: Database, ws: WorkspaceContext, categoryId: string, month: string) =>
  (await listBudgets(database, ws, month)).find((row) => row.categoryAccountId === categoryId);

const overrideMonths = async (database: Database) => (await database.db.select({ month: budgetOverrides.month }).from(budgetOverrides)).map((row) => row.month).sort();

describe('a budget change counts from this month on', () => {
  it('keeps each month already over at the figure it had; this month and later take the new one', async () => {
    const { database, ws, food } = await withCategories();
    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 5_000_000 }, TODAY);
    await madeOn(database, ws, food.id, '2026-08-10');

    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 6_000_000 }, TODAY);

    expect(await overrideMonths(database)).toEqual(['2026-08', '2026-09', '2026-10']);
    for (const month of ['2026-08', '2026-09', '2026-10']) expect((await figureIn(database, ws, food.id, month))?.amountMinor).toBe(5_000_000);
    expect(await figureIn(database, ws, food.id, '2026-11')).toMatchObject({ amountMinor: 6_000_000, overridden: false });
    expect((await figureIn(database, ws, food.id, '2027-01'))?.amountMinor).toBe(6_000_000);
    // Before it was made, there was nothing to keep: the plan reads as it always has.
    expect((await figureIn(database, ws, food.id, '2026-07'))?.amountMinor).toBe(6_000_000);

    // A second change keeps the months it finds already kept, and adds none.
    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 7_000_000 }, TODAY);
    expect(await overrideMonths(database)).toEqual(['2026-08', '2026-09', '2026-10']);
    expect((await figureIn(database, ws, food.id, '2026-09'))?.amountMinor).toBe(5_000_000);
  });

  it('leaves a past month that has its own figure as it is', async () => {
    const { database, ws, food } = await withCategories();
    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 5_000_000 }, TODAY);
    await madeOn(database, ws, food.id, '2026-09-02');
    await setBudgetOverride(database, ws, { categoryAccountId: food.id, month: '2026-09', amountMinor: 8_000_000 });

    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 4_000_000 }, TODAY);

    expect((await figureIn(database, ws, food.id, '2026-09'))?.amountMinor).toBe(8_000_000);
    expect((await figureIn(database, ws, food.id, '2026-10'))?.amountMinor).toBe(5_000_000);
  });

  it('Just this month writes that month alone, and saving the plan unchanged keeps nothing', async () => {
    const { database, ws, food } = await withCategories();
    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 5_000_000 }, TODAY);
    await madeOn(database, ws, food.id, '2026-06-01');

    await setBudgetOverride(database, ws, { categoryAccountId: food.id, month: '2026-11', amountMinor: 9_000_000 });
    expect(await overrideMonths(database)).toEqual(['2026-11']);

    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 5_000_000 }, TODAY);
    expect(await overrideMonths(database)).toEqual(['2026-11']);
  });

  it('a new budget has no past to keep', async () => {
    const { database, ws, food } = await withCategories();
    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 5_000_000 }, TODAY);
    expect(await overrideMonths(database)).toEqual([]);
  });

  it('a budget made just after midnight on the 1st is this month\'s, not last month\'s by UTC (1 Dec 2026)', async () => {
    // Made at 00:30 on 1 Dec in Jakarta, which is still 30 Nov in UTC. Changing it that morning has no past to keep:
    // before the fix it was read as made in November and wrote a November override the budget never had.
    const tz = process.env.TZ;
    process.env.TZ = 'Asia/Jakarta';
    try {
      const { database, ws, food } = await withCategories();
      await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 3_000_000 }, '2026-12-01');
      await database.db
        .update(budgets)
        .set({ createdAt: '2026-11-30T17:30:00.000Z' })
        .where(and(eq(budgets.workspaceId, ws.workspaceId), eq(budgets.categoryAccountId, food.id)));

      await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 3_500_000 }, '2026-12-01');

      expect(await overrideMonths(database)).toEqual([]);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  it('keeps a budget by weeks at what it counted in each past month', async () => {
    const { database, ws, food } = await withCategories();
    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 100_000, frequency: 'weekly' }, TODAY);
    await madeOn(database, ws, food.id, '2026-09-15');
    const september = (await figureIn(database, ws, food.id, '2026-09'))!.amountMinor;
    const october = (await figureIn(database, ws, food.id, '2026-10'))!.amountMinor;

    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 3_000_000 }, TODAY);

    expect((await figureIn(database, ws, food.id, '2026-09'))?.amountMinor).toBe(september);
    expect((await figureIn(database, ws, food.id, '2026-10'))?.amountMinor).toBe(october);
    expect((await figureIn(database, ws, food.id, '2026-11'))?.amountMinor).toBe(3_000_000);
  });

  it('keeps a % at what it came to, and a %-child follows its parent kept in the past', async () => {
    const { database, ws, food, coffee } = await withCategories();
    await saveExpectedIncome(database, ws, 20_000_000);
    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 2_000_000, share: { basis: 'take-home', bp: 1000 } }, TODAY);
    await saveBudget(database, ws, { categoryAccountId: coffee.id, amountMinor: 500_000, share: { basis: 'parent', bp: 2500 } }, TODAY);
    await madeOn(database, ws, food.id, '2026-10-01');
    await madeOn(database, ws, coffee.id, '2026-10-01');

    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 4_000_000, share: { basis: 'take-home', bp: 2000 } }, TODAY);

    expect((await figureIn(database, ws, food.id, '2026-10'))?.amountMinor).toBe(2_000_000);
    expect((await figureIn(database, ws, coffee.id, '2026-10'))?.amountMinor).toBe(500_000);
    expect((await figureIn(database, ws, food.id, '2026-11'))?.amountMinor).toBe(4_000_000);
    expect((await figureIn(database, ws, coffee.id, '2026-11'))?.amountMinor).toBe(1_000_000);
  });

  it('removing a parent keeps its %-children at what they came to in each past month; the parent itself goes', async () => {
    const { database, ws, food, coffee } = await withCategories();
    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 4_000_000 }, TODAY);
    await saveBudget(database, ws, { categoryAccountId: coffee.id, amountMinor: 1_000_000, share: { basis: 'parent', bp: 2500 } }, TODAY);
    await madeOn(database, ws, food.id, '2026-09-01');
    await madeOn(database, ws, coffee.id, '2026-09-01');
    await setBudgetOverride(database, ws, { categoryAccountId: food.id, month: '2026-09', amountMinor: 8_000_000 });
    expect((await figureIn(database, ws, coffee.id, '2026-09'))?.amountMinor).toBe(2_000_000);

    await removeBudget(database, ws, food.id, '2026-11', TODAY);

    expect((await figureIn(database, ws, coffee.id, '2026-09'))?.amountMinor).toBe(2_000_000);
    expect((await figureIn(database, ws, coffee.id, '2026-10'))?.amountMinor).toBe(1_000_000);
    expect(await figureIn(database, ws, coffee.id, '2026-11')).toMatchObject({ amountMinor: 1_000_000, share: null, overridden: false });
    expect(await figureIn(database, ws, food.id, '2026-09')).toBeUndefined();
  });

  it('saving several at once keeps their past months too', async () => {
    const { database, ws, food, coffee } = await withCategories();
    await saveBudget(database, ws, { categoryAccountId: food.id, amountMinor: 5_000_000 }, TODAY);
    await saveBudget(database, ws, { categoryAccountId: coffee.id, amountMinor: 600_000 }, TODAY);
    await madeOn(database, ws, food.id, '2026-10-01');
    await madeOn(database, ws, coffee.id, '2026-10-01');

    await saveBudgets(database, ws, { save: [{ categoryAccountId: food.id, amountMinor: 5_500_000 }], remove: [] }, '2026-11', TODAY);

    expect((await figureIn(database, ws, food.id, '2026-10'))?.amountMinor).toBe(5_000_000);
    expect((await figureIn(database, ws, coffee.id, '2026-10'))?.overridden).toBe(false);
  });
});

async function categoryId(database: Database, ws: WorkspaceContext, name: string): Promise<string> {
  const [row] = await database.db
    .select({ id: schema.accounts.id })
    .from(schema.accounts)
    .where(and(eq(schema.accounts.workspaceId, ws.workspaceId), eq(schema.accounts.name, name)));
  return row!.id;
}

async function withSalary(onDate: string, amountMinor: number) {
  const { database, ws } = await setupDb();
  const bank = await createAccount(database, ws, { name: 'Bank A', kind: 'asset', subtype: 'bank', currency: 'IDR' });
  const salary = await categoryId(database, ws, 'Salary & wages');
  await postTransaction(database, ws, {
    occurredOn: onDate,
    description: 'Salary',
    lines: [
      { accountId: bank.id, amountMinor, currency: 'IDR' },
      { accountId: salary, amountMinor: -amountMinor, currency: 'IDR' },
    ],
  });
  return { database, ws, bank };
}

describe('take-home option A: last month income when none is typed', () => {
  it('reads last month income, says so, and a % budget is a share of it', async () => {
    const { database, ws } = await withSalary('2026-10-05', 26_500_000);
    const groceries = await categoryId(database, ws, 'Groceries');
    expect(await budgetTakeHome(database, ws, '2026-11')).toEqual({ planMinor: 26_500_000, amountMinor: 26_500_000, overridden: false, fromLastMonth: true });

    await saveBudget(database, ws, { categoryAccountId: groceries, amountMinor: 5_300_000, share: { basis: 'take-home', bp: 2000 } }, TODAY);
    const sheet = await budgetSheetFor(database, ws, '2026-11');
    expect(sheet).toMatchObject({ incomePlanMinor: 26_500_000, incomeFromLastMonth: true });
    expect((await figureIn(database, ws, groceries, '2026-11'))?.amountMinor).toBe(5_300_000);
  });

  it('a typed take-home replaces it, and so does this month own figure', async () => {
    const { database, ws } = await withSalary('2026-10-05', 26_500_000);
    await setIncomeOverride(database, ws, { month: '2026-11', amountMinor: 30_000_000 });
    expect(await budgetTakeHome(database, ws, '2026-11')).toMatchObject({ amountMinor: 30_000_000, fromLastMonth: false });
    await saveExpectedIncome(database, ws, 25_000_000);
    expect(await budgetTakeHome(database, ws, '2026-12')).toMatchObject({ amountMinor: 25_000_000, fromLastMonth: false });
    expect((await budgetSheetFor(database, ws, '2026-12')).incomeFromLastMonth).toBe(false);
  });

  it('with no income last month either, it stays nought as before', async () => {
    const { database, ws } = await withSalary('2026-08-05', 26_500_000);
    expect(await budgetTakeHome(database, ws, '2026-11')).toEqual({ planMinor: 0, amountMinor: 0, overridden: false, fromLastMonth: false });
  });
});

describe('the Plan tab debt payments', () => {
  it('lists each loan paid in the month, adding up to the sheet debt figure', async () => {
    const { database, ws, bank } = await withSalary('2026-11-02', 20_000_000);
    const kredit = await createAccount(database, ws, { name: 'Kredit Contoh', kind: 'liability', subtype: 'loan', currency: 'IDR', openingBalanceMinor: 6_000_000, openedOn: '2026-08-01' });
    await postTransaction(database, ws, {
      occurredOn: '2026-11-10',
      description: 'Loan payment',
      lines: [
        { accountId: kredit.id, amountMinor: 750_000, currency: 'IDR' },
        { accountId: bank.id, amountMinor: -750_000, currency: 'IDR' },
      ],
    });
    const rows = await planDebtPayments(database, ws, '2026-11');
    expect(rows).toEqual([{ key: kredit.id, name: 'Kredit Contoh', line: null, minor: 750_000, opens: { to: 'loan', accountId: kredit.id } }]);
    expect((await budgetSheetFor(database, ws, '2026-11')).debtPaymentsPlanMinor).toBe(750_000);
    expect(await planDebtPayments(database, ws, '2026-10')).toEqual([]);
  });
});

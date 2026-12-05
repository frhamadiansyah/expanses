import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { isoDate } from '@expanses/core';
import {
  type BudgetAmountInput,
  BudgetError,
  createAccount,
  createBook,
  setBookBaseCurrency,
  upsertRate,
  createDatabase,
  createWorkspace,
  inBook,
  listAccounts,
  listBudgets,
  migrate,
  MIGRATIONS,
  personalBook,
  removeBudget,
  saveBudget,
  saveBudgetAmounts,
  saveExpectedIncome,
} from '../src/index';
import { createNodeExecutor, type NodeExecutor } from '../src/node';
import { setupDb, type TestDb } from './helpers';

/*
 * A budget made of several amounts, each with its own repeat (0138, owner 27 Nov 2026). After school club: 250.000
 * every month and 1.500.000 every 6 months from January 2026. Invented figures.
 */

let current: TestDb | undefined;
let executor: NodeExecutor | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
  executor?.close();
  executor = undefined;
});

async function setupDbBook() {
  current = await setupDb();
  return current;
}

async function setup() {
  current = await setupDb();
  const { database } = current;
  const book = await personalBook(database, current.ws);
  const ws = inBook(current.ws, book.id);
  const all = await listAccounts(database, ws);
  const category = (key: string) => all.find((a) => a.systemKey === key)!.id;
  return { database, ws, groceries: category('household.groceries'), electricity: category('utilities.electricity'), all };
}

const club: [BudgetAmountInput, BudgetAmountInput] = [
  { amountMinor: 250_000, frequency: 'monthly' },
  { amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2026-01' },
];

describe('a currency change', () => {
  it('keeps an amount every 6 months on its months, converted as typed', async () => {
    const { database, ws } = await setupDbBook();
    const biz = await createBook(database, ws, { name: 'Business', kind: 'business', baseCurrency: 'IDR' });
    const book = inBook(ws, biz);
    const course = await createAccount(database, book, { name: 'Course', kind: 'expense', subtype: 'category', currency: null });
    await saveBudgetAmounts(database, book, { categoryAccountId: course.id, amounts: [club[1]] }, '2026-11-15');
    await upsertRate(database, { fromCurrency: 'IDR', toCurrency: 'SGD', onDate: isoDate(), rate: 0.000083, source: 'manual', sourceDate: isoDate() });
    await setBookBaseCurrency(database, ws, biz, 'SGD');
    const row = (await listBudgets(database, book, '2027-01')).find((r) => r.categoryAccountId === course.id)!;
    // Rp 1.500.000 is S$124,50; due in January and July still, S$20,75 a month on average.
    expect(row.amounts).toEqual([expect.objectContaining({ amountMinor: 12_450, frequency: 'months', every: 6, startsIn: '2026-01' })]);
    expect(row.planMinor).toBe(12_450);
    expect((await listBudgets(database, book, '2026-11')).find((r) => r.categoryAccountId === course.id)!.planMinor).toBe(0);
    expect(row.averageMinor).toBe(2_075);
    expect(await database.db.values(sql`SELECT amount_minor FROM budgets WHERE category_account_id = ${course.id}`)).toEqual([[2_075]]);
  });
});

describe('a budget of several amounts', () => {
  it('reads each month as the amounts due in it, and its average month', async () => {
    const { database, ws, groceries } = await setup();
    await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: club }, '2026-11-15');
    const nov = (await listBudgets(database, ws, '2026-11'))[0]!;
    expect(nov.planMinor).toBe(250_000);
    expect(nov.amountMinor).toBe(250_000);
    expect(nov.averageMinor).toBe(500_000);
    expect(nov.amounts.map((a) => a.monthMinor)).toEqual([250_000, 0]);
    expect((await listBudgets(database, ws, '2027-01'))[0]!.planMinor).toBe(1_750_000);
    expect((await listBudgets(database, ws, '2026-07'))[0]!.planMinor).toBe(1_750_000);
    // The columns before hold one monthly figure, the average month, for a build that does not know amounts.
    expect(nov.frequency).toBe('monthly');
    expect(await database.db.values(sql`SELECT amount_minor FROM budgets`)).toEqual([[500_000]]);
    expect(await database.db.values(sql`SELECT count(*) FROM budget_frequencies`)).toEqual([[0]]);
  });

  it('makes a new budget’s first amount under the budget’s own id, as 0138 backfills it on every other phone', async () => {
    const { database, ws, groceries } = await setup();
    const budgetId = await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: club }, '2026-11-15');
    expect((await listBudgets(database, ws, '2026-11'))[0]!.amounts[0]!.id).toBe(budgetId);
  });

  it('keeps an amount’s id when it is edited, and drops the ones left out', async () => {
    const { database, ws, groceries } = await setup();
    await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: club }, '2026-11-15');
    const [first, second] = (await listBudgets(database, ws, '2026-11'))[0]!.amounts;
    await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: [{ ...club[1], id: second!.id, amountMinor: 1_200_000 }] }, '2026-11-15');
    const row = (await listBudgets(database, ws, '2026-11'))[0]!;
    expect(row.amounts.map((a) => a.id)).toEqual([second!.id]);
    expect(row.amounts.map((a) => a.id)).not.toContain(first!.id);
    expect(row.averageMinor).toBe(200_000);
    // One amount every 6 months had no unit before: a month of its average.
    expect(await database.db.values(sql`SELECT amount_minor FROM budgets`)).toEqual([[200_000]]);
  });

  it('keeps the bill it was copied from, for the note, and nothing more', async () => {
    const { database, ws, groceries } = await setup();
    await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: [{ ...club[1], copiedFromTemplateId: 'bill-futsal' }] }, '2026-11-15');
    expect((await listBudgets(database, ws, '2026-11'))[0]!.amounts[0]!.copiedFromTemplateId).toBe('bill-futsal');
  });

  it('refuses every few months with no Starts in, a gap off the list, and no amount at all', async () => {
    const { database, ws, groceries } = await setup();
    const refused = (amounts: Parameters<typeof saveBudgetAmounts>[2]['amounts']) => saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts });
    await expect(refused([{ amountMinor: 1_500_000, frequency: 'months', every: 6 }])).rejects.toMatchObject({ code: 'NO_START' });
    // Every 4 months is "3 times a year" now (P4); 5 is still off the list.
    await expect(refused([{ amountMinor: 1_500_000, frequency: 'months', every: 5, startsIn: '2026-01' }])).rejects.toMatchObject({ code: 'BAD_REPEAT' });
    await expect(refused([{ amountMinor: 1_500_000, frequency: 'months', every: 6, startsIn: '2026-13' }])).rejects.toMatchObject({ code: 'NO_START' });
    await expect(refused([])).rejects.toBeInstanceOf(BudgetError);
    await expect(refused([{ amountMinor: 100_000, frequency: 'weekly', every: 3 }])).rejects.toMatchObject({ code: 'NO_START' });
  });

  it('keeps past months at the figures they had when an amount changes (Way 2)', async () => {
    const { database, ws, groceries } = await setup();
    await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: [club[0]] }, '2026-10-05');
    await database.db.run(sql`UPDATE budgets SET created_at = '2026-10-01T00:00:00.000Z'`);
    // In November the six-monthly part is added, and the every-month part goes to 300.000.
    await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: [{ ...club[0], amountMinor: 300_000 }, club[1]] }, '2026-11-15');
    const oct = (await listBudgets(database, ws, '2026-10'))[0]!;
    expect(oct.amountMinor).toBe(250_000);
    expect(oct.overridden).toBe(true);
    expect((await listBudgets(database, ws, '2026-11'))[0]!.amountMinor).toBe(300_000);
    expect((await listBudgets(database, ws, '2027-01'))[0]!.amountMinor).toBe(1_800_000);
    // Saved again as it is: nothing more is kept.
    const before = await database.db.values(sql`SELECT count(*) FROM budget_overrides`);
    const row = (await listBudgets(database, ws, '2026-11'))[0]!;
    await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: row.amounts.map((a) => ({ ...a })) }, '2026-12-15');
    expect(await database.db.values(sql`SELECT count(*) FROM budget_overrides`)).toEqual(before);
  });

  it('adds a % amount resolved against this month’s take-home', async () => {
    const { database, ws, groceries } = await setup();
    await saveExpectedIncome(database, ws, 10_000_000);
    await saveBudgetAmounts(
      database,
      ws,
      { categoryAccountId: groceries, amounts: [club[0], { amountMinor: 1_000_000, frequency: 'monthly', share: { basis: 'take-home', bp: 1000 } }] },
      '2026-11-15',
    );
    const row = (await listBudgets(database, ws, '2026-11'))[0]!;
    expect(row.planMinor).toBe(1_250_000);
    expect(row.averageMinor).toBe(1_250_000);
    expect(row.amounts.map((a) => a.monthMinor)).toEqual([250_000, 1_000_000]);
    await saveExpectedIncome(database, ws, 12_000_000);
    expect((await listBudgets(database, ws, '2026-11'))[0]!.planMinor).toBe(1_450_000);
  });

  it('turns a child’s % of a removed parent into a plain amount, keeping its other amounts', async () => {
    const { database, ws, all } = await setup();
    const groceries = all.find((a) => a.systemKey === 'household.groceries')!;
    const food = groceries.parentId!;
    const child = groceries.id;
    await saveBudget(database, ws, { categoryAccountId: food, amountMinor: 4_000_000 }, '2026-11-15');
    await saveBudgetAmounts(
      database,
      ws,
      { categoryAccountId: child, amounts: [club[1], { amountMinor: 1_000_000, frequency: 'monthly', share: { basis: 'parent', bp: 2500 } }] },
      '2026-11-15',
    );
    expect((await listBudgets(database, ws, '2026-11')).find((r) => r.categoryAccountId === child)!.planMinor).toBe(1_000_000);
    await removeBudget(database, ws, food, '2026-11', '2026-11-15');
    const left = (await listBudgets(database, ws, '2027-01')).find((r) => r.categoryAccountId === child)!;
    expect(left.amounts.map((a) => [a.amountMinor, a.share])).toEqual([
      [1_500_000, null],
      [1_000_000, null],
    ]);
    expect(left.planMinor).toBe(2_500_000);
  });

  it('saves a budget set the way it was before amounts as its one amount, keeping that amount’s id', async () => {
    const { database, ws, groceries } = await setup();
    await saveBudget(database, ws, { categoryAccountId: groceries, amountMinor: 100_000, frequency: 'weekly' }, '2026-11-15');
    const [only] = (await listBudgets(database, ws, '2026-11'))[0]!.amounts;
    expect(only).toMatchObject({ frequency: 'weekly', every: 1, amountMinor: 100_000, monthMinor: 500_000 });
    await saveBudget(database, ws, { categoryAccountId: groceries, amountMinor: 1_200_000, frequency: 'yearly' }, '2026-11-15');
    const row = (await listBudgets(database, ws, '2026-11'))[0]!;
    expect(row.amounts).toEqual([expect.objectContaining({ id: only!.id, frequency: 'months', every: 12, startsIn: null, monthMinor: 100_000 })]);
    expect(row.frequency).toBe('yearly');
    expect(row.amountAsSetMinor).toBe(1_200_000);
  });
});

/** A database stopped at 0137 with one budget of each shape, then brought up to date. */
async function backfilled() {
  executor = createNodeExecutor();
  const database = createDatabase(executor);
  await migrate(database, MIGRATIONS.filter((m) => m.version <= 137));
  const ws0 = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  const book = await personalBook(database, ws0);
  const ws = inBook(ws0, book.id);
  const categories = (await listAccounts(database, ws)).filter((a) => a.kind === 'expense' && a.subtype === 'category' && a.parentId !== null && !a.systemKey?.includes('uncategorised'));
  const [plain, weekly, everyThree, share, quarter, year] = categories.map((c) => c.id);
  await saveExpectedIncome(database, ws, 10_000_000);
  await saveBudget(database, ws, { categoryAccountId: plain!, amountMinor: 800_000 }, '2026-11-15');
  await saveBudget(database, ws, { categoryAccountId: weekly!, amountMinor: 100_000, frequency: 'weekly' }, '2026-11-15');
  await saveBudget(database, ws, { categoryAccountId: everyThree!, amountMinor: 1_000_000, frequency: 'weekly', everyWeeks: 3, startsOn: '2026-11-03' }, '2026-11-15');
  await saveBudget(database, ws, { categoryAccountId: share!, amountMinor: 1_000_000, share: { basis: 'take-home', bp: 1000 } }, '2026-11-15');
  await saveBudget(database, ws, { categoryAccountId: quarter!, amountMinor: 3_000_000, frequency: 'quarterly' }, '2026-11-15');
  await saveBudget(database, ws, { categoryAccountId: year!, amountMinor: 1_200_000, frequency: 'yearly' }, '2026-11-15');
  const before = new Map((await listBudgets(database, ws, '2026-11')).map((r) => [r.categoryAccountId, r]));
  expect(await database.db.values(sql`SELECT 1 FROM sqlite_master WHERE name = 'budget_amounts'`)).toEqual([]);
  expect(await migrate(database)).toEqual(MIGRATIONS.filter((m) => m.version > 137).map((m) => m.version));
  return { database, ws, before, ids: { plain: plain!, weekly: weekly!, everyThree: everyThree!, share: share!, quarter: quarter!, year: year! } };
}

describe('migration 0138: each budget becomes the one amount it is', () => {
  it('backfills one row per budget, under the budget’s own id, from each shape before', async () => {
    const { database, ids } = await backfilled();
    const rows = await database.db.values(sql`
      SELECT b.category_account_id, a.id = b.id, a.amount_minor, a.share_basis, a.share_bp, a.frequency, a.every_n, a.starts_on, a.starts_in
      FROM budget_amounts a JOIN budgets b ON b.id = a.budget_id`);
    const of = (id: string) => rows.find((r) => r[0] === id)!.slice(1);
    expect(rows).toHaveLength(6);
    expect(of(ids.plain)).toEqual([1, 800_000, null, null, 'monthly', null, null, null]);
    expect(of(ids.weekly)).toEqual([1, 100_000, null, null, 'weekly', 1, null, null]);
    expect(of(ids.everyThree)).toEqual([1, 1_000_000, null, null, 'weekly', 3, '2026-11-03', null]);
    expect(of(ids.share)).toEqual([1, 1_000_000, 'take-home', 1000, 'monthly', null, null, null]);
    expect(of(ids.quarter)).toEqual([1, 3_000_000, null, null, 'months', 3, null, null]);
    expect(of(ids.year)).toEqual([1, 1_200_000, null, null, 'months', 12, null, null]);
  });

  it('changes no month’s figure, nor what the sheet opens on', async () => {
    const { database, ws, before } = await backfilled();
    for (const month of ['2026-11', '2026-12', '2027-02']) {
      const after = await listBudgets(database, ws, month);
      expect(after).toHaveLength(6);
      for (const row of after) {
        const was = before.get(row.categoryAccountId)!;
        if (month === '2026-11') {
          expect([row.planMinor, row.amountMinor, row.frequency, row.amountAsSetMinor, row.everyWeeks, row.startsOn, row.share]).toEqual([
            was.planMinor,
            was.amountMinor,
            was.frequency,
            was.amountAsSetMinor,
            was.everyWeeks,
            was.startsOn,
            was.share,
          ]);
        }
        expect(row.amounts).toHaveLength(1);
      }
    }
  });
});

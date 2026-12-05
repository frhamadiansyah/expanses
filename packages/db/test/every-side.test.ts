import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  budgetSheetFor,
  createAccount,
  createDatabase,
  createWorkspace,
  inBook,
  listBudgets,
  listExpenseTemplates,
  migrate,
  MIGRATIONS,
  monthBillItems,
  personalBook,
  planBillsMonthly,
  saveBudgetAmounts,
  saveExpenseTemplate,
  type Database,
  type WorkspaceContext,
  yearlyBudgetFor,
} from '../src/index';
import { createNodeExecutor, type NodeExecutor } from '../src/node';

/*
 * P4 (owner, 5 Dec 2026): the Every list decides Monthly or Yearly. "every N months" (stored side 'monthly') is the
 * Monthly budget's — the whole amount in the months it falls in, its average on the Plan; "N times a year", and
 * everything set before 0151, the Yearly budget's. Invented names and figures.
 */

let executor: NodeExecutor | undefined;
afterEach(() => {
  executor?.close();
  executor = undefined;
  vi.useRealTimers();
});

async function open(upTo?: number): Promise<{ database: Database; ws: WorkspaceContext }> {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T12:00:00'));
  executor = createNodeExecutor();
  const database = createDatabase(executor);
  await migrate(database, upTo === undefined ? undefined : MIGRATIONS.filter((m) => m.version <= upTo));
  const created = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  return { database, ws: inBook(created, (await personalBook(database, created)).id) };
}

async function seed(database: Database, ws: WorkspaceContext) {
  const bank = (await createAccount(database, ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 30_000_000, openedOn: '2026-01-01' })).id;
  const pocket = (await createAccount(database, ws, { name: 'Pocket money', kind: 'expense', subtype: 'category', currency: null })).id;
  const dental = (await createAccount(database, ws, { name: 'Dental', kind: 'expense', subtype: 'category', currency: null })).id;
  const service = (await createAccount(database, ws, { name: 'Car service', kind: 'expense', subtype: 'category', currency: null })).id;
  // Set before P4: every 3 months from December, every 6 from January, a bill every 5 months.
  await saveBudgetAmounts(database, ws, { categoryAccountId: pocket, amounts: [{ amountMinor: 300_000, frequency: 'months', every: 3, startsIn: '2026-12' }] });
  await saveBudgetAmounts(database, ws, { categoryAccountId: dental, amounts: [{ amountMinor: 600_000, frequency: 'months', every: 6, startsIn: '2027-01' }] });
  const bill = await saveExpenseTemplate(database, ws, { name: 'Oil change', categoryAccountId: service, moneyAccountId: bank, amountMinor: 450_000, dayOfMonth: 10, repeat: 'months', repeatMonth: 12, repeatEvery: 5 });
  return { bank, pocket, dental, service, bill };
}

/** Every figure the Monthly and Yearly budgets read for December. */
async function figures(database: Database, ws: WorkspaceContext) {
  const sheet = await budgetSheetFor(database, ws, '2026-12');
  const plan = await planBillsMonthly(database, ws, { today: '2026-12-05' });
  const year = await yearlyBudgetFor(database, ws, '2027', '2026-12-05');
  const items = await monthBillItems(database, ws, { month: '2026-12', sheet, today: '2026-12-05' });
  return {
    caps: sheet.capsTotalMinor,
    spent: sheet.spendingActualMinor,
    yearlyBills: sheet.yearlyBillIds.length,
    yearlyCategories: sheet.yearlyCategoryIds.length,
    plan: plan.bills.map((bill) => [bill.name, bill.minor]),
    year: year.rows.map((row) => [row.name, row.yearMinor]),
    yearTotal: year.totalMinor,
    items: items.map((item) => [item.name, item.kind, item.minor]),
  };
}

describe('P4 on update day', () => {
  it('reads every figure the same before and after 0151: nothing moves', async () => {
    const { database, ws } = await open(149);
    await seed(database, ws);
    const before = await figures(database, ws);
    expect(await migrate(database)).toContain(151);
    expect(await figures(database, ws)).toEqual(before);
    // Everything set before reads as "N times a year": no side.
    expect((await listBudgets(database, ws, '2026-12')).flatMap((row) => row.amounts.map((amount) => amount.side ?? null))).toEqual([null, null]);
    expect((await listExpenseTemplates(database, ws)).map((bill) => bill.repeatSide ?? null)).toEqual([null]);
  });
});

describe('"every N months" is the Monthly budget’s', () => {
  it('a budget amount: the whole amount in the months it falls in, off the Yearly budget; back to "times a year", back on it', async () => {
    const { database, ws } = await open();
    const { pocket } = await seed(database, ws);
    expect((await budgetSheetFor(database, ws, '2026-12')).yearlyCategoryIds).toContain(pocket);
    await saveBudgetAmounts(database, ws, { categoryAccountId: pocket, amounts: [{ amountMinor: 300_000, frequency: 'months', every: 3, startsIn: '2026-12', side: 'monthly' }] });
    expect((await listBudgets(database, ws, '2026-12')).find((row) => row.categoryAccountId === pocket)?.amounts[0]?.side).toBe('monthly');
    const december = await budgetSheetFor(database, ws, '2026-12');
    expect(december.yearlyCategoryIds).not.toContain(pocket);
    // December is one of its months: 300.000; January is not: nothing.
    expect(december.capsTotalMinor).toBe(300_000);
    expect((await budgetSheetFor(database, ws, '2027-01')).capsTotalMinor).toBe(0);
    expect((await yearlyBudgetFor(database, ws, '2027', '2026-12-05')).rows.map((row) => row.name)).not.toContain('Pocket money');
    // The same amount saved again without saying: kept.
    const amountId = (await listBudgets(database, ws, '2026-12')).find((row) => row.categoryAccountId === pocket)!.amounts[0]!.id;
    await saveBudgetAmounts(database, ws, { categoryAccountId: pocket, amounts: [{ id: amountId, amountMinor: 330_000, frequency: 'months', every: 3, startsIn: '2026-12' }] });
    expect((await listBudgets(database, ws, '2026-12')).find((row) => row.categoryAccountId === pocket)?.amounts[0]?.side).toBe('monthly');
    await saveBudgetAmounts(database, ws, { categoryAccountId: pocket, amounts: [{ id: amountId, amountMinor: 330_000, frequency: 'months', every: 3, startsIn: '2026-12', side: null }] });
    expect((await budgetSheetFor(database, ws, '2026-12')).yearlyCategoryIds).toContain(pocket);
  });

  it('a bill: on the Plan at its average, due in full in its months, off the Yearly budget; "3 times a year" (every 4) is a repeat a budget takes', async () => {
    const { database, ws } = await open();
    const { bank, service, bill, dental } = await seed(database, ws);
    expect((await budgetSheetFor(database, ws, '2026-12')).yearlyBillIds).toContain(bill);
    await saveExpenseTemplate(database, ws, { id: bill, name: 'Oil change', categoryAccountId: service, moneyAccountId: bank, amountMinor: 450_000, dayOfMonth: 10, repeat: 'months', repeatMonth: 12, repeatEvery: 5, repeatSide: 'monthly' });
    expect((await listExpenseTemplates(database, ws)).find((row) => row.id === bill)?.repeatSide).toBe('monthly');
    const sheet = await budgetSheetFor(database, ws, '2026-12');
    expect(sheet.yearlyBillIds).not.toContain(bill);
    expect((await planBillsMonthly(database, ws, { today: '2026-12-05' })).bills.map((row) => [row.name, row.minor])).toEqual([['Oil change', 90_000]]);
    expect((await monthBillItems(database, ws, { month: '2026-12', sheet, today: '2026-12-05' })).map((item) => [item.name, item.minor])).toEqual([['Oil change', 450_000]]);
    // Made monthly: the side goes with it.
    await saveExpenseTemplate(database, ws, { id: bill, name: 'Oil change', categoryAccountId: service, moneyAccountId: bank, amountMinor: 450_000, dayOfMonth: 10, repeat: 'monthly' });
    expect((await listExpenseTemplates(database, ws)).find((row) => row.id === bill)?.repeatSide).toBeNull();
    await saveBudgetAmounts(database, ws, { categoryAccountId: dental, amounts: [{ amountMinor: 600_000, frequency: 'months', every: 4, startsIn: '2027-01' }] });
    expect((await yearlyBudgetFor(database, ws, '2027', '2026-12-05')).rows.find((row) => row.name === 'Dental')).toMatchObject({ dueMonths: ['2027-01', '2027-05', '2027-09'], yearMinor: 1_800_000 });
  });
});

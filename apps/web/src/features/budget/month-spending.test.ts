import { type BudgetLine, expenseLines } from '@expanses/core';
import { budgetSheetFor, createAccount, createDatabase, createWorkspace, inBook, listBudgets, migrate, personalBook, postTransaction, saveBudgetAmounts, saveExpectedIncome, saveExpenseTemplate } from '@expanses/db';
import { createNodeExecutor } from '@expanses/db/node';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boxFigure, boxSums, spendingBoxes } from './budget-boxes';
import { budgetGroups } from './budget-tree';
import { readMonthSpending } from './month-spending';

/*
 * A budget whose only amount is a yearly amount with its own old sinking fund (0140), never moved onto a bill (owner,
 * 5 Dec 2026, build 261): the Plan's Sinking funds lists it at its month's figure, but Spending read it at 0 — "0 of 0"
 * in the Government & taxes box — in the month its fund was set up in, where it marks nothing yet. It must read as a
 * set-aside line at the Plan's figure: Reserved 0 of it, Left all of it, in Budgeted and still to reserve on the gauge.
 * Built-in categories; every figure and name invented.
 */

let close: (() => void) | undefined;
afterEach(() => {
  close?.();
  close = undefined;
  vi.useRealTimers();
});

const TODAY = '2026-12-05';

async function setup() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
  const executor = createNodeExecutor();
  close = () => executor.close();
  const database = createDatabase(executor);
  await migrate(database);
  const base = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  const ws = inBook(base, (await personalBook(database, base)).id);
  const category = async (name: string) => (await database.db.values<[string]>(sql`SELECT id FROM accounts WHERE workspace_id = ${base.workspaceId} AND kind = 'expense' AND name = ${name}`))[0]![0];
  const [government, motor, land, education, tuition, protection, groceries] = await Promise.all(
    ['Government & taxes', 'Motor vehicle tax', 'Land & building tax', 'Education', 'Tuition fees', 'Protection', 'Groceries'].map(category),
  );
  const savings = (await createAccount(database, ws, { name: 'Harbour Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 9_000_000, openedOn: '2026-01-01' })).id;
  const fund = { accountId: savings };
  /** A budget's fund as a build before 4 Dec 2026 set it up: on 2 December, so its first mark is January's. */
  const yearly = (categoryAccountId: string, amountMinor: number, startsIn: string, more: Parameters<typeof saveBudgetAmounts>[2]['amounts'] = []) =>
    saveBudgetAmounts(database, ws, { categoryAccountId, amounts: [{ amountMinor, frequency: 'months', every: 12, startsIn, fund }, ...more] }, '2026-12-02');
  // Motor vehicle tax 3.120.000 due May: January to May, 624.000 a month. Land & building tax 480.000 due April: 120.000.
  await yearly(motor!, 3_120_000, '2027-05');
  await yearly(land!, 480_000, '2027-04');
  // A fund on a parent itself, beside a monthly amount: Education 2.000.000 a month and 1.800.000 due June (300.000).
  await yearly(education!, 1_800_000, '2027-06', [{ amountMinor: 2_000_000, frequency: 'monthly' }]);
  await saveBudgetAmounts(database, ws, { categoryAccountId: tuition!, amounts: [{ amountMinor: 1_500_000, frequency: 'monthly' }] }, '2026-12-02');
  // A fund on a parent with nothing else: Protection 900.000 due March (300.000).
  await yearly(protection!, 900_000, '2027-03');
  await saveBudgetAmounts(database, ws, { categoryAccountId: groceries!, amounts: [{ amountMinor: 3_000_000, frequency: 'monthly' }] }, '2026-12-02');
  await saveExpectedIncome(database, ws, 20_000_000);
  const read = async (month: string, today = TODAY) => {
    const sheet = await budgetSheetFor(database, ws, month);
    return { sheet, spending: await readMonthSpending(database, ws, { month, sheet, today, monthStart: 1 }) };
  };
  return { database, ws, government: government!, motor: motor!, land: land!, education: education!, protection: protection!, read };
}

const boxOf = (lines: readonly BudgetLine[], all: readonly BudgetLine[], own: Parameters<typeof spendingBoxes>[1], id: string) =>
  spendingBoxes(
    budgetGroups(lines, (line) => line.capMinor !== null, new Map()),
    own,
    lines,
    new Map(),
    all,
  ).find((box) => box.root.id === id)!;

describe('a budget’s own old sinking fund on Spending, in a month it marks nothing yet', () => {
  it('the Plan’s figure is its month: each a set-aside line, Reserved 0, Left all of it', async () => {
    const h = await setup();
    // What the Plan's Sinking funds says each sets aside a month (its first mark, before it begins).
    const plan = Object.fromEntries((await listBudgets(h.database, h.ws, '2026-12')).flatMap((row) => row.amounts.filter((amount) => amount.fund).map((amount) => [row.categoryAccountId, amount.fundRead!.planMinor])));
    expect(plan).toEqual({ [h.motor]: 624_000, [h.land]: 120_000, [h.education]: 300_000, [h.protection]: 300_000 });

    const { sheet, spending } = await h.read('2026-12');
    const lines = spending.bills.lines;
    expect(lines.get(h.motor)).toMatchObject({ capMinor: 624_000, spentMinor: 0, reservedMinor: 0, asideMinor: 624_000, leftMinor: 624_000, pendingMinor: 624_000 });
    expect(lines.get(h.land)).toMatchObject({ capMinor: 120_000, reservedMinor: 0, asideMinor: 120_000, leftMinor: 120_000 });
    // On the parent itself, beside its monthly 2.000.000 (and Tuition fees' 1.500.000 inside it).
    expect(lines.get(h.education)).toMatchObject({ capMinor: 2_300_000, reservedMinor: 0, asideMinor: 300_000, leftMinor: 2_300_000 });
    expect(lines.get(h.protection)).toMatchObject({ capMinor: 300_000, reservedMinor: 0, asideMinor: 300_000, leftMinor: 300_000 });

    // The Government & taxes box: 744.000 left of 744.000, its two lines.
    const box = boxOf(sheet.lines, sheet.allLines, spending.bills.own, h.government);
    expect(boxSums(box, lines)).toMatchObject({ capMinor: 744_000, spentMinor: 0, leftMinor: 744_000 });
  });

  it('the gauge: each in Budgeted and still to reserve, Left to spend as it was, nothing on the Yearly budget', async () => {
    const h = await setup();
    const { sheet, spending } = await h.read('2026-12');
    const funds = 624_000 + 120_000 + 300_000 + 300_000;
    // Budgeted: Groceries 3.000.000, Education 2.000.000 (Tuition fees inside it), the funds' months; none spent.
    expect(spending.reading).toMatchObject({ capsMinor: 5_000_000 + funds, spentMinor: 0, billsToPayMinor: funds, leftMinor: 5_000_000 });
    // Counted once: no fund's category is on the Yearly budget, and the sheet's own caps leave the month out.
    expect(sheet.yearlyCategoryIds).not.toContain(h.motor);
    expect(spending.bills.own).toEqual([]);
  });

  it('once it marks (January), the mark is the month, reserved by itself: Left 0, the gauge as the sheet reads it', async () => {
    const h = await setup();
    const { spending } = await h.read('2027-01');
    expect(spending.bills.lines.get(h.motor)).toMatchObject({ capMinor: 624_000, spentMinor: 0, reservedMinor: 624_000, asideMinor: 624_000, leftMinor: 0 });
    expect(spending.bills.lines.get(h.education)).toMatchObject({ capMinor: 2_300_000, reservedMinor: 300_000, leftMinor: 2_000_000 });
    // The marks are in the sheet's Budgeted and Spent already: nothing still to reserve.
    expect(spending.reading).toMatchObject({ billsToPayMinor: 0, leftMinor: 5_000_000 });
  });

  it('a month over in which it marked nothing shows nothing still to reserve', async () => {
    const h = await setup();
    const { spending } = await h.read('2026-12', '2027-01-03');
    expect(spending.bills.lines.get(h.motor)).toBeUndefined();
    expect(spending.reading.billsToPayMinor).toBe(0);
  });
});

/*
 * A1 (owner, 5 Dec 2026, mockup 2026-12-05-fund-fully-saved-3.html): a fund already holding its whole round reads "0 of"
 * the round's target, all of it reserved, the ring at 100% — a bill's own fund and a budget's old fund alike. The gauge
 * stays this month's: nothing of it in Budgeted, Spent or still to reserve. Built-in categories; invented figures.
 */
describe('A1: a fully saved fund on Spending', () => {
  async function saved() {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
    const executor = createNodeExecutor();
    close = () => executor.close();
    const database = createDatabase(executor);
    await migrate(database);
    const base = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
    const ws = inBook(base, (await personalBook(database, base)).id);
    const category = async (name: string) => (await database.db.values<[string]>(sql`SELECT id FROM accounts WHERE workspace_id = ${base.workspaceId} AND kind = 'expense' AND name = ${name}`))[0]![0]!;
    const [protection, health, government, land, groceries] = (await Promise.all(['Protection', 'Health insurance', 'Government & taxes', 'Land & building tax', 'Groceries'].map(category))) as [string, string, string, string, string];
    const bank = (await createAccount(database, ws, { name: 'Harbour Bank', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 20_000_000, openedOn: '2026-01-01' })).id;
    const savings = (await createAccount(database, ws, { name: 'Harbour Savings', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 9_000_000, openedOn: '2026-01-01' })).id;
    // Health insurance 1.200.000 a year, paid in March, its own fund already holding all of it; no budget over it.
    await saveExpenseTemplate(database, ws, { name: 'Health insurance', categoryAccountId: health, moneyAccountId: bank, amountMinor: 1_200_000, dayOfMonth: 15, repeat: 'yearly', repeatMonth: 3, fund: { accountId: savings, alreadySavedMinor: 1_200_000 } });
    // Land & building tax 480.000 due April, a budget's own old fund set up with all of it already saved.
    await saveBudgetAmounts(database, ws, { categoryAccountId: land, amounts: [{ amountMinor: 480_000, frequency: 'months', every: 12, startsIn: '2027-04', fund: { accountId: savings, openingMinor: 480_000 } }] }, '2026-12-02');
    await saveBudgetAmounts(database, ws, { categoryAccountId: groceries, amounts: [{ amountMinor: 3_000_000, frequency: 'monthly' }] }, '2026-12-02');
    await saveExpectedIncome(database, ws, 20_000_000);
    const read = async (month: string, today = TODAY) => {
      const sheet = await budgetSheetFor(database, ws, month);
      return { sheet, spending: await readMonthSpending(database, ws, { month, sheet, today, monthStart: 1 }) };
    };
    return { database, ws, bank, protection, health, government, land, read };
  }

  for (const month of ['2026-12', '2027-01']) {
    it(`${month}: each reads 0 of its round, full; the boxes "0 of" the target at 100%; the gauge this month’s alone`, async () => {
      const h = await saved();
      const { sheet, spending } = await h.read(month);
      // The bill's fund: its own line in Protection's box.
      expect(spending.bills.own).toEqual([
        { key: expect.any(String), billId: expect.any(String), kind: 'aside', name: 'Health insurance', categoryId: h.health, monthMinor: 1_200_000, usedMinor: 1_200_000, leftMinor: 0, share: 1, dueOn: null },
      ]);
      const protection = boxOf(sheet.lines, sheet.allLines, spending.bills.own, h.protection);
      expect(boxSums(protection, spending.bills.lines)).toEqual({ spentMinor: 1_200_000, capMinor: 1_200_000, leftMinor: 0, percent: 100 });
      expect(boxFigure(boxSums(protection, spending.bills.lines), (minor) => minor.toLocaleString('id-ID'))).toMatchObject({ over: false, fraction: 1, percent: '100%', ofLine: 'of 1.200.000' });
      // The budget's old fund: its budget's line, not "0 of 0".
      expect(spending.bills.lines.get(h.land)).toMatchObject({ capMinor: 480_000, spentMinor: 0, reservedMinor: 480_000, asideMinor: 480_000, leftMinor: 0, pendingMinor: 0 });
      const government = boxOf(sheet.lines, sheet.allLines, spending.bills.own, h.government);
      expect(boxSums(government, spending.bills.lines)).toEqual({ spentMinor: 480_000, capMinor: 480_000, leftMinor: 0, percent: 100 });
      // The gauge: Groceries alone — saved in earlier months, neither fund is this month's.
      expect(spending.reading).toMatchObject({ capsMinor: 3_000_000, spentMinor: 0, billsToPayMinor: 0, leftMinor: 3_000_000 });
    });
  }

  it('the month it is paid in still holds the round (paid from the fund); the next round reads as a normal month again', async () => {
    const h = await saved();
    vi.setSystemTime(new Date('2027-04-20T12:00:00'));
    await postTransaction(h.database, h.ws, { occurredOn: '2027-04-18', description: 'Land tax', lines: expenseLines({ categoryAccountId: h.land, paymentAccountId: h.bank, amountMinor: 480_000, currency: 'IDR' }) });
    const april = (await h.read('2027-04', '2027-04-20')).spending;
    expect(april.bills.lines.get(h.land)).toMatchObject({ capMinor: 480_000, spentMinor: 0, reservedMinor: 480_000, leftMinor: 0 });
    // May begins the next round: its mark is the month, reserved by itself, as any month a fund marks.
    vi.setSystemTime(new Date('2027-05-05T12:00:00'));
    const may = (await h.read('2027-05', '2027-05-05')).spending;
    expect(may.bills.lines.get(h.land)).toMatchObject({ capMinor: 40_000, reservedMinor: 40_000, asideMinor: 40_000, leftMinor: 0 });
  });
});


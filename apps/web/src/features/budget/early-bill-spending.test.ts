import { type BudgetLine, expenseLines, monthPeriod } from '@expanses/core';
import {
  budgetSheetFor,
  categoryTotalsIn,
  createAccount,
  createDatabase,
  createWorkspace,
  inBook,
  linkPurchaseToBill,
  migrate,
  personalBook,
  postTransaction,
  saveBudget,
  saveExpenseTemplate,
  setBookMonthStart,
  skipBill,
} from '@expanses/db';
import { createNodeExecutor } from '@expanses/db/node';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readMonthSpending } from './month-spending';

/*
 * A school fee paid early and linked afterwards (owner, 5 Dec 2026, build 263): months from the 25th, the bill moved
 * from out on the 30th to the 1st, December's bill (out 1 Dec) paid on the card on 14 Nov and November's on 26 Oct, both
 * linked to their months, October skipped. Budget › Spending's Tuition fees line, the gauge and Cashflow read December's
 * payment in December, November's in November. Built-in categories; every figure and name invented.
 */

let close: (() => void) | undefined;
afterEach(() => {
  close?.();
  close = undefined;
  vi.useRealTimers();
});

const TODAY = '2026-12-05';

function find(lines: readonly BudgetLine[], id: string): BudgetLine | undefined {
  for (const line of lines) {
    if (line.id === id) return line;
    const below = find(line.children, id);
    if (below) return below;
  }
  return undefined;
}
const BUDGET = 3_500_000;

async function setup() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
  const executor = createNodeExecutor();
  close = () => executor.close();
  const database = createDatabase(executor);
  await migrate(database);
  const base = await createWorkspace(database, { name: 'Personal', type: 'personal', baseCurrency: 'IDR' });
  const book = await personalBook(database, base);
  const ws = inBook(base, book.id);
  const tuition = (await database.db.values<[string]>(sql`SELECT id FROM accounts WHERE workspace_id = ${base.workspaceId} AND kind = 'expense' AND name = 'Tuition fees'`))[0]![0];
  const card = await createAccount(database, ws, { name: 'Kartu Melati', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
  await setBookMonthStart(database, ws, book.id, 25);
  const fields = { name: 'Sekolah Cendekia', categoryAccountId: tuition, moneyAccountId: card.id, amountMinor: 3_500_000, payByDay: 10 };
  const bill = await saveExpenseTemplate(database, ws, { ...fields, dayOfMonth: 30, startsMonth: '2026-10' });
  await skipBill(database, ws, bill, '2026-10');
  await saveBudget(database, ws, { categoryAccountId: tuition, amountMinor: BUDGET });
  for (const [occurredOn, billMonth, amountMinor] of [
    ['2026-10-26', '2026-11', 3_530_000],
    ['2026-11-14', '2026-12', 3_500_000],
  ] as const) {
    const id = await postTransaction(database, ws, { occurredOn, description: 'Sekolah Cendekia', lines: expenseLines({ categoryAccountId: tuition, paymentAccountId: card.id, amountMinor, currency: 'IDR' }) });
    await linkPurchaseToBill(database, ws, { templateId: bill, billMonth, transactionId: id, today: TODAY });
  }
  await saveExpenseTemplate(database, ws, { ...fields, id: bill, dayOfMonth: 1 });
  const read = async (month: string) => {
    const sheet = await budgetSheetFor(database, ws, month);
    const spending = await readMonthSpending(database, ws, { month, sheet, today: TODAY, monthStart: 25 });
    const { from, to } = monthPeriod(month, 25);
    const cashflow = (await categoryTotalsIn(database, ws, 'expense', from, to, { billMonths: true })).rows.find((row) => row.accountId === tuition)?.amountBaseMinor ?? 0;
    const line = find(sheet.lines, tuition)!;
    return { line: { capMinor: line.capMinor, spentMinor: line.totalMinor, leftMinor: (line.capMinor ?? 0) - line.totalMinor }, inside: spending.bills.lines.get(tuition), reading: spending.reading, cashflow };
  };
  return { read };
}

describe('a school fee paid early on the card and linked to its month', () => {
  it('December: the Tuition fees line is used up, the gauge spent it, Cashflow lists it', async () => {
    const h = await setup();
    const dec = await h.read('2026-12');
    // The bill is paid, so nothing is inside the line (`spendingBills`): the line reads the sheet's own figures.
    expect(dec.inside).toBeUndefined();
    expect(dec.line).toEqual({ capMinor: BUDGET, spentMinor: 3_500_000, leftMinor: 0 });
    expect(dec.reading).toMatchObject({ capsMinor: BUDGET, spentMinor: 3_500_000, billsToPayMinor: 0, leftMinor: 0 });
    expect(dec.cashflow).toBe(3_500_000);
  });

  it('November holds November’s bill only; January has nothing of it yet', async () => {
    const h = await setup();
    const nov = await h.read('2026-11');
    expect(nov.line).toMatchObject({ spentMinor: 3_530_000, leftMinor: -30_000 });
    expect(nov.cashflow).toBe(3_530_000);
    const jan = await h.read('2027-01');
    expect(jan.line).toMatchObject({ spentMinor: 0 });
    // January's bill (out 1 Jan) is still to pay: inside the line, all of it left.
    expect(jan.inside).toMatchObject({ spentMinor: 0, pendingMinor: 3_500_000 });
    expect(jan.cashflow).toBe(0);
  });
});

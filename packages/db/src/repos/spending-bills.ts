import { isoDate, monthPeriod } from '@expanses/core';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { type BudgetSheetResult, budgetSheetFor } from './budget-sheet';
import { listExpenseTemplates } from './expense-templates';
import { monthStartFor } from './month-start';
import { planBillsFor } from './planned-bills';
import { categoryLinesIn } from './reports';
import { reservedByBillMonth } from './set-aside-links';

/*
 * The month's bills as Budget › Spending shows them (owner, 5 Dec 2026, Option 1; design note 2026-12-05-set-aside-
 * spending.md): every bill of the Monthly budget by itself — the Plan's Fixed budget bills due in the month, and the
 * bills saving up in their own sinking fund, at what each fund puts aside this month (the Plan's Set aside). A bill of
 * the Yearly budget is never one. Read from the same readings Left to spend uses (`planBillsFor`), so the lines and the
 * gauge are one reckoning.
 */

/** One bill of the month, its occurrences added up (a bill by weeks comes several times). */
export interface MonthBillItem {
  key: string;
  billId: string;
  name: string;
  categoryId: string | null;
  /** A bill to pay this month, or a fund setting aside for a bill not monthly. */
  kind: 'bill' | 'aside';
  /** A bill: what its occurrences are planned to come to. An aside: what its fund puts aside this month. */
  minor: number;
  /** A bill: the soonest day still to pay, or its last due day when all are paid. Null for an aside. */
  dueOn: string | null;
  /** A bill: every occurrence of the month paid. */
  paid: boolean;
  /** A bill: what its payments in the month came to, by category, less what its own fund held of them. */
  paidMinor: Record<string, number>;
  /** An aside: what is linked to this month — transfers into the fund's account, or marked as already there (H5). */
  reservedMinor: number;
  /** An aside: the month it is linked under (the workspace month read). */
  month: string;
  /** A bill in another money than the workspace's (owner, 5 Dec 2026): its own figure for the month, shown beside ≈. */
  original?: { minor: number; currency: string } | null;
}

export async function monthBillItems(
  database: Database,
  ws: WorkspaceContext,
  input: { month: string; sheet?: BudgetSheetResult; today?: string },
): Promise<MonthBillItem[]> {
  const today = input.today ?? isoDate();
  const { month } = input;
  const startDay = await monthStartFor(database, ws);
  const { from, to } = monthPeriod(month, startDay);
  const sheet = input.sheet ?? (await budgetSheetFor(database, ws, month));
  const [planned, spent, templates, reserved] = await Promise.all([
    planBillsFor(database, ws, { month, today, sheet }),
    // As the sheet reads the month: each bill's payment in its bill's month, events as the workspace counts them.
    categoryLinesIn(database, ws, 'expense', from, to, { excludeEvents: !sheet.eventsInCaps, billMonths: true }),
    listExpenseTemplates(database, ws, { withArchived: true }),
    reservedByBillMonth(database, ws, month),
  ]);
  const nameOf = new Map(templates.map((bill) => [bill.id, bill.name]));
  const foreignOf = new Map(templates.flatMap((bill) => (bill.currency && bill.currency !== sheet.currency && bill.amountMinor !== null ? [[bill.id, { minor: bill.amountMinor, currency: bill.currency }] as const] : [])));
  const yearly = new Set(sheet.yearlyBillIds);
  // What each bill paid, by category: a line of one bill only (a payment of several is never guessed apart).
  const paidOf = new Map<string, Record<string, number>>();
  for (const line of spent.lines) {
    if (line.billIds.length !== 1) continue;
    const billId = line.billIds[0]!;
    const held = (paidOf.get(billId) ?? {}) as Record<string, number>;
    held[line.accountId] = (held[line.accountId] ?? 0) + line.amountBaseMinor;
    paidOf.set(billId, held);
  }
  for (const [billId, taken] of Object.entries(sheet.billFundTaken)) {
    const held = paidOf.get(billId);
    if (!held) continue;
    for (const [categoryId, minor] of Object.entries(taken)) held[categoryId] = (held[categoryId] ?? 0) - minor;
  }

  const items = new Map<string, MonthBillItem>();
  for (const bill of planned.bills) {
    if (bill.billId === null || bill.budgetFund || yearly.has(bill.billId) || bill.settled) continue;
    const name = nameOf.get(bill.billId) ?? bill.name;
    if (bill.id.startsWith('fund|')) {
      items.set(`${bill.billId}|aside`, {
        key: `${bill.billId}|aside`,
        billId: bill.billId,
        name,
        categoryId: bill.categoryId ?? null,
        kind: 'aside',
        minor: bill.minor,
        dueOn: null,
        paid: false,
        paidMinor: {},
        reservedMinor: reserved.get(bill.billId) ?? 0,
        month,
      });
      continue;
    }
    const key = `${bill.billId}|bill`;
    const held = items.get(key);
    const paid = Boolean(bill.paid);
    if (!held) {
      const foreign = foreignOf.get(bill.billId);
      items.set(key, { key, billId: bill.billId, name, categoryId: bill.categoryId ?? null, kind: 'bill', minor: bill.minor, dueOn: bill.dueOn, paid, paidMinor: paidOf.get(bill.billId) ?? {}, reservedMinor: 0, month, original: foreign ? { ...foreign } : null });
      continue;
    }
    if (held.original) held.original.minor += foreignOf.get(bill.billId)?.minor ?? 0;
    // Another occurrence of the same bill this month: one line, due on the soonest day still to pay (or, all paid, its last).
    held.minor += bill.minor;
    if (!paid && (held.paid || bill.dueOn < (held.dueOn ?? bill.dueOn))) held.dueOn = bill.dueOn;
    else if (paid && held.paid && bill.dueOn > (held.dueOn ?? '')) held.dueOn = bill.dueOn;
    held.paid = held.paid && paid;
  }
  // A month already over reads no bills still to come, so a set-aside reserved then is read from its links alone.
  if (to < today) {
    for (const [billId, minor] of reserved) {
      const key = `${billId}|aside`;
      if (items.has(key) || minor <= 0) continue;
      const bill = templates.find((row) => row.id === billId);
      if (!bill) continue;
      items.set(key, { key, billId, name: bill.name, categoryId: bill.categoryAccountId, kind: 'aside', minor, dueOn: null, paid: false, paidMinor: {}, reservedMinor: minor, month });
    }
  }
  return [...items.values()];
}

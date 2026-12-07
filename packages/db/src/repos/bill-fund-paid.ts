import { billMonthIn, type MonthStartDay } from '@expanses/core';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { listExpenseTemplates } from './expense-templates';
import { fundPaidRounds } from './sinking-funds';

/*
 * A bill's own sinking fund paying its round (ruling A, 4 Dec 2026): what the fund held is not the month's spending — the
 * months before set it aside — as a budget's fund paying the bills in its category is not; only what it did not hold is.
 * Read the one way by the Budget page (`budgetSheetFor`) and by Essential · Lifestyle · Debts & savings
 * (`essentialSplitIn`), so both take the same amount off the same payment.
 */

/** A round a bill's own fund paid, and what the fund held of it. */
export interface BillFundPaid {
  billId: string;
  heldMinor: number;
}

/**
 * The rounds bills' own sinking funds paid in each of `months`, each in the workspace month its bill comes out in
 * (`billMonthIn`): from the 25th, one out on 27 March is April's. Read with deleted bills too: a month already paid keeps
 * its reading. A fund in another money than `currency` is no fund here (review 3): its bill's payment is spent whole.
 */
export async function billFundPaidIn(
  database: Database,
  ws: WorkspaceContext,
  months: readonly string[],
  startDay: MonthStartDay,
  currency: string,
): Promise<Map<string, BillFundPaid[]>> {
  const out = new Map<string, BillFundPaid[]>(months.map((month) => [month, []]));
  if (months.length === 0) return out;
  const rounds = await fundPaidRounds(database.db, ws);
  if (rounds.size === 0) return out;
  const outDay = new Map((await listExpenseTemplates(database, ws, { withArchived: true })).map((bill) => [bill.id, bill.dayOfMonth]));
  for (const [round, held] of rounds) {
    if (held.currency !== currency) continue;
    const [billId, billMonth] = round.split('|') as [string, string];
    const day = outDay.get(billId);
    if (day === undefined) continue;
    for (const month of months) if (billMonthIn(month, day, startDay) === billMonth) out.get(month)!.push({ billId, heldMinor: held.heldMinor });
  }
  return out;
}

/**
 * What a fund holding `heldMinor` takes off its bill's payment, by category: each category's part of the payment in turn,
 * up to what the fund held. `skip`: a category whose part it never takes (one the reader leaves out whole).
 */
export function takenByBillFund(
  payment: readonly { accountId: string; amountBaseMinor: number }[],
  heldMinor: number,
  skip: (categoryId: string) => boolean = () => false,
): Map<string, number> {
  const taken = new Map<string, number>();
  let left = heldMinor;
  for (const row of payment) {
    if (left <= 0 || row.amountBaseMinor <= 0 || skip(row.accountId)) continue;
    const take = Math.min(left, row.amountBaseMinor);
    left -= take;
    taken.set(row.accountId, (taken.get(row.accountId) ?? 0) + take);
  }
  return taken;
}

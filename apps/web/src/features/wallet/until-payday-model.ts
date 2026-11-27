import { dayMonth, ordinal, type PaydayPotSource, type PaydayRow, type PaydayWeekend } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { countsInOrOut, type ListRow } from '../transactions/list-model';

/*
 * Until payday on the phone: the period's Cashflow rows read as the pot reads them (`untilPayday` in core does the sums).
 * Counted is what Cashflow counts — the same rule (`countsInOrOut`), so transfers between own accounts, card payments,
 * corrections and lending are out here exactly as they are there — less a bill's payment and a trip's while those
 * switches are on (core's `countsAgainstPot`).
 */

/** The salary category and everything filed under it: income that is the pay itself, never side income. */
export function salaryCategoryIds(accounts: readonly Pick<AccountRow, 'id' | 'parentId' | 'systemKey' | 'kind'>[]): Set<string> {
  const ids = new Set(accounts.filter((account) => account.kind === 'income' && account.systemKey === 'income.salary').map((account) => account.id));
  let grew = true;
  while (grew) {
    grew = false;
    for (const account of accounts) {
      if (account.parentId && ids.has(account.parentId) && !ids.has(account.id)) {
        ids.add(account.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** A row the pot reads, with the list row it came from (for its name, category and account on the page). */
export type PotRow = PaydayRow & { row: ListRow };

/** Whether a row is a bill's payment: linked to a recurring bill's month. */
const isBillPayment = (row: ListRow) => Boolean(row.tx && (row.tx.billMonth || (row.tx.bills?.length ?? 0) > 0 || row.tx.notMonthlyBill));

/**
 * The period's rows as the pot reads them: what Cashflow counts, recorded and not deleted or left out, each with its date,
 * its spending and income, and whether it is a bill's, a trip's or the salary. `idOf` gives a recorded row the id its
 * addition to the pot is kept by (its lineage, the same on both phones).
 */
export function potRowsOf(
  rows: readonly ListRow[],
  salary: ReadonlySet<string>,
  idOf: (transactionId: string) => string = (id) => id,
  /** Categories whose budget's sinking fund pays this month: their spending is the fund's, left out as a bill's is. */
  fundCategories: ReadonlySet<string> = new Set(),
): PotRow[] {
  return rows
    .filter((row) => row.kind === 'tx' && !row.deleted && !row.excluded && !row.sharedTransfer && row.date !== '' && countsInOrOut(row))
    .map((row) => ({
      id: row.tx ? idOf(row.tx.id) : row.id,
      on: row.date,
      spentMinor: row.spentMinor,
      earnedMinor: row.earnedMinor,
      bill: isBillPayment(row) || (row.categoryId !== null && fundCategories.has(row.categoryId)),
      event: Boolean(row.tx?.eventId ?? row.eventId),
      salary: row.type === 'income' && row.categoryId !== null && salary.has(row.categoryId),
      row,
    }));
}

export interface SpentGroup {
  key: string;
  categoryId: string | null;
  name: string;
  totalMinor: number;
}

/** What was spent from the pot, by category, the largest first; a fee with no category of its own reads "Fees". */
export function spentByCategory(counted: readonly PotRow[]): SpentGroup[] {
  const groups = new Map<string, SpentGroup>();
  for (const each of counted) {
    const categoryId = each.row.categoryId;
    const key = categoryId ?? 'fees';
    const group = groups.get(key) ?? { key, categoryId, name: categoryId ? (each.row.categoryName ?? 'Uncategorised') : 'Fees', totalMinor: 0 };
    group.totalMinor += each.spentMinor;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.totalMinor - a.totalMinor || a.name.localeCompare(b.name));
}

/** How many category rows the page shows before "N more". */
export const SPENT_SHOWN = 4;

/** "11 days left until payday", "1 day left until payday". */
export const daysLeftLine = (days: number) => `${days} ${days === 1 ? 'day' : 'days'} left until payday`;

export const WEEKEND_LABELS: Record<PaydayWeekend, string> = { before: 'Friday before', after: 'Monday after', same: 'Same day' };

/** The Pot row's choice (0137): typed once, or left after the plan. */
export const POT_SOURCE_LABELS: Record<PaydayPotSource, string> = { manual: 'Manual', automatic: 'Automatic' };

/** "25th", the payday as its settings row shows it. */
export const paydayLabel = (day: number) => ordinal(day);

/** The strip's two ends: the period's first day and its last. */
export const stripEnds = (from: string, to: string): [string, string] => [dayMonth(from), dayMonth(to)];

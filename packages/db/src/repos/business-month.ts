import type { CountsAs } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { inBook, type WorkspaceContext } from '../context';
import type { Database } from '../database';
import { countsAsOf } from './category-counts';
import { paidBack } from './reimbursement';
import { categoryTotalsIn } from './reports';

export interface BusinessMonth {
  income: { categoryId: string; name: string; colourKey: string | null; minor: number; countsAs: CountsAs | null }[];
  reimbursedMinor: number;
  /** False for a workspace that reads in another currency than the owner's base: it pays nothing back (`paidBack`). */
  reimbursable: boolean;
  expenses: { categoryId: string; groupId: string; groupName: string; name: string; minor: number; countsAs: CountsAs }[];
  /** All months, pass-through categories only: Client payments in, Client purchases out. */
  clientMoney: { inMinor: number; outMinor: number };
}

/** The last day of 'YYYY-MM'. */
function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/**
 * A Business workspace's month (or any stretch given as `{ from, to }`, as Cashflow's other periods are): income by category, costs under their top-level group with what each counts as, what
 * was paid back to the owner, and (over all months) the pass-through money that is the clients', not profit.
 * Refunds net against their category, as every spending sum does.
 */
export async function businessMonth(
  database: Database,
  ws: WorkspaceContext,
  bookId: string,
  month: string | { from: string; to: string },
): Promise<BusinessMonth> {
  const at = inBook(ws, bookId);
  const { from, to } = typeof month === 'string' ? monthRange(month) : month;
  const [incomeRows, expenseRows, allIncome, allExpense, back] = await Promise.all([
    categoryTotalsIn(database, at, 'income', from, to),
    categoryTotalsIn(database, at, 'expense', from, to),
    categoryTotalsIn(database, at, 'income', '0000-01-01', '9999-12-31'),
    categoryTotalsIn(database, at, 'expense', '0000-01-01', '9999-12-31'),
    paidBack(database, ws, bookId, { from, to }),
  ]);
  const ids = [...new Set([...incomeRows.rows, ...expenseRows.rows, ...allIncome.rows, ...allExpense.rows].map((row) => row.accountId))];
  const counts = await countsAsOf(database, ws, ids);
  const info = new Map<string, { name: string; parentId: string | null; key: string | null }>();
  const parents = new Map<string, { name: string; parentId: string | null; key: string | null }>();
  if (ids.length > 0) {
    const rows = await database.db.values<[string, string, string | null, string | null]>(sql`
      WITH RECURSIVE chain(id, name, parent_id, system_key) AS (
        SELECT id, name, parent_id, system_key FROM accounts WHERE workspace_id = ${ws.workspaceId} AND id IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
        UNION
        SELECT a.id, a.name, a.parent_id, a.system_key FROM accounts a JOIN chain c ON a.id = c.parent_id)
      SELECT id, name, parent_id, system_key FROM chain`);
    for (const [id, name, parentId, key] of rows) parents.set(id, { name, parentId, key });
  }
  for (const id of ids) info.set(id, parents.get(id) ?? { name: '', parentId: null, key: null });
  const topOf = (id: string): string => {
    let at = id;
    for (let hops = 0; hops < 10; hops++) {
      const parent = parents.get(at)?.parentId;
      if (!parent || !parents.has(parent)) break;
      at = parent;
    }
    return at;
  };

  const income = incomeRows.rows
    .filter((row) => counts.get(row.accountId) !== 'pass_through')
    .map((row) => ({
      categoryId: row.accountId,
      name: info.get(row.accountId)!.name,
      colourKey: parents.get(topOf(row.accountId))?.key ?? null,
      minor: row.amountBaseMinor,
      countsAs: counts.get(row.accountId) ?? null,
    }));
  const expenses = expenseRows.rows
    .filter((row) => counts.get(row.accountId) !== 'pass_through')
    .map((row) => {
      const groupId = topOf(row.accountId);
      return {
        categoryId: row.accountId,
        groupId,
        groupName: parents.get(groupId)?.name ?? '',
        name: info.get(row.accountId)!.name,
        minor: row.amountBaseMinor,
        countsAs: counts.get(row.accountId) ?? ('opex' as CountsAs),
      };
    });
  const sumPass = (rows: { accountId: string; amountBaseMinor: number }[]) =>
    rows.filter((row) => counts.get(row.accountId) === 'pass_through').reduce((sum, row) => sum + row.amountBaseMinor, 0);
  return { income, reimbursedMinor: back.paidBackMinor, reimbursable: back.reimbursable, expenses, clientMoney: { inMinor: sumPass(allIncome.rows), outMinor: sumPass(allExpense.rows) } };
}

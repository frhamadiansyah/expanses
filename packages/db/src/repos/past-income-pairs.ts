import { sql } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { SPENDABLE_SUBTYPES } from './accounts';
import { pairPastIncomeTx, voidTransactionTx } from './ledger';
import { contextOf, listWorkspaces } from './workspaces';

/**
 * Bond coupons and dividends recorded before 8 Dec 2026 (owner, 8 Dec 2026): one paid into a money account dated
 * before that account's start day was added to its balance, though the opening balance already held it. Each such
 * income still standing gets the balancing pair a new one gets (`writeTradeTx`), so the account drops back to what was
 * counted, while the income keeps counting everywhere it did. Run on open (after a pull with the owner's devices
 * linked), and again on every open: what already has its pair is left alone, so asking twice posts nothing more, and a
 * coupon an older build on another device records later is put right at the next open. The pair's id is named by the
 * income's (`pairPastIncomeTx`), so two linked devices that both put one right hold a single pair.
 *
 * Beside it, a pair left posted beside an income trade's transaction that is no longer posted (a device that paired
 * it while another deleted or edited it, the two rows meeting later) is taken away: it would hold the account down
 * by money that is not there. Answers how many pairs were posted.
 */
export async function pairPastIncomeTrades(database: Database, ws: WorkspaceContext): Promise<number> {
  const db = database.db;
  const [table] = await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'investment_trades'`);
  if (!table) return 0;
  const spendable = sql.join(
    SPENDABLE_SUBTYPES.map((subtype) => sql`${subtype}`),
    sql`, `,
  );
  // An income trade still standing, paid into a money account, dated before that account's own first day at the
  // latest it could start (its creation), with no pair beside it: the few the start day rule is then asked about.
  const candidates = await db.values<[string]>(sql`
    SELECT DISTINCT t.id FROM investment_trades r
    JOIN transactions t ON t.id = r.transaction_id
    JOIN accounts a ON a.id = r.cash_account_id
    WHERE r.workspace_id = ${ws.workspaceId} AND r.status = 'active' AND r.kind = 'income'
      AND t.status = 'posted' AND a.kind = 'asset' AND a.subtype IN (${spendable})
      AND NOT EXISTS (SELECT 1 FROM transactions s WHERE s.workspace_id = ${ws.workspaceId} AND s.status = 'posted'
                      AND s.external_ref = 'before-app:' || t.id)
    ORDER BY t.occurred_on, t.id`);
  const orphans = await db.values<[string]>(sql`
    SELECT p.id FROM transactions p
    JOIN transactions t ON p.external_ref = 'before-app:' || t.id
    WHERE p.workspace_id = ${ws.workspaceId} AND p.status = 'posted' AND t.status <> 'posted'
      AND t.id IN (SELECT transaction_id FROM investment_trades WHERE workspace_id = ${ws.workspaceId} AND kind = 'income' AND transaction_id IS NOT NULL)
      AND p.id IN (SELECT e.transaction_id FROM entries e JOIN accounts x ON x.id = e.account_id WHERE x.system_key = 'before_the_app')`);
  if (candidates.length === 0 && orphans.length === 0) return 0;
  let paired = 0;
  for (const [pairId] of orphans) {
    await database.transaction(async (tx) => {
      const [still] = await tx.values(sql`SELECT 1 FROM transactions WHERE id = ${pairId} AND status = 'posted'`);
      if (still) await voidTransactionTx(tx, ws, pairId);
    });
  }
  for (const [transactionId] of candidates) {
    // Read again inside the write (`pairPastIncomeTx`): still posted, still no pair, still before the start day.
    if (await database.transaction((tx) => pairPastIncomeTx(tx, ws, transactionId))) paired += 1;
  }
  return paired;
}

/** `pairPastIncomeTrades` in every workspace: on open, or after a pull with the owner's devices linked. */
export async function pairPastIncomeTradesEverywhere(database: Database): Promise<number> {
  let paired = 0;
  for (const workspace of await listWorkspaces(database)) paired += await pairPastIncomeTrades(database, contextOf(workspace));
  return paired;
}

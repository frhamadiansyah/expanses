import { balancesAfter, moveOf } from '../accounts/account-desk-model';
import type { RowType } from './list-model';

/*
 * The Mac Cashflow table's Balance column (A4, owner 2026-12-02): what the account a row was paid from (or into) held
 * right after that row — a bank statement's running balance. Worked out exactly as the account page's own Balance column
 * is (`DesktopAccount`): the account's rows as the list reads them (`buildRows`, newest first, a day's rows in the order
 * they were put in), each one's move on the account (`moveOf`), rows that moved it by nothing left out, walked back
 * from today's balance (`balancesAfter`). Nothing is stored.
 */

/** The key a row's running balance is found by: its transaction and the account it is read on. */
export const balanceKey = (txId: string, accountId: string) => `${txId}|${accountId}`;

/** A row as the walk reads it: the list's own row, in the list's order. */
export interface WalkRow {
  date: string;
  type: RowType;
  tx?: { id: string; entries: readonly { accountId: string; amountMinor: number }[] };
}

/**
 * Every row's balance after it on each account asked about, by `balanceKey`. `rows` are the list's, newest first;
 * `today` is each account's balance now, debit-positive (a card owed below zero).
 */
export function accountBalancesAfter(rows: readonly WalkRow[], accountIds: readonly string[], today: Readonly<Record<string, number>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const accountId of accountIds) {
    const ids = new Set([accountId]);
    const moves = rows.flatMap((row) => {
      if (!row.tx) return [];
      const minor = moveOf(row.tx, ids);
      return minor === 0 ? [] : [{ id: row.tx.id, on: row.date, minor, type: row.type }];
    });
    for (const [txId, after] of balancesAfter(moves, today[accountId] ?? 0)) out.set(balanceKey(txId, accountId), after);
  }
  return out;
}

/**
 * The money account a row's Balance is read on: the first of its accounts that holds money (a bank, a wallet, a card).
 * A category is never one.
 */
export function balanceAccountOf(accountIds: readonly string[], kindOf: (id: string) => string | undefined): string | null {
  return (
    accountIds.find((id) => {
      const kind = kindOf(id);
      return kind === 'asset' || kind === 'liability';
    }) ?? null
  );
}

/*
 * The Mac Cashflow table's Balance column (A4, owner 2026-12-02): what the account a row was paid from (or into) held
 * right after that row — a bank statement's running balance. Worked out from what is already kept: the account's
 * balance today, walked back through every posted row on it, newest first (the account page's "Balance" column does
 * the same, `balancesAfter`). Nothing is stored.
 */

/** One posted row's move on one account: signed, debit-positive (money into a bank account is positive). */
export interface BalanceMove {
  txId: string;
  accountId: string;
  minor: number;
}

/** The key a row's running balance is found by: its transaction and the account it is read on. */
export const balanceKey = (txId: string, accountId: string) => `${txId}|${accountId}`;

/**
 * Every move's balance after it, by `balanceKey`. `moves` are newest first (the ledger's list order, a day's rows in
 * the order they were put in), and `today` is each account's balance now, debit-positive.
 */
export function runningBalances(moves: readonly BalanceMove[], today: Readonly<Record<string, number>>): Map<string, number> {
  const after = new Map<string, number>();
  const now: Record<string, number> = {};
  for (const move of moves) {
    const held = now[move.accountId] ?? today[move.accountId] ?? 0;
    after.set(balanceKey(move.txId, move.accountId), held);
    now[move.accountId] = held - move.minor;
  }
  return after;
}

/** The moves a list of transactions makes on the accounts asked about: one per transaction and account, its lines summed. */
export function movesOn(txs: readonly { id: string; entries: readonly { accountId: string; amountMinor: number }[] }[], accountIds: ReadonlySet<string>): BalanceMove[] {
  const moves: BalanceMove[] = [];
  for (const tx of txs) {
    const sums = new Map<string, number>();
    for (const entry of tx.entries) if (accountIds.has(entry.accountId)) sums.set(entry.accountId, (sums.get(entry.accountId) ?? 0) + entry.amountMinor);
    for (const [accountId, minor] of sums) moves.push({ txId: tx.id, accountId, minor });
  }
  return moves;
}

/**
 * The money account a row's Balance is read on: the first of its accounts that holds money (a bank, a wallet, a card).
 * A category is never one.
 */
export function balanceAccountOf(accountIds: readonly string[], kindOf: (id: string) => string | undefined): string | null {
  return accountIds.find((id) => {
    const kind = kindOf(id);
    return kind === 'asset' || kind === 'liability';
  }) ?? null;
}

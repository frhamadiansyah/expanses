import { type AccountRow, listTransactions, ownerScope } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useApp } from '../../app/context';
import { useBalances } from '../../lib/queries';
import { buildRows, type ListRow } from './list-model';
import { accountBalancesAfter, balanceAccountOf, balanceKey } from './running-balance';

/** A row's Balance: what its money account held right after it, in that account's currency (undefined while being read). */
export interface RowBalance {
  minor: number;
  currency: string;
}

/** As many rows as the account page reads: enough for years of one account. */
const READ_LIMIT = 20_000;

/**
 * The Balance column's figures (A4): read only while the column is shown, filtered on or exported. Every posted row on
 * the rows' money accounts from the oldest row shown on — owner-wide, as the account page reads them, future-dated rows
 * included since the balance counts them — walked back from today's balance exactly as the account page's Balance column is (`accountBalancesAfter`). The walk is made once
 * per read, not once per row or render.
 */
export function useRunningBalances(rows: readonly ListRow[], accounts: readonly AccountRow[], enabled: boolean): (row: ListRow) => RowBalance | null | undefined {
  const { database, ws } = useApp();
  const byId = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);
  const kindOf = (id: string) => byId.get(id)?.kind;
  const accountOf = (row: ListRow) => (row.kind === 'tx' && row.tx && !row.deleted ? balanceAccountOf(row.accountIds, kindOf) : null);
  const ids = enabled ? [...new Set(rows.map(accountOf).filter((id): id is string => !!id))].sort() : [];
  const idsKey = ids.join(',');
  const from = rows.reduce((least, row) => (row.date && row.date < least ? row.date : least), '9999-12-31');
  const balances = useBalances(undefined, enabled && ids.length > 0);
  const history = useQuery({
    queryKey: ['desk-running-balance', ws.workspaceId, idsKey, from],
    enabled: enabled && ids.length > 0,
    queryFn: () => listTransactions(database, ownerScope(ws), { accountIds: ids, from, limit: READ_LIMIT }),
  });
  const after = useMemo(
    // The account page's own reading of the rows (`buildRows`): the same rows, in the same order, as its Balance column.
    () => (history.data && balances.data ? accountBalancesAfter(buildRows(history.data, [], accounts, []), idsKey.split(','), balances.data) : null),
    [history.data, balances.data, idsKey, accounts],
  );
  if (!enabled || ids.length === 0) return () => null;
  // Still being read: undefined, so a Balance filter lets every row through rather than hiding them all.
  if (!after) return () => undefined;
  return (row) => {
    const accountId = accountOf(row);
    if (!accountId || !row.tx) return null;
    const minor = after.get(balanceKey(row.tx.id, accountId));
    if (minor === undefined) return null;
    return { minor, currency: byId.get(accountId)?.currency ?? ws.baseCurrency };
  };
}

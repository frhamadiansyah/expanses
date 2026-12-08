import { isoDate } from '@expanses/core';
import { listCountedFrom, listTransactions, openingsOf, ownerScope } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useApp } from '../../app/context';
import { daysBefore } from './balance-series';
import { useRatesBehind, useStoredRates } from '../../lib/queries';

/**
 * Rates this device already holds for a day — never fetched just because a screen opened (see `useStoredRates`).
 *
 * `behind`: the Net worth lists (Assets, Liabilities) read their own rows' rates as Net worth's sheet and the partner's
 * rows do (`useRatesBehind`): the held rate at once, today's fetched behind it, and the list re-read once it is saved —
 * so this phone's own figures, its sheet and what its partner is sent all end on one rate (owner, 8 Dec 2026).
 */
export function useHeldRates(currencies: readonly string[], onDate: string = isoDate(), { behind = false }: { behind?: boolean } = {}) {
  const { ws } = useApp();
  const stored = useStoredRates();
  const fetched = useRatesBehind();
  const codes = [...new Set(currencies)].filter((code) => code && code !== ws.baseCurrency).sort();
  return useQuery({
    queryKey: ['held-rates', ws.workspaceId, onDate, codes.join(','), behind ? 'behind' : 'stored'],
    queryFn: () => (behind ? fetched(codes, onDate) : stored(codes, onDate)),
  });
}

export function useOpenings(accountIds: readonly string[]) {
  const { database, ws } = useApp();
  const ids = [...accountIds].sort();
  return useQuery({ queryKey: ['openings', ws.workspaceId, ids.join(',')], queryFn: () => openingsOf(database, ws, ids) });
}

/** The "As of" day each account opened at nothing was given (0107), by account id. */
export function useCountedFrom() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['counted-from', ws.workspaceId], queryFn: () => listCountedFrom(database, ws) });
}

/**
 * The day an account's balance is counted from: its opening entry's date; or — an account opened at nothing has no
 * opening entry — the day chosen for it (`counted_from`), else the day it was added. A purchase dated before it
 * starts out as a past purchase.
 */
export function useOpeningDay(account: { id: string; createdAt?: string | null } | undefined | null): string | null {
  const openings = useOpenings(account ? [account.id] : []);
  const counted = useCountedFrom();
  if (!account) return null;
  const opened = openings.data?.[account.id]?.occurredOn;
  if (opened) return opened;
  if (!openings.isSuccess || !counted.isSuccess) return null;
  return counted.data[account.id] ?? (account.createdAt ? account.createdAt.slice(0, 10) : null);
}

/**
 * `useOpeningDay` for several accounts at once — Add asset's purchases each name their own. `ready` is false until
 * every day can be read, so a screen does not decide a purchase is not past while the days are still loading.
 */
export function useOpeningDays(list: readonly ({ id: string; createdAt?: string | null } | undefined)[]): {
  ready: boolean;
  of: (account: { id: string; createdAt?: string | null }) => string | null;
} {
  const ids = [...new Set(list.flatMap((account) => (account ? [account.id] : [])))];
  const openings = useOpenings(ids);
  const counted = useCountedFrom();
  const ready = openings.isSuccess && counted.isSuccess;
  return {
    ready,
    of: (account) => openings.data?.[account.id]?.occurredOn ?? (ready ? (counted.data[account.id] ?? (account.createdAt ? account.createdAt.slice(0, 10) : null)) : null),
  };
}

/** How many rows an account's page lists under Recent; See all opens the rest in the ledger. */
export const RECENT_LIMIT = 5;

/**
 * The last few transactions touching any of these accounts — an account, or every pocket of one.
 *
 * Owner-wide, as the account's own history on Transactions is: an account is the owner's, not a workspace's, and a
 * Recent that left out what another workspace spent from it would not agree with the balance printed above it.
 */
export function useRecentTransactions(accountIds: readonly string[]) {
  const { database, ws } = useApp();
  const ids = [...accountIds].sort();
  return useQuery({
    queryKey: ['account-recent', ws.workspaceId, ids.join(',')],
    enabled: ids.length > 0,
    // More than are shown: the opening balance rows (how the books were started, a row per pocket) are left out of Recent
    // and must not use up its places.
    queryFn: () => listTransactions(database, ownerScope(ws), { accountIds: ids, limit: RECENT_LIMIT * 6 }),
  });
}

/** How many days an account's line walks back: the month its card reads. */
export const LINE_DAYS = 30;

/**
 * What moved in and out of each of these accounts on each of the last `LINE_DAYS` days, in each account's own
 * currency: the steps its line walks back through from today's balance. Owner-wide, as Recent is, so the line agrees
 * with the balance above it.
 */
export function useAccountFlows(accountIds: readonly string[]) {
  const { database, ws } = useApp();
  const ids = [...accountIds].sort();
  const today = isoDate();
  return useQuery({
    queryKey: ['account-line-flows', ws.workspaceId, today, ids.join(',')],
    enabled: ids.length > 0,
    queryFn: async () => {
      const wanted = new Set(ids);
      const rows = await listTransactions(database, ownerScope(ws), { accountIds: ids, from: daysBefore(today, LINE_DAYS), to: today });
      return rows.flatMap((row) =>
        row.entries.filter((entry) => wanted.has(entry.accountId)).map((entry) => ({ accountId: entry.accountId, on: row.occurredOn, minor: entry.amountMinor })),
      );
    },
  });
}

import { isoDate } from '@expanses/core';
import {
  type AccountRow,
  goalDueOf,
  goalHistory,
  listGoalKeptIn,
  reserveGoalMonths,
  goalShareOf,
  goalSharesOf,
  privateCopyOf,
  goalShareTargets,
  goalLinksFor,
  goalPlansFor,
  goalWholeness,
  isSetAsideHolder,
  listEarmarks,
  listGoalCalculators,
  listDraws,
  listGoals,
  setAsideChoiceOf,
  setAsideView,
  setAsideViews,
} from '@expanses/db';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useApp } from '../../app/context';
import { moneyHolders, useAccounts } from '../../lib/queries';
import { useAssetProfiles } from '../networth/queries';
import { keptGoalFor } from './goal-monthly';

export function useGoals() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['goals', ws.workspaceId], queryFn: () => listGoals(database, ws) });
}

export function useGoalPlans(date?: string) {
  const { database, ws } = useApp();
  const onDate = date ?? isoDate();
  return useQuery({ queryKey: ['goal-plans', ws.workspaceId, onDate], queryFn: () => goalPlansFor(database, ws, onDate) });
}

export function useGoalLinks(date?: string) {
  const { database, ws } = useApp();
  const onDate = date ?? isoDate();
  return useQuery({ queryKey: ['goal-links', ws.workspaceId, onDate], queryFn: () => goalLinksFor(database, ws, onDate) });
}

export function useEarmarks() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['goal-earmarks', ws.workspaceId], queryFn: () => listEarmarks(database, ws) });
}

export function useGoalCalculators() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['goal-calculators', ws.workspaceId], queryFn: () => listGoalCalculators(database, ws) });
}

/** One account's promises, shared out — an edit passes itself so it asks about the account as if it were not there. */
export function useSetAsideView(accountId: string | null, excludeTransactionId: string | null = null) {
  const { database, ws } = useApp();
  return useQuery({
    queryKey: ['set-aside-view', ws.workspaceId, accountId, excludeTransactionId],
    queryFn: () => setAsideView(database, ws, accountId!, { date: isoDate(), excludeTransactionId }),
    enabled: !!accountId,
  });
}

export function useSetAsideViews() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['set-aside-views', ws.workspaceId], queryFn: () => setAsideViews(database, ws, { date: isoDate() }) });
}

export function useSetAsideChoiceOf(transactionId: string | null) {
  const { database, ws } = useApp();
  return useQuery({
    queryKey: ['set-aside-choice', ws.workspaceId, transactionId],
    queryFn: () => setAsideChoiceOf(database, ws, transactionId!),
    enabled: !!transactionId,
  });
}

export function useGoalWholeness() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['goal-wholeness', ws.workspaceId], queryFn: () => goalWholeness(database, ws, isoDate()) });
}

/** Every goal's whole history: the card shows the newest six and reads its funded window from all of it (`cardHistory`). */
export function useGoalHistory() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['goal-history', ws.workspaceId], queryFn: () => goalHistory(database, ws, isoDate(), { limit: null }) });
}

/** Every recorded draw on a goal — the goal card reads which borrows were taken from a whole goal. */
export function useDraws() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['goal-draws', ws.workspaceId], queryFn: () => listDraws(database, ws, isoDate()) });
}

/**
 * The server's own rule (`canHoldSetAside`), asked synchronously so the form knows whether to offer a move. A pocket
 * parent holds no money of its own, so it is never offered (`moneyHolders` leaves it out; ruling I5).
 */
export function useCanHold(): (accountId: string) => boolean {
  const accounts = useAccounts().data ?? [];
  const profiles = useAssetProfiles().data ?? [];
  return (accountId) => canHoldOf(accounts, profiles, accountId);
}

/** `useCanHold`'s rule on plain rows, so it can be tested without a screen. */
export function canHoldOf(accounts: readonly AccountRow[], profiles: readonly { accountId: string; planGroup: string | null }[], accountId: string): boolean {
  const account = moneyHolders(accounts).find((row) => row.id === accountId);
  return !!account && isSetAsideHolder(account.subtype, profiles.find((row) => row.accountId === accountId)?.planGroup ?? null);
}

/** The workspaces a goal could be shared into: shared, with another member, every phone on a current version. */
export function useGoalShareTargets() {
  const { database } = useApp();
  return useQuery({ queryKey: ['goal-share-targets'], queryFn: () => goalShareTargets(database) });
}

/** A goal's link as this phone has it, or null when it is not shared. */
export function useGoalShare(goalId: string) {
  const { database } = useApp();
  return useQuery({ queryKey: ['goal-share', goalId], queryFn: () => goalShareOf(database, goalId) });
}

/** Every goal shared now, by goal id: the Goals list's initials. */
export function useGoalShares() {
  const { database } = useApp();
  return useQuery({ queryKey: ['goal-shares'], queryFn: () => goalSharesOf(database) });
}

/** The private copy this phone made of a goal that is no longer shared, for a link opened after. */
export function usePrivateCopy(goalId: string, enabled: boolean) {
  const { database } = useApp();
  return useQuery({ queryKey: ['goal-private-copy', goalId], queryFn: () => privateCopyOf(database, goalId), enabled });
}

/** Every goal's Kept in (0142): where its monthly money waits, for the buy forms' Goal row. */
export function useGoalKeptIn() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['goal-kept-in', ws.workspaceId], queryFn: () => listGoalKeptIn(database, ws) });
}

/**
 * Reserves the goals' months come due while the app stayed open (a new day, back from the background): the goal
 * screens read it as they open. Reads again only when a month was reserved.
 */
export function useReserveGoalMonths() {
  const { database, ws } = useApp();
  const queryClient = useQueryClient();
  useEffect(() => {
    let live = true;
    const run = () =>
      void reserveGoalMonths(database, ws, isoDate())
        .then((done) => {
          if (live && done.reserved + done.switched > 0) void queryClient.invalidateQueries();
        })
        .catch(() => undefined);
    run();
    const look = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', look);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', look);
    };
  }, [database, ws, queryClient]);
}

/**
 * A buy's Goal row, started on the goal the paying account's money waits for (`keptGoalFor`): filled while the row is
 * empty or still holds what this filled, so a goal picked by hand is never replaced. Returns the goal it fills.
 */
export function useKeptGoalPrefill(o: { cashAccountId: string; current: string; buy: boolean; goalIds: readonly string[]; set: (goalId: string) => void; off?: boolean }): string | null {
  const earmarks = useEarmarks().data;
  const keptIn = useGoalKeptIn().data;
  const suggestion = !o.buy || o.off || !earmarks || !keptIn ? null : keptGoalFor(o.cashAccountId, earmarks, keptIn, o.goalIds);
  const filled = useRef<string | null>(null);
  const { current, set } = o;
  useEffect(() => {
    if (current !== '' && current !== filled.current) return;
    const next = suggestion ?? '';
    if (next === current) return;
    filled.current = suggestion;
    set(next);
    // Only when the account or what it suggests changes: a goal picked by hand stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestion, o.cashAccountId]);
  return suggestion;
}

/** One goal's Due each month as stored, or null when it was never set. */
export function useGoalDue(goalId: string) {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['goal-due', ws.workspaceId, goalId], queryFn: () => goalDueOf(database, ws, goalId) });
}

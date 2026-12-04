import { countPendingDrafts, type DraftRow, guessCategoryFromHistory, listDrafts, listSkipped, listSources } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useApp } from '../../app/context';
import { usePhone, useSideways } from '../../app/use-phone';

/**
 * Every draft in one state, whatever door it came in by — captures, imports, and Cashflow's own rows typed or pasted to
 * finish later (owner 2026-11-20): the queue (pending), or what it became — recorded or discarded — read only when asked
 * for. Review and Cashflow's table read the same list, so recording or discarding a draft in one leaves both.
 */
export function useDrafts(status: DraftRow['status'] = 'pending', enabled = true) {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['drafts', ws.workspaceId, status], queryFn: () => listDrafts(database, ws, status), enabled });
}

/**
 * Whether Review is the inbox alone here (owner 2026-12-04): on a wide screen — the Mac app, a desktop browser — a row
 * typed or pasted into Cashflow's table waits in the table (its blue dot), not in Review. A phone, held either way,
 * keeps every draft in its queue: its sideways table and its list have no other place to show them.
 */
export function useReviewIsInbox(): boolean {
  const phone = usePhone();
  const sideways = useSideways();
  return !phone && !sideways;
}

/** How many drafts are waiting for Review: the badge that says there is anything to do (`useReviewIsInbox`). */
export function usePendingDraftCount() {
  const { database, ws } = useApp();
  const capturedOnly = useReviewIsInbox();
  return useQuery({
    queryKey: ['drafts-pending-count', ws.workspaceId, capturedOnly ? 'captured' : 'every'],
    queryFn: () => countPendingDrafts(database, ws, { capturedOnly }),
  });
}

/** What was skipped in the last week, for the foot of the queue. */
export function useSkippedCaptures() {
  const { database, ws } = useApp();
  const today = new Date().toISOString().slice(0, 10);
  return useQuery({ queryKey: ['captures-skipped', ws.workspaceId], queryFn: () => listSkipped(database, ws, today) });
}

/** Every source this phone knows, for the queue's rows and Settings → Capture. */
export function useCaptureSources() {
  const { database } = useApp();
  return useQuery({ queryKey: ['capture-sources'], queryFn: () => listSources(database) });
}

/**
 * The category the Add form would open each uncategorised expense or income draft on (the merchant's history), by
 * draft id, so the queue's rows and swipe agree with the sheet. Drafts that already have a category, and transfers,
 * are not asked about.
 */
export function useDraftCategoryGuesses(drafts: readonly DraftRow[]) {
  const { database, ws } = useApp();
  const asked = drafts.filter((d) => (d.kind === 'expense' || d.kind === 'income') && !d.categoryAccountId);
  const signature = asked.map((d) => `${d.id}:${d.kind}:${d.description}:${d.accountId ?? ''}`).join('|');
  return useQuery({
    queryKey: ['drafts-guesses', ws.workspaceId, signature],
    queryFn: async () => {
      const found = await Promise.all(
        asked.map(async (d) => [d.id, await guessCategoryFromHistory(database, ws, d.description, d.kind as 'expense' | 'income', d.accountId)] as const),
      );
      return Object.fromEntries(found) as Record<string, string | null>;
    },
    enabled: asked.length > 0,
  });
}

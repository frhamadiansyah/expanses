import { countsAsOf } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useApp } from '../../app/context';

/** What each of these categories counts as in its workspace's profit (`countsAsOf`); nothing asked while disabled. */
export function useCountsAs(categoryIds: string[], enabled = true) {
  const { database, ws } = useApp();
  return useQuery({
    queryKey: ['category-counts', ws.workspaceId, categoryIds.join(',')],
    queryFn: () => countsAsOf(database, ws, categoryIds),
    enabled: enabled && categoryIds.length > 0,
  });
}

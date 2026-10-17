// useOrgOverview: the org home page's one read. The page header, the stats and
// all four panels draw from this single query, so they share one request and one
// cache entry (specs/20261017-request-load-and-caching, phase 5). The key is
// invalidated by anything on this surface that changes what it shows (marking an
// improvement done, editing the second brain).
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getOrgOverview, type OrgOverview } from '../../api';
import { OPEN_INCIDENTS_STALE_MS } from '../../lib/staleness';

export const orgOverviewKey = (slug: string) => ['org-overview', slug] as const;

export function useOrgOverview(slug: string, opts: { enabled?: boolean } = {}): UseQueryResult<OrgOverview> {
  return useQuery({
    queryKey: orgOverviewKey(slug),
    queryFn: () => getOrgOverview(slug),
    // Short, because it carries the "happening now" list.
    staleTime: OPEN_INCIDENTS_STALE_MS,
    enabled: opts.enabled ?? true,
  });
}

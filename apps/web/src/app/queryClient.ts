import { QueryClient } from '@tanstack/react-query';

/**
 * Shared query client. Individual queries set their own refetchInterval to
 * match the cadences the app has always used (events 1s, presence 5s,
 * widget data 15s); the defaults here just avoid surprise refetches.
 *
 * `retry: false` because the request layer already retries a GET that the edge
 * refused for rate (429) or that never came back, with backoff, `Retry-After`,
 * jitter and a per-page budget (`withGetRetry`, libs/warroom-ui/src/api/client.ts).
 * A second retry here multiplied the two: one refused read became up to eight
 * attempts, spent against the same 60-per-10s edge budget that refused it. The
 * Edge panel's client says the same thing for its own reasons.
 *
 * `staleTime` stays short on purpose: the war room is live and several of its
 * queries rely on a remount to refresh. The slow-changing organization-level
 * reads (metrics, SLO definitions, improvements, second-brain entries, the
 * organization list) set a longer one themselves, so a remount a second later
 * does not go back to the network for data that has not moved
 * (`libs/org-ui/src/lib/staleness.ts`).
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: false,
      staleTime: 500,
    },
  },
});

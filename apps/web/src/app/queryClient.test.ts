// The web app's query client: one retry layer, and a short default freshness.
//
// The request layer (`withGetRetry`) already retries a refused GET; a second
// retry here turned one refused read into up to eight attempts against the
// same edge budget that refused it. And the default stays short because the
// war room is live: only the org-level reads opt in to a longer window.
import { queryClient } from './queryClient';

describe('queryClient defaults', () => {
  const defaults = queryClient.getDefaultOptions().queries;

  it('does not retry on top of the request layer', () => {
    expect(defaults?.retry).toBe(false);
  });

  it('keeps the default freshness short for the live war room', () => {
    expect(defaults?.staleTime).toBe(500);
  });

  it('makes one call for a failed read, not a retried one', async () => {
    let calls = 0;
    await queryClient
      .fetchQuery({
        queryKey: ['retry-probe'],
        queryFn: async () => {
          calls += 1;
          throw new Error('503');
        },
      })
      .catch(() => undefined);
    expect(calls).toBe(1);
    queryClient.clear();
  });
});

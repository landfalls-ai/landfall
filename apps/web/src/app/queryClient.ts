import { QueryClient } from '@tanstack/react-query';

/**
 * Shared query client. Individual queries set their own refetchInterval to
 * match the cadences the app has always used (events 1s, presence 5s,
 * widget data 15s); the defaults here just avoid surprise refetches.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 500,
    },
  },
});

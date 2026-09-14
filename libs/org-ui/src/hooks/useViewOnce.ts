// useViewOnce.ts — "this page was viewed", once per mount, to the host's
// analytics (P3c). The web's implementation claims each key once per session
// and tracks; the Edge panel has no analytics and supplies no `onView`.
import { useEffect } from 'react';
import { orgHost } from '../host';

export function useViewOnce(page: string, incidentId: string | null | undefined, ready: boolean): void {
  useEffect(() => {
    if (!ready || !incidentId) return;
    orgHost().onView?.(page, { incidentId });
  }, [page, incidentId, ready]);
}

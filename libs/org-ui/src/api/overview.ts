// The org home page in one read (specs/20261017-request-load-and-caching,
// phase 5). A browser-side mirror of core-api's `OrgOverview`
// (apps/core-api/src/overview/overview.model.ts): this lib cannot import the
// server's types. Every part is nullable because the server settles its four
// reads on their own; a part that could not be read is `null` and named in
// `unavailable`, so the page can say so for that panel only.
import { fetchJson, orgPath } from '@landfall/warroom-ui';
import type { Incident } from '@landfall/warroom-ui/src/api/incidents';
import type { GrandboEntry } from './org-memory';
import type { Improvement } from './learning';
import type { OrgMetrics } from './metrics';

export type OverviewPart = 'metrics' | 'incidents' | 'improvements' | 'memory';

/** The fields of a second-brain entry the home panel reads: counts and a short quote. */
export type OverviewMemoryEntry = Pick<GrandboEntry, 'id' | 'title' | 'summary' | 'status' | 'updatedAt'> &
  Partial<Pick<GrandboEntry, 'kind' | 'maturity' | 'corroborations' | 'lastConfirmedAt'>>;

export interface OrgOverview {
  metrics: OrgMetrics | null;
  /** The latest 50: open ones and recently settled ones are picked from these. */
  incidents: Incident[] | null;
  /** Open improvements only. */
  improvements: Improvement[] | null;
  memory: OverviewMemoryEntry[] | null;
  unavailable: OverviewPart[];
}

export async function getOrgOverview(slug: string): Promise<OrgOverview> {
  return fetchJson(`${orgPath(slug)}/overview`);
}

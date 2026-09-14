// Org-level operational metrics (feature 019b read-only projection).
import { fetchJson, orgPath } from '@landfall/warroom-ui';

export interface OrgMetrics {
  totalIncidents: number;
  openIncidents: number;
  resolvedIncidents: number;
  mttaMs: number | null;
  mttrMs: number | null;
  bySeverity: Record<string, number>;
  byStatus: Record<string, number>;
  /** Count of demo/self-monitoring incidents excluded from the fields above
   * (20260826-org-metrics-clarity FR-001/FR-007) — drives whether the
   * dashboard's exclusion note renders at all. */
  excludedIncidentCount: number;
}

export async function getOrgMetrics(slug: string): Promise<OrgMetrics> {
  return fetchJson(`${orgPath(slug)}/metrics`);
}

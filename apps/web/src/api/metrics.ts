// Org-level operational metrics (feature 019b read-only projection).
import { fetchJson, orgPath } from './client';

export interface OrgMetrics {
  totalIncidents: number;
  openIncidents: number;
  resolvedIncidents: number;
  mttaMs: number | null;
  mttrMs: number | null;
  bySeverity: Record<string, number>;
  byStatus: Record<string, number>;
}

export async function getOrgMetrics(slug: string): Promise<OrgMetrics> {
  return fetchJson(`${orgPath(slug)}/metrics`);
}

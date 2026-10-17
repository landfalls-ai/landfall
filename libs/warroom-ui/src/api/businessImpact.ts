// Business-process impact data plane (specs/20261017-business-process-impact): which business
// processes this incident touches, and a member's report that one is affected. Served by the core-api
// BusinessImpactModule, which is DEFAULT-OFF: with the feature off the routes do not exist, and
// `getBusinessImpact` answers `null` so the room shows nothing new.
import { fetchResponse, fetchVoid, incidentPath } from './client';

export type BusinessImpactLabel = 'observed' | 'at-risk';

// Mirrors `AffectedProcess` / `BusinessImpact` in `libs/architecture-map/src/types.ts`.
export interface BusinessImpactEntry {
  processId: string;
  title: string;
  tier: number | null;
  rtoMinutes: number | null;
  owner: string | null;
  label: BusinessImpactLabel;
  /** True only for an observed entry whose process, links and evidence are all established. */
  established: boolean;
  /** The process first, the incident's technical element last. */
  path: string[];
  evidence: Array<{ kind: 'member-report'; by: string } | { kind: 'claim'; seq: number }>;
}

export interface BusinessImpact {
  state: 'impacted' | 'none-mapped' | 'not-known';
  entries: BusinessImpactEntry[];
  truncated: boolean;
  omittedCount: number;
  affectedResourceCount: number;
}

export interface IncidentBusinessImpact {
  impact: BusinessImpact;
  /** Process ids the signed-in member has reported, so the panel can offer Withdraw. */
  myReports: string[];
}

export async function getBusinessImpact(slug: string, incident: string): Promise<IncidentBusinessImpact | null> {
  const res = await fetchResponse(`${incidentPath(slug, incident)}/business-impact`);
  if (res.status === 404) return null; // feature off: the route is not registered
  if (!res.ok) throw new Error(`business impact unavailable (${res.status})`);
  return (await res.json()) as IncidentBusinessImpact;
}

export async function reportProcessImpact(slug: string, incident: string, processId: string, withdrawn = false): Promise<void> {
  await fetchVoid(`${incidentPath(slug, incident)}/process-impact`, { method: 'POST', body: { processId, ...(withdrawn ? { withdrawn: true } : {}) } });
}

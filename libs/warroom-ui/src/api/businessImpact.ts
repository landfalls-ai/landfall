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
  evidence: Array<
    | { kind: 'member-report'; by: string }
    | { kind: 'claim'; seq: number }
    | { kind: 'slo-burn'; slo: string; burnMultiple: number; window: 'fast' | 'slow'; authoritative: boolean }
  >;
  /** specs/20261017-business-impact-v2: the worst stated level; `restored` once every reporter says so. */
  level?: ImpactLevel | null;
  impactWindow?: { startedAt: string; endedAt: string | null } | null;
  recovery?: { targetAt: string; state: 'running' | 'met' | 'breached' } | null;
  /** `false`: reported affected although no link reaches it from what the incident touches. */
  mapped?: false;
}

export type ImpactLevel = 'degraded' | 'partial' | 'full' | 'restored';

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
  /** The level of each of the member's own reports (`null`: no level stated). */
  myLevels?: Record<string, ImpactLevel | null>;
  /** The organization's other processes, so a member can report one no link reached. */
  otherProcesses?: Array<{ id: string; title: string }>;
}

export async function getBusinessImpact(slug: string, incident: string): Promise<IncidentBusinessImpact | null> {
  const res = await fetchResponse(`${incidentPath(slug, incident)}/business-impact`);
  if (res.status === 404) return null; // feature off: the route is not registered
  if (!res.ok) throw new Error(`business impact unavailable (${res.status})`);
  return (await res.json()) as IncidentBusinessImpact;
}

export async function reportProcessImpact(
  slug: string,
  incident: string,
  processId: string,
  change: { withdrawn?: boolean; level?: ImpactLevel; startedAt?: string } = {},
): Promise<void> {
  const body = {
    processId,
    ...(change.withdrawn ? { withdrawn: true } : change.level ? { level: change.level } : {}),
    ...(change.startedAt && !change.withdrawn ? { startedAt: change.startedAt } : {}),
  };
  await fetchVoid(`${incidentPath(slug, incident)}/process-impact`, { method: 'POST', body });
}

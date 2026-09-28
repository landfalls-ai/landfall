import { useQuery } from '@tanstack/react-query';
import { getIncidentState } from '../../api/incidents';
import type { LifecycleStage } from '../../api/incidents';
import { useWarroomStore } from '../state/warroomStore';
import { roomRefetchInterval } from './roomPolling';

export interface IncidentMeta {
  title: string | null;
  status: string | null;
  severity: string | null;
  /**
   * 2026-09-28 (room copy and declare): a trigger's proposed severity, kept
   * apart from `severity` (a proposal is not a decision). The header shows it
   * as a proposal a member can accept.
   */
  proposedSeverity: string | null;
  proposedSeverityBasis: string | null;
  /**
   * What opened the room (`incident.triggered.source`: `datadog`,
   * `edge-investigation`, ...), or null for a hand-declared one. The severity
   * chip's hover words a proposal by it.
   */
  alertSource: string | null;
  /** 2026-09-28: the short description given when the incident was declared. */
  description: string | null;
  /** Feature 20260818 (incident-lifecycle-workflows): a separate axis from
   * `status`, not a replacement — see StageControl.tsx. */
  stage: LifecycleStage | null;
  /** Feature 031: stable per-org incident number (never a raw uuid). */
  number: number | null;
  /** Feature 031: "{org name} {number}" — the id shown in the top bar. */
  displayId: string | null;
  /**
   * Feature 040 (FR-015): true when this incident is about Landfall's own
   * infrastructure (a `selfmon.marked` fold), not the customer's — so the war
   * room can badge it visibly distinct from a real customer incident.
   */
  selfMonitoring: boolean;
  /**
   * 639-incident-classification (M1): the incident's classification — the
   * war-room badge's ONLY data source. `null` = unclassified.
   */
  category: string | null;
  /** `false` = `category` is only an unreviewed auto-suggestion; `true` = a
   * human confirmed or set it. Always `false` when `category` is `null`. */
  categoryConfirmed: boolean;
  /**
   * Feature 048: true until the incident-state query has resolved at least
   * once. `displayId`/`number` are indistinguishable-from-null both while
   * loading AND after a genuine failure, which is exactly the ambiguity that
   * let the header show the literal string "Incident" as if it were the
   * incident's real name. Callers that render a title must check this first
   * and show a skeleton instead of falling back through `formatIncidentDisplayId`.
   */
  loading: boolean;
}

export const incidentStateKey = (slug: string, incident: string): [string, string, string] => [
  'incident-state',
  slug,
  incident,
];

/** Projected incident state (title/status/severity + human id) for the header.
 * Polled every 5s only while the socket is down; a pushed state-changing event
 * refetches it otherwise (see roomPolling.ts). */
export function useIncidentMeta(slug: string, incident: string): IncidentMeta {
  const realtimeConnected = useWarroomStore((s) => s.realtimeConnected);
  const { data, isLoading } = useQuery({
    queryKey: incidentStateKey(slug, incident),
    queryFn: () => getIncidentState(slug, incident),
    refetchInterval: roomRefetchInterval(realtimeConnected),
  });
  const inner = data?.state ?? {};
  return {
    title: (inner.title as string | null | undefined) ?? null,
    status: (inner.status as string | null | undefined) ?? null,
    severity: (inner.severity as string | null | undefined) ?? null,
    proposedSeverity: (inner.proposedSeverity as string | null | undefined) ?? null,
    proposedSeverityBasis: (inner.proposedSeverityBasis as string | null | undefined) ?? null,
    alertSource: (inner.alertSource as string | null | undefined) ?? null,
    description: (inner.description as string | null | undefined) ?? null,
    stage: (inner.stage as LifecycleStage | null | undefined) ?? null,
    number: (inner.number as number | null | undefined) ?? null,
    displayId: (inner.displayId as string | null | undefined) ?? null,
    selfMonitoring: inner.selfMonitoring === true,
    category: (inner.category as string | null | undefined) ?? null,
    categoryConfirmed: inner.categoryConfirmed === true,
    loading: isLoading,
  };
}

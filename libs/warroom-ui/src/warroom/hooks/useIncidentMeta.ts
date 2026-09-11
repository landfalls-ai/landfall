import { useQuery } from '@tanstack/react-query';
import { getIncidentState } from '../../api/incidents';
import type { LifecycleStage } from '../../api/incidents';

export interface IncidentMeta {
  title: string | null;
  status: string | null;
  severity: string | null;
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

/** Projected incident state (title/status/severity + human id) for the header, 5s poll. */
export function useIncidentMeta(slug: string, incident: string): IncidentMeta {
  const { data, isLoading } = useQuery({
    queryKey: ['incident-state', slug, incident],
    queryFn: () => getIncidentState(slug, incident),
    refetchInterval: 5000,
  });
  const inner = data?.state ?? {};
  return {
    title: (inner.title as string | null | undefined) ?? null,
    status: (inner.status as string | null | undefined) ?? null,
    severity: (inner.severity as string | null | undefined) ?? null,
    stage: (inner.stage as LifecycleStage | null | undefined) ?? null,
    number: (inner.number as number | null | undefined) ?? null,
    displayId: (inner.displayId as string | null | undefined) ?? null,
    selfMonitoring: inner.selfMonitoring === true,
    category: (inner.category as string | null | undefined) ?? null,
    categoryConfirmed: inner.categoryConfirmed === true,
    loading: isLoading,
  };
}

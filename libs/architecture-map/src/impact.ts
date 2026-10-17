// impact.ts — which business processes does an incident put at risk?
// (specs/20261017-business-process-impact, research.md R2/R4.)
//
// PURE. No I/O, no clock, no model, no randomness. The same elements,
// relationships, reports and claims always give the byte-identical result, which
// is what lets the manager brief stay a deterministic projection.
//
// A process is linked to the things it needs with the map's ONE relationship,
// `depends_on` (from = process, to = what it needs). Impact therefore walks the
// links BACKWARDS from what the incident touches: whoever depends on an affected
// element is exposed, and so is whoever depends on that.
//
// Labels:
//   observed  there is evidence the process ITSELF is failing: a member reported
//             it, or an admitted observation claim names it.
//   at-risk   reachable only through a dependency. Never "established": it is a
//             working theory by definition.
// An observed entry is `established` only if the process, every link on the
// shown path and the evidence are all established. Inferred content therefore
// never reaches the paragraph a manager forwards.
import { rollUpLevel, type ImpactLevel, type ImpactWindow } from './impact-reports';
import type { AffectedProcess, ArchitectureElement, ArchitectureRelationship, BusinessImpact, BusinessImpactEvidence, ProcessProfile } from './types';

export const IMPACT_LIMITS = {
  /** Longest chain of dependencies followed from an affected element. */
  maxDepth: 6,
  /** Most elements examined, so a pathological map cannot stall a brief. */
  maxVisits: 2000,
  /** Most processes returned; the rest are counted in `omittedCount`. */
  maxEntries: 25,
} as const;

type ImpactElementLike = Pick<ArchitectureElement, 'id' | 'elementType' | 'title' | 'confidence' | 'status'>;
type ImpactRelationshipLike = Pick<ArchitectureRelationship, 'id' | 'fromElementId' | 'toElementId' | 'relationshipType' | 'confidence' | 'status'>;

export interface ImpactInput {
  elements: readonly ImpactElementLike[];
  relationships: readonly ImpactRelationshipLike[];
  /** Map elements the incident involves, already resolved from the incident. */
  affectedElementIds: readonly string[];
  /** Standing, non-withdrawn member reports for THIS incident. `level` is absent for reports made before
   * levels existed, which keeps the result for those inputs exactly as it was. */
  reports: readonly { processId: string; reportedBy: string; level?: ImpactLevel | null }[];
  /** specs/20261017-business-impact-v2: per process, when the reported impact started and ended. */
  windows?: ReadonlyMap<string, ImpactWindow>;
  /** The current time, ISO 8601. Only used to say whether an OPEN impact has passed its recovery target;
   * leave it out (as the manager brief does) and the result stays a pure function of the timeline. */
  asOf?: string;
  /** specs/20261017-business-impact-v2 slice 2: bound SLOs seen burning fast during this incident. Evidence of
   * `observed`; it counts toward `established` only when the binding was authoritative. */
  signals?: readonly { processId: string; sloName: string; burnMultiple: number; window: 'fast' | 'slow'; authoritative: boolean }[];
  /** Admitted, non-quarantined observation claims typed to a process. */
  claims: readonly { processId: string; seq: number; established: boolean }[];
  profiles: Readonly<Record<string, ProcessProfile | undefined>>;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function computeBusinessImpact(input: ImpactInput): BusinessImpact {
  const live = new Map<string, ImpactElementLike>();
  for (const e of input.elements) if (e.status !== 'deleted') live.set(e.id, e);

  const hasProcesses = [...live.values()].some((e) => e.elementType === 'business_process');
  const starts = [...new Set(input.affectedElementIds)].filter((x) => live.has(x)).sort(byText);

  if (!hasProcesses) return { state: 'not-known', entries: [], truncated: false, omittedCount: 0, affectedResourceCount: starts.length };

  // Who depends on X: dependents.get(X) = links whose `to` is X, in a fixed order.
  const dependents = new Map<string, ImpactRelationshipLike[]>();
  for (const r of input.relationships) {
    if (r.status === 'deleted' || r.relationshipType !== 'depends_on') continue;
    if (!live.has(r.fromElementId) || !live.has(r.toElementId)) continue;
    const list = dependents.get(r.toElementId) ?? [];
    list.push(r);
    dependents.set(r.toElementId, list);
  }
  for (const list of dependents.values()) {
    list.sort((a, b) => byText(live.get(a.fromElementId)!.title, live.get(b.fromElementId)!.title) || byText(a.fromElementId, b.fromElementId) || byText(a.id, b.id));
  }

  // Breadth first from every start at once. First discovery of a node is its shortest path.
  const depth = new Map<string, number>();
  const via = new Map<string, ImpactRelationshipLike>(); // link that discovered the node
  let queue = starts.slice();
  for (const s of starts) depth.set(s, 0);
  let visits = starts.length;
  let truncated = false;

  while (queue.length > 0) {
    const next: string[] = [];
    for (const current of queue) {
      const d = depth.get(current)!;
      const incoming = dependents.get(current) ?? [];
      for (const link of incoming) {
        if (depth.has(link.fromElementId)) continue;
        if (d >= IMPACT_LIMITS.maxDepth || visits >= IMPACT_LIMITS.maxVisits) {
          truncated = true;
          continue;
        }
        depth.set(link.fromElementId, d + 1);
        via.set(link.fromElementId, link);
        visits++;
        next.push(link.fromElementId);
      }
    }
    queue = next;
  }

  const reportsBy = new Map<string, string[]>();
  const levelsBy = new Map<string, (ImpactLevel | null)[]>();
  let levelsStated = false;
  for (const r of input.reports) {
    reportsBy.set(r.processId, [...(reportsBy.get(r.processId) ?? []), r.reportedBy]);
    levelsBy.set(r.processId, [...(levelsBy.get(r.processId) ?? []), r.level ?? null]);
    if (r.level) levelsStated = true;
  }
  const signalsBy = new Map<string, NonNullable<ImpactInput['signals']>[number][]>();
  for (const sig of input.signals ?? []) signalsBy.set(sig.processId, [...(signalsBy.get(sig.processId) ?? []), sig]);
  const claimsBy = new Map<string, { seq: number; established: boolean }[]>();
  for (const c of input.claims) claimsBy.set(c.processId, [...(claimsBy.get(c.processId) ?? []), { seq: c.seq, established: c.established }]);

  const all: AffectedProcess[] = [];
  for (const [nodeId] of depth) {
    const node = live.get(nodeId)!;
    if (node.elementType !== 'business_process') continue;

    // Path: this node, then back along the discovering links to the start.
    const path: string[] = [node.title];
    const links: ImpactRelationshipLike[] = [];
    let cursor = nodeId;
    while (via.has(cursor)) {
      const link = via.get(cursor)!;
      links.push(link);
      cursor = link.toElementId;
      path.push(live.get(cursor)!.title);
    }

    const evidence: BusinessImpactEvidence[] = [
      ...[...new Set(reportsBy.get(nodeId) ?? [])].sort(byText).map((by) => ({ kind: 'member-report' as const, by })),
      ...(claimsBy.get(nodeId) ?? []).map((c) => ({ kind: 'claim' as const, seq: c.seq })).sort((a, b) => a.seq - b.seq),
      ...(signalsBy.get(nodeId) ?? [])
        .map((g) => ({ kind: 'slo-burn' as const, slo: g.sloName, burnMultiple: g.burnMultiple, window: g.window, authoritative: g.authoritative }))
        .sort((a, b) => byText(a.slo, b.slo)),
    ];
    const observed = evidence.length > 0;
    const evidenceEstablished =
      (reportsBy.get(nodeId)?.length ?? 0) > 0 || (claimsBy.get(nodeId) ?? []).some((c) => c.established) || (signalsBy.get(nodeId) ?? []).some((g) => g.authoritative);
    const established =
      observed && evidenceEstablished && node.status === 'active' && node.confidence === 'established' && links.every((l) => l.status === 'active' && l.confidence === 'established');

    const profile = input.profiles[nodeId];
    const level = observed ? rollUpLevel(levelsBy.get(nodeId) ?? []) : null;
    const impactWindow = input.windows?.get(nodeId) ?? null;
    const rto = profile?.rtoMinutes ?? null;
    const recovery = impactWindow && typeof rto === 'number' && rto > 0 ? recoveryClock(impactWindow, rto, input.asOf) : null;
    all.push({
      processId: nodeId,
      title: node.title,
      tier: profile?.criticalityTier ?? null,
      rtoMinutes: profile?.rtoMinutes ?? null,
      owner: profile?.owner ?? null,
      label: observed ? 'observed' : 'at-risk',
      established,
      path,
      evidence,
      // Only carried when this incident has any level or window, so the output for older inputs is unchanged.
      ...(levelsStated || impactWindow ? { level, impactWindow, recovery } : {}),
    });
  }

  // Unmapped impact (slice 3): a standing report on a live process that no link reaches. Kept, because it is the
  // evidence that the map is missing a dependency; its path is the process alone and it is labelled as unmapped.
  const unmappedIds = [...reportsBy.keys()].filter((id) => !depth.has(id) && live.get(id)?.elementType === 'business_process').sort(byText);
  for (const id of unmappedIds) {
    const node = live.get(id)!;
    const profile = input.profiles[id];
    const impactWindow = input.windows?.get(id) ?? null;
    const rto = profile?.rtoMinutes ?? null;
    all.push({
      processId: id,
      title: node.title,
      tier: profile?.criticalityTier ?? null,
      rtoMinutes: rto,
      owner: profile?.owner ?? null,
      label: 'observed',
      // A member's report is established evidence; with no path there is no link left to doubt, only the process.
      established: node.status === 'active' && node.confidence === 'established',
      path: [node.title],
      evidence: [...new Set(reportsBy.get(id) ?? [])].sort(byText).map((by) => ({ kind: 'member-report' as const, by })),
      ...(levelsStated || impactWindow
        ? { level: rollUpLevel(levelsBy.get(id) ?? []), impactWindow, recovery: impactWindow && typeof rto === 'number' && rto > 0 ? recoveryClock(impactWindow, rto, input.asOf) : null }
        : {}),
      mapped: false,
    });
  }

  // Currently affected first (worst level first), then restored, then at-risk; established before not.
  const LEVEL_ORDER: Record<string, number> = { full: 0, partial: 1, degraded: 2, unstated: 3, restored: 4 };
  const rank = (p: AffectedProcess): number => (p.label === 'observed' ? 0 : 2) + (p.established ? 0 : 1);
  const levelRank = (p: AffectedProcess): number => (p.label === 'observed' ? LEVEL_ORDER[p.level ?? 'unstated'] : 0);
  all.sort((a, b) => rank(a) - rank(b) || levelRank(a) - levelRank(b) || byText(a.title, b.title) || byText(a.processId, b.processId));

  const entries = all.slice(0, IMPACT_LIMITS.maxEntries);
  const omittedCount = all.length - entries.length;
  return {
    state: entries.length > 0 ? 'impacted' : 'none-mapped',
    entries,
    truncated: truncated || omittedCount > 0,
    omittedCount,
    affectedResourceCount: starts.length,
  };
}

const MINUTE_MS = 60_000;

/**
 * The recovery-time target as a clock. Pure: the only notion of "now" is the
 * `asOf` the caller passes, and without one an open impact is simply `running`.
 * Unparseable times give no clock rather than a wrong one.
 */
export function recoveryClock(window: ImpactWindow, rtoMinutes: number, asOf?: string): { targetAt: string; state: 'running' | 'met' | 'breached' } | null {
  const start = Date.parse(window.startedAt);
  if (Number.isNaN(start)) return null;
  const target = start + rtoMinutes * MINUTE_MS;
  const targetAt = new Date(target).toISOString();
  if (window.endedAt) {
    const end = Date.parse(window.endedAt);
    if (Number.isNaN(end)) return null;
    return { targetAt, state: end <= target ? 'met' : 'breached' };
  }
  const now = asOf ? Date.parse(asOf) : NaN;
  return { targetAt, state: !Number.isNaN(now) && now > target ? 'breached' : 'running' };
}

// tracks.ts — PURE projection of the incident timeline into the two remediation
// lanes (feature 027). Latest `remediation.proposed` per `track` wins; earlier
// ones move to history marked `superseded`; a missing lane becomes an honest
// `kind:'none'` sentinel (never absent, SC-001/FR-014). Pure & total: same events
// → same result, and it never throws on unknown/legacy events (pre-027 proposals
// simply lack `track` and are ignored). Current-lane lifecycle status is re-derived
// through feature-007's own reducer so the widget/read-model reflect approvals.

import { reduceRemediation, type RemediationEvent } from '@landfall/remediation';
import { isTrackProposal } from './events';
import type {
  FastStabilizationProposal,
  ProductionMitigationProposal,
  ProvenanceRef,
  RemediationTracks,
  TrackProposal,
} from './types';

function readProvenance(raw: unknown): ProvenanceRef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
    .map((r) => ({
      sourceType: (r.sourceType === 'hypothesis' || r.sourceType === 'telemetry' ? r.sourceType : 'finding') as ProvenanceRef['sourceType'],
      sourceSeq: typeof r.sourceSeq === 'number' ? r.sourceSeq : undefined,
      quote: String(r.quote ?? ''),
    }));
}

/** Read a track-tagged proposal payload into a TrackProposal (with lane extras). */
function readProposal(e: RemediationEvent, fallbackSeq: number): TrackProposal & Record<string, unknown> {
  const p = e.payload ?? {};
  const track = p.track as TrackProposal['track'];
  const base: TrackProposal = {
    remediationId: String(p.remediationId ?? ''),
    track,
    kind: p.kind === 'none' ? 'none' : 'action',
    version: String(p.version ?? ''),
    actionType: String(p.actionType ?? ''),
    params: (p.params as Record<string, unknown>) ?? {},
    description: String(p.description ?? ''),
    dryRunPreview: String(p.dryRunPreview ?? ''),
    provenance: readProvenance(p.provenance),
    insufficientEvidence: Boolean(p.insufficientEvidence),
    author: { agentInstanceId: p.agentInstanceId as string | undefined },
    status: 'proposed',
    seq: e.seq ?? fallbackSeq,
  };
  if (track === 'fast-stabilization') {
    return {
      ...base,
      temporary: true,
      blastRadius: String(p.blastRadius ?? ''),
      undo: String(p.undo ?? ''),
      followUpMitigationId: p.followUpMitigationId as string | undefined,
    } as FastStabilizationProposal & Record<string, unknown>;
  }
  return {
    ...base,
    rootCause: String(p.rootCause ?? ''),
    rootCauseConfidence: typeof p.rootCauseConfidence === 'number' ? p.rootCauseConfidence : undefined,
    rootCauseUndetermined: Boolean(p.rootCauseUndetermined),
    stableFix: String(p.stableFix ?? ''),
  } as ProductionMitigationProposal & Record<string, unknown>;
}

function noneFast(): FastStabilizationProposal {
  return {
    remediationId: '',
    track: 'fast-stabilization',
    kind: 'none',
    version: '',
    actionType: 'none',
    params: {},
    description: 'No fast-stabilization proposal yet.',
    dryRunPreview: '(no action)',
    provenance: [],
    insufficientEvidence: true,
    author: {},
    status: 'proposed',
    temporary: true,
    blastRadius: 'n/a',
    undo: 'n/a',
  };
}

function noneMitigation(): ProductionMitigationProposal {
  return {
    remediationId: '',
    track: 'production-mitigation',
    kind: 'none',
    version: '',
    actionType: 'none',
    params: {},
    description: 'Root cause not yet determined.',
    dryRunPreview: '(no action)',
    provenance: [],
    insufficientEvidence: true,
    author: {},
    status: 'proposed',
    rootCause: '',
    rootCauseUndetermined: true,
    stableFix: '',
  };
}

/**
 * Fold the timeline into `{ fast, mitigation, history, incidentOpen }`.
 * `incidentOpen===false` freezes updates for callers (FR-011) but the projection
 * itself is unchanged — it always reflects the last proposal per lane.
 */
export function projectTracks(events: RemediationEvent[], incidentOpen: boolean): RemediationTracks {
  const fastAll: Array<TrackProposal & Record<string, unknown>> = [];
  const mitAll: Array<TrackProposal & Record<string, unknown>> = [];

  events.forEach((e, idx) => {
    if (!isTrackProposal(e)) return; // legacy/untracked/unknown → ignored (total)
    const prop = readProposal(e, idx);
    if (prop.track === 'fast-stabilization') fastAll.push(prop);
    else mitAll.push(prop);
  });

  const history: TrackProposal[] = [];
  const pickCurrent = <T extends TrackProposal>(list: Array<TrackProposal & Record<string, unknown>>): T | undefined => {
    if (!list.length) return undefined;
    const current = list[list.length - 1];
    for (const earlier of list.slice(0, -1)) history.push({ ...(earlier as TrackProposal), status: 'superseded' });
    // re-derive the current lane's lifecycle status via the reused 007 reducer.
    const st = reduceRemediation(String(current.remediationId), events);
    return { ...(current as TrackProposal), status: st?.status ?? 'proposed' } as T;
  };

  const fast = pickCurrent<FastStabilizationProposal>(fastAll) ?? noneFast();
  const mitigation = pickCurrent<ProductionMitigationProposal>(mitAll) ?? noneMitigation();

  // history in timeline order (both lanes interleaved).
  history.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

  return { fast, mitigation, history, incidentOpen };
}

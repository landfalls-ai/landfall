// subject.ts — what a memory entry is ABOUT, derived from where its claim came
// from (feature 20260904-095747, D6, FR-018; research R5, data-model §6).
//
// WHY THIS EXISTS. Extraction used to file every entry under `other` with a
// key built from the first three tags of the claim's statement
// (`tags.slice(0, 3).join('-')`), which is a meaningless subject: Grandbo's
// `bySubjectType` buckets were all "other", two claims about the same service
// rarely shared a key, and the key changed whenever the wording did. A claim's
// PROVENANCE already points at a structured origin — the finding it cites
// names a `resource`, the trigger names an `entity`, a query names its
// `source` — so the subject is read from there, and never from the statement.
//
// PURE AND TOTAL: a fold over the claim plus the timeline it came from. No I/O,
// no model call (research R5 rejected an LLM here: a close-time reactor should
// not pay for a field the structured origin already carries). When nothing
// structured can be found the subject falls back to the source incident, which
// is at least a true statement about where the fact came from.
import type { Claim, ProvenanceRef } from '@landfall/vetting';
import type { MemorySubjectType } from './types';

/** The minimum an event needs to carry for subject derivation — the shape
 * every timeline row already has. */
export interface SubjectSourceEvent {
  seq?: number;
  /** Optional because `TimelineEvent`'s is; an untyped row yields nothing. */
  type?: string;
  payload?: Record<string, unknown> | null;
}

export interface DerivedSubject {
  subjectType: MemorySubjectType;
  subjectKey: string;
}

/** How many `claim` → `claim` provenance hops are followed before giving up.
 * A claim citing a claim citing a claim is legitimate; a cycle is not, and a
 * bound plus the visited set makes the walk total either way. */
const MAX_CLAIM_HOPS = 4;

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** The trigger's entity as one key: the canonical string form
 * (`libs/triggers` `CanonicalTrigger.entity`), or core-api's resolved
 * `{ kind, id }` (`incident.triggered`), or nothing. */
function triggerEntityKey(payload: Record<string, unknown>): string {
  const entity = payload['entity'];
  if (typeof entity === 'string') return str(entity);
  if (entity && typeof entity === 'object') {
    const e = entity as Record<string, unknown>;
    const id = str(e['id']);
    const kind = str(e['kind']);
    if (id) return kind ? `${kind}:${id}` : id;
  }
  return '';
}

/** The subject one source event yields, or null when it carries nothing
 * structured. Each branch reads ONE named field; none reads free text. */
function subjectOfEvent(event: SubjectSourceEvent): DerivedSubject | null {
  const p = (event.payload ?? {}) as Record<string, unknown>;
  switch (event.type) {
    case 'edge.finding':
    case 'agent.finding': {
      // `resource` is the scoped resource the finding cites
      // (`libs/edge-consolidation/src/events.ts`, `AgentFindingPayloadSchema`).
      const resource = str(p['resource']);
      return resource ? { subjectType: 'service', subjectKey: resource } : null;
    }
    case 'incident.triggered': {
      // The trigger's canonical `entity` (`libs/triggers/src/normalize.ts`), or
      // the alert's own name when the entity was never resolved.
      // `unknown` is the normalizers' own placeholder for an unresolved entity
      // (`normalize.ts`), not a subject.
      const entity = triggerEntityKey(p);
      const key = entity && entity !== 'unknown' ? entity : str(p['title']) || str(p['alertName']);
      return key ? { subjectType: 'alert_pattern', subjectKey: key } : null;
    }
    case 'agent.query':
    case 'edge.query': {
      // `source` is the connector the query ran against — the vendor.
      const source = str(p['source']);
      return source ? { subjectType: 'vendor', subjectKey: source } : null;
    }
    default:
      return null;
  }
}

/**
 * Derive the subject of `claim` by walking its provenance to the events it
 * cites, in provenance order; the first structured origin wins. A `claim`
 * provenance ref is followed to that claim's own provenance (bounded).
 * Falls back to `{ other, incident-<id> }` — never to statement words.
 */
export function deriveSubject(claim: Claim, events: readonly SubjectSourceEvent[], incidentId: string): DerivedSubject {
  const bySeq = new Map<number, SubjectSourceEvent>();
  for (const e of events) if (typeof e.seq === 'number' && !bySeq.has(e.seq)) bySeq.set(e.seq, e);

  const visited = new Set<number>();
  const walk = (refs: readonly ProvenanceRef[], hops: number): DerivedSubject | null => {
    for (const ref of refs) {
      if (typeof ref.sourceSeq !== 'number' || visited.has(ref.sourceSeq)) continue;
      visited.add(ref.sourceSeq);
      const source = bySeq.get(ref.sourceSeq);
      if (!source) continue;
      const direct = subjectOfEvent(source);
      if (direct) return direct;
      if (ref.sourceType === 'claim' && source.type === 'claim.staged' && hops < MAX_CLAIM_HOPS) {
        const nested = (source.payload ?? {})['provenance'];
        if (Array.isArray(nested)) {
          const found = walk(nested as ProvenanceRef[], hops + 1);
          if (found) return found;
        }
      }
    }
    return null;
  };

  return walk(claim.provenance ?? [], 0) ?? { subjectType: 'other', subjectKey: `incident-${incidentId}` };
}

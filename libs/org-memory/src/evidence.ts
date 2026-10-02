// evidence.ts: what a belief rests on, as a fold over its own history
// (specs/20261002-second-brain-learning-cycle, FR-015/FR-016/FR-019).
//
// An entry's `evidence` is a projection, the same way the entry itself is one
// over its events: every item here can be rebuilt from the entry's log. The
// stores keep the projection in step on each write with these functions, so
// Postgres, the in-memory store and Zep cannot disagree about what "resting
// on" means or about when an incident stops supporting a belief.
import type { MemoryEventRecord } from './ports';
import type { MemoryEventType, MemoryEvidenceItem, SourceClaimRef } from './types';

/** The events that ADD support. `conflict_flagged` is not one of them: its
 * claim is the one that disagreed. */
const EVIDENCE_ADDING_TYPES: ReadonlySet<MemoryEventType> = new Set<MemoryEventType>([
  'memory.entry.created',
  'memory.entry.revised',
  'memory.entry.corroborated',
]);

export function evidenceRefKey(ref: { incidentId: string; seq: number }): string {
  return `${ref.incidentId}#${ref.seq}`;
}

function isEvidenceItem(v: unknown): v is MemoryEvidenceItem {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o['incidentId'] === 'string' && typeof o['seq'] === 'number' && typeof o['quote'] === 'string';
}

/** Evidence items out of an untyped payload or column; anything malformed is skipped. */
export function parseEvidence(v: unknown): MemoryEvidenceItem[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isEvidenceItem).map((e) => ({
    incidentId: e.incidentId,
    seq: e.seq,
    quote: e.quote,
    at: typeof e.at === 'string' ? e.at : '',
    ...(e.admitted === false ? { admitted: false } : {}),
  }));
}

/**
 * `current` plus `added`, one item per finding. An added item replaces a
 * withdrawn one: the caller only adds evidence the admission guard has just
 * vouched for, so a finding that was withdrawn and is admitted again counts again.
 */
export function unionEvidence(current: readonly MemoryEvidenceItem[], added: readonly MemoryEvidenceItem[]): MemoryEvidenceItem[] {
  const out = current.map((e) => ({ ...e }));
  for (const item of added) {
    const i = out.findIndex((e) => e.incidentId === item.incidentId && e.seq === item.seq);
    const fresh: MemoryEvidenceItem = { incidentId: item.incidentId, seq: item.seq, quote: item.quote, at: item.at };
    if (i === -1) out.push(fresh);
    else if (out[i].admitted === false) out[i] = fresh;
  }
  return out;
}

/** `evidence` with the item for `ref` marked withdrawn. Nothing is removed. */
export function markWithdrawn(evidence: readonly MemoryEvidenceItem[], ref: SourceClaimRef): MemoryEvidenceItem[] {
  return evidence.map((e) => (e.incidentId === ref.incidentId && e.seq === ref.seq ? { ...e, admitted: false } : { ...e }));
}

/**
 * The wording to put back when `ref` is withdrawn (review round 2026-10-02,
 * R1). A learned refinement keeps the text it replaced on its own event; when
 * the finding that refinement was written from is withdrawn, and the entry
 * still says exactly what that refinement made it say, the earlier wording
 * returns. Null when the entry was reworded since (by a person or a later
 * refinement): nobody's later words are undone.
 */
export function previousTextFor(
  events: readonly MemoryEventRecord[],
  ref: SourceClaimRef,
  current: { title: string; summary: string },
): { title: string; summary: string } | null {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  for (let i = ordered.length - 1; i >= 0; i--) {
    const e = ordered[i];
    if (e.eventType === 'memory.entry.corrected') return null;
    if (e.eventType !== 'memory.entry.revised') continue;
    // Only the LATEST rewording can be undone: an earlier one is underneath it.
    const fromThisClaim = e.sourceClaimRef?.incidentId === ref.incidentId && e.sourceClaimRef?.seq === ref.seq;
    const previous = e.payload['previous'] as { title?: unknown; summary?: unknown } | undefined;
    if (!fromThisClaim || !previous || typeof previous.title !== 'string' || typeof previous.summary !== 'string') return null;
    const stillSaysIt = e.payload['title'] === current.title && e.payload['summary'] === current.summary;
    return stillSaysIt ? { title: previous.title, summary: previous.summary } : null;
  }
  return null;
}

/** The incidents that still support a belief: those with at least one item not withdrawn. */
export function supportingIncidentIds(evidence: readonly MemoryEvidenceItem[]): string[] {
  const out: string[] = [];
  for (const e of evidence) if (e.admitted !== false && !out.includes(e.incidentId)) out.push(e.incidentId);
  return out;
}

/**
 * An entry's evidence rebuilt from its history, oldest first. A learned event
 * carries its evidence in the payload; an event written before the learning
 * cycle carries only the one claim it rested on, whose words are the entry's
 * own text at that event (those entries stored the finding word for word), so
 * that text is the quote. `fallbackQuote` covers an event with neither.
 */
export function foldEvidence(events: readonly MemoryEventRecord[], fallbackQuote: string): MemoryEvidenceItem[] {
  let out: MemoryEvidenceItem[] = [];
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (EVIDENCE_ADDING_TYPES.has(e.eventType)) {
      const carried = parseEvidence(e.payload['evidence']);
      if (carried.length > 0) {
        out = unionEvidence(out, carried);
      } else if (e.sourceClaimRef) {
        const summary = typeof e.payload['summary'] === 'string' && e.payload['summary'] ? (e.payload['summary'] as string) : fallbackQuote;
        out = unionEvidence(out, [{ incidentId: e.sourceClaimRef.incidentId, seq: e.sourceClaimRef.seq, quote: summary, at: e.createdAt.toISOString() }]);
      }
    } else if (e.eventType === 'memory.entry.evidence_withdrawn' && e.sourceClaimRef) {
      out = markWithdrawn(out, e.sourceClaimRef);
    }
  }
  return out;
}

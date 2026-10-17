// candidates.ts: follow-up candidates, derived from what the room already
// recorded (research R3, senior design review finding 9). No model call.
//
// Two sources:
//  1. every remediation suggestion (`remediation.proposed`) not recorded as
//     applied outside Landfall, folded per suggestion by `reduceRemediation`.
//     A suggestion that was re-proposed is one candidate, the newest version,
//     keyed by that version's seq;
//  2. the learning review's improvements recommended for this incident that are
//     still open.
// Minus any already accepted (a follow-up whose `source.ref` is the key), any
// dismissed, and any whose text matches an existing follow-up once case and
// whitespace are normalised.
import { REMEDIATION_EVENT_TYPES, reduceRemediation, type RemediationEvent } from '@landfall/remediation';
import { improvementCandidateKey, suggestionCandidateKey } from './events';
import { dismissedCandidateKeys, projectFollowUps, sortBySeq } from './project';
import type { FollowUpCandidate, FollowUpEvent, ImprovementLike } from './types';

/** Case- and whitespace-insensitive text identity. */
export function normaliseText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function deriveCandidates(events: readonly FollowUpEvent[], improvements: readonly ImprovementLike[]): FollowUpCandidate[] {
  const followUps = projectFollowUps(events);
  const accepted = new Set(followUps.map((f) => f.source.ref).filter((r): r is string => Boolean(r)));
  const dismissed = dismissedCandidateKeys(events);
  const existingText = new Set(followUps.map((f) => normaliseText(f.description)));

  const raw: FollowUpCandidate[] = [];

  // The newest proposal per remediation id, in seq order.
  const latest = new Map<string, { seq: number; description: string }>();
  for (const e of sortBySeq(events)) {
    if (e.type !== REMEDIATION_EVENT_TYPES.proposed || typeof e.seq !== 'number') continue;
    const p = e.payload ?? {};
    const id = typeof p['remediationId'] === 'string' ? p['remediationId'] : '';
    const description = typeof p['description'] === 'string' ? p['description'].trim() : '';
    if (!id || !description) continue;
    latest.set(id, { seq: e.seq, description });
  }
  const remediationEvents = events as unknown as RemediationEvent[];
  for (const [remediationId, proposal] of latest) {
    const state = reduceRemediation(remediationId, remediationEvents);
    if (!state || state.status === 'applied-externally') continue;
    const key = suggestionCandidateKey(proposal.seq);
    raw.push({ candidateKey: key, text: proposal.description, source: { kind: 'suggestion', ref: key } });
  }

  for (const imp of improvements) {
    if (imp.status !== 'open' || !imp.title.trim()) continue;
    const key = improvementCandidateKey(imp.id);
    raw.push({ candidateKey: key, text: imp.title.trim(), source: { kind: 'improvement', ref: key } });
  }

  const seenText = new Set<string>();
  return raw.filter((c) => {
    if (accepted.has(c.candidateKey) || dismissed.has(c.candidateKey)) return false;
    const norm = normaliseText(c.text);
    if (existingText.has(norm) || seenText.has(norm)) return false;
    seenText.add(norm);
    return true;
  });
}

/** Whether `key` names a candidate this incident could offer (its shape only). */
export function isCandidateKey(key: string): boolean {
  return /^suggestion:\d+$/.test(key) || /^improvement:[0-9a-f-]{36}$/i.test(key);
}

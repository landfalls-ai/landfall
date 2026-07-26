// confidence.ts — US3 path/hypothesis confidence projection (feature 029). This
// is a STEERING signal only: it surfaces the room's collectively-favored
// investigation direction. It NEVER feeds the quarantine decision (FR-012) — a
// low-confidence or down-voted PATH is never auto-quarantined. One active
// confidence per (voter, path); the latest replaces the prior; the aggregate is a
// simple equal-weight mean in [0,1], attributed to named voters (never a raw id).

import { voterKey, type ActorRef, type PathConfidence, type VettingEvent } from './types';
import { VETTING_EVENT_TYPES } from './events';

interface PathAcc {
  pathId: string;
  label: string;
  /** latest confidence per voter key */
  byVoter: Map<string, { actor: ActorRef; confidence: number }>;
}

function resolveActor(e: VettingEvent): ActorRef {
  const p = e.payload ?? {};
  const humanActorId = String((p['humanActorId'] as string) ?? (e.actorType === 'human' ? e.actorId ?? '' : '') ?? '');
  const agentInstanceId = String((p['agentInstanceId'] as string) ?? (e.actorType === 'system' ? e.actorId ?? '' : '') ?? '');
  const rawKind = p['kind'] as ActorRef['kind'] | undefined;
  const kind: ActorRef['kind'] = rawKind ?? (e.actorType === 'system' ? 'agent' : undefined);
  const edgeAgentLabel = p['edgeAgentLabel'] ? String(p['edgeAgentLabel']) : undefined;
  const displayName = (p['displayName'] ? String(p['displayName']) : '') || edgeAgentLabel || (kind === 'agent' ? 'Agent' : 'Participant');
  return { humanActorId, agentInstanceId, edgeAgentLabel, displayName, kind };
}

/**
 * Build an attributed per-path confidence tally + the favored flag. Pure & total;
 * ignores every non-path event, so it can never change an item's quarantine state.
 */
export function projectPathConfidence(events: VettingEvent[]): PathConfidence[] {
  const list = [...(events ?? [])].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const paths = new Map<string, PathAcc>();

  for (const e of list) {
    if (e.type !== VETTING_EVENT_TYPES.pathVoted) continue;
    const p = e.payload ?? {};
    const pathId = String(p['pathId'] ?? '');
    if (!pathId) continue;
    const acc = paths.get(pathId) ?? { pathId, label: String(p['label'] ?? pathId), byVoter: new Map() };
    if (p['label']) acc.label = String(p['label']);
    const raw = typeof p['confidence'] === 'number' ? (p['confidence'] as number) : 0;
    const confidence = Math.max(0, Math.min(1, raw));
    const actor = resolveActor(e);
    acc.byVoter.set(voterKey(actor), { actor, confidence }); // latest replaces
    paths.set(pathId, acc);
  }

  const result: PathConfidence[] = [...paths.values()].map((acc) => {
    const voters = [...acc.byVoter.values()];
    const score = voters.length ? voters.reduce((s, v) => s + v.confidence, 0) / voters.length : 0;
    return { pathId: acc.pathId, label: acc.label, score, voters, favored: false };
  });

  // Rank by score desc; the top path is the collectively-favored direction.
  result.sort((a, b) => b.score - a.score || a.pathId.localeCompare(b.pathId));
  if (result.length && result[0].score > 0) result[0].favored = true;
  return result;
}

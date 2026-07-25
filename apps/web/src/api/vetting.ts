// Confidence & context vetting (feature 029): flag wrong context, vote
// concur/dissent, and — once corroborated — quarantine it out of the room feed
// and the agents' context. Reversible by a human (restore/override). Path
// confidence is a separate steering signal that never quarantines. Everything is
// event-sourced; these are thin calls over the incident-scoped vetting endpoints.
import { fetchJson, fetchVoid, incidentPath } from './client';
import type { IncidentEvent } from './incidents';

export type VettingState = 'clean' | 'flagged' | 'quarantined' | 'restored';
export type VoteStance = 'concur' | 'dissent';
export type OverrideDecision = 'quarantine' | 'restore';

export interface VettingActor {
  humanActorId: string;
  agentInstanceId: string;
  edgeAgentLabel?: string;
  displayName?: string;
  kind?: 'member' | 'guest' | 'agent';
}

export interface ConfidenceTally {
  targetSeq: number;
  concur: number;
  dissent: number;
  net: number;
  distinctVoters: number;
  concurByKind: { human: number; agent: number };
}

export interface ContextItemVetting {
  targetSeq: number;
  targetKind: 'chat.message' | 'finding';
  poster: VettingActor;
  state: VettingState;
  tally: ConfidenceTally;
  flags: Array<{ reason: string; actor: VettingActor; selfRetraction: boolean; at: string }>;
  rejectionReason?: string;
}

export interface VettingProjection {
  items: ContextItemVetting[];
  quarantinedSeqs: number[];
  incidentOpen: boolean;
}

export interface PathConfidence {
  pathId: string;
  label: string;
  score: number;
  voters: Array<{ actor: VettingActor; confidence: number }>;
  favored: boolean;
}

export interface VettingFeed {
  feed: IncidentEvent[];
  underReview: IncidentEvent[];
  quarantinedSeqs: number[];
}

const base = (slug: string, incident: string): string => `${incidentPath(slug, incident)}/vetting`;

export async function getVetting(slug: string, incident: string): Promise<VettingProjection> {
  return fetchJson(base(slug, incident));
}

export async function getVettingFeed(slug: string, incident: string): Promise<VettingFeed> {
  return fetchJson(`${base(slug, incident)}/feed`);
}

export async function getPathConfidence(slug: string, incident: string): Promise<PathConfidence[]> {
  return fetchJson(`${base(slug, incident)}/paths`);
}

export async function flagContext(
  slug: string,
  incident: string,
  input: { targetSeq: number; targetKind: 'chat.message' | 'finding'; reason: string },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/flag`, { method: 'POST', body: input });
}

export async function voteContext(
  slug: string,
  incident: string,
  input: { targetSeq: number; stance: VoteStance },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/vote`, { method: 'POST', body: input });
}

export async function restoreContext(
  slug: string,
  incident: string,
  input: { targetSeq: number; reason?: string },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/restore`, { method: 'POST', body: input });
}

export async function overrideContext(
  slug: string,
  incident: string,
  input: { targetSeq: number; decision: OverrideDecision; reason?: string },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/override`, { method: 'POST', body: input });
}

export async function votePath(
  slug: string,
  incident: string,
  input: { pathId: string; label: string; confidence: number },
): Promise<void> {
  await fetchVoid(`${base(slug, incident)}/path`, { method: 'POST', body: input });
}

// reaction-events.ts — timeline event contracts for the chat-reactive agent
// (feature 026, T001). Constants + payload types so producers/consumers agree.
export const AGENT_MESSAGE_EVENT = 'agent.message';
export const AGENT_REACTION_EVENT = 'agent.reaction';

/** The agent's chat reply to a human message. */
export interface AgentMessagePayload {
  text: string;
  /** Resources/findings the answer draws on (required for any claim). */
  provenance?: string[];
  /** The human chat.message seq this answers. */
  inReplyToSeq?: number;
  at: string;
}

/** The at-most-once marker recording that a human message was reacted to. */
export interface AgentReactionPayload {
  sourceSeq: number;
  humanActorId: string;
  at: string;
}

/** Maps a human question to the ONE read-only signals resource it wants checked,
 * or null to answer from state. The map (not the model) fixes the resource, so a
 * question can never steer an arbitrary query (mirrors the live-data port). */
export function resourceForQuestion(text: string): string | null {
  const t = String(text ?? '').toLowerCase();
  // only run a live read when the message asks to check/verify current state
  const wantsFresh = /\b(check|now|current|latest|recovered|healthy|still|up|status|recover)\b/.test(t);
  if (!wantsFresh) return null;
  if (/\b(alb|healthy ?host|hosts?|target ?group)\b/.test(t)) return 'alb/HealthyHostCount';
  if (/\b(5xx|error ?rate|errors?)\b/.test(t)) return 'cloudfront/5xxErrorRate';
  if (/\b(latency|p99|origin)\b/.test(t)) return 'origin/p99';
  if (/\b(cache|hit ?rate)\b/.test(t)) return 'cloudfront/CacheHitRate';
  // deploy is a distinct intent — check before generic "log" so "deploy log" → deploy.
  if (/\b(deploy|deployment|rollback|release)\b/.test(t)) return 'deploy/changes';
  if (/\b(log|logs|error ?log)\b/.test(t)) return 'cloudfront/errorlogs';
  return null;
}

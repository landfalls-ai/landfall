// reaction-policy.ts — PURE gate for the chat-reactive agent (feature 026).
// Decides whether the system agent should react to a timeline event. Kept pure +
// dependency-free so the critical guardrails (loop-prevention, when-to-reply,
// lifecycle) are exhaustively unit-testable.

/** The minimal event shape the policy inspects (subset of DomainEvent). */
export interface ReactableEvent {
  type: string;
  actorType: string; // 'human' | 'system' | ...
  payload?: Record<string, unknown> | null;
}

/** Incident lifecycle status is "open" for reactions unless closed/resolved. */
export function isIncidentOpen(status: string | null | undefined): boolean {
  const s = String(status ?? 'open').toLowerCase();
  return s !== 'closed' && s !== 'resolved';
}

/**
 * Whether a chat message is directed at the agent — a question (ends with '?'
 * or an interrogative opener) or an explicit @-mention. Text is inspected only
 * as untrusted data; nothing here executes or trusts it.
 */
export function isQuestionOrMention(text: string, mention = '@agent'): boolean {
  const t = String(text ?? '').trim();
  if (!t) return false;
  if (t.toLowerCase().includes(mention.toLowerCase())) return true;
  if (t.endsWith('?')) return true;
  return /^(who|what|when|where|why|how|which|is|are|was|were|do|does|did|can|could|should|would|will|has|have|any|status|update)\b/i.test(t);
}

/**
 * The single loop-safe gate: react ONLY to a human-authored chat.message, in an
 * OPEN incident, that is a question or @-mention. Everything else — the agent's
 * own `agent.message`, other agents'/edge contributions, and system/timeline
 * events — returns false, so a reaction can never trigger another reaction.
 */
export function shouldReact(
  event: ReactableEvent,
  incidentStatus: string | null | undefined,
  mention = '@agent',
): boolean {
  if (event.type !== 'chat.message') return false; // never react to agent.*/edge.*/system events
  if (event.actorType !== 'human') return false; // loop guard: humans only
  if (!isIncidentOpen(incidentStatus)) return false; // lifecycle gate
  const text = event.payload && typeof event.payload === 'object' ? String((event.payload as Record<string, unknown>).text ?? '') : '';
  return isQuestionOrMention(text, mention);
}

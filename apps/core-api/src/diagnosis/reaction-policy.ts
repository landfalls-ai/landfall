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
 *
 * Feature 20260818-202035 (T003): NO LONGER what `shouldReact()` gates on —
 * see `isDirectedAddress()` below and its docblock for why. Kept, exported,
 * and still unit-tested here because it is a real, independently meaningful
 * predicate (and the broader of the two), in case a future surface wants the
 * looser match; it is simply no longer the thing that authorizes a real,
 * costed LLM call.
 */
export function isQuestionOrMention(text: string, mention = '@agent'): boolean {
  const t = String(text ?? '').trim();
  if (!t) return false;
  if (t.toLowerCase().includes(mention.toLowerCase())) return true;
  if (t.endsWith('?')) return true;
  return /^(who|what|when|where|why|how|which|is|are|was|were|do|does|did|can|could|should|would|will|has|have|any|status|update)\b/i.test(t);
}

/**
 * Feature 20260818-202035 (T003, US2 FR-004, and the senior-review-corrected
 * FR-002): whether a chat message EXPLICITLY addresses the agent — either its
 * own branded name ("Beacon") as the message's leading token (optionally
 * followed by ':' or ',', e.g. "Beacon, check X" / "Beacon: do Y"), or the
 * literal `@agent` substring. Deliberately narrower than `isQuestionOrMention`
 * above: a bare question ("is this still failing?") or an interrogative-opener
 * sentence no longer qualifies on its own. This is the actual, corrected
 * decision from analysis finding C1/spec.md's second Clarifications entry —
 * `isQuestionOrMention`'s broad match was found, live, to already fire on most
 * ordinary room questions, which would have turned this feature's "real,
 * costed LLM call" into an unbounded-in-practice trigger if left as the gate.
 *
 * A mid-sentence "Beacon" (not the leading token) does NOT count — e.g. "I
 * think Beacon already covers this" does not match, matching the spec's own
 * corrected Independent Test example.
 */
export function isDirectedAddress(text: string, mention = '@agent'): boolean {
  const t = String(text ?? '').trim();
  if (!t) return false;
  if (t.toLowerCase().includes(mention.toLowerCase())) return true;
  return /^beacon\s*[:,]?\s+/i.test(t) || /^beacon$/i.test(t);
}

/**
 * The single loop-safe gate: react ONLY to a human-authored chat.message in an
 * OPEN incident. Everything else — the agent's own `agent.message`, other
 * agents'/edge contributions, system/timeline events — returns false, so a
 * reaction can never trigger another reaction.
 *
 * 2026-09-13 (operator directive: "I want Beacon to always respond, I don't
 * want to have to tag him"): by default EVERY human message in the room is
 * addressed to Beacon. The explicit-address requirement feature
 * 20260818-202035 introduced (to bound the cost of a real LLM turn) is kept
 * behind `alwaysReply = false` (`CHAT_REACTION_ALWAYS_REPLY=false`); the
 * per-incident and per-asker rate budgets in chat-reaction.service.ts still
 * bound cost either way. The loop guard and the lifecycle gate are untouched.
 */
export function shouldReact(
  event: ReactableEvent,
  incidentStatus: string | null | undefined,
  mention = '@agent',
  alwaysReply = true,
): boolean {
  if (event.type !== 'chat.message') return false; // never react to agent.*/edge.*/system events
  if (event.actorType !== 'human') return false; // loop guard: humans only
  if (!isIncidentOpen(incidentStatus)) return false; // lifecycle gate
  const text = event.payload && typeof event.payload === 'object' ? String((event.payload as Record<string, unknown>).text ?? '') : '';
  if (!text.trim()) return false;
  return alwaysReply || isDirectedAddress(text, mention);
}

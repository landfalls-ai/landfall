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
  // 2026-09-29: the room tells people to "Mention @Beacon to ask", and its
  // mention picker inserts "@Beacon", so that is an address too, wherever it
  // appears, alongside the configured mention and a leading "Beacon,".
  if (/(^|[^\w@])@beacon\b/i.test(t)) return true;
  return /^beacon\s*[:,]?\s+/i.test(t) || /^beacon$/i.test(t);
}

/**
 * The question half of `isQuestionOrMention`: ends with '?' or opens with an
 * interrogative. specs/20260921-101054-war-room-chat-context (FR-021): this is
 * what earns a NON-directed message a deferred turn — Beacon answers it only
 * once no human has, within the grace window.
 */
export function isQuestion(text: string): boolean {
  const t = String(text ?? '').trim();
  if (!t) return false;
  if (t.endsWith('?')) return true;
  return /^(who|what|when|where|why|how|which|is|are|was|were|do|does|did|can|could|should|would|will|has|have|any|status|update)\b/i.test(t);
}

/** Why the policy declined a message; every reason is a distinct branch. */
export type ReactionSkipReason =
  | 'not-chat'
  | 'not-human'
  | 'incident-closed'
  | 'empty'
  | 'not-listening'
  | 'thread-paused'
  | 'room-talk';

export type ReactionVerdict =
  | { kind: 'now' }
  /** React only if no human has answered within `afterMs` (FR-021's grace). */
  | { kind: 'deferred'; afterMs: number }
  | { kind: 'skip'; reason: ReactionSkipReason };

export interface ReactionVerdictOptions {
  /** The literal token that addresses the agent (`CHAT_AGENT_MENTION`). */
  mention: string;
  /** The room's "Beacon is listening" state (FR-003), folded from the timeline
   * by `projectListening`; default true when never toggled. */
  listening: boolean;
  /** `CHAT_REACTION_ALWAYS_REPLY`: answer everything (while listening). */
  alwaysReply: boolean;
  /** Thread roots where a human replied after Beacon's last reply — see
   * {@link threadPausedRoots}. */
  threadPausedRoots: ReadonlySet<number>;
  /** Maps a seq to the root of its thread (the seq itself when it is a root).
   * Defaults to identity, which is right for a reply to the thread's root. */
  threadRootOf?: (seq: number) => number;
  /** How long a non-directed question waits for a human answer, in ms. */
  questionGraceMs: number;
}

/**
 * specs/20260921-101054-war-room-chat-context (FR-021, research R7): the pure
 * addressing policy. In order:
 *
 *   1. never react to anything but a HUMAN `chat.message` in an OPEN incident
 *      with non-empty text — the loop guard and lifecycle gate of feature 026;
 *   2. a directed address (`isDirectedAddress`) reacts NOW, even when
 *      listening is off — an explicit mention is always honored;
 *   3. `alwaysReply` (the 2026-09-13 answer-everything mode, opt-in since the
 *      2026-09-21 reversal) reacts NOW to anything, but only while listening;
 *   4. listening off → skip; a reply inside a thread a human has taken over
 *      since Beacon last spoke there → skip ('thread-paused', until Beacon is
 *      addressed again, which step 2 handles);
 *   5. a question → DEFERRED by the grace, so a human gets the first chance to
 *      answer; the caller re-reads the timeline after the wait;
 *   6. everything else is room talk between humans → skip.
 */
export function reactionVerdict(
  event: ReactableEvent,
  incidentStatus: string | null | undefined,
  opts: ReactionVerdictOptions,
): ReactionVerdict {
  if (event.type !== 'chat.message') return { kind: 'skip', reason: 'not-chat' }; // never react to agent.*/edge.*/system events
  if (event.actorType !== 'human') return { kind: 'skip', reason: 'not-human' }; // loop guard: humans only
  if (!isIncidentOpen(incidentStatus)) return { kind: 'skip', reason: 'incident-closed' }; // lifecycle gate
  const payload = event.payload && typeof event.payload === 'object' ? (event.payload as Record<string, unknown>) : {};
  const text = String(payload.text ?? '');
  if (!text.trim()) return { kind: 'skip', reason: 'empty' };
  if (isDirectedAddress(text, opts.mention)) return { kind: 'now' };
  if (opts.alwaysReply && opts.listening) return { kind: 'now' };
  if (!opts.listening) return { kind: 'skip', reason: 'not-listening' };
  const inReplyToSeq = typeof payload.inReplyToSeq === 'number' ? payload.inReplyToSeq : undefined;
  if (inReplyToSeq !== undefined) {
    const root = (opts.threadRootOf ?? ((s: number) => s))(inReplyToSeq);
    if (opts.threadPausedRoots.has(root)) return { kind: 'skip', reason: 'thread-paused' };
  }
  if (isQuestion(text)) return { kind: 'deferred', afterMs: Math.max(0, opts.questionGraceMs) };
  return { kind: 'skip', reason: 'room-talk' };
}

/** The timeline row shape the thread helpers inspect (subset of DomainEvent). */
export interface ThreadEvent extends ReactableEvent {
  seq?: number;
}

function replyTarget(e: ThreadEvent): number | undefined {
  const v = e.payload && typeof e.payload === 'object' ? (e.payload as Record<string, unknown>).inReplyToSeq : undefined;
  return typeof v === 'number' ? v : undefined;
}

/**
 * A resolver from any seq to the root of its `inReplyToSeq` chain. A seq that
 * is not on the timeline, or whose chain breaks, resolves to the furthest
 * ancestor found. Cycles cannot occur on an append-only log (a reply always
 * targets a lower seq) but are guarded anyway.
 */
export function threadRootResolver(events: readonly ThreadEvent[]): (seq: number) => number {
  const parent = new Map<number, number>();
  for (const e of events) {
    const target = replyTarget(e);
    if (typeof e.seq === 'number' && target !== undefined) parent.set(e.seq, target);
  }
  return (seq: number) => {
    let cur = seq;
    const seen = new Set<number>();
    while (parent.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = parent.get(cur) as number;
    }
    return cur;
  };
}

/**
 * specs/20260921-101054-war-room-chat-context (FR-021): the thread roots where,
 * after Beacon's last `agent.message` in that thread, a human `chat.message`
 * replied in the same thread and none of those later human replies addressed
 * Beacon again. Such a thread is a conversation humans have taken back; Beacon
 * stays out of it until addressed (a directed reply lifts the pause here, and
 * reacts on its own regardless). A thread Beacon never spoke in is never
 * paused — it is simply a human thread.
 *
 * The caller passes the timeline BEFORE the message under evaluation (rows
 * with a lower seq): the message itself is a human reply and would otherwise
 * pause its own thread.
 */
export function threadPausedRoots(events: readonly ThreadEvent[], mention = '@agent'): Set<number> {
  const rootOf = threadRootResolver(events);
  const lastAgentBySeq = new Map<number, number>();
  const humanAfter = new Map<number, { any: boolean; directed: boolean }>();
  const sorted = [...events].filter((e) => typeof e.seq === 'number').sort((a, b) => (a.seq as number) - (b.seq as number));
  for (const e of sorted) {
    const target = replyTarget(e);
    if (target === undefined) continue; // a root is not a reply in anyone's thread
    const root = rootOf(e.seq as number);
    if (e.type === 'agent.message' && e.actorType !== 'human') {
      lastAgentBySeq.set(root, e.seq as number);
      humanAfter.delete(root);
      continue;
    }
    if (e.type === 'chat.message' && e.actorType === 'human' && lastAgentBySeq.has(root)) {
      const text = String((e.payload as Record<string, unknown> | null)?.text ?? '');
      const prev = humanAfter.get(root) ?? { any: false, directed: false };
      humanAfter.set(root, { any: true, directed: prev.directed || isDirectedAddress(text, mention) });
    }
  }
  const paused = new Set<number>();
  for (const [root, h] of humanAfter) if (h.any && !h.directed) paused.add(root);
  return paused;
}

/**
 * The single loop-safe gate: react ONLY to a human-authored chat.message in an
 * OPEN incident. Everything else — the agent's own `agent.message`, other
 * agents'/edge contributions, system/timeline events — returns false, so a
 * reaction can never trigger another reaction.
 *
 * Boolean, "react now" view of {@link reactionVerdict} with listening on and
 * no paused threads — kept for its existing callers and tests. Its
 * `alwaysReply = true` PARAMETER default is this signature's legacy shape
 * (2026-09-13's answer-everything directive); the CONFIG default flipped to
 * `false` on 2026-09-21 (research R7's recorded reversal), and
 * chat-reaction.service.ts now takes the full verdict instead. A deferred
 * question reads as `false` here — this function never waits.
 */
export function shouldReact(
  event: ReactableEvent,
  incidentStatus: string | null | undefined,
  mention = '@agent',
  alwaysReply = true,
): boolean {
  return reactionVerdict(event, incidentStatus, { mention, alwaysReply, listening: true, threadPausedRoots: new Set(), questionGraceMs: 0 }).kind === 'now';
}

// checks/chat.ts — User Story 3 (feature 119): post a chat message that explicitly
// addresses the agent (a plain undirected question intentionally gets no reply on
// current dev — research.md R3) on a still-open incident, and verify a real reply
// appears within 2 minutes.
//
// specs/20260921-101054-war-room-chat-context (T036, FR-021 / research.md R7):
// `CHAT_REACTION_ALWAYS_REPLY` now defaults to false, so Beacon answers only a
// message that mentions it (`@agent …`) or opens with "Beacon," — or a bare
// question nobody answers within the grace window. This check must not depend
// on the grace path (it would add the window to every run and a teammate's
// reply would silently cancel it), so its prompt is a direct address and
// `isExplicitlyAddressed` guards that it stays one.
import { api } from '../bootstrap';
import { getTimeline } from './investigation';
import { makeCheck, type Check } from '../report';

/** Mirrors `isDirectedAddress` in `apps/core-api/src/diagnosis/reaction-policy.ts`:
 * an `@agent` mention anywhere, or a leading "Beacon" (bare, or followed by
 * `:`/`,`/space). */
export function isExplicitlyAddressed(text: string, mention = '@agent'): boolean {
  const t = String(text ?? '').trim();
  if (!t) return false;
  if (t.toLowerCase().includes(mention.toLowerCase())) return true;
  return /^beacon\s*[:,]?\s+/i.test(t) || /^beacon$/i.test(t);
}

/** The one prompt this check posts. Prefixed with the mention token so it is a
 * direct address under the default policy regardless of how the room renders
 * Beacon's name. */
export const CHAT_REPLY_PROMPT = '@agent Beacon, what changed in the last hour?';

// Feature 120 (research.md addendum): widened from feature 119's original 2-minute
// Clarified value — a genuinely clean, guard-verified single invocation still hit the
// 2-minute ceiling twice at nearly identical durations (~121s), with no cross-invocation
// contention possible. 5 minutes gives real local-Qwen3.8 latency room without
// approaching the 10-minute investigation budget. Operator-confirmed 2026-08-19.
const CHAT_REPLY_TIMEOUT_MS = 5 * 60_000; // FR-008 (feature 120 revision)
const POLL_INTERVAL_MS = 3_000;

interface TimelineEvent {
  seq?: number;
  type?: string;
  actorType?: string;
  payload?: Record<string, unknown>;
}

/** FR-008 edge case: assert the incident is not resolved/closed before posting —
 * a precondition check, not a silent skip (T028). */
export async function assertIncidentOpen(accessToken: string, orgSlug: string, incidentId: string): Promise<void> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/state`, { token: accessToken });
  if (!res.ok) throw new Error(`failed to read incident state: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { state?: Record<string, unknown> };
  const status = String(body.state?.status ?? '');
  if (status === 'resolved' || status === 'closed') {
    throw new Error(`incident is "${status}" — the chat check requires an open incident (FR-008)`);
  }
}

/** Post a `chat.message` event addressed to the agent, retrying once on a 409
 * (optimistic-concurrency conflict — research.md R2) with a freshly-read
 * `expectedSeq`. */
async function postChatMessage(accessToken: string, orgSlug: string, incidentId: string, text: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const timeline = await getTimeline(accessToken, orgSlug, incidentId);
    const expectedSeq = timeline.reduce((max, e) => Math.max(max, e.seq ?? 0), 0) + 1;
    const res = await api(`/o/${orgSlug}/incidents/${incidentId}/events`, {
      method: 'POST',
      token: accessToken,
      body: { type: 'chat.message', expectedSeq, payload: { text, actorType: 'human' } },
    });
    if (res.ok) return;
    if (res.status === 409 && attempt === 0) continue; // research.md R2: retry once with a fresh expectedSeq
    throw new Error(`chat.message post failed: ${res.status} ${await res.text()}`);
  }
}

/** T026/T027: post a directed chat message and poll for a real reply. */
export async function runChatReplyCheck(accessToken: string, orgSlug: string, incidentId: string): Promise<Check> {
  const start = Date.now();

  try {
    await assertIncidentOpen(accessToken, orgSlug, incidentId);
  } catch (err) {
    return makeCheck({
      id: 'chat-reply',
      verdict: 'fail',
      evidence: {},
      shortfall: String(err),
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  const before = await getTimeline(accessToken, orgSlug, incidentId);
  const lastSeqBefore = before.reduce((max, e) => Math.max(max, e.seq ?? 0), 0);

  // Research.md R3 (feature 119) and R7 (20260921-101054): the message MUST
  // explicitly address the agent — a plain undirected question gets no reply
  // until the grace window lapses, and none at all if a human answers first
  // (reaction-policy.ts's isDirectedAddress).
  if (!isExplicitlyAddressed(CHAT_REPLY_PROMPT)) {
    throw new Error(`chat-reply prompt is not a direct address to Beacon: "${CHAT_REPLY_PROMPT}"`);
  }
  await postChatMessage(accessToken, orgSlug, incidentId, CHAT_REPLY_PROMPT);

  while (Date.now() - start < CHAT_REPLY_TIMEOUT_MS) {
    const timeline: TimelineEvent[] = await getTimeline(accessToken, orgSlug, incidentId);
    // Ground truth (apps/core-api/src/diagnosis/reaction-events.ts,
    // chat-reaction.service.ts): the reply lands as `agent.message`
    // (AGENT_MESSAGE_EVENT), actorType `'system'` (appendSystemEvent's fixed
    // value, not `'agent'`) — a first live run (2026-08-19) caught both wrong.
    const reply = timeline.find((e) => (e.seq ?? 0) > lastSeqBefore && e.type === 'agent.message');
    if (reply) {
      // FR-018: genuine only if the reply has real, non-empty, non-canned text.
      const text = String(reply.payload?.text ?? '');
      const genuine = text.trim().length > 0 && text !== CHAT_REPLY_PROMPT;
      return makeCheck({
        id: 'chat-reply',
        verdict: genuine ? 'pass' : 'fail',
        evidence: { seq: reply.seq },
        shortfall: genuine ? null : 'a reply-shaped event appeared but its text was empty or an echo of the question (FR-018)',
        durationMs: Date.now() - start,
        genuineEvidence: genuine,
      });
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  return makeCheck({
    id: 'chat-reply',
    verdict: 'fail',
    evidence: {},
    shortfall: `no agent reply within ${CHAT_REPLY_TIMEOUT_MS}ms of a directed chat message`,
    durationMs: Date.now() - start,
    genuineEvidence: false,
  });
}

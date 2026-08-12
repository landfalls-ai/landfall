// divergence.ts — feature 20260812-010632 (US4, T039/T040): a pure, server-side
// signal for "is this edge investigator's recent read history drifting away
// from the room's currently-established root cause?" Derives ENTIRELY from
// `projectClaims` (no new event type, no new admission/quorum rule of its own
// — the same "owns nothing of its own" discipline `attention.ts` already
// documents for itself) plus a scan of the same timeline's query-shaped events
// (`agent.query`/`edge.query`), which already carry a structured `resource`
// field — the SAME vocabulary `agent.hypothesis.raised`'s own evidence array
// already cites (e.g. "cloudfront/5xxErrorRate"). No free-text NLP: v1 is
// exact, normalized resource-string comparison, matching spec.md's own stated
// scope ("keyword/entity overlap only").
//
// Real-architecture correction from research.md D7: `apps/core-api/src/edge/
// intent-match.ts` turned out to be the SCORING half of a different feature
// (join-before-create, #235) — it ranks already-classified `entityHints`
// against open incidents; it does not itself extract a subject from free
// text, and its input (`DeclaredIntent`) is produced entirely client-side
// (the CLI's local `PreToolUse` matcher, #233 — cross-repo, unavailable in
// this pass). There is no existing server-side free-text extractor to reuse.
// Reused instead: the ALREADY-STRUCTURED `resource` field every query-shaped
// event carries — a smaller, more reliable v1 than porting free-text logic,
// and still zero new NLP.
//
// STATELESS BY CONSTRUCTION (Constitution III): there is no per-session
// mutable server memory anywhere in this file. "Is investigator X diverging
// right now" is recomputed fresh, on every call, purely from the durable
// timeline — trivially replica-safe, correct even if a request lands on a
// brand-new instance mid-session, and immune to the "session state that
// outlives a session" class of bug entirely. The one thing FR-025 asks for
// that a stateless read genuinely cannot provide by itself — "don't show the
// SAME nudge twice in a session" — is deliberately left to the CLI's own
// presentation layer (T043, cross-repo): that is UX politeness, not room
// truth. FR-023's "server-side, not client-invented" constraint is about the
// latter (is there an admitted claim, what does it say) — never about
// forbidding a client from remembering what it already told its own user in
// its own terminal this session. Data-model.md §7's "ephemeral, server-side,
// per CLI session" framing is satisfied differently than originally drafted:
// not by mutable session memory, but by the read itself being parameterized
// per-`agentInstanceId` (the SAME verified-grant mechanism `getAttention`
// already uses, #252) and recomputed fresh every call — no session tracking
// object exists anywhere, on either side of this boundary, for the
// correctness-critical half of the signal.

import type { ProvenanceRef, VettingEvent } from './types';
import { projectClaims } from './claims';

const QUERY_EVENT_TYPES = new Set(['agent.query', 'edge.query']);

/** Default minimum consecutive off-subject reads before a divergence is
 * reported — spec.md's own worked example ("your last 3 reads were about Y"). */
export const DEFAULT_DIVERGENCE_THRESHOLD = 3;

export interface DivergenceResult {
  diverging: boolean;
  /** Every currently-established subject the observed read diverges from,
   * sorted for determinism, joined for display. Present only when diverging. */
  establishedSubject?: string;
  observedSubject?: string;
}

export interface DivergenceOptions {
  threshold?: number;
  /** Passed through UNCHANGED to `projectClaims` — same admission context
   * every other READ in this lib uses (`getAttention`, `getPaths`), NOT
   * `RemediationService.approve()`'s deliberate `gateEnabled:true` override.
   * That override exists because approval is a hard write-safety invariant
   * that must not be silently defeated by an unrelated tenant rollout flag
   * defaulting off; divergence is a soft UX nudge, so — unlike approval — it
   * correctly follows the tenant's real 034 admission-gate setting, exactly
   * as every other read projection in this lib already does. */
  admission?: Parameters<typeof projectClaims>[1];
}

/**
 * Normalize a query-shaped event's `resource` field into a comparable subject
 * string, or `null` when absent/blank/not a query event — an AMBIGUOUS read,
 * which spec.md's edge case says counts as neither on- nor off-subject.
 */
export function extractQuerySubject(event: VettingEvent): string | null {
  if (!QUERY_EVENT_TYPES.has(event.type)) return null;
  const resource = event.payload?.['resource'];
  if (typeof resource !== 'string') return null;
  const trimmed = resource.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function subjectFromProvenance(ref: ProvenanceRef, bySeq: ReadonlyMap<number, VettingEvent>): string | null {
  if (typeof ref.sourceSeq !== 'number') return null;
  const cited = bySeq.get(ref.sourceSeq);
  return cited ? extractQuerySubject(cited) : null;
}

/**
 * The room's currently established direction: the union of every ADMITTED
 * causal claim's cited-provenance subjects (data-model.md §5). Empty when no
 * causal claim is admitted — the detector's own silence condition (FR-025,
 * "MUST be silent when no admitted causal claim exists").
 */
export function establishedSubjects(events: VettingEvent[], opts?: DivergenceOptions): Set<string> {
  const projection = projectClaims(events, opts?.admission);
  const bySeq = new Map<number, VettingEvent>();
  for (const e of events) if (typeof e.seq === 'number') bySeq.set(e.seq, e);

  const subjects = new Set<string>();
  for (const claim of projection.claims) {
    if (claim.class !== 'causal' || claim.state !== 'admitted') continue;
    for (const ref of claim.provenance) {
      const subject = subjectFromProvenance(ref, bySeq);
      if (subject) subjects.add(subject);
    }
  }
  return subjects;
}

/**
 * T040: does `agentInstanceId`'s CONSECUTIVE `edge.query` read history (in
 * timeline order) show sustained drift away from the room's established
 * causal claim(s)? Strict-consecutive reset (2026-08-12 clarification): an
 * on-subject read zeroes the run; an ambiguous read advances neither
 * direction (spec.md edge case — "must not advance the counter in either
 * direction").
 *
 * Deliberately scoped to `edge.query` only (FR-021: "each edge-INVESTIGATOR
 * read call"). The diagnosis agent's own `agent.query` events remain eligible
 * EVIDENCE for an established claim (above) but are never themselves scored
 * for divergence — the built-in agent's own investigative drift is a
 * different, already-separately-asserted problem (A6) this does not
 * re-litigate.
 */
export function computeDivergence(
  events: VettingEvent[],
  agentInstanceId: string,
  opts?: DivergenceOptions,
): DivergenceResult {
  const established = establishedSubjects(events, opts);
  if (established.size === 0) return { diverging: false };

  const threshold = opts?.threshold ?? DEFAULT_DIVERGENCE_THRESHOLD;
  let run = 0;
  let lastOffSubject: string | undefined;

  for (const e of events) {
    if (e.type !== 'edge.query') continue;
    if (e.payload?.['agentInstanceId'] !== agentInstanceId) continue;
    const subject = extractQuerySubject(e);
    if (subject === null) continue; // ambiguous — neither direction
    if (established.has(subject)) {
      run = 0; // on-subject: strict-consecutive reset
    } else {
      run += 1;
      lastOffSubject = subject;
    }
  }

  if (run >= threshold && lastOffSubject) {
    return {
      diverging: true,
      establishedSubject: [...established].sort().join(', '),
      observedSubject: lastOffSubject,
    };
  }
  return { diverging: false };
}

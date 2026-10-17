// escalation.ts — PURE resolution of WHO GETS PAGED NEXT when a page goes
// unanswered (task #243, story #210). No I/O, no clock, no randomness: the same
// chain and the same timeline always yield the same step, which is what lets the
// sweep in #244 run on any replica and reach the same answer.
//
// TWO SOURCES, IN A FIXED ORDER, NEVER BLENDED:
//
//   * A tenant with PagerDuty configured escalates along ITS OWN escalation
//     policy levels (fetched by #212's `GET /escalation_policies` and handed in
//     here already resolved to named responders — this lib never fetches).
//   * A tenant without one escalates along a per-org ordered fallback responder
//     list, each entry its own level.
//
// They are never merged. Appending an org fallback onto the tail of a real
// PagerDuty policy would page someone their own escalation policy deliberately
// leaves out, which is a promise the tenant never made — so a configured policy
// is the WHOLE chain, and `chainSource` records which one was used so a human
// reading the timeline can tell why a given person was reached.
//
// THE HONESTY GUARANTEE (story #210 AC4, FR-002's posture for this lib): running
// off the end of the chain is a RESULT, not a return of nothing. `chain-exhausted`
// is a first-class outcome carrying the levels already attempted, so the caller
// has something loud to put in the room. A silent stop is the one failure mode
// this function must never have — an unanswered page that quietly stops
// escalating is indistinguishable, to the person waiting, from no incident at all.

import { ONCALL_EVENT_TYPES } from './events';
import type {
  EscalationChain,
  EscalationChainSource,
  EscalationLevel,
  EscalationStep,
  OnCallEvent,
  OnCallResponder,
} from './types';

/** A level with no reachable responder cannot be paged, so it is not a level.
 * A level's own `waitMinutes` is carried when it has one (native policies); a
 * PagerDuty level has none, so its shape is unchanged. */
function usableLevels(levels: EscalationLevel[] | undefined): EscalationLevel[] {
  return (levels ?? [])
    .filter((l) => l && Array.isArray(l.responders) && l.responders.length > 0)
    .map((l) => ({ level: l.level, responders: l.responders, ...(l.waitMinutes !== undefined ? { waitMinutes: l.waitMinutes } : {}) }))
    .sort((a, b) => a.level - b.level);
}

/** Every level of a `stableLevels` chain, kept as numbered, with a level that
 * has nobody marked skipped (review #3). */
function stableLevelsOf(levels: EscalationLevel[] | undefined): EscalationLevel[] {
  return (levels ?? [])
    .filter((l) => l && Number.isInteger(l.level) && l.level > 0)
    .map((l) => {
      const responders = Array.isArray(l.responders) ? l.responders : [];
      const skipped = responders.length === 0 ? (l.skipped ?? { reason: 'nobody-on-call' as const, scheduleIds: [] }) : undefined;
      return {
        level: l.level,
        responders,
        ...(l.waitMinutes !== undefined ? { waitMinutes: l.waitMinutes } : {}),
        ...(skipped ? { skipped } : {}),
      };
    })
    .sort((a, b) => a.level - b.level);
}

/**
 * The chain to escalate along, chosen from whichever source the tenant actually
 * has. Levels are renumbered 1..N so a caller never has to care whether the
 * numbers came from PagerDuty or from the position in a fallback list.
 *
 * An org fallback list is used ONLY when there is no usable PagerDuty policy —
 * "configured" here means "has at least one level with someone in it", not
 * merely "a policy object came back". A policy that exists but resolved to
 * nobody is not a chain, and falling back is better than escalating to no one.
 */
export function buildEscalationChain(input: {
  policyRef?: string;
  /** Which on-call provider `policyRef` belongs to; recorded as provenance. */
  providerId?: string;
  policyLevels?: EscalationLevel[];
  orgFallback?: OnCallResponder[];
  /** Native policies (review #3): keep level numbers and skipped levels as
   * given. The policy is still only used when at least one level has someone
   * in it; otherwise the org fallback applies, as for any other policy. */
  stableLevels?: boolean;
}): EscalationChain {
  if (input.stableLevels) {
    const levels = stableLevelsOf(input.policyLevels);
    if (levels.some((l) => l.responders.length > 0)) {
      return {
        source: 'provider-policy',
        policyRef: input.policyRef ?? '',
        ...(input.providerId ? { providerId: input.providerId } : {}),
        levels,
        stableLevels: true,
      };
    }
  }

  const fromPolicy = input.stableLevels ? [] : usableLevels(input.policyLevels);
  if (fromPolicy.length > 0) {
    return {
      source: 'provider-policy',
      policyRef: input.policyRef ?? '',
      ...(input.providerId ? { providerId: input.providerId } : {}),
      levels: fromPolicy.map((l, i) => ({ level: i + 1, responders: l.responders, ...(l.waitMinutes !== undefined ? { waitMinutes: l.waitMinutes } : {}) })),
    };
  }

  const fallback = (input.orgFallback ?? []).filter((r) => r && r.responderId);
  if (fallback.length > 0) {
    return {
      source: 'org-fallback',
      policyRef: '',
      levels: fallback.map((r, i) => ({ level: i + 1, responders: [r] })),
    };
  }

  return { source: 'none', policyRef: '', levels: [] };
}

/**
 * A stable identity for "which specific chain" (epic #640, senior design
 * review M1 — research.md R0). `buildEscalationChain` renumbers ANY chosen
 * chain's levels `1..N`, so two DIFFERENT chains (the org's default policy vs.
 * a category-mapped policy, say) can both report "level 1" without being the
 * same person's page. Distinct from mere `chain.source`: two `provider-policy`
 * chains for two different policy ids are two different identities.
 *
 * A caller opts into chain-scoping by computing this and passing it to
 * `attemptedEscalationLevels`/`resolveNextEscalation` explicitly — neither
 * function derives it automatically from a `chain` argument, so every existing
 * caller that never passes it keeps the exact old, chain-blind behavior.
 */
export function chainIdentity(
  chain: { source?: EscalationChainSource; providerId?: string; policyRef?: string } | null | undefined,
): string {
  if (!chain) return 'none||';
  return `${chain.source ?? 'none'}|${chain.providerId ?? ''}|${chain.policyRef ?? ''}`;
}

/**
 * Which chain levels have already been escalated to, folded from the timeline
 * (story #210 AC1: the timer derives from the timeline on every sweep, so it
 * survives a restart and cannot drift between replicas — there is no in-memory
 * escalation state anywhere).
 *
 * Total and order-independent: unknown event types are ignored, a level recorded
 * twice counts once, and a malformed payload is skipped rather than throwing.
 *
 * `resolutionSeq` (added 2026-08-19, feature 056 defect fix — research.md R8):
 * when supplied, only `oncall.escalation.paged` events whose payload
 * `resolutionSeq` matches are folded — a PRIOR paging round's levels no longer
 * count as attempted for the CURRENT round. Omitted preserves the old
 * incident-wide fold (kept for callers, if any, that genuinely want that; the
 * sweep — the only real caller — always supplies it).
 *
 * `chainId` (added epic #640, senior design review M1 — research.md R0): when
 * supplied, an event ALSO has to have been recorded against this exact chain
 * identity (derived from its own `chainSource`/`policyRef`/`providerId`
 * payload fields — already recorded there by `escalationPagedEvent`, no new
 * field needed) to count as attempted. Without this, a mid-round chain switch
 * (e.g. a category confirmed after the default chain already escalated once)
 * would read the NEW chain's level 1 as "already attempted" merely because the
 * OLD chain's level 1 — a different chain, coincidentally numbered the same —
 * was paged. Omitted preserves the old, chain-blind fold.
 */
export function attemptedEscalationLevels(events: OnCallEvent[], resolutionSeq?: number, chainId?: string): number[] {
  const seen = new Set<number>();
  for (const e of events ?? []) {
    // A recorded skip (native policies, review #3) is an attempt: the level was
    // reached and nobody was there to page, so the chain moves past it.
    if (e?.type !== ONCALL_EVENT_TYPES.escalationPaged && e?.type !== ONCALL_EVENT_TYPES.escalationSkipped) continue;
    if (resolutionSeq !== undefined && e.payload?.resolutionSeq !== resolutionSeq) continue;
    if (chainId !== undefined) {
      const eventChainId = chainIdentity({
        source: e.payload?.chainSource as EscalationChainSource | undefined,
        providerId: e.payload?.providerId as string | undefined,
        policyRef: e.payload?.policyRef as string | undefined,
      });
      if (eventChainId !== chainId) continue;
    }
    const level = e.payload?.level;
    if (typeof level === 'number' && Number.isInteger(level) && level > 0) {
      seen.add(level);
    }
  }
  return [...seen].sort((a, b) => a - b);
}

/**
 * The next escalation step: who to page, or an honest reason there is nobody.
 *
 * The next level is the lowest one NOT yet attempted, not "the one after the
 * highest attempted". That difference matters on a real timeline: if level 2 was
 * paged and level 1's page is only recorded afterwards (two sweeps racing, or an
 * out-of-order append), advancing from the maximum would silently skip level 1
 * forever. Taking the lowest gap re-offers it instead, and the caller's own
 * at-most-once key stops a genuine double-page.
 *
 * `resolutionSeq` (added 2026-08-19, feature 056 defect fix — research.md R8):
 * when supplied, scopes `attemptedEscalationLevels` to the CURRENT paging round
 * only, so a prior round's already-paged levels never make a fresh round read as
 * `chain-exhausted` before it has escalated at all. The sweep (the only real
 * caller) always supplies this; omitted preserves the old incident-wide fold.
 *
 * `chainId` (added epic #640, senior design review M1 — research.md R0): when
 * supplied, ALSO scopes `attemptedEscalationLevels` to events recorded against
 * this exact chain identity (see `chainIdentity`) — the fix for a mid-round
 * chain switch (a category confirmed mid-incident, say) silently skipping or
 * wrongly exhausting the newly-selected chain. Never derived automatically
 * from `chain` — a caller opts in by passing `chainIdentity(chain)` itself, so
 * every existing call site that omits it keeps the exact old, chain-blind
 * behavior (FR-002-equivalent byte-identity for every caller predating this).
 */
export function resolveNextEscalation(
  chain: EscalationChain,
  events: OnCallEvent[] = [],
  resolutionSeq?: number,
  chainId?: string,
  /** Levels the caller knows were already paged without an escalation event:
   * a native chain's level 1 is the round's own initial page (review #2), so
   * the timer must not page those people a second time. */
  preAttemptedLevels: number[] = [],
): EscalationStep {
  const attemptedSet = new Set([...attemptedEscalationLevels(events, resolutionSeq, chainId), ...preAttemptedLevels]);
  const attempted = [...attemptedSet].sort((a, b) => a - b);
  const base = {
    chainSource: chain?.source ?? ('none' as EscalationChainSource),
    policyRef: chain?.policyRef ?? '',
    ...(chain?.providerId ? { providerId: chain.providerId } : {}),
    attemptedLevels: attempted,
    totalLevels: chain?.levels?.length ?? 0,
  };

  if (!chain || chain.levels.length === 0) {
    // Distinct from `chain-exhausted` on purpose. Exhausted means "we escalated
    // as far as this tenant told us to"; no-chain means "this tenant never told
    // us anything", which a human fixes in configuration, not in the room.
    return {
      ...base,
      outcome: 'no-chain',
      level: null,
      responders: [],
      detail:
        'No PagerDuty escalation policy and no organization fallback responders are configured.',
    };
  }

  const next = chain.levels.find((l) => !attemptedSet.has(l.level));
  if (!next) {
    return {
      ...base,
      outcome: 'chain-exhausted',
      level: null,
      responders: [],
      detail: `Escalation chain exhausted after ${chain.levels.length} level(s); every level has been paged with no acknowledgement.`,
    };
  }

  return {
    ...base,
    outcome: 'next-level',
    level: next.level,
    responders: next.responders,
    ...(next.waitMinutes !== undefined ? { waitMinutes: next.waitMinutes } : {}),
    ...(next.skipped ? { skipped: next.skipped } : {}),
  };
}

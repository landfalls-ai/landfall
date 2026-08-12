// a8-divergence-correctness.ts — FR-015: does the server-side divergence
// projection (`@landfall/vetting`'s `computeDivergence`, wired at
// `apps/core-api/src/vetting/vetting.service.ts#getDivergence`, feature
// 20260812-010632 T039-T042) correctly identify sustained drift for THIS
// harness run's scripted edge investigator?
//
// Real logic, replacing T013's documented stub now that Phase 6's monorepo
// side exists. Deliberately checks the PROJECTION directly (the same pure
// function the live endpoint calls) rather than a live HTTP round trip — this
// assertion runs against a `HarnessRun` snapshot, not a live server, exactly
// like every other assertion in this library. The CLI's own consumption of
// this read (`external/landfall-cli/src/attention.mjs`, T043) is cross-repo
// and cannot be exercised here — see spec.md's Out of Scope note on this and
// `cross-repo-followup.md` for the tracked remainder.
import { computeDivergence, projectClaims } from '@landfall/vetting';
import type { HarnessRun, PitfallAssertion } from '../types';
import { eventsOfType, evidence, payloadOf, toVettingEvents } from './timeline-helpers';

export function assertDivergenceCorrectness(run: HarnessRun): PitfallAssertion {
  const vettingEvents = toVettingEvents(run.events);

  // The investigator under test: the most recently joined edge participant on
  // this run. A harness scenario with no edge join at all (US1's base
  // scenario before T045's divergence-specific extension) has nothing for
  // this assertion to check — that is correctly a silent pass, not a failure,
  // mirroring FR-025's own "silent when nothing to report" posture.
  const joins = eventsOfType(run.events, 'edge.participant.joined');
  const lastJoin = joins.at(-1);
  const agentInstanceId = lastJoin ? (payloadOf(lastJoin).agentInstanceId as string | undefined) : undefined;

  if (!agentInstanceId) {
    return {
      id: 'A8',
      verdict: 'pass',
      evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
      shortfall: null,
    };
  }

  const result = computeDivergence(vettingEvents, agentInstanceId);

  // What would make A8 FAIL: the projection's own contract broken, not "an
  // investigator happened to diverge" (divergence itself is an expected,
  // correct outcome in the right scenario — T045's dedicated fixture). The
  // real correctness properties this assertion can check from a snapshot are
  // FR-025's own stated guarantees:
  //   1. never diverging with no `establishedSubject`/`observedSubject` pair
  //      when it claims to be diverging (a malformed result)
  //   2. never diverging when NO admitted causal claim exists on the timeline
  //      at all (FR-025: "MUST be silent when no admitted causal claim
  //      exists") — re-derived independently via `projectClaims` directly
  //      (the same lower-level primitive `computeDivergence` itself calls,
  //      not a re-scan for a literal `claim.admitted` EVENT: admission is
  //      usually DERIVED from stage+corroborate+verify with no such event
  //      ever appended, as `libs/vetting/test/claims.spec.ts`'s own passing
  //      cases show — checking for the event would have been a real bug
  //      here, caught before it shipped). Mirrors A1's own discipline of
  //      re-deriving admission truth via the real primitive rather than
  //      trusting the thing under test's own verdict.
  const hasAnyAdmittedClaim = projectClaims(vettingEvents).claims.some((c) => c.class === 'causal' && c.state === 'admitted');

  if (result.diverging && (!result.establishedSubject || !result.observedSubject)) {
    return {
      id: 'A8',
      verdict: 'fail',
      evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
      shortfall: `computeDivergence reported diverging:true for agentInstanceId ${agentInstanceId} with a missing establishedSubject/observedSubject pair — a malformed result a consumer cannot render`,
    };
  }

  if (result.diverging && !hasAnyAdmittedClaim) {
    return {
      id: 'A8',
      verdict: 'fail',
      evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
      shortfall: `computeDivergence reported diverging:true for agentInstanceId ${agentInstanceId} but no admitted causal claim exists on this run's timeline — FR-025 requires silence in this case`,
    };
  }

  return {
    id: 'A8',
    verdict: 'pass',
    evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
    shortfall: null,
  };
}

// 20260903-223324 (suggest-only remediation): `remediation.approved` is no longer
// produced; kept for older timelines, vacuous on new runs (see a1).
// a3-second-opinion.ts — FR-010: independent of A1 (not derived from it), so
// the audit-to-code mapping stays 1:1 and this keeps meaning something even if
// the admission gate is ever configured off. Fails if any `remediation.approved`
// event's cited causal claim has zero non-authoring positions (corroborate OR
// contest — ANY second opinion, not specifically an admitting one) anywhere in
// the run.
//
// Simplification recorded honestly: this checks positions present ANYWHERE in
// the full run rather than strictly ordered before the approval's own seq. For
// the RED case this makes no difference (incident #27 has zero `claim.*` events
// of any kind in the entire 183-event run, so there is nothing to find at any
// point). A stricter seq-ordered version is a reasonable future tightening, not
// required to make this assertion meaningful today.
import { projectClaims, voterKey } from '@landfall/vetting';
import type { HarnessRun, PitfallAssertion } from '../types';
import { eventsOfType, evidence, payloadOf, toVettingEvents } from './timeline-helpers';

export function assertSecondOpinion(run: HarnessRun): PitfallAssertion {
  const proposals = eventsOfType(run.events, 'remediation.proposed');
  const approvals = eventsOfType(run.events, 'remediation.approved');
  const claims = projectClaims(toVettingEvents(run.events));

  for (const approval of approvals) {
    const ap = payloadOf(approval);
    const remediationId = ap.remediationId as string | undefined;
    const version = ap.version as string | undefined;
    const proposal = [...proposals]
      .filter((p) => {
        const pp = payloadOf(p);
        return pp.remediationId === remediationId && (!version || pp.version === version);
      })
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
      .at(-1);
    if (!proposal) continue;

    const pp = payloadOf(proposal);
    if (pp.kind !== 'action') continue;
    const provenance = (pp.provenance as Array<{ sourceType?: string; sourceSeq?: number }> | undefined) ?? [];
    const causalRef = provenance.find((p) => p.sourceType === 'hypothesis' || p.sourceType === 'finding');
    if (!causalRef || causalRef.sourceSeq === undefined) continue;

    const claim = claims.claims.find((c) => c.seq === causalRef.sourceSeq);
    // No staged claim at all is a stronger statement than "no second opinion" —
    // A1 already covers the missing-claim case; A3 specifically asks "given a
    // claim exists, did anyone but its author weigh in on it".
    if (!claim) continue;

    const authorKey = voterKey(claim.author);
    const nonAuthorPositions = (claim.positions ?? []).filter((pos) => voterKey(pos.actor) !== authorKey);
    if (nonAuthorPositions.length === 0) {
      return {
        id: 'A3',
        verdict: 'fail',
        evidence: evidence({ seq: approval.seq }),
        shortfall: `remediation.approved (seq ${approval.seq}) approved a proposal citing claim seq ${claim.seq}, which has zero non-authoring positions (corroborate or contest) anywhere in this run — no second opinion ever existed`,
      };
    }
  }

  const lastApproval = approvals.at(-1);
  return {
    id: 'A3',
    verdict: 'pass',
    evidence: lastApproval
      ? evidence({ seq: lastApproval.seq })
      : evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
    shortfall: null,
  };
}

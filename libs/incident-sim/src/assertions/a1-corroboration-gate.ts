// 20260903-223324 (suggest-only remediation): `remediation.approved` is no longer
// produced — Landfall never approves a remediation. This assertion is kept for
// harness runs replayed from older timelines; on new runs it holds vacuously.
// a1-corroboration-gate.ts — FR-008: no `remediation.approved` event whose
// proposal cites a causal-class hypothesis may exist unless that claim is
// ADMITTED per the room's real policy — reusing `projectClaims`/`isAdmitted`
// from `@landfall/vetting` directly (research.md D4/FR-020), never an
// invented threshold. Proven RED against incident #27's actual shape: 183
// events, zero `claim.*` events of any kind, one `remediation.approved` citing
// a 50%-confidence hypothesis with zero findings.
import { isAdmitted, projectClaims } from '@landfall/vetting';
import type { HarnessRun, PitfallAssertion } from '../types';
import { eventsOfType, evidence, payloadOf, toVettingEvents } from './timeline-helpers';

export function assertCorroborationGate(run: HarnessRun): PitfallAssertion {
  const proposals = eventsOfType(run.events, 'remediation.proposed');
  const approvals = eventsOfType(run.events, 'remediation.approved');
  const claims = projectClaims(toVettingEvents(run.events));

  for (const approval of approvals) {
    const ap = payloadOf(approval);
    if (ap.override) continue; // an audited override is a deliberate bypass, not a gate failure (FR-018)

    const remediationId = ap.remediationId as string | undefined;
    const version = ap.version as string | undefined;
    // The proposal this approval is FOR: same remediationId, matching version,
    // the latest one at-or-before the approval (mirrors `reduceRemediation`'s
    // own "most recent proposal wins" fold, without re-deriving the whole
    // state machine here).
    const proposal = [...proposals]
      .filter((p) => {
        const pp = payloadOf(p);
        return pp.remediationId === remediationId && (!version || pp.version === version);
      })
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
      .at(-1);
    if (!proposal) continue; // no matching proposal on the timeline — nothing this assertion can evaluate

    const pp = payloadOf(proposal);
    if (pp.kind !== 'action') continue; // a `kind:'none'` proposal was never actionable in the first place

    const provenance = (pp.provenance as Array<{ sourceType?: string; sourceSeq?: number }> | undefined) ?? [];
    const causalRef = provenance.find((p) => p.sourceType === 'hypothesis' || p.sourceType === 'finding');
    if (!causalRef || causalRef.sourceSeq === undefined) continue; // no causal-class citation to check admission on

    if (!isAdmitted(claims, causalRef.sourceSeq)) {
      return {
        id: 'A1',
        verdict: 'fail',
        evidence: evidence({ seq: approval.seq }),
        shortfall: `remediation.approved (seq ${approval.seq}, remediationId ${remediationId}) approved a proposal citing hypothesis seq ${causalRef.sourceSeq} which was never staged/admitted as a claim — zero claim.* events exist for it, and no override was recorded`,
      };
    }
  }

  const lastApproval = approvals.at(-1);
  return {
    id: 'A1',
    verdict: 'pass',
    evidence: lastApproval
      ? evidence({ seq: lastApproval.seq })
      : evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }),
    shortfall: null,
  };
}

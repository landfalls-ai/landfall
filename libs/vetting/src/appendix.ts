// appendix.ts — the close-out "considered, not admitted" section (feature 034).
//
// Invariant 4: staged is never silently lost. Rejection is not deletion, and an
// engagement ending is not a reason for a near-miss to vanish. Every claim that
// did NOT earn admission reaches the close-out record with its author, its class,
// the lattice rung it reached and the shortfall that kept it out — which is
// exactly the material a postmortem should be examining.
//
// Two deliberate constraints, both operator-confirmed:
//   • WITHDRAWN claims appear as a COUNT ONLY, never by content (FR-034) — the
//     author's retraction still means something.
//   • The section is SEGREGATED and labeled, and is NEVER fed to any agent
//     (FR-036). It is unvetted material by construction; folding it into findings
//     would launder it into exactly the shared context it failed to enter.

// ── WIDENED FOR FR-050 / FR-006 (Landfall Edge T185) ───────────────────────
//
// This builder mapped FIVE FIELDS and dropped two things its own source
// carried, so a near-miss reached the close-out record with nobody's name on it
// and no sense of when it was live:
//
//   • `Claim.positions` — a `Corroboration[]` with a full `ActorRef` per voter —
//     was dropped ENTIRELY. FR-050 requires the record to name the humans behind
//     a decision, and "who backed this claim and who pushed back" is exactly
//     that question for the claims that never made it.
//   • `AdmissionDecision.at` carries timestamps for every transition; the
//     mapping had none, so the record could not say when a claim was staged or
//     for how long it stood. `staged` is FR-006's window over it.
//
// The AUTHOR-WITHDRAWN constraint above is unaffected and stays absolute:
// withdrawn claims are still a COUNT ONLY, so no widened field can leak the
// content of a retraction.
import { validityWindow, type ValidityWindow } from '@landfall/edge-consolidation';
import {
  evidenceRank,
  EVIDENCE_LEVELS,
  type ActorRef,
  type Claim,
  type ClaimsProjection,
  type ConsideredNotAdmittedEntry,
  type ConsideredNotAdmittedSection,
  type ParticipantKind,
} from './types';

const EMPTY_NOTE = 'No claims were left unadmitted.';

/** A display name, never a raw id — this file's own line-28 rule. */
function nameOf(actor: ActorRef | undefined): string {
  return actor?.displayName || 'Participant';
}

function kindOf(actor: ActorRef | undefined): ParticipantKind {
  return actor?.kind ?? 'member';
}

/**
 * FR-006: the window during which the claim was STAGED.
 *
 * Opens at the claim's own seq (its staging event IS its identity — see
 * `Claim.seq`) and closes at the last recorded transition, when there was one.
 * A claim still staged at the end of the incident has an OPEN window, which is
 * the honest reading: nothing ended it.
 */
function stagedWindowOf(claim: Claim): ValidityWindow {
  const last = claim.history[claim.history.length - 1];
  return validityWindow(
    { seq: claim.seq, at: claim.at },
    last && typeof last.seq === 'number' && last.seq > claim.seq ? { seq: last.seq, at: last.at } : undefined,
  );
}

/** Build the close-out appendix from a claims projection. Pure and total. */
export function buildConsideredNotAdmitted(projection: ClaimsProjection | undefined): ConsideredNotAdmittedSection {
  const claims = projection?.claims ?? [];
  const entries: ConsideredNotAdmittedEntry[] = claims
    .filter((c) => c.state === 'staged')
    .map((c) => ({
      claimSeq: c.seq,
      statement: c.statement,
      // A display name, never a raw id (FR-024 / invariant 16).
      authoredBy: c.author?.displayName || 'Participant',
      class: c.class,
      finalLevel: EVIDENCE_LEVELS[evidenceRank(c.outcome?.level)],
      ...(c.outcome?.shortfall ? { finalShortfall: c.outcome.shortfall } : {}),
      // FR-050: name everyone who took a position, by display name and kind.
      positions: (c.positions ?? []).map((p) => ({
        by: nameOf(p.actor),
        kind: kindOf(p.actor),
        position: p.position,
        ...(p.reason ? { reason: p.reason } : {}),
        at: p.at,
      })),
      // FR-006: how long it stood in staging.
      staged: stagedWindowOf(c),
    }));

  const withdrawnCount = projection?.withdrawnCount ?? claims.filter((c) => c.state === 'withdrawn').length;

  return {
    entries,
    withdrawnCount,
    ...(entries.length === 0 && withdrawnCount === 0 ? { note: EMPTY_NOTE } : {}),
  };
}

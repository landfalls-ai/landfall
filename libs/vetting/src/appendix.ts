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

import { evidenceRank, EVIDENCE_LEVELS, type ClaimsProjection, type ConsideredNotAdmittedEntry, type ConsideredNotAdmittedSection } from './types';

const EMPTY_NOTE = 'No claims were left unadmitted.';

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
    }));

  const withdrawnCount = projection?.withdrawnCount ?? claims.filter((c) => c.state === 'withdrawn').length;

  return {
    entries,
    withdrawnCount,
    ...(entries.length === 0 && withdrawnCount === 0 ? { note: EMPTY_NOTE } : {}),
  };
}

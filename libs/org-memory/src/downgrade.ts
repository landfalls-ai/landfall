// downgrade.ts — the pure question R5's downgrade detection asks, in isolation
// from how the caller obtained its two inputs (feature 054, FR-015).
import type { SourceClaimRef } from './types';

/**
 * Is the claim a memory entry's content rested on still admitted?
 *
 * `quarantinedSeqs`/`admittedSeqs` are the SAME two sets the platform's
 * existing quarantine/admission chokepoint already computes for the source
 * incident (`projectVetting`/`projectClaims`) — this function asks the exact
 * question `excludeQuarantined`/`classifyClaim` answer at write time, asked
 * again later against the same recorded `sourceClaimRef.seq`, rather than a
 * fuzzy re-scan of the entry's content.
 *
 * A claim seq the caller has no information about (neither admitted nor
 * quarantined — e.g. the underlying event was never a claim at all) is
 * treated as "still fine" (`true`): this function only ever *demotes* on
 * affirmative evidence the claim was quarantined or lost admission, never on
 * absence of evidence.
 */
export function isSourceClaimStillAdmitted(
  sourceClaimRef: SourceClaimRef,
  quarantinedSeqs: ReadonlySet<number>,
  admittedSeqs: ReadonlySet<number>,
  verifiedSeqs: ReadonlySet<number> = new Set(),
): boolean {
  if (quarantinedSeqs.has(sourceClaimRef.seq)) return false;
  if (verifiedSeqs.has(sourceClaimRef.seq)) return true;
  if (admittedSeqs.size === 0) return true;
  return admittedSeqs.has(sourceClaimRef.seq);
}

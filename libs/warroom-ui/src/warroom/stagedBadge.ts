// stagedBadge.ts — feature 20260904-095747 (D1). WHICH feed rows get the
// "waiting for the room" badge, as a pure function of the claims response.
//
// A sibling of `shadowBadge.ts`, for the same reason it is a module of its
// own: the rule is worth testing directly, and `useAdmission` cannot be
// imported into a unit test without the Vite-only api client.
//
// The rule: an edge agent's finding or hypothesis that is the SOURCE of a
// still-staged claim (the claim's provenance points at the row's seq) is in
// the members' feed and waiting for the room's vote. Once the claim is
// admitted, withdrawn or rejected it leaves `staged` and the badge goes.

type ProvenanceLike = { provenance?: Array<{ sourceType?: string; sourceSeq?: number }> };

export interface StagedBadgeInput {
  staged?: ProvenanceLike[];
  /** Claims already admitted: a source any of them cites is IN the main
   * context and is never badged, however many later claims cite it too
   * (senior review of PR #2174, finding 4). */
  admitted?: ProvenanceLike[];
}

function sourceSeqs(claims: ProvenanceLike[] | undefined): Set<number> {
  const out = new Set<number>();
  for (const c of claims ?? []) {
    for (const ref of c.provenance ?? []) {
      if ((ref.sourceType === 'finding' || ref.sourceType === 'hypothesis') && typeof ref.sourceSeq === 'number') out.add(ref.sourceSeq);
    }
  }
  return out;
}

export function stagedSourceSeqsFrom(claims: StagedBadgeInput): Set<number> {
  const settled = sourceSeqs(claims.admitted);
  const out = new Set<number>();
  for (const seq of sourceSeqs(claims.staged)) if (!settled.has(seq)) out.add(seq);
  return out;
}

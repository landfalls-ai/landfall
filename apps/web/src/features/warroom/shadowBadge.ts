// shadowBadge.ts — #253. WHICH feed rows get the "would be held in staging"
// badge, as a pure function of the claims response.
//
// A module of its own, beside `vettingRealtime.ts` and for the same reason: the
// rule is worth testing directly, and `useAdmission` cannot be imported into a
// unit test without dragging in the Vite-only api client.
//
// The rule has one job — never let the badge lie. "Would be held" is only true
// in shadow. With the gate ENFORCING, the claims named here are genuinely held
// and are not in the feed at all; with it OFF, the gate would have held nothing.
// So a mode this function does not recognize badges nothing.

/** The two fields of the claims response this decision reads. */
export interface ShadowBadgeInput {
  mode?: 'off' | 'shadow' | 'on';
  wouldExcludeSeqs?: number[];
}

export function shadowExcludedFrom(claims: ShadowBadgeInput): Set<number> {
  return new Set(claims.mode === 'shadow' ? (claims.wouldExcludeSeqs ?? []) : []);
}

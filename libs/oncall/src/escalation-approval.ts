// escalation-approval.ts — PURE: the content-hash version an org's standing
// escalation-policy approval is bound to (feature 056/story #211, research.md
// R7). Mirrors `libs/comms/src/messages.ts`'s `versionOf` byte-for-byte — same
// DJB2 shape, same reasoning: the version IS the content, so there is no
// monotonic counter for a write path to forget to bump, and an edit is
// structurally impossible to miss.
//
// Deliberately scoped to ONLY the org's own stored escalation configuration
// (timeout + fallback responder list) — PagerDuty-side policy content is
// EXCLUDED from this hash (2026-08-19 spec clarification, FR-016): Landfall
// does not store or own it, so it cannot be content-hashed here. A PD-policy
// edit therefore does not invalidate a standing approval — a named, accepted
// gap (research.md R7), not an oversight.
//
// Amended for native on-call (specs/20261017-130858-native-oncall, review #5):
// when the org's on-call source is Landfall, Landfall DOES store and own the
// default escalation policy, so its fingerprint (`nativePolicyFingerprint`) is
// part of the hash. Editing that policy, or switching the source, changes who
// can be paged automatically and so invalidates the approval. The fingerprint
// is absent for every other org, so their versions are unchanged.

import type { EscalationConfig } from './types';

/**
 * Deterministic content hash of an org's own stored escalation configuration.
 * Same config -> same version, always; any change to `timeoutMinutes` or the
 * ordered `fallbackResponders` list (membership OR order) -> a different
 * version, which is exactly what makes "any edit invalidates the approval"
 * (FR-002/FR-016) a pure comparison rather than a maintained flag.
 */
export function escalationPolicyVersionOf(config: EscalationConfig): string {
  const canonical = `${config.timeoutMinutes}|${config.fallbackResponders
    .map((r) => `${r.responderId}:${r.displayName}:${r.email ?? ''}`)
    .join(',')}${config.nativePolicyFingerprint ? `|native:${config.nativePolicyFingerprint}` : ''}`;
  let h = 5381;
  for (let i = 0; i < canonical.length; i++) h = ((h << 5) + h + canonical.charCodeAt(i)) >>> 0;
  return `v${h.toString(16)}`;
}

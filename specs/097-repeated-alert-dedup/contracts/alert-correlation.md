# Contract: Alert Correlation Fallback

No new HTTP endpoint for ingest itself — this feature changes the internal behavior of
`TriggersService`'s existing `ingest()` core, exactly at the point 068's own contract
(`specs/068-fingerprint-dedup/contracts/fingerprint-dedup.md`) defines as the no-fingerprint skip
branch. One new admin-gated settings field is added to the existing org-settings surface.

## `TriggersService.ingest()` — 068's skip branch, extended

068's contract states: "A `NormalizedTrigger` with no fingerprint ... skips this step entirely
and behaves exactly as it does today — always creates a new incident." This feature replaces that
"always creates" with: compute a correlation key (data-model.md) from the trigger's already-
resolved entity/severity; consult `AlertCorrelationService`; on a match, attach via 068's own
`bumpRefireCount()`; otherwise, create the incident as today and record the new correlation key.

A trigger that already has a 068 fingerprint, or is `manual`/`edge-investigation`, never reaches
this code path at all (FR-001/FR-011) — enforced by running strictly after 068's own fingerprint
check, not by a second, independent classification (research.md R6).

## `AlertCorrelationService` (new)

- `findOrClaim(tenantId, correlationKey, requestId): Promise<{ kind: 'new' } | { kind: 'attach', incidentId: string } | { kind: 'unavailable' }>`
  — the one entry point `ingest()` calls. Returns `'unavailable'` on any Redis error, never
  throws (FR-008) — the caller always proceeds as if `'new'` was returned when this happens, so a
  Redis outage degrades ingest latency and dedup accuracy only, never ingest success.
- `resolve(tenantId, correlationKey, incidentId): Promise<void>` — overwrites a `pending:`
  placeholder with the real incident id, called after the incident is durably created. Never
  throws into the caller's success path; a failure here only means the NEXT delivery misses this
  incident as a correlation target, which is the same safe direction as FR-008.
- `relink(tenantId, correlationKey, newIncidentId): Promise<void>` — the closed-incident case;
  overwrites an existing resolved key with a new incident id, preserving the key's remaining TTL.

## Org settings (existing route family, one new field)

The existing admin-gated organization-settings PATCH route (resolved to its real current path at
implementation time) gains one new optional field, `alertCorrelationWindowSeconds` — same guard
chain, same audit posture as `guestJoinEnabled`/`onCallHandoffWarningMinutes`. No new endpoint.

## Read-model addition

None beyond what 068 already contributes — an incident opened or attached via correlation carries
exactly the same `trigger.refired`/`previousIncidentId` shape 068 already surfaces, so any UI or
API surface reading those fields already works for this feature with zero additional change.

## Shared invariant test (mirrors 068's own "Shared invariant" contract note)

A test asserting, for a no-stable-id source: (1) a trigger with no matching correlation key opens
exactly one incident; (2) the same correlation key attaches a second, near-simultaneous delivery
to that incident, re-fire count 2; (3) N rapid concurrent deliveries for the same key across two
simulated replicas → still one incident, count accurately N+1, verified against the two-Nest-
instances-sharing-one-Redis harness (research.md's Testing section); (4) after the configured
window elapses, the same correlation key opens a new incident even though the prior one is still
open; (5) the incident from (1) is closed, then the same key fires again → a NEW, distinct
incident, `previousIncidentId` pointing at the first; (6) two correlation keys computed from
genuinely different resolved entities never collide; (7) with Redis made unreachable for the
duration of the test, every delivery still creates or would create an incident, and no request
errors; (8) a trigger with a 068 fingerprint present never invokes this service at all, asserted
structurally; (9) a `manual`/`edge-investigation` trigger never invokes this service either,
asserted the same way; (10) two organizations whose deliveries would compute identical
correlation-key material never attach across the tenant boundary — each gets its own incident.

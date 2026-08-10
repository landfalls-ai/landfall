# Phase 0 Research: Per-Capability Egress Consent

No `NEEDS CLARIFICATION` markers were left in `spec.md`. This document records the real design
decisions made during planning, each grounded in the current code (verified, not assumed).

## R1: Where the three consent booleans live

**Decision**: Widen the existing `EGRESS_FLAG_ID = 'oncall-egress'` marker row's `nonSecrets`
JSON blob (`apps/core-api/src/integrations/integrations.service.ts:52`, `:448-459`) from
`{ realEgressEnabled: boolean }` to additionally carry a `capabilities` object:

```json
{
  "realEgressEnabled": true,
  "capabilities": { "comms": true, "paging": false, "channelMirror": false }
}
```

**Back-compat read rule** (FR-006/SC-004): if `capabilities` is present, use it directly. If
`capabilities` is absent but the legacy `realEgressEnabled` is `true`, treat all three as armed
(the exact behavior a Slack-configured, flag-on tenant has today, since all three call sites
currently key off that one boolean). If both are absent/false, all three are not armed. This is
a pure read-time interpretation — no backfill/migration script is needed, and no tenant's stored
row needs to change shape until it is next written.

**Rationale**: `StoredIntegration.nonSecrets` is already `Record<string, unknown>` — an arbitrary
JSON object — so widening it is additive and requires no migration (FR-007). This is the same
"marker row, not a real provider" pattern the row already establishes.

**Alternatives considered**: A new table (`org_egress_capabilities` or similar) — rejected,
directly against FR-007 and against the story's own explicit direction ("No new table, no new
migration; the row already holds a JSON non-secret blob"). Three separate marker rows (one per
capability, reusing `integrationId` as the discriminator) — rejected as needless complexity
versus one row with a wider blob; it would also require three separate `store.list()` entries to
scan instead of one lookup.

## R2: How per-capability audit attribution is achieved with zero new audit code

**Decision**: Add a new route, `PUT /o/:slug/oncall/egress/:capability`, alongside the existing
`PUT /o/:slug/oncall/egress`. The existing global `AuditInterceptor`
(`libs/observability/src/audit/audit.interceptor.ts`) already attributes every state-changing
request to `{actor (from session), action (HTTP method), target (request URL), tenant}` — with
**zero interceptor code change needed**, a request to `.../egress/comms` versus `.../egress/paging`
already produces a distinctly-targeted audit record, because the capability is now part of the
URL the interceptor already reads.

**Rationale**: Verified by reading `audit.interceptor.ts` in full — `buildRecord()` reads
`request.originalUrl` for `target` and `request.user` for `actor`; it does not read the request
body. Putting the capability in the path (rather than only in the body) is what makes FR-010/SC-005
("independently attributable... to which capability was changed") true using the audit mechanism
that already exists, rather than extending `AuditRecord`'s shape or `AuditInterceptor`'s body-reading
behavior — a strictly smaller, contained change (Principle I).

**Alternatives considered**: Keep one route and add `capability` to the request body — rejected;
it would require teaching the shared `AuditInterceptor` to read and surface body fields, a change
to a library every other state-changing endpoint in the platform also goes through, for the
benefit of exactly one endpoint.

## R3: Provider eligibility stays exactly what it is today, per capability

**Decision**: This story does not change what "eligible" means for any of the three capabilities.
Verified by reading each call site's current implementation:
- `comms.service.ts:59-68` (`adaptersFor`) — gates on `isRealEgress`, which today resolves to
  `slackConfigured && flag`.
- `oncall.service.ts:150` (`mapResponders`) — gates on `isRealEgress`, then calls
  `this.integrations.lookupSlackUser(...)`, a Slack-specific API — there is no generic "chat
  provider" abstraction on this path today.
- `oncall.service.ts:333` (`ensureChannel`) and `channel-mirror.service.ts:127` (refresh) — gate
  on `isRealEgress`, then call `this.integrations.ensureSlackChannel(...)`, also Slack-specific.

Since paging and the channel mirror are implemented against the Slack API specifically (not the
capability-filtered registry story #301 introduces for `comms.service.ts` alone), their
eligibility signal for this story stays `slackConfigured` — byte-identical to today. Only the
**consent** half of the `eligible && consent` formula becomes per-capability; the **eligible** half
is untouched for paging/channel-mirror, and inherits whatever `comms`'s eligibility check already
is at merge time (today `slackConfigured`; after story #301 merges, the capability-derived check
#301 installs) with zero further change on this story's part — this story reads whatever single
"is a real provider configured for the thing this capability protects" signal
`IntegrationsService` already computes.

**Rationale**: Keeps this story's blast radius to exactly the consent axis named in its own title
and acceptance criteria. Extending paging/channel-mirror to a general provider registry (Teams,
Telegram) is real, separately-scoped future work — not silently bundled in here.

**Alternatives considered**: Generalizing all three capabilities' eligibility to the registry-driven
check story #301 introduces — rejected for this increment; #301's own scope is explicitly `comms.service.ts`'s
`adaptersFor`, not `oncall.service.ts`'s Slack-specific lookups, and conflating the two stories'
scopes would make each harder to verify/land independently (Principle VII).

## R4: The bulk (`PUT /o/:slug/oncall/egress`) route's semantics after this change

**Decision**: The existing bare route keeps working exactly as before for its own test
(`oncall-egress-mode.integration-spec.ts`, unmodified) by mapping `{enabled}` to setting **all
three** capability-consent booleans to `enabled` in one write. This is a distinct operation from
the new per-capability route, not a second way to reach the same state (FR-011): "set one
capability" and "set all three at once" are different requests with different targets and
different intended semantics, each with exactly one code path.

**Rationale**: Confirmed the ONLY caller of `setRealEgress` today is `OnCallEgressController.set()`
— no other internal caller exists to migrate. Preserving the bulk route's shape means the
pre-existing integration test's assertions (which never reference a capability) continue to hold
without modification, which is the strongest available proof of FR-006/SC-004.

**Alternatives considered**: Removing the bulk route entirely and requiring three separate PUTs —
rejected; it would break the existing, passing regression test and the story's own FR-011
explicitly calls for keeping a working all-at-once action.

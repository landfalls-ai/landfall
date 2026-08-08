# Phase 0 Research: PD incident create/ack/resolve from the room (approval-gated)

No `NEEDS CLARIFICATION` markers exist in this feature's Technical Context.

## R1: Build on `libs/remediation` (feature 007) vs. `CommsService` (feature 009)

**Decision**: Build this feature's propose→approve→send mechanism on the
existing `libs/remediation` state machine (`ProposalInput{actionType, params,
description}` → `proposed`/`approved`/`executing`/`executed`/`failed`),
registering a new `PagerDutyWriteAdapter implements WriteAdapter`, exactly
the same shape as the existing `AwsRemediationAdapter`.

**Rationale**: The epic/story text names "the existing feature-009
draft→approve→send gate" as the reused mechanism, but feature-009's
`OutboundMessage` type is structurally a chat/Slack message —
`{channel, body, kind}`. A PagerDuty write (create an incident with a title
and service reference; acknowledge/resolve by incident id) is not a message
with a channel and a body; forcing it into that shape would mean encoding
structured parameters as text and inventing a fake "channel" for an API
call that has none. `libs/remediation`'s `ProposalInput.params:
Record<string, unknown>` is a direct, undistorted fit, and its safety
properties are byte-for-byte the same ones feature-009 offers: a version-bound
human approval, at-most-once send, immutable event-sourced trail
(`canExecute()`'s guard is identical in spirit to feature-009's
`SendGuardDecision`). This is a reasonable engineering-pattern
interpretation of "reuse the feature-009 gate" — reuse the *safety
guarantee*, not the *message-shaped data type* — recorded here rather than
escalated, because it does not change what the story's acceptance criteria
require and a wrong choice here costs nothing to correct later (both
mechanisms already exist and are proven).

**Alternatives considered**:
- *Literally reuse `CommsService.draft()`/`OutboundMessage`*: rejected —
  would require serializing structured PD parameters into a `body` string
  and inventing a placeholder `channel`, then re-parsing that string at
  send time — a worse, less type-safe version of what `params:
  Record<string,unknown>` already gives for free.
- *Build a third, PD-specific propose/approve/send mechanism*: rejected —
  the platform already has two proven implementations of this exact safety
  pattern; a third would violate Principle I's "don't build infra plumbing
  that's already been built" spirit even though it would technically be
  Landfall-core code, and would fragment the audit story (two different
  approval-gate UIs/APIs for a user to learn instead of one).

## R2: A new, separately-configured write credential (spec FR-004/FR-005)

**Decision**: Add a new `writeApiToken` field to the existing PagerDuty
provider's `configSchema.fields` in `libs/integrations/src/pagerduty-adapter.ts`,
distinct from the existing `apiToken` (read) and `webhookSecret` (inbound
verification) fields. The new write methods (`createIncident`,
`acknowledgeIncident`, `resolveIncident`) read ONLY `writeApiToken` and throw/
fail closed when it is absent, exactly mirroring how the existing
`readOnCall()` fails closed on a missing `apiToken`.

**Rationale**: `configSchema.fields` is the adapter's already-established
extensibility point for adding a new credential to one provider (see
`webhookSecret`'s own addition for story #206) — no new config-storage
mechanism, no new secret-backend integration, just a third named field on
an existing, already-vault-backed (feature 041) provider config. This
satisfies FR-004's "never silently inherited from the read-only token" by
construction: the write methods have no code path that reads `apiToken`.

**Alternatives considered**:
- *Reinterpret `apiToken` as read+write once a "write enabled" flag is
  set*: rejected outright — this is precisely the "read creds silently gain
  write power" failure mode the story's Story 2 exists to prevent.
- *A wholly separate PagerDuty-write "provider" entry (a second row in the
  integrations list)*: rejected — the on-call and paging capabilities the
  existing provider offers and the new write capability are the same
  external system from the tenant's point of view; splitting it into two
  provider entries would confuse the existing integrations UI's mental
  model (one card per external system) for a distinction (read vs. write
  scope) that a second credential field already expresses cleanly.

## R3: "Linked PagerDuty incident" resolution reuses story #206's existing fact

**Decision**: Read the incident's linked PagerDuty incident id from the
existing `pagerduty.incident.linked` event (already appended by story
#206's trigger-ingest path, `apps/core-api/src/triggers/pagerduty.service.ts`)
folded from the timeline; a successful "create" send appends that SAME
event type (not a new one) so later ack/resolve proposals on the same
incident find it via the identical fold.

**Rationale**: Story #206 already solved "how does a Landfall incident know
its PagerDuty incident id" for the inbound-trigger case; reusing the exact
event type for the outbound "we just created one" case means one fold
function serves both origins, and a consumer of "what's the linked PD
incident" never needs to know or care whether the link came from an inbound
webhook or an outbound create action.

**Alternatives considered**:
- *A new event type owned by this feature (e.g. `remediation.pd.linked`)*:
  rejected — would require every future consumer of "what's this incident's
  linked PD id" to check two event types instead of one, for no benefit;
  the existing event's payload shape (`{incidentId, pdIncidentId}`) already
  fits this feature's need exactly.

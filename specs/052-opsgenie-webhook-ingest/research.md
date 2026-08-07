# Research: Opsgenie Action Webhook Inbound

## Decision 1 — Authentication mechanism: per-organization shared secret header, hashed at rest

**Decision**: A new `Organization.opsgenieWebhookSecretHash` column (SHA-256, mirroring
`triggerIngestTokenHash`) holds the hash of a secret the organization's admin generates once (via
a new "(re)issue Opsgenie webhook secret" endpoint, same shape as the existing `POST
/o/:slug/triggers/ingest-token`) and pastes into Opsgenie's "Custom Headers" field on the webhook
integration (e.g. `X-Landfall-Opsgenie-Secret: <secret>`). A new `OpsgenieWebhookGuard` reads that
header, hashes the presented value, and looks up the organization by hash match — the same
resolve-tenant-from-credential shape as `IngestTokenGuard`.

**Rationale**: Opsgenie's action webhooks support custom HTTP headers on the outgoing call but
have no first-class HMAC-signature feature the way PagerDuty Webhooks v3 does
(`X-PagerDuty-Signature`, which sibling task #237 verifies). A shared secret compared by hash is
therefore the strongest mechanism actually available without asking the organization to run
anything extra on their side, and it is a mechanism this codebase already has one working,
audited implementation of (`IngestTokenGuard`) — reusing that shape rather than inventing a new
one keeps the review surface small.

**Alternatives considered**:
- *Reuse `Organization.triggerIngestTokenHash` directly* — rejected. That token already has its
  own lifecycle (issued/rotated via `POST /o/:slug/triggers/ingest-token`, presented as
  `Authorization: Bearer` for the generic `POST /triggers` path). Overloading it for Opsgenie
  would mean rotating one credential silently breaks the other, and would put an
  operator-facing-scripts credential into a third party's UI configuration field, which is a worse
  exposure surface for that specific credential.
- *IP allowlisting Opsgenie's published egress ranges* — rejected as a sole mechanism (real, but
  Opsgenie's IP ranges are broad and shared across all Opsgenie customers, so it authenticates
  "this came from Opsgenie's infrastructure," never "this came from *this* organization's Opsgenie
  account" — the actual thing that must be proven per FR-002).
- *URL-embedded secret* (`POST /triggers/opsgenie/:secret`) — rejected per feature 040's own
  precedent: a token in the URL is written in plaintext into Caddy's access logs and (for
  Opsgenie specifically) into Opsgenie's own webhook configuration/delivery-history UI, which is a
  worse blast radius than a custom header for no compensating benefit.

## Decision 2 — Endpoint shape and posture: mirror `POST /triggers/aws-sns`, not `POST /triggers`

**Decision**: `POST /triggers/opsgenie` is a public, unauthenticated-by-session controller route
(no `SessionAuthGuard`), guarded only by the new `OpsgenieWebhookGuard`, registered on the
existing `TriggerIngestController`-adjacent controller set inside `TriggersModule`. It follows
feature 040's rejection posture: cost-ascending checks (header presence → hash comparison → DB
lookup only after a hash could plausibly match), byte-identical rejection bodies regardless of
cause, and **never a 5xx for an authentic-but-unprocessable payload** (an unrecognized action type
or malformed-but-authenticated body returns 200/202, logged, not retried).

**Rationale**: `POST /triggers` (the generic ingest-token path) is bearer-token-in-header
authenticated but was designed around a caller Landfall's own docs tell operators to configure —
its response contract (`TriggerResult`, 201) assumes every accepted call opens exactly one
incident. Opsgenie's Acknowledge/Close actions are legitimate accepted calls that must NOT open an
incident (FR-006/FR-007), so reusing `TriggerIngestController`'s response contract verbatim would
misrepresent what happened. The SNS endpoint already solved "public, single-purpose, must never
retry-storm on our own rejections" for a comparable inbound-webhook shape, so this plan reuses its
shape rather than `POST /triggers`'s.

**Alternatives considered**: Extending `POST /triggers` with an Opsgenie-shaped body — rejected,
would require every existing `IngestTokenGuard`-protected caller's response contract to grow a
new "nothing happened, this was just an ack" outcome it doesn't need, and would mix two different
authentication mechanisms behind one guard.

## Decision 3 — Open-or-attach + Ack/Close dispatch: a new `OpsgenieAlertLink` table

**Decision**: One new Prisma model, `OpsgenieAlertLink { tenantId, opsgenieAlertId, incidentId,
createdAt }`, `@@unique([tenantId, opsgenieAlertId])`. On `Create`: look up by
`(tenantId, opsgenieAlertId)`; a hit with an OPEN linked incident → attach (append, no new
incident); a miss → open a new incident via the existing `TriggersService` core, then insert the
link row inside the same flow. On `Acknowledge`/`Close`: look up the same way; a hit → append a
timeline event to the linked incident; a miss → accept (2xx), do nothing (FR-007).

**Rationale**: See plan.md's Complexity Tracking entry — this is the one place this feature adds
state outside the timeline itself, and it is deliberately modeled as a derived, rebuildable index
(same status as `IncidentMetrics`), not a second source of truth. The alternative of *not* tracking
the linkage and instead treating every Create as "new incident" would directly violate FR-005 and
the epic's own explicit failure class ("no PD/OG duplicate incident bug").

**What "OPEN" means for the attach check**: an incident whose most recent `status.changed` event
(if any) is not a terminal status. This reuses the existing status projection already read
everywhere else in the codebase (e.g. `findSimilarIncidents()`) rather than inventing a second
notion of "open."

**Alternatives considered**: Storing the Opsgenie alert id inside the `incident.triggered` payload
only, and querying JSON payloads to find it — rejected (see plan.md Complexity Tracking: unbounded
scan, no index). Storing it as a new column directly on `Incident` — rejected because an incident
can, in principle, later be linked from more than one source alert over its life (e.g. Opsgenie
routing changes and re-fires under a new alert id for the same underlying condition, or the org
later also wires PagerDuty for the same room) and a single nullable column can't hold that
one-to-many shape as cleanly as a separate table with room to add a `source` discriminator later.

## Decision 4 — Two new timeline event types for Acknowledge/Close

**Decision**: `TRIGGER_EVENT_TYPES` (or a small sibling constant colocated with it) gains
`OPSGENIE_ALERT_ACKNOWLEDGED = 'opsgenie.alert.acknowledged'` and `OPSGENIE_ALERT_CLOSED =
'opsgenie.alert.closed'`, each a system-actor event carrying `{ opsgenieAlertId, receivedAt }` as
provenance. `Create` continues to use the existing `INCIDENT_TRIGGERED` +
`SEVERITY_PROPOSED` pair unchanged (just a new `source: 'opsgenie'` / `ingest: 'opsgenie'` value on
the existing payload shape) — no new event type needed for the open/attach path itself.

**Rationale**: Constitution Principle IV requires every state-changing/security-relevant action to
produce an auditable event with actor/action/target/outcome; "Opsgenie says this alert was
acknowledged/closed" is exactly that kind of fact and, per FR-008, must land as a **timeline fact
distinguishable from a Landfall status change**, not be folded into the generic `status.changed`
event type (which would make it indistinguishable from a human resolving the incident inside
Landfall — the opposite of what FR-008 requires).

**Alternatives considered**: A single generic `opsgenie.alert.action` event with an `action` field
— rejected as needlessly generic for only two concrete cases the spec defines (Create is already
handled by the existing pair); a single combined type is harder for downstream readers (postmortem
scribe, brief) to pattern-match than two named ones, and the existing `selfmon.alert.raised` /
`selfmon.alert.recovered` precedent in this codebase already establishes "one event type per
distinct kind of thing that happened" as the house style.

## Decision 5 — Region handling (`us` / `eu`)

**Decision**: No new region-handling logic is needed on the **inbound** webhook path itself.
Opsgenie's outbound webhook payload shape does not vary by region — region only matters for the
*read-side* adapter's outbound API host (`api.opsgenie.com` vs `api.eu.opsgenie.com`), which
`libs/integrations/src/opsgenie-adapter.ts` already handles and this feature does not touch.

**Rationale**: Verified by reading the existing adapter (`opsgenie-adapter.ts`) — region is a
config value used only to pick which host to call *outward*; nothing about an *inbound* webhook
delivery differs by region. Documenting this explicitly (rather than silently assuming it) is
what turns spec.md's edge case into a closed question instead of a live unknown.

## Decision 6 — `TriggerSource` vocabulary: add `'opsgenie'` where the ingest path actually reads it

**Decision**: Add `'opsgenie'` to `TriggerSourceSchema` in `libs/contracts/src/trigger-events.ts`
(the enum `IncidentTriggeredPayload.source` actually validates against) and add `'opsgenie'` to
that same payload's `ingest` enum (currently `'token' | 'session' | 'sns'`). The **separate**
`TriggerSource` type in `libs/triggers/src/types.ts` (`datadog | coralogix | grafana`, used by the
feature-011 `normalizeTrigger()` dispatcher for the read-only `/o/:slug/triggers/:source/normalize`
preview endpoint) is **not** touched by this feature — that dispatcher serves a different, session
authenticated preview surface this story does not use.

**Rationale**: This confirms, in code, the drift story #320 ("the two TriggerSource enums
disagree") already names. Rather than attempting #320's full reconciliation as a side effect of
this story (out of scope, and risks changing behavior of unrelated call sites), this feature adds
its one new value only to the enum its own ingest path actually validates against, and leaves a
pointer to #320 in spec.md's Assumptions so the reconciliation work stays visible and tracked
separately.

**Alternatives considered**: Resolving #320 as a prerequisite of this story — rejected as scope
creep; #320 is independently tracked, prioritized, and sized as its own story, and blocking this
P0 story on it would delay closing the actual gap (Opsgenie cannot wake Landfall at all today) for
a vocabulary cleanup with no user-facing effect on this feature's own acceptance criteria.

## Decision 7 — Rate limiting

**Decision**: `@Throttle({ default: { limit: 60, ttl: 60_000 } })` on the new endpoint (double
`selfmon`'s 30/min budget, since a single Opsgenie account can plausibly fire Create + Acknowledge
+ Close across several concurrently-open alerts, unlike SNS's much sparser alarm cadence),
layered under the same Caddy per-IP and global NestJS throttler tiers every public endpoint
already has.

**Rationale**: Matches the existing layered posture (feature 040) rather than inventing a new
rate-limiting mechanism; the specific number is a conservative multiple of the closest existing
precedent, adjustable later without a design change if real traffic proves it wrong.

**Alternatives considered**: No endpoint-specific limit (rely on Caddy/global throttler alone) —
rejected because SC-004 explicitly wants a demonstrable, testable reject-before-DB-read budget
that an integration test can assert against, and the global throttler's window is not scoped to
this endpoint alone.

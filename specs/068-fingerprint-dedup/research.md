# Phase 0 Research: Fingerprint Dedup — Re-Firing Alert Attaches, Never Duplicates

## R1: A derived index table, not a payload-query lookup — and why it must differ from Opsgenie's

**Decision**: Add a new tenant-scoped, RLS-protected table `AlertFingerprintLink`
(`tenantId`, `fingerprint`, `incidentId`, `updatedAt`), `@@unique([tenantId, fingerprint])`,
mirroring `OpsgenieAlertLink`'s "derived, droppable, rebuildable index" status
(`apps/core-api/src/triggers/opsgenie-link.service.ts`'s own file-header framing) — it is never a
second source of truth, only an index from `(tenant, fingerprint)` to "the incident currently
representing this alert." Unlike `OpsgenieAlertLink`, whose rows are written once and never
updated (that service's own docstring: "a re-opened alert under the same Opsgenie alert id after
its incident closes is out of scope for this story"), this table's row for a fingerprint is
**upserted** — updated to point at a new incident id whenever the previously-linked incident has
closed and a new episode opens (FR-006/FR-007, User Story 2). Openness of the linked incident is
re-derived live at read time from the timeline fold (`projectState` + `isOpenStatus`), exactly
like `OpsgenieLinkService.isIncidentOpen()` — never cached on the link row itself, so a status
change made anywhere else (a human closing the incident) is immediately reflected without any
write to this table.

**Rationale**: PagerDuty's own dedup (`pagerduty.service.ts`) needs no table at all because a
PagerDuty *incident id* is a strong enough external identity that a direct
`payload->'externalRef'->>'id'` query against `timeline_events` is cheap and correct. A generic
fingerprint spanning every source — including the two (Datadog, CloudWatch) with no native
external identity and potentially much higher alert volume — needs an indexed lookup path rather
than a JSON-payload scan on every single ingest call (FR-009's "no ingest bottleneck"
requirement). A dedicated table with a real b-tree index on `(tenant_id, fingerprint)` is the
same trade PagerDuty's own file-header explicitly did NOT need to make and Opsgenie's table
already made for the identical reason (an alert id lookup is a first-class query, not an
occasional one).

**Alternatives considered**:
- PD-style payload query (no table). Rejected: acceptable at PagerDuty's realistic delivery
  volume (a handful of pages), not something to assume for Datadog/CloudWatch, whose whole point
  is high-frequency automated alerting — the class of source this story exists to protect.
- Reusing `OpsgenieAlertLink` itself, generalized. Rejected: its "written once, never updated"
  invariant is load-bearing for its own story's narrower scope and changing it would be an
  undocumented behavior change to already-shipped code outside this story's remit; a new,
  purpose-built table is a smaller, more legible diff.

## R2: Fingerprint computed in the per-source normalizer, from provider-native identity

**Decision**: Each per-source normalizer (`normalizeCloudWatch`, `normalizeDatadog` in
`apps/core-api/src/triggers/normalize.ts`; `normalizePagerDutyTrigger` and any future
multi-source provider normalizer in `@landfall/triggers`) computes
`fingerprint = sha256('<source>:<provider-native-identity>')` — for CloudWatch, the alarm
name/ARN; for Datadog, the monitor id; for PagerDuty, `event.data.serviceId` (already extracted
as `service` in `normalizePagerDutyTrigger`); for Opsgenie, its alert's tags/entity per its own
existing normalizer. The result is threaded onto `NormalizedTrigger` as a new field and, from
there, stamped onto `incident.triggered`'s payload the same additive way `externalRef` already
is.

**Rationale**: Spec FR-001/FR-002 requires exactness — "no approximate matching." The
provider-native identity (an alarm name, a monitor id) is already the field each source uses as
its own stable identity; resolving through `resolveTrigger`'s entity-heuristic layer first (as
the generic ingest path does for display) would inject exactly the fuzziness FR-002 forbids,
since `resolveEntity` is designed for human-readable display, not for exact-match identity.

**Alternatives considered**:
- Fingerprint from the resolved `entity` (`resolveTrigger(normalized).entity`). Rejected per
  above — entity resolution is a display/severity concern (feature 002), not an identity concern,
  and coupling the two would make dedup accuracy depend on entity-resolution heuristics changing
  for unrelated reasons.

## R3: The generic ingest core gains the attach step; PagerDuty/Opsgenie keep their own, layered on top

**Decision**: `TriggersService.ingest()` (the shared private core every entry point funnels
through) gains a fingerprint-based attach-or-create step, structured exactly like
`PagerDutyWebhookService.decide()`: an advisory transaction lock keyed
`fingerprint:<tenantId>:<fingerprint>` (serializing only re-fires of the *same* alert, mirroring
`pg_advisory_xact_lock(hashtext('pd:...'))`), then the `AlertFingerprintLink` lookup + live-open
check from R1. `PagerDutyWebhookService`/`OpsgenieLinkService` keep their own existing
externalRef/alert-id attach logic UNCHANGED (R1's rationale — a native external id is a stronger
identity than a derived fingerprint) but now ALSO stamp the same fingerprint field onto
`incident.triggered` and call the new shared "bump re-fire count" step on their own `linked`
outcome, so FR-005/FR-008's visible-count parity holds without them adopting the generic
attach-decision path itself.

**Rationale**: Matches Assumptions in spec.md — PD/OG's mechanism is not replaced, only extended
to emit the same visible signal. Concretely: `PagerDutyWebhookService.open()` computes and passes
a fingerprint into `TriggersService.ingestPagerDuty()` (already threading `externalRef` the same
way); its `linked` branch calls the new `TriggersService.bumpRefireCount()` instead of only
recording an audit entry as it does today.

**Alternatives considered**:
- Unify PD/OG onto the generic fingerprint-attach path, deleting their bespoke `decide()`/
  `findLink()` logic. Rejected: out of scope for this story (a larger refactor touching two
  already-shipped, already-tested features for a benefit — marginally simpler code — this story's
  own acceptance criteria do not ask for), and their native-id lookup remains strictly more
  precise than a fingerprint for those two sources specifically.

## R4: Re-fire count and the closed→new-episode link are new, additive facts on the timeline

**Decision**: One new timeline event, `trigger.refired` (payload: `fingerprint`, `refiredAt`),
appended to the currently-open incident's timeline on every attach (mirrors `selfmon.alert.raised`
FR-003's repeat-append pattern). The visible re-fire count folds as
`1 + count(trigger.refired events on this incident)` (the `+1` accounts for the firing that
opened the incident) — no separate counter column, so the count is always exactly what the
timeline shows, never driftable via a separate write. `IncidentTriggeredPayloadSchema` gains two
new, additive, optional fields: `fingerprint: string` (mirrors `externalRef`'s own optionality)
and `previousIncidentId: string` (present only when this incident followed a closed prior
incident for the same fingerprint — FR-007).

**Rationale**: Constitution Principle IV — "this alert fired again while its incident was open"
and "this incident continues a fingerprint whose prior incident closed" are both genuinely new
facts with no existing home; feature 040 (three new event types) and story #206
(`ExternalTriggerRef`, an additive optional field on an existing payload) already establish both
patterns as normal, expected event-sourcing, not a deviation.

**Alternatives considered**:
- A denormalized `Incident.refireCount` column, incremented on write. Rejected: a second,
  independently-writable source of truth for a number the timeline can derive for free, and
  exactly the kind of drift risk `OpsgenieAlertLink`'s own docstring explicitly rejects for a
  simpler case ("never a second source of truth about an incident").

## R5: Multi-replica correctness — same accepted-residual posture as PagerDuty's own

**Decision**: The advisory lock (R3) covers the DECISION (attach-vs-create), not the subsequent
incident-creation write, identically to `PagerDutyWebhookService.decide()`'s own documented
caveat. The residual — two replicas deciding "not linked" for the same fingerprint within
milliseconds of each other — is accepted rather than eliminated, at the same cost PagerDuty's own
code already accepts it at.

**Rationale**: Reusing an already-reviewed, already-shipped concurrency posture rather than
inventing a stronger (and more complex) one for a residual risk this codebase has already decided
is acceptable at this scale.

## R6: Migration numbering and CLOSED_STATUSES duplication (noted, not fixed)

**Decision**: New migration `0030_alert_fingerprint_links` (or the next actually-free number at
implementation time — `0029` is the highest merged to `dev` as of this planning; sibling story
#224's branch claims `0030` but has not merged). The new `isIncidentOpen`-style live-status check
reuses `libs/incidents`'s existing `projectState`/`isOpenStatus` fold — the same functions
`OpsgenieLinkService` already imports — rather than yet another locally-duplicated
`CLOSED_STATUSES` array (which already exists independently in three places:
`join-before-create.resolver.ts`, `selfmon.service.ts`, and conceptually inside
`pagerduty.service.ts`'s own status check). Not hoisting those three into one shared constant is
a pre-existing, out-of-scope cleanup — noted here so a future story can pick it up, not silently
worked around by adding a fourth copy.

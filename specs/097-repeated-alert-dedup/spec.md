# Feature Specification: Repeated-Alert Dedup for Sources With No Stable Identity

**Feature Branch**: `097-repeated-alert-dedup`
**Created**: 2026-08-11
**Status**: Draft
**Input**: GitHub Story landfalls-ai/landfall#322, "A repeated alert must not open a repeated war room" (Epic #319, story 3 of 4 — "The alert ingest front door accepts two payload shapes").

## Pre-Planning Finding — Scope Narrowed From the Story Text, Not Silently

The story text, written from Epic #319 alone, asks for dedup on `TriggersService.ingest()`
generally, with a Redis-backed, bounded, configurable dedup window. Reading the actual code and
the rest of the in-flight pipeline before writing this spec surfaced that **this is not the first
story to target that exact function for that exact failure mode**:

Sibling story #229 ("Fingerprint dedup: re-firing alert attaches, never duplicates", Epic #201, a
different epic) already has a complete spec/plan/tasks at `specs/068-fingerprint-dedup/` (not yet
merged, branch `068-fingerprint-dedup`, 38 task issues already created). Its design — read
directly off that branch, not assumed — adds a deterministic fingerprint
(`sha256('<source>:<alarm-name-or-monitor-id>')`) computed from each source's own
already-normalized provider-native identity, an upsertable `alert_fingerprint_links` table, and
an attach-or-create step inside `TriggersService.ingest()` itself, locked with the same
`pg_advisory_xact_lock` pattern `PagerDutyWebhookService.decide()` already uses. It fully
delivers, for every source that structurally has a stable provider-native identity (CloudWatch
alarm name, Datadog monitor id, PagerDuty dedup key, Opsgenie alert id):

- One incident per open episode, with a visible, timeline-recorded re-fire count (FR-004/FR-005
  of #229's own spec) — this **is** #322's "recorded, never silent" suppression requirement.
- A closed incident's alert re-firing opens a new, explicitly linked incident (FR-006/FR-007) —
  this **is** #322's "arrives after the incident is resolved → new incident" criterion.
- Cross-replica correctness with no in-memory state (FR-010), via a transaction-scoped advisory
  lock rather than Redis — a different mechanism than the story text names, but the same
  guarantee, and arguably a stronger one: it dedups for as long as the incident stays open, with
  no arbitrary window boundary that could lapse mid-outage and open a spurious second room while
  the first is still being actively worked.
- A pure, I/O-free correlation-key function (`libs/triggers/src/fingerprint.ts`) with the
  no-lock, no-network property #322 also asks for.

**What #229/068 does not, and structurally cannot, cover**: its fingerprint is derived from a
provider-native identity that is assumed to exist — every source it targets (CloudWatch, Datadog,
PagerDuty, Opsgenie) always carries one by construction (an alarm has a name; a monitor has an
id). Epic #319's own next two stories (#320, #321 — reconciling the trigger-source vocabulary and
routing the multi-source normalizers, both already spec-planned at `specs/095-*`/`specs/096-*`)
open the ingest door to sources — Coralogix and Grafana today, a generic CloudEvents webhook
(story #287) and whatever else the vocabulary admits later — where no such guaranteed stable
identity exists in every payload shape a provider might send. Hashing an *absent* identity, or
falling back to hashing the full raw payload, either produces a fingerprint that never matches
twice (no dedup at all) or one that over-groups on incidental payload similarity (#322's own
"must not over-group two genuinely distinct outages" constraint, which is precisely the failure
mode an unbounded raw-payload hash risks).

**This spec is therefore scoped to exactly that residual**: a bounded, configurable,
Redis-coordinated dedup fallback that activates only when a normalized trigger carries no stable
provider-native identity for #229/068's fingerprint to use — reusing #229/068's `ingest()` attach
point, its `trigger.refired` event, and its closed-incident linking behavior verbatim, rather than
building a second, competing dedup mechanism beside it. Every acceptance criterion in the original
story that #229/068 already satisfies once merged is **not** re-implemented here; this spec covers
the delta and depends on both #320 and #229 landing first.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A no-stable-id source's flapping alert still lands on one incident (Priority: P1)

**As an** on-call responder, **I want** a repeated delivery from a source whose payload carries no
stable per-alert identifier (e.g., a newly connected provider whose webhook shape has no alarm
name or monitor id, or a generic inbound alert with only a free-text summary) to still attach to
the war room already open for it, **so that** connecting a new alert source never becomes the one
integration that floods the incident list.

**Why this priority**: This is the entire remaining gap once #229/068 lands — without it, every
future source without a native identity silently inherits the exact flood #319 exists to close.

**Independent Test**: Send two deliveries, seconds apart, from a source whose normalized trigger
has no identity field, with matching entity/severity/summary content, and verify only one
incident results, with the second delivery recorded as a suppression on that incident's timeline
— fully testable without any human action.

**Acceptance Scenarios**:

1. **Given** a normalized trigger with no stable identity, an open dedup window, and no existing
   open incident correlated to it, **When** it is ingested, **Then** a new incident is opened and
   a correlation key for the window is recorded.
2. **Given** the correlation key from Scenario 1 is still within its window and its incident is
   still open, **When** a second delivery arrives with a matching correlation key, **Then** no
   second incident is opened — the existing incident receives a `trigger.refired` event
   (#229/068's own event, reused verbatim) and the suppression is visible on its timeline.
3. **Given** the window has elapsed, **When** a delivery with the same correlation key arrives,
   **Then** a new incident is opened — the window bound applies even if the prior incident is
   still open, because a no-stable-id correlation is inherently a best-effort guess, and an
   indefinitely-long guess risks folding in a second, unrelated outage.
4. **Given** the incident from Scenario 1 has been closed, **When** a delivery with the same
   correlation key arrives (inside or outside the window), **Then** a new incident is opened and
   linked back to the closed one, using #229/068's own closed-incident-linking behavior.

---

### User Story 2 - Correlation degrades safely when Redis is unavailable (Priority: P1)

**As a** platform operator, **I want** the no-stable-id dedup fallback to keep admitting triggers
even if its coordination store is down, **so that** a Redis outage never becomes a dropped
incident.

**Why this priority**: Equal priority — per the story's own explicit constraint ("fail open, not
closed"), a missed dedup is noise; a dropped trigger is a missed outage. This is a correctness
property of the mechanism, not a nice-to-have.

**Independent Test**: With the coordination store made unreachable, send a no-stable-id trigger
and verify an incident is still created and the degradation is recorded — fully testable by
pointing the store client at an unreachable address.

**Acceptance Scenarios**:

1. **Given** the coordination store is unreachable, **When** a no-stable-id trigger is ingested,
   **Then** an incident is created exactly as if no correlation had been attempted, and the
   failure to correlate is logged (not surfaced as an ingest failure).
2. **Given** the coordination store recovers, **When** the next no-stable-id trigger arrives,
   **Then** correlation resumes normally with no manual intervention.

---

### User Story 3 - Two distinct no-stable-id outages never collide (Priority: P1)

**As an** on-call responder, **I want** two genuinely different problems reported by a
no-stable-id source to open two different incidents, **so that** dedup never hides a second,
unrelated outage behind the first one's room.

**Why this priority**: Equal priority — named explicitly in the source story as the constraint
that stresses the design ("must not over-group two genuinely distinct outages"), and it is the
one failure mode a careless correlation-key choice would introduce silently.

**Independent Test**: Send two no-stable-id deliveries from the same source in the same window
whose entity/severity/summary content genuinely differ, and verify two distinct incidents result.

**Acceptance Scenarios**:

1. **Given** two no-stable-id deliveries with different resolved entities, **When** both are
   ingested inside the same window, **Then** each opens its own incident.
2. **Given** two no-stable-id deliveries with the same resolved entity but different resolved
   severity/summary content chosen to be a near-miss (not a stress test of entity resolution
   itself, which #322's source story explicitly separates out), **When** both are ingested,
   **Then** the correlation-key derivation function's own unit tests, not this integration path,
   are the proof point — documented here as a required test, not re-derived as a second
   resolution mechanism.

---

### Edge Cases

- A no-stable-id trigger from a tenant that has no window override configured uses the platform
  default window.
- A source that DOES carry a stable identity (any source #229/068 already fingerprints) never
  reaches this fallback at all — the fallback only activates when #229/068's own fingerprint
  computation yields no value, verified as a regression rather than assumed.
- Two tenants producing an identical correlation key never collide — the correlation key is always
  computed and looked up tenant-scoped, mirroring #229/068's own FR-011.
- A manual or edge-investigation trigger (human-initiated, no source-provided identity by
  definition) is never subject to this fallback — it is excluded the same way #229/068 and
  story #069 (maintenance windows) both already keep human-initiated triggers unsuppressible.
- A correlation key computed at the boundary of the window (i.e., the coordination store's TTL
  eviction racing a delivery) fails open to "no match" rather than erroring — consistent with
  User Story 2.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST compute a correlation key for a normalized trigger only when
  #229/068's own provider-native fingerprint is absent for that trigger — never for a source that
  already has one.
- **FR-002**: The correlation-key derivation MUST be a pure, I/O-free function, unit-tested
  against a source that supplies no stable id, and MUST NOT read or write any store.
- **FR-003**: When a correlation key has no existing open, unexpired match, the system MUST open a
  new incident exactly as it does today.
- **FR-004**: When a correlation key matches an existing open, unexpired match, the system MUST
  NOT open a second incident — it MUST attach the occurrence to the existing incident using
  #229/068's own `trigger.refired` attach path, not a second event type.
- **FR-005**: The dedup window MUST be time-bounded and configurable per organization, with a
  stated platform default, after which an otherwise-matching delivery opens a new incident even if
  the prior incident is still open.
- **FR-006**: A delivery correlated to an incident that has since been closed MUST open a new
  incident, linked back to the closed one, using #229/068's own closed-incident-linking mechanism.
- **FR-007**: The correlation mechanism MUST remain correct — no duplicate incidents, no dropped
  triggers — when two deliveries for the same correlation key are processed concurrently by two
  different service replicas.
- **FR-008**: If the coordination store used for the fast correlation lookup is unreachable, the
  system MUST still create the incident (fail open) and MUST log the degradation without failing
  the ingest request.
- **FR-009**: A suppressed duplicate MUST be recorded as a visible timeline event on the incident
  it was folded into; folding a duplicate MUST NOT append a `status.changed` event.
- **FR-010**: The correlation-key derivation MUST distinguish two genuinely different triggers
  from the same source that happen to arrive close together, not merge them by coincidental
  timing alone.
- **FR-011**: Manual and edge-investigation triggers MUST never be subject to this fallback,
  regardless of window configuration.
- **FR-012**: A tenant's correlation keys MUST never match another tenant's, even if the
  underlying key material is identical.

### Key Entities

- **Correlation Key**: A derived value used only for triggers lacking #229/068's provider-native
  fingerprint, composed from the trigger's source and its resolved entity/severity signal at
  normalization time. Not a new persisted system of record — a coordination-store key with a
  bounded TTL, existing only for the duration of the configured window.
- **Dedup Window**: A per-organization, platform-defaulted duration bounding how long a
  correlation key stays eligible to attach a new delivery to an existing incident.
- **Incident** *(existing, from #229/068)*: Unchanged in shape; this feature's only incident-level
  effect is the existing `trigger.refired` attach and closed-incident-link behavior, reused
  verbatim.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Ten identical deliveries from a no-stable-id source within the configured window
  produce one incident and nine recorded suppressions, visible on that incident's timeline.
- **SC-002**: Two deliveries for the same correlation key hitting two different service replicas
  never produce two incidents.
- **SC-003**: A delivery arriving after the window, or after the correlated incident is resolved,
  always opens a new incident.
- **SC-004**: With the coordination store unreachable, 100% of no-stable-id deliveries still
  create an incident.
- **SC-005**: Two no-stable-id deliveries chosen to have genuinely different resolved entities
  never collide, in a test built specifically to stress the correlation key rather than confirm
  it.
- **SC-006**: A source that already has a #229/068 fingerprint never invokes this fallback,
  verified as a standing regression check.

## Assumptions

- Story #229 ("Fingerprint dedup", `specs/068-fingerprint-dedup/`) merges before or alongside this
  feature; this spec's plan is written against its already-drafted design and reuses its
  `trigger.refired` event, its closed-incident-linking mechanism, and its attach point inside
  `TriggersService.ingest()` rather than inventing parallel versions of any of them.
- Story #320 (`specs/095-trigger-source-vocab/`) merges first, since a source with no stable
  identity is only reachable once the vocabulary it needs is admitted.
- "No stable id" means #229/068's own fingerprint computation yields no value for a given
  normalized trigger — not a separate, hand-maintained list of which sources qualify. As new
  sources are added, whether they need this fallback is decided by that same absence, not by a
  second classification.
- The dedup window's platform default and its exact configuration surface (a new per-org setting
  vs. reuse of an existing one) are implementation decisions for `/speckit.plan`, informed by the
  existing per-org settings pattern (`Organization.guestJoinEnabled`,
  `Organization.onCallHandoffWarningMinutes`) rather than a new mechanism.
- Redis is the coordination store per the source story's own buy-vs-build direction (already a
  first-class dependency, §6 stack) — evaluated at the epic level in #319 and not re-litigated
  here.

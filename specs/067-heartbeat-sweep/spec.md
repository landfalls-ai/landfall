# Feature Specification: Heartbeat Sweep — Silence Opens an Incident, Recovery Appends

**Feature Branch**: `067-heartbeat-sweep`
**Created**: 2026-08-09
**Status**: Draft
**Input**: GitHub Story landfalls-ai/landfall#226, "Heartbeat sweep: silence opens an incident, recovery appends" (part of Epic #199, P1-6 · Tenant heartbeats — dead-man's switch as a product feature). Depends on sibling story #224 ("Heartbeat registration + ping endpoint"), which registers heartbeats and records `last_seen_at` but explicitly scoped silence detection and recovery out to this story.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A silent heartbeat opens a real incident (Priority: P1)

**As a** platform operator, **I want** a registered heartbeat that has gone quiet past its expected interval plus grace period to automatically open a real incident, **so that** a dead-man's-switch registration actually protects the process it watches instead of sitting as inert configuration.

**Why this priority**: This is the entire point of the epic — a heartbeat that can never turn into an incident delivers no value beyond what story #224 already built (a last-seen timestamp nobody is watching).

**Independent Test**: Register a heartbeat with a short interval and grace period (via #224's existing registration), let it go silent past that window, and verify a sweep pass opens exactly one incident attributed to that heartbeat — fully testable without any human ever pinging the heartbeat again.

**Acceptance Scenarios**:

1. **Given** a heartbeat whose `last_seen_at` (or, if never pinged, its registration time) is older than its expected interval plus grace period, **When** the periodic sweep runs, **Then** a new incident is opened, attributed to that heartbeat, with a title and summary that identify which heartbeat went silent and for how long.
2. **Given** a heartbeat that is already silent and already has an open incident from a prior sweep pass, **When** the sweep runs again and finds it still silent, **Then** no second incident is opened — the existing one incident continues to represent this one continuous silence episode.
3. **Given** a heartbeat that is silent but whose most recent silence episode was already resolved by a human (the incident is closed), **When** the heartbeat goes silent again in a later, separate episode, **Then** a new incident is opened — a closed incident from a prior episode never suppresses detection of a new one.
4. **Given** two different heartbeats belonging to two different tenants both go silent in the same sweep pass, **When** the sweep runs, **Then** each tenant gets its own incident, visible only within its own organization.

---

### User Story 2 - A resumed ping records recovery without closing the incident (Priority: P1)

**As a** platform operator, **I want** a heartbeat that resumes pinging after a silence-triggered incident was opened to have that recovery recorded on the incident's timeline, **so that** whoever is investigating can see the underlying condition cleared, **without** the system silently deciding the incident is over.

**Why this priority**: Equal priority to User Story 1 — a silence sweep that opens incidents but can never signal "the thing came back" leaves every investigator manually guessing whether the problem is still live. Recovery visibility is as core to the feature as detection is.

**Independent Test**: With an open silence incident for a heartbeat (from User Story 1), send a ping for that heartbeat and verify a recovery entry appears on that incident's timeline immediately, while the incident's status remains exactly what a human last set it to (including "open", if nobody has touched it) — fully testable without any human action on the incident.

**Acceptance Scenarios**:

1. **Given** a heartbeat with an open silence incident, **When** a valid ping for that heartbeat arrives, **Then** a recovery entry is appended to that incident's timeline, and the incident's status is left exactly as it was — the sweep/recovery mechanism never changes status itself.
2. **Given** a heartbeat with an open silence incident that has already recorded one recovery entry (e.g., it flapped — silent, recovered, silent again before a human closed it), **When** another ping arrives while it is still within that same open incident's episode, **Then** at most the single most recent recovery is what matters for investigators; a flapping heartbeat does not spam the timeline with a new incident per flap (still governed by User Story 1's one-incident-per-continuous-episode rule — see Edge Cases).
3. **Given** a heartbeat with no open silence incident (either never silent, or its prior episode was already closed by a human), **When** a ping arrives, **Then** nothing beyond the ordinary last-seen-time update (#224) happens — no recovery entry is created with nothing to recover from.

---

### User Story 3 - Sweep coverage is honestly reported, never a false green tick (Priority: P2)

**As a** platform operator, **I want** to know when the silence sweep itself has not run recently, **so that** "no silence incidents lately" is never confused with "the sweep stopped running."

**Why this priority**: Lower than detection/recovery because it doesn't change incident behavior, but it is what prevents this feature from becoming exactly the kind of silent, unverifiable monitoring gap the epic is designed to close for tenants — mirroring the same self-monitoring honesty the platform already holds itself to (feature 040).

**Independent Test**: Read the coverage state after the sweep has been running normally (recent last-run timestamp, not stale) and again after simulating a stopped sweep (no run recorded past twice the sweep interval), and verify the two states are distinguishable in the response — fully testable without any heartbeat ever going silent.

**Acceptance Scenarios**:

1. **Given** the sweep has run within its expected cadence, **When** an operator checks sweep coverage, **Then** the response shows a recent last-run time and reports coverage as current, not stale.
2. **Given** the sweep has not completed a run in over twice its expected interval (e.g., after a restart or a sustained failure), **When** an operator checks sweep coverage, **Then** the response honestly reports the coverage as stale/unknown rather than defaulting to an appearance of health.

---

### Edge Cases

- What happens when a heartbeat is silent, gets a recovery ping, and then goes silent again — all before a human ever closes the resulting incident? The whole flap stays inside the one still-open incident (User Story 1 Scenario 2's dedup rule): each new silence beyond the first within the same open episode does not open a second incident, and each ping that lands while silence is again true is treated as a fresh recovery entry, not a new episode. Only a human closing the incident ends that episode; the next detected silence afterward starts a new one (User Story 1 Scenario 3).
- What happens when a heartbeat is deleted (via #224's admin deletion) while it has an open silence incident? The incident is untouched (it is a real, already-created incident with its own lifecycle) — only the now-deleted heartbeat's future silence can no longer be detected, since there is nothing left to sweep.
- What happens when the sweep itself fails partway through (e.g., a database error mid-pass)? The failure must not silently mark the sweep as having successfully run — the next coverage check must be able to tell a real run happened from a failed one (mirrors feature 040's reconcile-sweep restraint on updating its own last-run marker only on success).
- What happens when an organization has many silent heartbeats at once (e.g., a shared upstream dependency breaks several scheduled jobs simultaneously)? Each silent heartbeat gets its own incident — this feature does not attempt to correlate multiple independently-registered heartbeats into one incident.
- What happens when a heartbeat has never been pinged even once since registration, and it is already past its interval+grace from the moment it was created? It is treated as silent from that computed deadline — a never-pinged heartbeat is not given an unbounded grace period beyond what was configured.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST periodically evaluate every registered heartbeat across all tenants to determine whether it is silent — its last-seen time (or registration time, if never pinged) is older than its configured expected interval plus grace period.
- **FR-002**: When a heartbeat is found silent and has no already-open incident for its current silence episode, the system MUST open a new incident attributed to that heartbeat, identifying which heartbeat is silent and for how long, scoped to that heartbeat's own tenant.
- **FR-003**: When a heartbeat is found silent on a subsequent sweep pass and already has an open incident for its current silence episode, the system MUST NOT open a second incident — one continuous silence episode maps to exactly one incident.
- **FR-004**: A silence episode is considered ended only when a human closes/resolves the incident the system opened for it (Constitution Principle V) — the sweep and the recovery mechanism (FR-005) MUST NOT change an incident's status themselves.
- **FR-005**: When a ping arrives (via the existing #224 ping path) for a heartbeat that currently has an open silence incident, the system MUST append a recovery indication to that incident's timeline, without altering the incident's status.
- **FR-006**: A ping for a heartbeat with no open silence incident MUST NOT create any recovery indication — recovery is only meaningful relative to an existing open silence episode.
- **FR-007**: After a human closes the incident for a prior silence episode, a subsequent silence of the same heartbeat MUST be treated as a new episode and MUST open a new incident (FR-002 applies again).
- **FR-008**: The sweep MUST run on a regular, bounded interval, and two concurrently-running replicas MUST NOT produce duplicate incidents for the same silence episode (consistent with FR-003). Senior design review (2026-09-11): the design actually built — `ScheduledJobRegistry`'s per-fire `DistributedLock` (no two owning processes ever run one job concurrently) plus `decideForExternalRef`'s own `pg_advisory_xact_lock` per `(tenant, alert identity)` (serializes even a same-tick double-call) — eliminates the concurrent-duplicate residual outright rather than merely bounding it; this requirement is worded to match that stronger guarantee, not the weaker "accepted rare residual" the original 2026-08-09 draft described before either mechanism existed.
- **FR-009**: The system MUST expose, to an authenticated member of a tenant, whether the sweep has run recently for their tenant's heartbeats or is stale/overdue — this reporting MUST default to indicating "unknown/stale" rather than implying health when no recent successful run is on record (mirrors feature 040's coverage-reporting posture).
- **FR-010**: A sweep pass that fails partway through MUST NOT be recorded as a successful run — only a completed pass updates the "last sweep" state that FR-009's reporting reads.
- **FR-011**: The incident opened for a silence episode MUST be an ordinary incident, visible and actionable through the same incident surfaces (war room, timeline, closure) as any other incident — this feature does not introduce a separate, second-class incident type.

### Key Entities

- **Heartbeat** *(existing, from story #224)*: A tenant-scoped registration (name, expected interval, grace period, last-seen time). This feature reads it; it does not change its shape.
- **Silence Episode**: The conceptual span from "a heartbeat is first detected silent" to "a human closes the incident opened for it." Not a new persisted entity in its own right — represented by the open incident itself plus a marker identifying which heartbeat it belongs to, so the sweep and the recovery path can both find "the currently-open incident for heartbeat X," mirroring how feature 040 finds its own currently-open episode per alarm.
- **Incident** *(existing)*: Opened by this feature exactly like any other incident; carries the silence and recovery indications on its timeline like any other incident activity.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A heartbeat that goes silent results in exactly one incident, opened within one sweep interval of crossing its interval+grace deadline.
- **SC-002**: A heartbeat that flaps (silent → recovered → silent) any number of times before a human closes the resulting incident never produces more than one incident for that continuous episode.
- **SC-003**: A recovery ping is reflected on the open incident's timeline without any measurable delay beyond the ping's own processing — it does not wait for the next sweep pass.
- **SC-004**: 100% of incidents opened by this feature retain whatever status a human last set on them across any number of subsequent sweep passes or recovery pings — the automated mechanism never advances or reverts status.
- **SC-005**: An operator can always distinguish "the sweep is healthy and found nothing" from "the sweep has not run" by reading the coverage state — verified structurally, not just by example.

## Clarifications

### Session 2026-09-11 (senior design review follow-up)

- Q (S7): Closing the incident for a silence episode while the heartbeat is STILL actively silent — a human closes it without the underlying job having been fixed — means the very next sweep tick (up to 5 minutes later) detects silence again with no open episode and opens a brand-new incident, and every tick after that does the same until the heartbeat is actually fixed or someone stops closing the incident. Is this intended? → A: Yes, and it is FR-007 operating exactly as specified — "a subsequent silence of the same heartbeat MUST be treated as a new episode and MUST open a new incident" makes no exception for "still the same underlying outage." This is a deliberate difference from a recovering vendor-status advisory (which naturally stops re-triggering once the vendor's own status flips to resolved): a heartbeat has no independent "still broken" signal other than continued silence, so closing its incident while the process is still down is, definitionally, indistinguishable from closing it after a genuine fix. The product tradeoff is intentional — FR-007's "keep alerting until actually fixed" is the whole value of a dead-man's switch, and a heartbeat incident closed while still-silent immediately re-alerting is the correct failure mode (never silently stop watching). A per-heartbeat "acknowledged/muted" state that would let a human intentionally quiet a known-still-silent heartbeat without it being read as "fixed" is explicitly OUT OF SCOPE for this story — recorded as v2 scope, not an oversight.
- Q: This spec's Assumptions section (drafted 2026-08-09, before this branch went stale and unmerged) names feature 040's bespoke `selfmon.marked` marker-event pattern as the mechanism for "attribute the incident to that heartbeat." Re-verified against current `dev` tip (`291fb8b5`): does that precedent still hold, or has it been superseded? → A: Superseded. `specs/20260904-090804-alert-dedup-recovery` (merged, PR #2168) generalized exactly this problem — open-or-attach-or-recover keyed by an `ExternalTriggerRef` — into `TriggersService`'s `decideForExternalRef`/`ingestIdentityBearing`, already reused by the most recent sibling automated source (`specs/20260825-vendor-status-watch`'s `VendorStatusPollJob`, via a thin `ingestVendorStatus` wrapper) rather than each new automated source inventing its own marker-event vocabulary. The constitution's binding integration requirement (item 3 under "Engineering foundations") to reuse "the existing multi-source trigger pipeline... rather than a bespoke path" now points at this generic mechanism, not at feature 040's older, narrower pattern. Planning proceeds against the generic mechanism; see plan.md/research.md for the concrete design.
- Q: The periodic-sweep mechanics this spec's Assumptions describe as "mirrors feature 040's... order of magnitude" — is feature 040's own sweep still built the bespoke way (in-process `@Cron`, no cross-process lock) this spec was drafted against? → A: No. `specs/20260906-202137-pluggable-core` (merged) replaced every sweep's bespoke `@Cron`/in-process-lock-free pattern, `SelfMonReconcileService`'s included, with a shared `ScheduledJob`/`ScheduledJobRegistry` mechanism (`libs/observability/src/schedule/`) that takes a real cross-process `DistributedLock` per fire and is mandatory for any new periodic job (`apps/core-api/src/jobs/no-cron-outside-registry.spec.ts` fails the build on a bare `@Cron`/`@Interval` outside that registry). This feature's sweep must be built as a `ScheduledJob` provider, not a bespoke `@Cron` method; see plan.md/research.md.
- Q (M1, senior design review): `resolve.ts` has no `heartbeat` arm today — does an unregistered internal source actually fall through to a generic free-text entity-resolution path, or to something else? → A: Something else, and the original plan's claim was wrong. `resolve.ts` has no generic fallback for an unregistered internal source — only `manual` and `edge-investigation` have their own explicit arms, and anything else (including a bare `'heartbeat'` source with no arm) falls through to `defaultTriggerProviderRegistry().get(trigger.source) ?? cloudwatchProvider` — the exact false-CloudWatch-provenance bug `resolve.ts`'s own header comment documents happening seven times before the registry existed. Fix: add an explicit `heartbeat` arm, mirroring the `vendor-status` arm's shape (entity resolved directly from `entityHints[0]`, a real severity default, a real severityBasis string). See plan.md/research.md/data-model.md.
- Q (M2, senior design review): does widening `INTERNAL_TRIGGER_SOURCES` to include `'heartbeat'` require touching any test beyond `trigger-events.spec.ts`'s hardcoded array? → A: Yes — `libs/contracts/test/incident-category.spec.ts` asserts an exhaustive, hand-written `EXPECTED` map covering every `TRIGGER_SOURCES` member; adding `'heartbeat'` without a line there fails that test, and the missing line is itself a real product decision (what category does a heartbeat-silence incident get?), not a mechanical update. Decision: `'heartbeat': null` (unclassified), the same posture `'vendor-status'` already has — a heartbeat going silent carries no reliable signal about whether the underlying cause is security/infra/app-shaped, so guessing would violate `suggestCategoryForSource`'s own FR-004 ("never guesses for an unmapped source").

### Session 2026-09-11

- Q: This spec's Assumptions section (drafted 2026-08-09, before this branch went stale and unmerged) names feature 040's bespoke `selfmon.marked` marker-event pattern as the mechanism for "attribute the incident to that heartbeat." Re-verified against current `dev` tip (`291fb8b5`): does that precedent still hold, or has it been superseded? → A: Superseded. `specs/20260904-090804-alert-dedup-recovery` (merged, PR #2168) generalized exactly this problem — open-or-attach-or-recover keyed by an `ExternalTriggerRef` — into `TriggersService`'s `decideForExternalRef`/`ingestIdentityBearing`, already reused by the most recent sibling automated source (`specs/20260825-vendor-status-watch`'s `VendorStatusPollJob`, via a thin `ingestVendorStatus` wrapper) rather than each new automated source inventing its own marker-event vocabulary. The constitution's binding integration requirement (item 3 under "Engineering foundations") to reuse "the existing multi-source trigger pipeline... rather than a bespoke path" now points at this generic mechanism, not at feature 040's older, narrower pattern. Planning proceeds against the generic mechanism; see plan.md/research.md for the concrete design.
- Q: The periodic-sweep mechanics this spec's Assumptions describe as "mirrors feature 040's... order of magnitude" — is feature 040's own sweep still built the bespoke way (in-process `@Cron`, no cross-process lock) this spec was drafted against? → A: No. `specs/20260906-202137-pluggable-core` (merged) replaced every sweep's bespoke `@Cron`/in-process-lock-free pattern, `SelfMonReconcileService`'s included, with a shared `ScheduledJob`/`ScheduledJobRegistry` mechanism (`libs/observability/src/schedule/`) that takes a real cross-process `DistributedLock` per fire and is mandatory for any new periodic job (`apps/core-api/src/jobs/no-cron-outside-registry.spec.ts` fails the build on a bare `@Cron`/`@Interval` outside that registry). This feature's sweep must be built as a `ScheduledJob` provider, not a bespoke `@Cron` method; see plan.md/research.md.

## Assumptions

- The periodic sweep interval mirrors feature 040's self-monitoring reconcile-sweep order of magnitude (minutes, not seconds or hours) — exact cadence is a planning-time default, not a product requirement, since no acceptance criterion names a specific number. The *mechanism* is the current shared `ScheduledJob`/`DistributedLock` registry (see Clarifications), not feature 040's original bespoke `@Cron` implementation.
- "Attribute the incident to that heartbeat" reuses the current generic, `ExternalTriggerRef`-keyed open/attach/recover mechanism (`TriggersService.decideForExternalRef`/`ingestIdentityBearing`, specs/20260904-090804-alert-dedup-recovery) — see Clarifications. This is a stronger reuse of the existing multi-source trigger pipeline than a bespoke marker event: dedup, replay-safety, and recovery all come from the shared mechanism instead of being reimplemented per source.
- Recovery is detected reactively, from the ping path itself (the story's own wording, "recovery ping appends a recovered event," names the ping as the trigger) — not from waiting for the next sweep pass to notice the heartbeat is no longer silent. This means this feature touches the ping-handling path story #224 built, adding a check for an open silence incident.
- This feature does not add any way for a human to manually trigger the sweep, mark a heartbeat as unhealthy directly, or configure per-heartbeat notification routing — those are out of scope unless a future story asks for them.
- Multi-tenant isolation for the sweep and its outputs follows the same tenant-scoping already established for every other tenant-scoped read/write in this codebase (RLS-protected queries, per-tenant incident visibility) — no new isolation mechanism is introduced.
- The coverage/staleness reporting surface (User Story 3) is additive read-only reporting; it does not gate or disable the sweep itself.

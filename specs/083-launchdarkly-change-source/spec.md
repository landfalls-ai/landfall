# Feature Specification: LaunchDarkly Flag Changes as a Change Source

**Feature Branch**: `083-launchdarkly-change-source`
**Created**: 2026-08-10
**Status**: Draft
**GitHub issue**: landfalls-ai/landfall#288 (epic #284) — Closes #288
**Input**: User description: "[Story][P2] LaunchDarkly flag changes as a change source — as a responder on an incident with no deploy in the window, I want flag flips correlated the same way deploys are, so that the most common invisible change in a modern stack is not the one thing the room cannot see."

## Depends on

Story #285 ("A change-source port and a `change` capability") — spec-planned at `specs/077-change-source-capability/`, not yet implemented at the time this spec is written. That spec adds:
- A `change` member to `libs/integrations/src/types.ts`'s `Capability` union (today `'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read'`, verified to not yet include `change`).
- A provider-agnostic `ChangeSourceRead` port (`libs/integrations/src/change-source.ts`) returning raw provider payloads in a `RawResult` envelope (feature 013 FR-005).
- The unchanged `change.detected` timeline event (`libs/contracts/src/trigger-events.ts:17`, payload `ChangeDetectedPayloadSchema`) and `changeType: 'deploy' | 'config' | 'infra'` (`apps/core-api/src/incidents/watcher/watcher.types.ts:34`).

This feature adds ONE adapter (LaunchDarkly) behind that port. It does not re-litigate #285's design and cannot fully land until #285's `ChangeSourceRead` port exists (an implementation dependency, not a scope question — see Assumptions).

Sibling story #287 ("Generic inbound change webhook with a CloudEvents envelope", `specs/082-change-webhook-cloudevents/`) is an independent adapter under the same epic and the same port; the two do not depend on each other.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See flag flips correlated like deploys (Priority: P1)

A responder investigating an incident where no deploy occurred in the relevant window asks (directly, or through the chat-reactive agent) "did anything change?" and the room shows LaunchDarkly flag flips from that window — flag key, environment, timestamp, and who made the change — exactly the way a deploy would show up, once the organization has connected LaunchDarkly.

**Why this priority**: This is the entire value proposition of the story — without it, flag flips (the change type §5 of `PRODUCT_PLAN.md` explicitly names, and the one most likely to have no corresponding deploy) remain invisible, and a deploy-only correlation actively misleads by finding nothing and implying nothing changed.

**Independent Test**: Configure a LaunchDarkly connection for a tenant, flip a flag in a known environment, then query change correlation for an entity/window covering that flip — confirm it appears with flag key, environment, timestamp, and actor preserved, classified as a `config` change.

**Acceptance Scenarios**:

1. **Given** a tenant has a verified LaunchDarkly connection, **When** change correlation is evaluated for a window containing a flag change in the tenant's configured environment, **Then** that flag change appears as a correlated change with `changeType: 'config'`, the flag key, timestamp, and actor preserved from LaunchDarkly's audit log.
2. **Given** the same setup, **When** the flag change occurred in an environment OTHER than the tenant's configured environment, **Then** it is not surfaced as a correlated change for this tenant (environment scoping is explicit and load-bearing — see Edge Cases).
3. **Given** a tenant has no LaunchDarkly connection configured, **When** the `change` capability is queried, **Then** LaunchDarkly does not appear as an available change source — no adapter is offered, no error, no empty-but-technically-connected state.

---

### User Story 2 - Environment scoping is explicit, never inferred (Priority: P1)

An administrator connecting LaunchDarkly must explicitly declare which LaunchDarkly environment corresponds to their production incidents, and a flag change whose environment cannot be determined must never be silently treated as production.

**Why this priority**: The story's own design constraints call this "load-bearing" — a staging flip confidently correlated into a production incident is actively worse than no correlation at all (a "confidently wrong prime suspect"). This is a correctness/trust property, not a nice-to-have, so it ranks alongside the happy path.

**Independent Test**: Configure a connection with an explicit environment key, submit a synthetic audit-log entry with an unrecognized/missing environment field, and confirm the system reports it as unknown rather than assuming production.

**Acceptance Scenarios**:

1. **Given** an administrator is setting up a LaunchDarkly connection, **When** they complete configuration, **Then** the environment key is a required, explicit field — there is no "leave blank to auto-detect" option.
2. **Given** a connected LaunchDarkly source, **When** an audit-log entry's environment cannot be determined (missing or unrecognized field), **Then** that change is reported as unknown environment, never defaulted to the tenant's configured (production) environment.

---

### User Story 3 - Read-only, structurally (Priority: P1)

A LaunchDarkly connection with only read access to the audit log must be sufficient — nothing in this feature can flip a flag, and this must be true by construction, not by convention.

**Why this priority**: The story explicitly flags this as worth stating because §5 of `PRODUCT_PLAN.md` lists "flag flip" under guardrailed agent *actions* — a different, unbuilt feature. Getting this boundary wrong here would silently pre-empt that future feature's approval-gate design (Principle V) by giving this read-only story a write capability it doesn't need and shouldn't have.

**Independent Test**: A structural/static check confirms no LaunchDarkly SDK call anywhere in the adapter targets a flag-mutating endpoint.

**Acceptance Scenarios**:

1. **Given** the LaunchDarkly adapter's implementation, **When** its API surface is inspected, **Then** no method exists that can change a flag's value, targeting rules, or environment state — only audit-log/read endpoints are called.
2. **Given** a LaunchDarkly API key with read-only scope, **When** `verify()` is run, **Then** it succeeds — the adapter never requires write scope to function.

---

### User Story 4 - Credentials and failure modes follow the existing per-tenant pattern (Priority: P2)

An administrator configures a LaunchDarkly API key the same way they configure any other integration, and a misconfigured or ambiguous connection fails the same closed way every other source does.

**Why this priority**: Consistency with the existing per-tenant credential resolver (046) is what makes this adapter cheap to build and cheap to operate — ranked P2 because the mechanism is inherited wholesale rather than novel, but it's still required for the feature to be safe to ship.

**Independent Test**: Configure zero, one, and two unnamed LaunchDarkly connections for a tenant and confirm the three existing outcomes (`not-configured`, resolved, `ambiguous`) apply with no LaunchDarkly-specific branching.

**Acceptance Scenarios**:

1. **Given** a tenant with no LaunchDarkly connection, **When** the change capability is resolved for LaunchDarkly, **Then** the outcome is the existing `not-configured` state used by every other source.
2. **Given** a tenant with two unnamed LaunchDarkly connections, **When** resolution is attempted without a named connection, **Then** the outcome is the existing `ambiguous` state — never a guess at which one to use.
3. **Given** a resolved LaunchDarkly credential, **When** it is reused within 60 seconds of a prior successful resolution, **Then** the existing per-tenant credential cache is used with no LaunchDarkly-specific cache key logic.

---

### Edge Cases

- **`verify()` scope-proving without over-privileging**: per the story's design constraint, `verify()` must authenticate against the narrowest LaunchDarkly endpoint that proves the key works without implying project-wide read access — not, for example, listing every flag in every project as a side effect of "just checking the key is valid."
- **A flag change with no discernible actor** (a LaunchDarkly system/automation-triggered change) is still recorded, with the actor field reported as absent/system rather than fabricated.
- **LaunchDarkly's audit log paginates or rate-limits mid-query**: this is a `degraded` read (distinguishable from a clean "no changes" window), following the same "no false positives, but unavailability must be legible" posture #285 establishes for change sources generally — never silently treated as "no changes found."
- **An organization has multiple LaunchDarkly projects**: this feature's environment-scoping requirement (User Story 2) does not by itself resolve project scoping; the connection configuration must be explicit about which project's audit log is read, following the same "explicit, never inferred" principle applied to environment (see Assumptions).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST provide a `LaunchDarklyIntegrationAdapter` implementing the existing `IntegrationAdapter` port (`libs/integrations/src/types.ts`) that declares `capabilities` including `change` (the capability added by story #285).
- **FR-002**: A tenant with a verified LaunchDarkly connection MUST have that connection appear when the `change` capability is queried (e.g. `GET /o/:slug/integrations?capability=change`), following the same listing mechanism every other capability-declaring adapter uses.
- **FR-003**: The adapter MUST read LaunchDarkly's audit-log API (not current flag state) to determine what changed and when, since correlation requires "what changed inside the window," which current flag values cannot answer.
- **FR-004**: Every returned change MUST be classified with `changeType: 'config'` (per `ChangeDetectedPayloadSchema`'s existing three-value vocabulary) — never `'deploy'`, since a flag flip is not a deploy even though the watcher's deploy-handling code path is otherwise reused.
- **FR-005**: Flag changes returned to the caller MUST preserve, verbatim and unnormalized (feature 013 FR-005, `RawResult` envelope): timestamp, flag key, environment, and actor, exactly as LaunchDarkly's audit-log API returns them.
- **FR-006**: The LaunchDarkly environment corresponding to the tenant's incidents MUST be explicit, required tenant configuration — the system MUST NOT infer, guess, or default an environment from any other signal.
- **FR-007**: A flag change whose environment cannot be determined from the audit-log entry MUST be reported as unknown-environment — the system MUST NOT default it to the tenant's configured (typically production) environment.
- **FR-008**: The adapter MUST contain no code path capable of mutating a flag's value, targeting rules, or any other LaunchDarkly project state — read-only by construction, verified by a structural test (User Story 3).
- **FR-009**: `verify()` MUST authenticate against the narrowest LaunchDarkly endpoint sufficient to prove the API key is valid, without depending on or implying broader (e.g. project-wide flag-listing) read access.
- **FR-010**: Credential storage and resolution MUST go through the existing per-tenant flow: the 041 `SecretsBackend` port for the API key, resolved per-tenant through 046's `TenantPluginRegistry`/credential resolver, inheriting its 60-second cache and its four fail-closed outcomes (`not-configured`, resolved, `ambiguous`, named-connection-missing) with no LaunchDarkly-specific branching.
- **FR-011**: A tenant with no LaunchDarkly connection configured MUST NOT have LaunchDarkly offered as an available change source anywhere (integration listing, agent discovery port) — absence, not an empty/error state.
- **FR-012**: A degraded LaunchDarkly read (rate-limited, paginated-timeout, transient API failure) MUST be distinguishable by the caller from a clean "no changes in this window" result, and MUST NOT itself append any event (mirrors #285's "no false positives" posture).
- **FR-013**: The LaunchDarkly project whose audit log is read MUST be explicit tenant configuration, following the same "explicit, never inferred" principle as environment (FR-006) — a tenant with access to multiple projects must not have one silently assumed.

### Key Entities *(include if feature involves data)*

- **LaunchDarkly connection**: A tenant's stored integration configuration for LaunchDarkly — API key (via `SecretsBackend`), the explicit environment key (FR-006), and the explicit project (FR-013). Uses the existing `IntegrationConfig`/connection-resolution shape (feature 046); no new storage entity.
- **Flag change (raw)**: A LaunchDarkly audit-log entry, returned unnormalized in a `RawResult` envelope — not a new persisted entity in this feature; it becomes a `change.detected` event (feature 002, unchanged) only once correlated by the mechanism story #285/#287 establish.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An organization with LaunchDarkly connected sees a flag flip correlated to an incident with no deploy in the window, where previously nothing would have been shown.
- **SC-002**: 100% of flag changes surfaced to a tenant carry an explicit, correctly-scoped environment — never a flag change from a different environment silently included, and never an unknown-environment change silently treated as production.
- **SC-003**: Zero flag-mutating LaunchDarkly API calls exist anywhere in the adapter's code, verified by a structural test that runs in CI.
- **SC-004**: `verify()` succeeds for a read-only-scoped LaunchDarkly API key in 100% of test runs — the adapter never requires elevated scope.
- **SC-005**: An organization with no LaunchDarkly connection never sees LaunchDarkly offered as a change source, at either the integrations UI or the diagnosis agent's discovery port.
- **SC-006**: A degraded LaunchDarkly read produces zero false-positive "no changes" signals — every degraded read is legible as degraded to whatever consumed it.

## Assumptions

- This feature depends on story #285's `change` capability and `ChangeSourceRead` port existing; if #285 has not shipped by the time this feature is implemented, this feature's plan MUST sequence its own delivery after (or coordinated with) #285's, mirroring the same dependency relationship recorded in sibling story #287's spec (`specs/082-change-webhook-cloudevents/spec.md`).
- LaunchDarkly project scoping (FR-013) is treated as part of "explicit tenant configuration" alongside environment, rather than a separately-numbered requirement's worth of new mechanism — a reasonable default given the story itself only calls out environment scoping explicitly, but the same reasoning clearly extends to project (an org with multiple LaunchDarkly projects has exactly the same "which one is production" ambiguity).
- LaunchDarkly's audit-log API is assumed to support querying by time window and returning actor/environment/flag-key fields per entry, consistent with LaunchDarkly's publicly documented Audit Log API; if research during planning finds a material gap (e.g. no server-side time-window filtering), that finding must be recorded rather than silently worked around.
- No new timeline event type and no migration are introduced by this feature — it is purely a new `IntegrationAdapter` implementation plus its configuration surface, consistent with #285's "zero new event types" constraint for the whole epic.

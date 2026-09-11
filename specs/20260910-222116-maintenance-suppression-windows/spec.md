# Feature Specification: Maintenance / Suppression Windows Per Organization

**Feature Branch**: `201-maintenance-windows`
**Created**: 2026-09-10
**Status**: Draft
**Input**: User description: "Per-org maintenance/suppression windows — remaining half of epic #201 (story #230). An org admin declares a time window (one-off or recurring) during which triggered alerts for a given scope are suppressed (logged, but no incident and no page), similar in spirit to how the alert-dedup feature already handles 'don't page again for a thing already being tracked.'"
**Source**: GitHub issue [landfalls-ai/landfall#230](https://github.com/landfalls-ai/landfall/issues/230), part of Epic [landfalls-ai/landfall#201](https://github.com/landfalls-ai/landfall/issues/201) ("Noise control — deterministic dedup + maintenance windows")

## Note on prior work

An earlier, unfinished attempt at this exact story exists at `specs/069-maintenance-suppression-windows/` on the orphaned branch `069-maintenance-suppression-windows` (no PR, last touched 2026-08-09 — over a month stale against `dev` as of this writing). Its user-facing framing was sound and this spec deliberately keeps that framing where it still holds. Its plan-level artifacts are **not** reused as-is: they were written before the fingerprint-dedup half of this epic shipped (`specs/20260904-090804-alert-dedup-recovery/`, PR #2168) and before the pluggable trigger-provider registry (`specs/20260906-202137-pluggable-core/`) reshaped how an automated trigger reaches the incident-creation path. This feature is planned fresh against the current codebase; the old branch is left untouched for the operator to delete or ignore.

## Clarifications

### Session 2026-09-10 (resolved non-interactively against the codebase; see `research.md` for the evidence trail)

- Q: When a scope filter names both a trigger source and a service/entity identifier, must a trigger match both to be suppressed (AND), or is matching either sufficient (OR)? → **A: AND.** A filter narrows what an admin silences; it never widens past what they explicitly named. A window with only one field set is checked on that field alone.
- Q: Where does a suppressed trigger land — a timeline event, or something else? → **A: Not a timeline event.** The trigger never opens an incident, so there is no timeline to write it on. It is recorded as its own durable, tenant-scoped, admin-queryable record (distinct from an incident) plus a standard audit-log entry, mirroring how the platform already separates "index of a fact" (e.g. `OpsgenieAlertLink`) from "audit trail of an action."
- Q: What granularity can a scope filter target? → **A: Trigger source, service/entity identifier, or both** — the two dimensions a normalized trigger already carries today, requiring no new field on the trigger payload itself.
- Q: How is a recurring window defined? → **A: Days of the week plus a UTC start time and duration** (a "nightly 02:00–03:00 UTC" shape), not a general cron expression. The platform has no per-organization timezone field anywhere today, so recurrence is UTC-always; a cron primitive would buy generality this feature has no present use for while asking an administrator to reason about cron syntax for something they think of as "every night."
- Q: Who can manage windows? → **A: Organization admins only**, matching the existing admin-gated + audited settings pattern already used for governance settings and other per-org configuration.

No item in this feature required `needs-human` escalation — every open question had a clear, low-risk answer groundable in how the platform already behaves.

## User Scenarios & Testing *(mandatory)*

Epic #201 names the minimum noise control needed before always-on webhook ingest can be trusted to stay enabled: a flapping alert should collapse into one incident (the fingerprint-dedup half, already shipped), and known-noisy periods — a nightly staging deploy, a planned migration — should not open incidents at all. This spec covers only the second half: a per-organization, admin-configured maintenance/suppression window that silences automated trigger ingest for a defined recurrence and scope, while making that silence impossible to mistake for health.

The organization already runs unattended, automated ingest from several sources (PagerDuty, Opsgenie, Datadog, CloudWatch, Alertmanager, GitHub, Buzz, Grafana, and any future source connected through the platform's generic provider registry). Today the only way to stop a known-noisy period from spawning incidents is to disable a whole integration, which also blocks genuine alerts for anything else that source reports. A maintenance window narrows that to exactly the traffic the administrator named, for exactly the time they named, and leaves a durable, queryable record of what it silenced.

### User Story 1 - An administrator schedules a maintenance window (Priority: P1)

As an organization administrator, I want to define a maintenance window ("ignore staging every night 02:00–03:00 UTC") scoped to a service or a trigger source, so that expected, noisy activity during that period does not open incidents.

**Why this priority**: This is the entire feature — without the ability to create a window, nothing else in this story has a subject.

**Independent Test**: As an administrator, create a window with a recurrence and a scope filter; confirm it is persisted, visible in a list of the organization's windows, and rejected with a clear error if malformed (e.g. an end time before its start, or a scope filter naming nothing).

**Acceptance Scenarios**:

1. **Given** an organization administrator, **When** they define a window with a recurrence (a one-off span, or a recurring day-of-week + UTC time range) and a scope filter (a trigger source, a service/entity identifier, or both), **Then** the window is created, listed among the organization's windows, and takes effect at its next occurrence.
2. **Given** a non-administrator member, **When** they attempt to create, edit, or delete a maintenance window, **Then** the action is refused.
3. **Given** an administrator viewing the organization's windows, **When** they open the list, **Then** each window shows its recurrence, scope, and whether it is currently active.
4. **Given** an administrator editing or deleting an existing window, **When** the change is saved, **Then** it takes effect for future occurrences and the change itself is attributed to that administrator.

---

### User Story 2 - A suppressed trigger is recorded but opens nothing (Priority: P1)

As an on-call responder, I want triggers that arrive during an active maintenance window and match its scope to be silently absorbed — no incident, no page — while still being visible later if I need to check what was suppressed.

**Why this priority**: This is the payoff of User Story 1 and cannot ship separately from it — a window that does not actually suppress anything is not this feature.

**Independent Test**: With an active window scoped to a given service, send a trigger for that service through an automated ingest path and confirm no incident is created. Send a trigger that does NOT match the window's scope (different service, or arriving outside the window's active span) and confirm it opens an incident exactly as it would with no window configured. Confirm every suppressed trigger is recorded and later retrievable by an administrator.

**Acceptance Scenarios**:

1. **Given** an active maintenance window scoped to a service, **When** an automated trigger matching that service arrives while the window is active, **Then** no incident is opened and the suppression is recorded with enough detail (which window, what arrived, when) to explain the silence later.
2. **Given** an active maintenance window scoped to a service, **When** a trigger for a *different* service arrives, **Then** it opens an incident normally — the window narrows exactly to what the administrator scoped, nothing wider.
3. **Given** a window that is not currently active (before its start, after its end, or on a day/time its recurrence does not cover), **When** a matching trigger arrives, **Then** it opens an incident normally.
4. **Given** a suppressed trigger, **When** an administrator later reviews suppression history for the organization, **Then** they can see what was suppressed, by which window, and when — retained at least as long as the organization's other audit records.
5. **Given** a trigger opened by a **person** directly (a manual incident, or a member's own declared local investigation), **When** it would otherwise match an active window's scope, **Then** it is still created — maintenance windows suppress unattended, automated ingest only; a human deliberately opening a room is never silently discarded.
6. **Given** an incident that is already open when a window becomes active, **When** a follow-up delivery for that same alert arrives during the window (a repeat notification, or a recovery), **Then** it is recorded on the already-open incident exactly as it would be with no window active — a window prevents new incidents from opening, it does not blind an already-open room to what is happening to it.

---

### User Story 3 - Active suppression is visible, not just discoverable (Priority: P2)

As anyone looking at the organization's incident list, I want to see when a maintenance window is currently suppressing traffic, so that an unusually quiet period reads as "suppression active" rather than as "everything is fine."

**Why this priority**: Depends on User Stories 1 and 2 existing. It is the difference between a feature that is technically auditable (Story 2's history) and one that does not mislead a person glancing at the room in the moment — silence must never look like health.

**Independent Test**: With an active maintenance window, view the organization's incident list/overview and confirm a visible, unambiguous indicator that a window is currently suppressing traffic, including which window/scope. Confirm the indicator disappears once the window's active span ends.

**Acceptance Scenarios**:

1. **Given** at least one maintenance window is currently active for the organization, **When** a member views the incident list or overview, **Then** an indicator is visible showing that suppression is active and what it covers.
2. **Given** no maintenance window is currently active, **When** a member views the incident list, **Then** no suppression indicator is shown.
3. **Given** multiple windows are active at once, **When** a member views the indicator, **Then** all currently-active windows are represented, not just one.

---

### Edge Cases

- **Overlapping windows.** Two windows with overlapping scope and time are both allowed to exist; a trigger matching either is suppressed once (not double-recorded as two suppressions), and the suppression record names every window it matched.
- **A window is deleted or edited while active.** A trigger evaluated after the change uses the new definition; nothing already suppressed is retroactively un-suppressed or vice versa.
- **A scope filter naming a service/source the organization has no active integration for.** The window is still allowed to be created (an administrator may be scheduling ahead of connecting a source) but simply never matches anything until one exists.
- **A window boundary landing mid-request.** A trigger evaluated within a small tolerance of a window's start/end is decided by the window's state at the moment the trigger is evaluated — never queued or retried against a boundary.
- **An organization with zero windows configured.** Behaves exactly as it does today — nothing changes for organizations that never opt into this feature.
- **A window whose scope matches nothing about the trigger's identity at all (empty/unset scope).** Not permitted at creation — an administrator must name what they intend to silence, matching the "a filter narrows, never blanket-silences everything" framing above.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST allow an organization administrator to create, view, edit, and delete maintenance windows scoped to that organization.
- **FR-002**: A maintenance window MUST define a recurrence — either a single fixed UTC time span, or a repeating schedule (specific days of the week within a UTC daily time range) — and an active/inactive state derivable at any instant.
- **FR-003**: A maintenance window MUST define a scope filter limiting which automated triggers it applies to: a trigger source, a service/entity identifier carried by the trigger, or both. When both are set, a trigger MUST match both to be in scope (AND, not OR). A window with neither field set MUST be rejected at creation — an administrator must name what they intend to silence.
- **FR-004**: Only organization administrators MUST be able to manage (create/edit/delete) maintenance windows; every management action MUST be attributed to the acting administrator.
- **FR-005**: Every management action on a maintenance window (create, edit, delete) MUST be recorded in the organization's existing audit trail.
- **FR-006**: When an **automated** trigger arrives and would otherwise open a new incident, and it matches an organization's currently-active maintenance window (by scope and by time), the system MUST NOT open an incident for it.
- **FR-007**: Every suppressed trigger MUST be recorded in a durable, queryable form identifying which window(s) suppressed it, what arrived (source and identity), and when — retrievable by an administrator after the fact.
- **FR-008**: Maintenance windows MUST apply only to unattended, automated trigger ingest, and only to the decision of whether to open a *new* incident. A trigger originating from a human's direct action (manually opening an incident, or a member's own declared local investigation) MUST NOT be suppressed, regardless of scope match. A follow-up delivery (repeat notification or recovery) for an alert that already has an open incident MUST continue to be recorded on that incident exactly as it would with no window active — a window governs opening, not an already-open room's own updates.
- **FR-009**: Wherever an organization's incidents are listed, the system MUST show a visible indicator whenever at least one maintenance window is currently active for that organization, including enough detail to identify what it covers.
- **FR-010**: The suppression indicator (FR-009) MUST reflect the current instant accurately — it MUST appear only while a window is genuinely active and MUST disappear once no window is active, with no manual step required.
- **FR-011**: A malformed maintenance window definition (e.g., an end before its start, an empty scope, an unrecognized recurrence) MUST be rejected at creation/edit time with a clear reason, never silently accepted.
- **FR-012**: Maintenance window configuration and suppression history MUST be isolated per organization — one organization can never see or be affected by another's windows or suppressions.

### Key Entities *(include if feature involves data)*

- **Maintenance Window**: A per-organization, admin-authored rule: a recurrence (one-off span or repeating day-of-week/time-of-day schedule), a scope filter (trigger source and/or service/entity match), an enabled/disabled state, and an audit trail of who created/changed it and when. Independent of any single trigger.
- **Suppressed Trigger Record**: A durable record of one automated trigger that matched an active window at the moment it arrived — what arrived (source, identity), which window(s) it matched, and when — retained for later review, distinct from (and never itself) an incident.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An administrator can define a maintenance window and have it start suppressing matching automated triggers without any code change or deployment — configuration only.
- **SC-002**: 100% of automated triggers matching an active window's scope during its active span are suppressed (no incident opened); 100% of triggers outside a window's scope or time open incidents exactly as they would with no window configured.
- **SC-003**: 100% of suppressed triggers are individually recoverable afterward (which window, what arrived, when) by an organization administrator.
- **SC-004**: Any member glancing at the organization's incident list during an active window sees, within the normal page-load/refresh time of that list, an unambiguous indicator that suppression is active — never a silently-quiet list indistinguishable from a genuinely healthy one.
- **SC-005**: A human directly opening an incident (manual, or a declared local investigation) is never suppressed by a maintenance window, in 100% of cases, regardless of scope overlap.

## Assumptions

- Administrator management of maintenance windows reuses the organization's existing admin-gated, audited configuration pattern rather than introducing a new permission model.
- "Automated trigger ingest" means every non-interactive entry point that seeds an incident without a human directly asking for that specific incident in that moment (today: the ingest-token path, PagerDuty, Opsgenie, GitHub, Alertmanager, Buzz, Grafana, and any source reached through the generic provider registry, plus the internal vendor-status-watch poller). A member's manual incident creation and a member's declared local-investigation attach/open are both treated as direct human action and are exempt per FR-008/SC-005.
- Recurrence evaluation uses **UTC**. Nothing in the platform today models a per-organization timezone, so inventing one for this feature alone would be a bigger, riskier surface than the noise-control problem calls for. An administrator scheduling a "nightly 02:00–03:00" window converts their own local time to UTC when creating it; the create/edit UI should say this plainly. Real per-organization timezone support is a natural, separate follow-up if this becomes a recurring point of confusion, not a gap silently absorbed into this feature.
- A scope filter matches on data already carried by a normalized trigger today (its source, and the service/entity identity resolved for it) — this feature does not require adding new fields to any provider's trigger payload.
- Suppression history retention follows the same retention posture as the organization's other audit/security records, not a bespoke shorter or longer window.
- This feature does not attempt statistical/ML-based noise detection (explicitly out of scope per Epic #201's "Why" — that is PagerDuty's own territory); windows are deterministic, administrator-declared rules only.
- Fingerprint-based re-fire dedup (the sibling half of Epic #201, already shipped) is a separate mechanism and is not re-specified here; a suppressed trigger and a deduped re-fire are distinct concepts that compose (Edge Case above / FR-008's last sentence) but neither depends on the other's implementation.
- **Explicit deferral (senior design review S8)**: an incident that DOES open during an active window (a different, unscoped source; or a human's direct action) has no in-product way to see what else was silenced in the same span — a responder investigating that incident cannot tell from inside it "was anything else going on that a window was quietly absorbing?" The underlying data already supports this as a query (`SuppressedTrigger.occurredAt`, indexed `(tenantId, occurredAt DESC)` — data-model.md), but no UI surfaces it correlated to a specific incident's timeframe. Not built in this feature; a natural, separate follow-up if it becomes a real investigative gap in practice.

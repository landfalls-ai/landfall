# Feature Specification: SLO & Error-Budget Engine (Burn-Rate Calculators + Live Widget)

**Feature Branch**: `032-slo-error-budget`
**Created**: 2026-07-27
**Status**: Draft
**Input**: GitHub issue #107 — "SLO & error-budget-driven auto-triage: burn-rate incident opening + automatic severity classification". This spec covers **Slice A + Slice B only** (SLO data model + pure burn-rate calculators + a live evaluator + widget). Slice C (auto-triage: burn rate opens/severity-classifies an incident) and Slice D (SLO management UI) are explicitly out of scope and are tracked as follow-up work against issue #107.

## Clarifications

### Session 2026-07-27

*(Run unattended by the autopilot; ambiguities resolved as informed decisions per `.specify/autopilot/runbook.md` §Clarify — no human available to interactively answer, and neither fork is a genuine design-level decision requiring escalation.)*

- Q: Is a Burn-Rate Result (the evaluator's output) itself an event-sourced timeline fact (one immutable event per evaluation run), or an ephemeral/derived value where only the latest result per SLO is kept? → A: **Ephemeral/latest-only.** Each scheduled evaluation recomputes and overwrites the latest result per SLO; individual evaluation runs are NOT persisted as timeline events. Rationale: a scheduled evaluator firing every SLO on every tick would otherwise generate unbounded event volume with no read value (nothing downstream consumes evaluation *history* in this slice — Slice C, if it lands later, can decide whether burn-triggered actions need their own event). The SLO *definition* itself remains event-sourced (FR-002); only the derived, frequently-recomputed result is not.
- Q: How does an SLO Definition specify which parts of a signal's raw provider response count as "good" vs "bad" events, given the platform's raw/un-normalized signal principle (no cross-provider normalization)? → A: **Caller-supplied field reference at definition time.** The SLO Definition stores an explicit reference (the signal's operation + the field path(s) identifying total-count and bad-count in that operation's raw response shape) rather than the platform attempting to auto-infer success/failure from arbitrary provider payloads. This keeps the evaluator provider-agnostic and preserves the "raw data, no normalization" principle (013) — the mapping is a property of the SLO Definition, not a new signal-normalization layer.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Define an SLO against a known signal (Priority: P1)

An org admin (or, for this slice, a caller acting on the admin's behalf — there is no management UI yet) defines a Service Level Objective for a service: which discovered signal measures it, the target objective (e.g. 99.9%), and the rolling window it applies to (e.g. 30 days). The definition is stored per-org and never visible to another tenant.

**Why this priority**: Without a stored SLO definition there is nothing for a burn-rate calculation to be measured against — this is the foundational data every other story depends on.

**Independent Test**: Can be fully tested by creating an SLO definition for an org and confirming it is retrievable for that org and inaccessible (via RLS) to a different org — delivers the "an SLO exists and is tenant-isolated" value on its own, independent of any calculation.

**Acceptance Scenarios**:

1. **Given** an org with a discovered signal (feature 013), **When** an SLO is defined referencing that signal with an objective and window, **Then** the SLO is persisted, tenant-scoped, and readable back for that org.
2. **Given** an SLO defined under org A, **When** org B queries its own SLOs, **Then** org A's SLO is never returned (RLS-enforced tenant isolation, mirroring the pattern used for every other tenant-scoped entity in the platform).
3. **Given** an SLO definition, **When** it is created, **Then** the creation is an auditable, event-sourced fact (not a silent row upsert) so the timeline of "what SLOs existed when" can be reconstructed.

---

### User Story 2 - See remaining error budget and burn rate computed correctly (Priority: P1)

A responder (or any war-room/dashboard viewer) needs to know, for a given SLO, how much error budget is left, how fast it is currently being consumed relative to normal (the "burn multiple"), and — if the current rate holds — when the budget would be exhausted. This must be computed the same, deterministic way every time from the same input signal data, so it can be trusted and tested like any other safety-relevant number in the platform.

**Why this priority**: This is the actual value proposition of the feature — the calculators are pure and independently verifiable, and every other planned slice (widget, auto-triage) depends on this being correct before anything is built on top of it.

**Independent Test**: Can be fully tested by feeding a synthetic signal history (good-events/bad-events per window) into the calculator and asserting the returned remaining-budget, burn-multiple, and projected-time-to-breach values — no UI, no live data source, no persistence required.

**Acceptance Scenarios**:

1. **Given** an SLO with a 99.9% objective over 30 days and a signal history showing a sustained high error rate consistent with a "fast burn" (the standard multi-window fast-burn shape: high burn over both a short and a slightly longer recent window), **When** the burn rate is calculated, **Then** the result reports a burn multiple well above 1x and a projected time-to-breach within the fast-burn window class (on the order of hours, not weeks).
2. **Given** the same SLO with a signal history showing a mild, sustained elevated error rate (a "slow burn" shape), **When** the burn rate is calculated, **Then** the result reports a burn multiple modestly above 1x and a projected time-to-breach on the order of days, distinguishable from the fast-burn case.
3. **Given** the same SLO with a signal history at or below the objective's error rate, **When** the burn rate is calculated, **Then** the result reports a burn multiple at or below 1x, remaining budget that is not decreasing, and no projected breach time (or one far outside the SLO window).
4. **Given** any of the above, **When** the same input is calculated twice, **Then** both calculations return identical results (pure, deterministic — no hidden clock/random dependence beyond the timestamps already present in the input).
5. **Given** a signal history with insufficient data to cover a calculation window, **When** the burn rate is calculated, **Then** the calculator reports that window's result as indeterminate rather than fabricating a number.

---

### User Story 3 - See live error-budget status in the war room (Priority: P2)

A responder looking at the war-room canvas (or an org dashboard) sees a widget showing, for the SLOs relevant to the current incident's service, the remaining budget, current burn multiple, and projected time-to-breach — refreshed from live signal data, not a one-time snapshot.

**Why this priority**: This is what makes the calculator (Story 2) visible and useful day-to-day; it is lower priority than the calculator itself because the widget is only as good as the math underneath it, but it is what a human actually looks at.

**Independent Test**: Can be fully tested by pointing the widget at an org with a defined SLO and live/simulated signal data and confirming it renders the three values and updates on refresh, independent of any auto-triage behavior.

**Acceptance Scenarios**:

1. **Given** an org with a defined SLO and reachable signal data, **When** the error-budget widget loads, **Then** it displays remaining budget (as a percentage or fraction of the objective), the current burn multiple, and a projected time-to-breach (or "not projected to breach" when burn is at/below 1x).
2. **Given** the widget is already displayed, **When** the underlying signal data changes (a new evaluation runs), **Then** the widget reflects the updated numbers without requiring a full page reload, consistent with the platform's existing live-canvas refresh model (feature 005).
3. **Given** a signal source is temporarily unavailable, **When** the widget attempts to refresh, **Then** it shows the last-known values with a clear "stale" indication rather than a blank or crashed widget (mirrors the existing graceful-degradation behavior of the signal read path).

---

### Edge Cases

- What happens when an SLO is defined against a signal that is later deleted/un-discovered? The evaluator should report that SLO's evaluations as indeterminate/stale rather than erroring the whole evaluation run for the org.
- What happens when the signal history has gaps (missing windows)? The affected window's burn rate is indeterminate; it does not silently default to 0 or 1x.
- What happens at exactly 100% burn multiple (burn rate == objective's allowed rate)? Treated as "at budget," not yet a breach; consistent boundary handling is unit-tested.
- What happens when two SLOs in the same org reference the same signal? Both are evaluated independently; no dedup/merge logic — each SLO is a distinct target.
- What happens when an org has zero SLOs defined? The evaluator does nothing for that org and the widget shows an empty/not-configured state rather than an error.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST allow an SLO to be defined for an org, referencing an existing discovered signal (feature 013), an objective (target success percentage), and a rolling evaluation window.
- **FR-002**: System MUST persist SLO definitions tenant-scoped (isolated per org under the same row-level-security model used by every other tenant-scoped entity) and event-sourced (creation is a timeline fact, not a bare row write).
- **FR-003**: System MUST compute, for a given SLO and a given window of signal history, the following as pure, deterministic values with no side effects and no hidden state: remaining error budget, current burn multiple, and projected time-to-breach (or "no breach projected").
- **FR-004**: The burn-rate calculation MUST use a multi-window approach (a short/fast window and a longer/slow window, mirroring the standard multi-window multi-burn-rate method) so that a brief spike and a sustained mild elevation are distinguishable from each other.
- **FR-005**: System MUST treat insufficient or missing signal data for a calculation window as an explicit indeterminate result, never a fabricated or defaulted number.
- **FR-006**: System MUST run a scheduled, stateless evaluation that reads current signal data through the existing guardrailed read proxy (features 002/013) for every defined SLO and produces the current burn-rate result — the evaluator holds no per-run state that would prevent it running on any instance (horizontal-scale-ready).
- **FR-007**: System MUST expose the evaluator's latest result per SLO so a widget can render it (remaining budget, burn multiple, projected time-to-breach) live, refreshing consistently with the platform's existing live-canvas data model (feature 005).
- **FR-008**: The widget MUST indicate staleness when the underlying signal source is unavailable rather than failing silently or rendering fabricated data.
- **FR-009**: This slice MUST NOT open, close, or change the severity of any incident, and MUST NOT trigger any paging or comms action — burn-rate results are informational/read-only output in this slice (auto-triage is out of scope, tracked as Slice C follow-up).
- **FR-010**: System MUST NOT introduce a new external data source for signal reads — SLI data comes only through the existing signal-discovery/read-proxy path (features 002/013).

### Key Entities *(include if feature involves data)*

- **SLO Definition**: Represents a target for one service/signal within one org — the referenced signal + operation, the field path(s) within that operation's raw response identifying total-count and bad-count (the caller-supplied good/bad mapping, since the platform does not auto-normalize provider payloads), the objective (e.g. 99.9%), the evaluation window (e.g. 30 days), tenant-scoped, event-sourced (created/updated as timeline facts).
- **Burn-Rate Result**: The output of the most recent evaluation of one SLO — remaining budget, burn multiple per evaluated window, projected time-to-breach (or none), and whether any window's input was indeterminate. Ephemeral/derived (only the latest result per SLO is kept, not a per-run timeline event — see Clarifications).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Given identical input signal history, the burn-rate calculation returns identical remaining-budget, burn-multiple, and projected-breach values every time (100% reproducibility), verified by automated tests covering fast-burn, slow-burn, and no-burn scenarios.
- **SC-002**: An SLO defined under one org is never returned when queried from a different org (0 cross-tenant leakage), verified by an isolation test.
- **SC-003**: A responder looking at the error-budget widget can determine, within a few seconds of glancing at it, whether a given SLO's budget is healthy, being consumed unusually fast, or already exhausted — without needing to read raw signal data themselves.
- **SC-004**: The evaluation step can run on any service instance without coordination and produces the same result regardless of which instance ran it (0 single-instance dependency).

## Assumptions

- **Ownership of SLO definition creation in this slice**: there is no admin UI yet (Slice D, out of scope); SLO definitions are created through an authenticated, org-scoped API call made by an org member with appropriate access, mirroring how other admin-managed entities (e.g. integrations config, feature 018) are created before their UI slice lands.
- **Burn-rate windows**: default to the widely-used Google SRE multi-window pairing (fast: 1h long-window / 5m short-window; slow: 6h long-window / 30m short-window) as a reasonable industry-standard default, since the issue names this approach explicitly and no other pairing was specified.
- **Evaluation cadence**: the scheduled evaluator runs on a fixed interval short enough for the widget to feel "live" (consistent with existing live-canvas refresh expectations from feature 005) without re-querying signal sources so often that it strains the read proxy; exact interval is an implementation detail, not a user-facing contract.
- **Signal shape**: the discovered signal referenced by an SLO is assumed to expose enough raw data (via its existing RAW, un-normalized provider response) to derive a good/bad-event ratio per window; SLOs can only be defined against signals where this is possible — signals that clearly cannot support a success/failure ratio are out of scope for this slice's SLO definition (no new signal-shape normalization is introduced, per the platform's raw-data principle).
- **Out of scope (explicitly, tracked as follow-up against issue #107)**: auto-opening or auto-severity-classifying incidents from burn rate (Slice C); any SLO management UI (Slice D); paging or comms integration driven by burn rate.

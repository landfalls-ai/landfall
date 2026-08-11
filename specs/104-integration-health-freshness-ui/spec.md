# Feature Specification: Integration Health Freshness in the UI

**Feature Branch**: `104-integration-health-freshness-ui`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "Show how old \"healthy\" is — the API computes freshness and the UI drops it. As an administrator looking at the integrations page, I want a green tick to tell me *when* it was last true, so that I can tell a connection verified a minute ago from one last verified in March. (GitHub issue landfalls-ai/landfall#327, epic #324)"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Tell a fresh check from a stale one (Priority: P1)

An administrator opens the integrations page to check on a connection before relying on it during an incident. Today every configured, passing connection renders the identical "✓ healthy" badge whether it was verified a minute ago or has not been re-checked in months. The administrator wants the badge itself to carry the age of that check, so a stale-but-still-labeled-healthy connection is visibly different from a genuinely fresh one.

**Why this priority**: This is the core complaint the story exists to fix — a green tick that means "true right now" when it may mean "was true once." Without this, every other piece of the feature is decoration.

**Independent Test**: Load the integrations panel for an org with one connection whose last passing check is recent and one whose last passing check is older than the staleness window (both already returned by the existing API). Confirm the recent one renders a healthy badge with an age, and the old one renders a visually distinct stale badge, not a bare "✓ healthy".

**Acceptance Scenarios**:

1. **Given** a configured connection whose last passing health check happened within the freshness window, **When** the administrator views the integrations panel, **Then** it renders a healthy-toned badge showing the check's age (e.g. "healthy · 4m ago").
2. **Given** a configured connection whose last passing health check happened outside the freshness window, **When** the administrator views the integrations panel, **Then** it renders a visually distinct, warning-toned stale badge showing the check's age (e.g. "stale · 41d ago") — never an unqualified "✓ healthy".

---

### User Story 2 - Distinguish "stale" from "failing" (Priority: P1)

An administrator scanning the integrations list needs to immediately tell a connection whose last check simply hasn't run recently apart from one whose last check actually failed — the two imply different next actions (re-run a check vs. fix a credential). Today both a stale-but-passing connection and this outcome are invisible or conflated, since only pass/fail is rendered today with no age at all.

**Why this priority**: Conflating "old but last known good" with "actively broken" would make the badge worse than useless — it would train the administrator to treat every non-green badge as an emergency, or worse, to ignore stale badges because they look like false alarms. This must land alongside User Story 1 for the freshness signal to be trustworthy.

**Independent Test**: Load the integrations panel for an org with one connection whose last check failed and one whose last passing check is stale. Confirm the two render with distinguishable tone and text — a failing connection never looks like a stale-but-healthy one and vice versa.

**Acceptance Scenarios**:

1. **Given** a connection whose last health check failed, **When** the administrator views the integrations panel, **Then** it renders a failing-toned badge, visually distinct from both the healthy and the stale treatments.
2. **Given** a connection whose last passing check is stale, **When** compared side-by-side with a connection whose last check failed, **Then** an administrator can tell them apart by tone and text without reading a tooltip.

---

### User Story 3 - See "not yet checked" as its own state (Priority: P2)

An administrator looks at a connection that was configured but has no recorded health check at all (the common case today, since nothing writes a health record at configure time). Instead of no badge at all — which reads as "nothing to report" — the administrator sees an explicit "not checked" state that invites action.

**Why this priority**: This is the majority case today, so getting it right matters for adoption, but it is a smaller, additive change once User Stories 1 and 2 establish the badge vocabulary and is not required to prove the core freshness fix.

**Independent Test**: Load the integrations panel for an org with a configured connection that has never had a health check recorded. Confirm it renders an explicit "not checked" badge distinct from healthy, stale, and failing — never a blank space where a badge would otherwise be.

**Acceptance Scenarios**:

1. **Given** a configured connection with no recorded health check, **When** the administrator views the integrations panel, **Then** it renders an explicit "not checked" badge rather than omitting a badge.

---

### Edge Cases

- A connection is not configured at all: the existing "Not configured" status is unchanged — no health badge is shown for it, since health only ever applies to a configured connection.
- The last check's timestamp is right at the boundary of the freshness window: it must land on one side deterministically (the existing `healthFreshness()` classifier already resolves this; the UI renders whichever state the API returns without re-deriving the threshold).
- A check's age is very large (e.g. months): the age display stays readable (e.g. renders in days rather than an unreadable number of minutes).
- A check's timestamp is in the future (clock skew): the existing classifier already treats this as age zero / fresh; the UI renders that state as-is without a negative or nonsensical age.
- Multiple connections in different states render side-by-side in the same catalog list without any one state's styling bleeding into another's.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The integrations panel MUST render a distinct badge state for each of the four states already computed by the API: healthy-and-fresh, healthy-but-stale, failing, and never-checked.
- **FR-002**: A healthy-and-fresh badge MUST display the age of the last passing check (e.g. "4m ago"), not a bare checkmark with no age.
- **FR-003**: A healthy-but-stale badge MUST be visually distinct from a healthy-and-fresh badge (different tone), and MUST also display the age of the last passing check.
- **FR-004**: A stale badge MUST be visually distinct from a failing badge — the two MUST use different tones and different text, since they represent different facts ("passed, but a while ago" vs. "did not pass").
- **FR-005**: A never-checked connection MUST render an explicit "not checked" badge rather than no badge.
- **FR-006**: The badge state and any displayed age MUST be derived entirely from the API's existing `healthFreshness` and `lastHealthStatus` fields (and `lastHealthCheckAt` if needed for the age display) — the client MUST NOT compute or hardcode its own staleness threshold.
- **FR-007**: This feature MUST NOT change any existing API endpoint, request, or response shape — no new field, no new route, no schema change. It renders data the API already returns.
- **FR-008**: The badge display MUST work correctly wherever integration health is currently shown in the integrations panel (both the catalog list view and any per-provider detail view that also shows health), so the fix is not partial.
- **FR-009**: Existing "Not configured" / "Configured" status rendering for a connection that has no health data because it isn't configured yet MUST be unchanged by this feature.

### Key Entities

- **Health badge (UI concept)**: A per-connection visual indicator with four possible states — `fresh` (healthy, within the freshness window), `stale` (healthy, outside the freshness window), `failing` (last check did not pass), `never` (no check recorded yet) — each with a distinct tone and, for `fresh`/`stale`, a human-readable age derived from the API's `lastHealthCheckAt`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An administrator viewing the integrations panel can correctly identify, without any additional click or tooltip, whether each configured connection's health status is currently trustworthy (checked recently) or stale (checked a while ago), for 100% of the four possible states.
- **SC-002**: Zero connections render an unqualified "✓ healthy" badge for a check older than the staleness window — verified by a test asserting every stale-classified fixture never renders the plain healthy badge text.
- **SC-003**: Zero connections render with no health badge at all when they are configured — every configured connection shows one of the four defined states.
- **SC-004**: The change ships with no new or modified API endpoint and no modified response schema — verified structurally (a diff of `apps/core-api` integration route/service response shapes is empty).

## Assumptions

- The existing `healthFreshness()` classifier in `libs/integrations/src/health-freshness.ts` (24h default staleness window, `never | fresh | stale`) is the sole source of the freshness threshold; this feature does not change that window or introduce a per-org configurable one.
- "Age" is displayed as a coarse, human-readable relative duration (minutes/hours/days), matching the existing precedent elsewhere in the app (`StagingPanel.tsx`'s `minutes(...)` treatment), not an exact timestamp or a live-updating countdown.
- This is a frontend-only change to `apps/web`; the backend already computes and returns everything needed (`healthFreshness`, `lastHealthStatus`, `lastHealthCheckAt` on each provider from `listProviders`).
- Most connections today will render as `never` (not yet checked) until sibling story #326 (recording health at configure time) and the re-verification sweep (#325) ship — this feature must make that common case legible on its own, independent of when those land.
- The four-state badge vocabulary reuses the app's existing tone system (success / warning / danger / neutral) rather than introducing new visual language.

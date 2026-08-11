# Feature Specification: Withhold a Known-Failing Telemetry Source From the Investigator

**Feature Branch**: `105-unhealthy-source-withheld`
**Created**: 2026-08-11
**Status**: Draft
**Input**: User description: "A source known to be failing must not be offered to the investigator as available. As an investigator agent deciding which telemetry to query during an incident, I want the capability list to exclude sources whose credentials are known to be broken — and to tell me why one is missing, so that I don't spend a turn on an auth error and then reason about it as if it were evidence about the outage. (GitHub issue landfalls-ai/landfall#328, epic #324)"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A failing connection is not offered to the agent (Priority: P1)

An investigator agent, mid-incident, asks which telemetry sources it may query. Today the
capability list is built from configuration alone: if a row exists and names a real connection,
the source is offered — even if the last recorded check against that connection's credentials
failed. The agent then spends an investigation turn on a call that fails for a reason that has
nothing to do with the outage, and risks reasoning about that auth failure as if it were evidence.

**Why this priority**: This is the core defect — the whole point of a capability list is that
what's offered is usable. An offered-but-broken source actively misleads an investigation, which
is worse than a source that was simply never offered at all.

**Independent Test**: Configure two connections for the same organization: one healthy, one whose
last recorded health check failed. Ask for the organization's available telemetry capabilities;
confirm the healthy connection is offered and the failing one is not.

**Acceptance Scenarios**:

1. **Given** a telemetry connection whose last recorded health check failed, **When** the
   organization's available capabilities are listed, **Then** that connection is absent from the
   list.
2. **Given** the same organization also has a second, healthy connection for a different source
   (or a second connection for the same source), **When** capabilities are listed, **Then** the
   healthy connection is still offered — one failing connection does not hide an unrelated
   healthy one.

---

### User Story 2 - Staleness alone never withholds a source (Priority: P1)

The agent must be able to trust that an absent source really means "known to be broken," not
"nobody has re-checked it lately" or "brand new, never checked." A connection that has simply not
been re-verified recently, or has never been checked at all, is still a live, plausibly-working
connection — withholding it on staleness alone would turn "nobody looked" into "assumed broken,"
which is a false negative during exactly the minutes an investigation needs every real source it
has.

**Why this priority**: Over-withholding is its own failure mode, symmetric to the one User Story
1 fixes, and just as damaging to trust in the capability list — a source that mysteriously stops
being offered because of the clock, not because of a real failure, is confusing and reduces the
list's usefulness during an incident.

**Independent Test**: Configure a connection whose last recorded health check passed but is old
(stale), and a second, configured connection that has never been health-checked at all. Confirm
both are still offered.

**Acceptance Scenarios**:

1. **Given** a connection whose last recorded health check passed but is outside the freshness
   window, **When** capabilities are listed, **Then** it is still offered.
2. **Given** a connection that has never been health-checked, **When** capabilities are listed,
   **Then** it is still offered.

---

### User Story 3 - A withheld source's reason is distinguishable from "never connected" (Priority: P2)

When the agent explicitly tries to read from a source that turns out to be withheld because its
credentials are known to be broken, it needs a reason it can act on — "this customer's credential
stopped working" implies a different next step (ask a human to check the integration) than "this
customer never connected this source" (nothing to investigate further here). Collapsing both into
one generic message removes information the agent could otherwise use.

**Why this priority**: This refines User Story 1's fix rather than introducing new withholding
behavior, and is valuable but not load-bearing the way US1/US2 are — the agent already benefits
from the source being withheld at all, even before its refusal reason is refined.

**Independent Test**: Attempt to read from a source whose only connection is failing; confirm the
refusal reason names the credential failure. Separately attempt to read from a source with no
connection at all; confirm that refusal's reason is unchanged from today (still reads as "never
connected") and is textually distinct from the credential-failure reason.

**Acceptance Scenarios**:

1. **Given** a source whose only connection has a failed last health check, **When** the agent
   explicitly attempts to read from it, **Then** the refusal names the credential failure rather
   than reusing the generic "not configured" wording.
2. **Given** a source with no connection configured at all, **When** the agent attempts to read
   from it, **Then** the refusal reads exactly as it does today — this scenario's wording is
   unchanged by this feature.

---

### Edge Cases

- An organization has two connections for the same source, one healthy and one failing, and
  neither is explicitly named by the read: the healthy one is still resolvable and offered; the
  failing one does not affect that resolution (it was never a candidate the ambiguity/uniqueness
  logic needed to consider once withheld).
- An organization has exactly one connection for a source, and it is explicitly named
  (addressed by connection id) by the agent's request, and that connection is failing: the
  request is refused with the credential-failure reason, not silently served or silently
  dropped.
- The administrator-facing integrations listing (where a human manages connections) is
  unaffected — a broken connection remains fully visible and editable there; only what the
  *agent* is offered changes.
- A connection has never been checked (no health record at all) — treated the same as a passing,
  fresh check for withholding purposes (see User Story 2): only a *recorded failure* withholds,
  never an absence of data.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST exclude a telemetry connection whose last recorded health check
  failed from the set of capabilities offered to the investigator agent.
- **FR-002**: The system MUST continue to offer a connection whose last recorded health check
  passed, regardless of how long ago that check ran (staleness alone MUST NOT withhold).
- **FR-003**: The system MUST continue to offer a connection that has never been health-checked
  (no recorded outcome at all) — absence of a health record MUST NOT be treated as a failure.
- **FR-004**: When an organization has multiple connections and only some are failing, the
  system MUST offer every non-failing connection unaffected by the failing one(s).
- **FR-005**: When the agent explicitly attempts to read from a source whose only reachable
  connection is failing, the system MUST return a refusal whose reason distinguishes "this
  connection's credentials are known to have failed" from "no connection exists for this
  source at all."
- **FR-006**: The existing refusal wording for a source with genuinely no connection configured
  MUST remain unchanged by this feature — no existing behavior for that case may regress.
- **FR-007**: The administrator-facing view of an organization's connections (where a human
  manages/edits them) MUST NOT change — a failing connection MUST remain fully visible and
  editable there. This feature narrows only what the agent is offered.
- **FR-008**: This feature MUST NOT introduce a new caching mechanism — withholding decisions
  MUST follow the same existing time-bound-cache behavior every other credential resolution in
  this system already follows, so a credential's health state takes effect within the same
  bound other configuration changes already do.
- **FR-009**: This feature MUST NOT require any new, separately-run health check — it acts on a
  health outcome already recorded by whatever process records one (the sweep and configure-time
  recording are separate, already-planned pieces of work); when no health outcome has been
  recorded yet, this feature's behavior is exactly User Story 2's "still offered."

### Key Entities

- **Health-gated capability**: An existing telemetry connection's inclusion (or exclusion) from
  the agent-visible capability set, now additionally gated on its most recently recorded health
  outcome — `failed` excludes, `connected` or absent (no health outcome recorded yet) do not.
- **Distinguishable refusal**: The reason text returned when an explicitly-addressed read is
  refused because its connection is known-failing, as a new outcome distinct from the existing
  "no connection configured" and "ambiguous — several connections, none named" outcomes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of connections with a recorded failed health check are absent from the
  agent-visible capability set, verified by fixtures covering every one of the four possible
  health states (connected/fresh, connected/stale, never-checked, failed) asserted separately.
- **SC-002**: 0% of connections whose only issue is staleness or an absent health record are
  ever withheld — verified by the same fixture set showing those two states behave identically
  to a passing, fresh check.
- **SC-003**: An explicit read attempt against a known-failing connection returns a refusal
  reason that is textually distinct from the refusal reason for a genuinely unconfigured source,
  and the unconfigured-source wording is byte-identical to its pre-existing text (a regression
  gate, not new behavior).
- **SC-004**: The administrator-facing connections listing shows zero behavior change — an
  existing test suite covering that surface passes unmodified.

## Assumptions

- "Known to be failing" means the connection's most recently recorded health outcome is
  specifically `failed` — not "old," not "never checked," and not inferred from anything other
  than a recorded outcome. This mirrors the epic's (#324) own stated rule: only a recorded
  failure demotes; staleness and absence of data do not.
- This feature acts on whatever health outcome already exists at the time it runs — it does not
  itself trigger a health check, and its behavior is unaffected by whether the periodic
  re-verification sweep or configure-time health recording (the epic's sibling stories) have
  landed yet; today, most connections simply have no recorded outcome, and per FR-003/FR-009
  that means "still offered," so this feature is safe to ship independently of those.
- The distinguishable refusal reason from User Story 3 is surfaced wherever the agent's read
  path already surfaces a refusal reason for other outcomes (e.g. "no connection configured,"
  "ambiguous, several connections") — it is not a new UI surface, just a new, more specific
  value alongside the existing ones.

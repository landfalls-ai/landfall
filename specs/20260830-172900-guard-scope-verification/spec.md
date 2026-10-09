# Feature Specification: Claim Verification Enforces Incident Scope

**Feature Branch**: `20260830-172900-guard-scope-verification`
**Created**: 2026-08-30
**Status**: Draft
**Input**: GitHub issue #2049 — "VerificationService.verify() resolves a claim's descriptorRef without a guards.mjs scope check"

## User Scenarios & Testing *(mandatory)*

<!--
  IMPORTANT: User stories should be PRIORITIZED as user journeys ordered by importance.
  Each user story/journey must be INDEPENDENTLY TESTABLE - meaning if you implement just ONE of them,
  you should still have a viable MVP (Minimum Viable Product) that delivers value.
-->

### User Story 1 - Claim re-resolution is denied when it falls outside the incident's scope (Priority: P1)

An incident's investigation is scoped to a specific set of resources (the org's connected sources
and the resources the investigation is permitted to touch). A participant (human or agent) has
staged a claim carrying a `descriptorRef` and asks the platform to verify it. Today the platform
re-resolves that descriptor by checking only whether the organization has *some* connection to the
resource's source — it never checks whether that resource is actually inside *this incident's*
permitted scope. Every other live read in the system (agent tool calls, discovery) already enforces
both checks together. This story closes that gap: claim verification is denied, the same way an
agent's own out-of-scope read is denied, when the descriptor falls outside the incident's scope.

**Why this priority**: This is the actual security property the codebase is missing. Today's blast
radius is bounded by an incidental implementation detail (the canonical-key route never receives a
`source`, so the unscoped generic route can't be reached) rather than by an explicit guarantee — and
that bound can silently disappear the moment `LIVE_RESOURCES` grows or `descriptorRef` validation
changes upstream. Closing it now, deliberately, is the whole point of this feature.

**Independent Test**: Stage a claim whose `descriptorRef` names a resource the organization has
connected but that is NOT included in the specific incident's scope, call verify, and assert the
verification is refused as out-of-scope (never reaches the provider) — verifiable by observing
that no provider call was attempted and that the recorded `claim.verified` event's outcome/detail
say so, distinguishably from a genuine provider error.

**Acceptance Scenarios**:

1. **Given** a staged claim whose `descriptorRef` names a resource outside the incident's scope,
   **When** verification is requested, **Then** the platform refuses to re-resolve it, records a
   `claim.verified` event with a `failed` outcome and a detail that identifies the refusal as an
   out-of-scope denial (not a provider error), and never calls the provider.
2. **Given** a staged claim whose `descriptorRef` names a resource that IS inside the incident's
   scope and the organization has a working connection for its source, **When** verification is
   requested, **Then** the platform re-resolves it exactly as it does today (no behavior change on
   the in-scope path) and records the real outcome.
3. **Given** a staged claim whose `descriptorRef` names one of the six canonical `LIVE_RESOURCES`
   keys and the incident's scope includes it (the common case today), **When** verification is
   requested, **Then** the result is identical to pre-feature behavior — this is a closed gap, not
   a changed contract for the case that already worked correctly.

---

### User Story 2 - The current bound is provable, not just believed (Priority: P2)

A maintainer changing `LIVE_RESOURCES` or the shape of `descriptorRef` validation later needs a way
to know, before shipping, whether they have just turned this narrow, bounded gap into a wide one.
Today that bound exists only as an inference a reviewer has to re-derive from reading the code path
by hand.

**Why this priority**: Valuable on its own even before Story 1 ships — it converts an implicit,
easy-to-lose invariant into something a test suite actively defends — but it's secondary because
Story 1 is what actually closes the gap; this story is what keeps it closed.

**Independent Test**: Run the new regression/structural test suite against the current tree (before
Story 1's fix) and confirm it fails in a way that names the exact gap being closed, then run it
again after Story 1 lands and confirm it passes — independently confirming both that the test is
real and that the fix addresses what it claims to.

**Acceptance Scenarios**:

1. **Given** the codebase as it stands today (pre-fix), **When** the new regression test for
   out-of-scope claim verification is run, **Then** it fails, demonstrating the gap it targets is
   real and not already incidentally covered.
2. **Given** the fix from Story 1 applied, **When** the same regression test is run, **Then** it
   passes.
3. **Given** a future change that adds a `source` to the canonical-key re-resolution call (removing
   the incidental bound this issue currently relies on), **When** the existing test suite runs,
   **Then** the scope check from Story 1 is what continues to enforce correctness — no test should
   depend on the incidental "no source passed" detail as its actual safety mechanism.

### Edge Cases

- A claim's `descriptorRef` names a resource for a source the organization has never connected at
  all (today's existing `not-configured` outcome): behavior is unchanged — this is a separate,
  already-correct check and this feature does not alter its wording or precedence relative to the
  new scope check.
- A claim is staged and later verified against an incident whose scope changed in between (e.g. a
  source was disconnected, or the investigation's permitted resource set was narrowed): verification
  MUST use the incident's *current* scope at verify-time, not whatever scope existed when the claim
  was staged.
- An incident with no computed scope at all (e.g. a very early-lifecycle incident, or one with no
  connected sources yet): verification MUST fail closed (refuse, not silently allow) exactly like
  every other scope-gated read already does when scope/capabilities are absent.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The platform MUST determine, for the specific incident a claim belongs to, whether
  that claim's `descriptorRef` resource is inside that incident's current investigation scope,
  before re-resolving it.
- **FR-002**: The platform MUST refuse to re-resolve a claim's `descriptorRef` when it falls outside
  the incident's scope, and MUST NOT invoke the underlying provider for a refused re-resolution.
- **FR-003**: A refusal produced by FR-002 MUST be recorded via the existing `claim.verified` event
  with a `failed` outcome and a detail message that is distinguishable, by a reader of the event,
  from a genuine provider/connectivity error.
- **FR-004**: The scope check added by this feature MUST reuse the same scope semantics (capability
  pairing + resource membership) that every other live read in the system already enforces — this
  feature must not introduce a second, differently-shaped notion of "in scope."
- **FR-005**: The existing organization-connectivity check (the `not-configured` outcome for a
  source the organization has no connection to) MUST remain in place, unchanged in its own behavior
  and wording, alongside the new scope check.
- **FR-006**: In-scope claim verification (the case that already worked correctly before this
  feature) MUST behave identically after this feature ships — same outcomes, same detail text, same
  provider calls, for every existing passing case.
- **FR-007**: The system MUST provide automated regression coverage proving an out-of-scope
  `descriptorRef` is refused by the scope check specifically (not merely by the incidental routing
  detail described in issue #2049), so the property survives future changes to `LIVE_RESOURCES` or
  to how the canonical-key route resolves its source.
- **FR-008**: The system MUST fail closed — refuse re-resolution — when an incident's scope cannot
  be determined (absent, empty, or not yet computed), matching the fail-closed default every other
  scope-gated read in this system already uses.

### Key Entities *(include if feature involves data)*

- **Claim** (`staged` → `verified`, existing `@landfall/vetting` event types): carries a
  `descriptorRef` naming the resource to be re-resolved; unchanged by this feature except for how
  its re-resolution is gated.
- **Incident scope**: the existing per-incident notion (capabilities + in-scope resources) that
  already gates every agent-initiated live read; this feature is solely about applying that same
  notion to one code path that currently bypasses it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of claim-verification attempts whose `descriptorRef` falls outside the incident's
  scope are refused before any provider call is made, verified by automated test.
- **SC-002**: 100% of claim-verification attempts that were correct before this feature (in-scope
  descriptor, connected source) continue to produce byte-identical outcomes/details after this
  feature ships, verified by regression test.
- **SC-003**: A reviewer reading a refused `claim.verified` event's detail text can distinguish an
  out-of-scope refusal from a provider/connectivity failure without reading source code.
- **SC-004**: The regression suite added for this feature fails against the pre-fix code and passes
  against the post-fix code, demonstrating the gap it targets was real and is closed (not
  incidentally already covered).

## Assumptions

- The incident's investigation scope (capabilities + resources) used elsewhere in the system for
  agent-initiated reads is the correct, authoritative notion of "scope" to apply here too — this
  feature does not invent a new, claim-verification-specific definition of scope.
- Claim verification happens outside of a live diagnosis-agent run (it is reachable via the vetting
  HTTP surface at any point in an incident's lifecycle, not only while an agent run is active), so
  the incident's scope must be obtainable independent of any specific in-flight run — reusing
  whatever mechanism already computes scope for a fresh context (e.g. the chat-reaction path, which
  faces the same "outside of a run" requirement) rather than requiring one.
- The six existing canonical `LIVE_RESOURCES` keys are, in practice, already within scope for any
  incident whose organization has the matching connection — so Story 1's fix is not expected to
  change outcomes for today's only real-world callers of this path, only to add the guarantee for
  cases that don't hold yet (a grown `LIVE_RESOURCES`, or a future non-canonical `descriptorRef`).
- No new API surface, event type, or user-facing UI is introduced — this is entirely an internal
  enforcement change to an existing, already-shipped code path.

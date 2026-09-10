# Feature Specification: Enable the Admission Gate Safely — Shadow Mode, Then Per-Org

**Feature Branch**: `071-admission-gate-rollout`
**Created**: 2026-08-09
**Status**: Draft
**Input**: User description: "Enable the admission gate safely: shadow mode, then per-org" (Story #205, Epic #187)

## Summary of a pre-implementation finding (read before planning)

Research during specification found that the *mechanism* this story asks for is
**already shipped**, by two hand-authored stub tasks that predate this spec
(#253, closed; #254, open — both linked from story #205 and referenced
throughout this spec):

- The three-state gate (`off` / `shadow` / `on`) is implemented end-to-end:
  `libs/vetting/src/claims.ts` (`shadow` option, `wouldExcludeSeqs` /
  `Claim.wouldBeStaged`), `apps/core-api/src/vetting/admission-gate.service.ts`
  (`resolveGateMode`, `effectiveGate`), and `apps/core-api/src/vetting/context-filter.ts`
  (`shadowExclusions`).
- Per-org enablement is a real, admin-gated, audited endpoint:
  `AdmissionPolicyController` (`GET`/`PATCH /o/:slug/admission-policy`), backed
  by `Organization.admissionPolicy` and `apps/web/src/admin/AdmissionPolicyConfig.tsx`.
- The 3-layer policy (shipped defaults → tenant override, tighten-only → per-engagement
  tightening) and the non-overridable product floor are implemented in
  `libs/vetting/src/kinds.ts`, enforced inside `decideAdmission` itself
  (defense in depth, not just at the write path).
- Shadow-mode friction data is already a structured, queryable log line
  (`apps/core-api/src/vetting/shadow-report.ts`, event
  `admission.shadow.would-exclude`) and a web-feed badge
  (`apps/web/src/features/warroom/shadowBadge.ts`).
- The manager brief (feature 042) already inherits correct shadow behavior
  "for free": `effectiveGate()` reports `gateEnabled: false` for both `off`
  and `shadow`, and every brief caller already branches on `gateEnabled`.

What is **not** yet done, and is this spec's actual scope:

1. No integration test proves the manager brief's behavior across all three
   gate states — only the `off` (shipped default) state is covered today
   (`mcp-connector.integration-spec.ts`). `on` and `shadow` are unverified.
2. No rollout/rollback runbook exists — the mechanism to enable/disable per
   org exists, but there is no written procedure for using it safely, reading
   the friction data, or reversing a rollout.
3. No documented method exists for turning the shadow-mode log lines into a
   friction verdict (a Logs Insights query pattern, what "acceptable
   friction" looks like against the `incident` kind's bars/decay window, and
   how to act on it via the existing tighten-only per-kind override).
4. No org has ever been switched to `on` — this is an operational rollout
   step, gated on this spec's own runbook plus at least one release of shadow
   data, and is explicitly **out of scope for this routine** (planning only —
   no `/speckit.implement`, no live rollout, per this pipeline's own rules).

This spec therefore does **not** re-design or re-build the gate — it closes
the verification gap and produces the two operational artifacts (rollout
runbook, friction-measurement method) the acceptance criteria call for but
the codebase does not yet have in written form.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Operator verifies the brief tells the truth in every gate state (Priority: P1)

As a platform operator preparing to roll the admission gate out to a real
organization, I need proof — not just code-reading confidence — that a
manager's MCP brief behaves correctly whether the gate is off, watching
silently (shadow), or actively enforcing (on), so that turning shadow on for
a customer cannot silently change what their manager sees, and turning the
gate fully on is verified to make previously-unestablished claims become
established once they cross the bar.

**Why this priority**: This is the one acceptance criterion ("042's brief
behaviour ... verified in both states") with no existing proof anywhere in
the codebase. Everything else asked for in the story already has shipped
code; this is the one gap that blocks calling the story done, and it is a
correctness question about a customer-facing surface (the manager brief),
not an internal implementation detail.

**Independent Test**: Run the incident fixture already used by
`mcp-connector.integration-spec.ts` through all three gate modes and assert
on `get_manager_brief`'s output for each — deliverable and verifiable with no
dependency on User Story 2 or 3.

**Acceptance Scenarios**:

1. **Given** an organization with the admission gate in `shadow` mode and an
   unadmitted claim staged on an incident, **When** a manager requests the
   brief for that incident, **Then** the brief is byte-identical (modulo
   `elapsed`) to the same incident's brief with the gate `off` — nothing
   claim-shaped is asserted as established, and the confidence note reads the
   same "has not enabled corroboration" language.
2. **Given** the same organization with the gate switched to `on` and the
   claim has since crossed its admission bar, **When** the manager requests
   the brief, **Then** the brief asserts the claim's content as established
   (or the class's equivalent confidence label), sourced from the admitted
   claim.
3. **Given** the gate `on` and a claim that has been staged but has **not**
   crossed its bar, **When** the manager requests the brief, **Then** the
   brief treats that claim exactly as it would with the gate `off` for a
   never-staged assertion — absent or explicitly unestablished, never a
   partial or guessed value.

---

### User Story 2 - Operator has a written method to read shadow-mode friction (Priority: P2)

As a platform operator running shadow mode for a release, I need a
documented way to turn the `admission.shadow.would-exclude` log lines into an
answer to "would enabling this gate for real have punished investigators?",
so that the decision to move an organization from `shadow` to `on` is made
from evidence rather than gut feel.

**Why this priority**: The acceptance criterion "friction measured against
the `incident` kind's speed-biased bars and freshness/decay windows" names a
required activity, but nothing in the codebase currently tells an operator
*how* to perform it. Without this, shadow mode collects data nobody knows
how to read.

**Independent Test**: Follow the written method end-to-end using a
Testcontainers-seeded set of `admission.shadow.would-exclude` log lines (or
the existing shadow-mode unit-spec fixtures) and confirm it produces a
concrete go/no-go signal without needing User Story 1 or 3.

**Acceptance Scenarios**:

1. **Given** a release of shadow-mode logging has produced
   `admission.shadow.would-exclude` lines for an organization, **When** an
   operator follows the documented method, **Then** they can answer, with
   numbers: how many claims would have been excluded, broken down by claim
   class and by which bar (`missing.corroborators`,
   `missing.memberCorroborator`, `missing.humanInChain`,
   `missing.verification`, `missing.contradiction`) held each one back.
2. **Given** the friction numbers show a specific bar is responsible for most
   would-be exclusions on the `incident` kind, **When** the operator wants to
   loosen just that bar without touching the product floor, **Then** the
   documented method points them at the existing tighten-only per-kind
   override (`PATCH /o/:slug/admission-policy` with a `kinds.incident`
   payload) and states plainly that it can only tighten the shipped default,
   never loosen past it — so the operator is not misled into expecting a
   floor-crossing change to succeed.

---

### User Story 3 - Operator has a runbook for enabling and reversing the gate per org (Priority: P2)

As a platform operator, I need a single written runbook covering the whole
lifecycle — verify prerequisites, put an org in shadow, read the friction
data (US2), move to `on`, and revert to `shadow` or `off` if something goes
wrong — so that a rollout or a rollback is a checklist, not a from-scratch
decision made under pressure.

**Why this priority**: Named directly in the acceptance criteria
("rollout/rollback runbook"); depends conceptually on US1 (verified
correctness) and US2 (a friction-reading method) existing first, so it is
sequenced after them, but is independently deliverable as a document once
they exist.

**Independent Test**: Have someone unfamiliar with this feature follow the
runbook against a scratch organization and successfully move it through
`off → shadow → on → shadow` using only the document and the already-shipped
`AdmissionPolicyConfig` admin UI / API — no source-reading required.

**Acceptance Scenarios**:

1. **Given** an organization not yet on the admission gate, **When** an
   operator follows the runbook's "enable shadow" steps, **Then** they reach
   a state where `GET /o/:slug/admission-policy` reports `mode: "shadow"`
   with no behavior change to any agent or the room feed, using only the
   documented steps.
2. **Given** an organization running `on` that needs to be rolled back,
   **When** an operator follows the runbook's rollback steps, **Then** they
   reach `mode: "shadow"` or `mode: "off"` and the runbook states, correctly,
   that already-admitted claims are not retracted by a mode change (admission
   is sticky, per `claims.ts`) — so the rollback's actual effect on in-flight
   incidents is stated accurately, not assumed.
3. **Given** the platform-level kill switch `ADMISSION_GATE_ENABLED` is
   `false`, **When** an operator tries to follow any "enable" step for a
   single org, **Then** the runbook explains up front that the product-level
   switch is authoritative over every org's setting (per the existing
   `effectiveGate` design) and must be on first — preventing a confused
   operator from concluding the per-org UI is broken.

### Edge Cases

- What happens when an operator flips an org from `on` back to `shadow` and a
  claim was mid-admission-evaluation? (Answer belongs in US1's brief test and
  US3's runbook: covered by `claims.ts`'s existing stickiness guarantee — a
  later mode change never retroactively un-admits.)
- How does the friction-measurement method (US2) handle an org with **zero**
  shadow-mode log lines for the whole release (either truly zero friction, or
  the org had no incidents at all)? The method must distinguish "shadow ran
  and found nothing" from "shadow never ran" (e.g., cross-check against
  incident volume for the period) rather than reporting a false "zero
  friction" verdict.
- What happens if `admissionPolicy.kinds` on an organization already contains
  a value that used to be valid but would now cross the product floor (e.g.,
  the floor was tightened in a later release)? Out of this story's scope to
  fix (floor enforcement is feature 034's), but the runbook (US3) must tell
  the operator this is asserted server-side on every read via `clampToFloor`
  inside `decideAdmission`, so a stale stored value cannot silently weaken
  the live gate even if the admin UI still displays it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The manager brief (`get_manager_brief` MCP tool) MUST be
  covered by an automated integration test proving byte-identical (modulo
  `elapsed`/timestamps) output between gate `off` and gate `shadow` for the
  same incident and claim state.
- **FR-002**: The manager brief MUST be covered by an automated integration
  test proving that, with the gate `on`, a claim that has crossed its
  admission bar is reflected as established/admitted in the brief, and a
  claim that has not crossed its bar is not.
- **FR-003**: A written method MUST exist for converting a release's worth of
  `admission.shadow.would-exclude` log lines into a friction verdict: total
  would-be-excluded count, breakdown by claim class, and breakdown by which
  bar component (`missing.*`) held each claim back.
- **FR-004**: The friction-measurement method MUST explicitly connect its
  findings to the existing remediation path — the tighten-only per-kind
  override via `PATCH /o/:slug/admission-policy` — and MUST state the
  tighten-only constraint (it can only move a kind's bar toward the shipped
  default from a looser stored value, never below the product floor) so an
  operator cannot be misled into requesting an override the server will
  reject.
- **FR-005**: A rollout/rollback runbook MUST exist covering, at minimum: the
  platform-level kill switch precondition (`ADMISSION_GATE_ENABLED`), how to
  move a single organization through `off → shadow → on` and back, where to
  find the friction data (linking to FR-003's method), and what a mode change
  does and does not affect for already-admitted or already-quarantined claims
  (referencing the existing stickiness/grandfathering guarantees in
  `claims.ts` and `admission-gate.service.ts` rather than restating them
  incorrectly).
- **FR-006**: The runbook (FR-005) MUST NOT describe or require any new
  admin API, database migration, or code change to perform a rollout or
  rollback — every step MUST use interfaces that exist today
  (`AdmissionPolicyController`, `AdmissionPolicyConfig.tsx`).
- **FR-007**: This spec's task breakdown MUST explicitly reference the
  superseded stub tasks #253 (closed, delivered the shadow mechanism) and
  #254 (open, covers the same ground as this spec's US2/US3) so an
  implementer checks prior work before duplicating it, and #254 MUST be
  closed as superseded once this spec's equivalent tasks are complete.
- **FR-008**: No functional requirement in this spec MAY re-implement any
  part of the already-shipped three-state gate, per-org policy storage,
  floor-clamping, or shadow-report logging — verified by the task
  breakdown's diff scope touching only test files and documentation/runbook
  files (plus, if FR-001/FR-002 require it, minimal test-fixture helper
  additions).

### Key Entities *(include if feature involves data)*

- **GateMode** (existing, `off | shadow | on`): the org-level admission-gate
  setting this spec verifies and documents; no schema change.
- **ShadowReportRecord** (existing, `admission.shadow.would-exclude`
  structured log line): the raw material for the friction-measurement method
  this spec must document how to read.
- **Rollout Runbook** (new, a document, not a data entity): the artifact
  delivered by US3.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An operator with no prior familiarity with the admission-gate
  code can, using only the runbook, move a scratch organization from `off` to
  `shadow` to `on` and back to `shadow` in under 15 minutes.
- **SC-002**: 100% of the manager brief's gate-dependent behavior (off,
  shadow, on × claim-crossed-bar, claim-not-crossed-bar) is covered by an
  automated integration test that fails if the behavior regresses.
- **SC-003**: Given a fixed, reproducible set of shadow-mode log lines, two
  different operators following the friction-measurement method independently
  arrive at the same would-be-exclusion count and the same top contributing
  bar.
- **SC-004**: Zero production code paths outside test files and
  documentation are touched by this spec's task breakdown (verified
  structurally, mirroring this pipeline's own established "no second
  detector" discipline).

## Assumptions

- The already-shipped mechanism (three-state gate, per-org policy, floor
  clamping, shadow logging/badging) is correct as implemented; this spec
  treats it as a dependency to verify and document, not to redesign. If
  planning or implementation surfaces an actual defect in that mechanism, it
  is out of this spec's scope to fix and should be filed as its own issue.
- "Verified in both states" (the story's acceptance criterion) is read as
  covering all three actual gate states (`off`, `shadow`, `on`), since
  `shadow` did not exist as a distinct state when the story was originally
  written (before #253 shipped the three-state design) — `off` and `on` are
  the two the story's language most directly names, and `shadow` is the
  state the rest of the story is otherwise entirely about.
- The actual operational act of moving any real customer organization to
  `mode: "on"` is explicitly out of scope for this spec and this routine —
  it is a live-rollout decision for the operator to make using the runbook
  this spec produces, not something `/speckit.implement` or a task issue
  should perform unattended.
- No new environment variable, config schema field, or migration is needed;
  `ADMISSION_GATE_ENABLED` and `Organization.admissionPolicy` already carry
  everything this spec's scope needs.

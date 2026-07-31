# Specification Quality Checklist: Manager Incident Companion

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-07-31
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Feature-specific gates

These were added because this feature supersedes a shipped-but-never-enabled feature and exposes a public authentication surface.

- [x] The spec states honestly what already exists (feature 030) and what happens to it — absorbed, superseded, or replaced — so an implementer is not misled into building from nothing
- [x] The spec names the two verified reasons the prior attempt never worked, rather than restating its intent
- [x] The manager, not the on-call engineer, is the hero persona throughout, and the brief's content is specified in manager terms (impact, severity, containment, ownership, stakeholder wording)
- [x] The authentication requirement is stated without depending on any particular identity provider being deployed (FR-003)
- [x] The read/write boundary is explicit, and every write has a named gate (FR-035 to FR-038)
- [x] Truthfulness is a requirement with a testable definition, not an aspiration (FR-018 to FR-024, SC-004 to SC-006)
- [x] Fail-safe direction is specified for the case where the safety mechanism it depends on is switched off (FR-021, SC-005)
- [x] The identity guardrail (never a raw identifier or hash) is stated as a requirement and a success criterion (FR-030, SC-013)
- [x] Live verification is a user story with acceptance criteria, not a deployment footnote (US5, FR-040, SC-002, SC-016)
- [x] Every agent-made decision is recorded under Clarifications and marked pending human review

## Notes

- **Three items were deliberately resolved rather than left as `[NEEDS CLARIFICATION]`**, per the autonomy rule under which this spec was written: the authentication design, the read/write boundary, and the disposition of feature 030. Each is recorded in `## Clarifications` with its rationale and tradeoff, and each is flagged for human review. Two are additionally marked **(product fork)** because a reviewer could reasonably choose differently: making Landfall its own authorization server, and permitting acknowledgement as the one write.
- **FR-024 (deterministic projection, no language model) is the load-bearing truthfulness requirement.** It is what makes SC-006 testable. If it were relaxed, SC-004 and SC-006 would both become unverifiable and the feature's central promise would be unenforceable.
- **The residual risk in FR-025 is stated, not claimed away.** The platform cannot force a third-party assistant to render labels faithfully; requirements are scoped to what the platform emits and instructs. A reviewer should read SC-004 as a guarantee about the payload, not about the rendering.
- **US5 is unusual as a user story** (its user is the operator, not the manager). It is written as one deliberately: the single lesson from feature 030 is that a default-off internet-facing surface that is never enabled is indistinguishable from one that was never built, and demoting enablement to a deployment note is how that happened.

# Specification Quality Checklist: Honest analytics and the legal surface a product with real users owes them

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-08-11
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

## Notes

**One open decision (Q1)** is recorded in the spec's Open Question section rather than as an
inline `[NEEDS CLARIFICATION]` marker, because it is a single operator judgement about
where to spend effort (engineering vs legal), not a gap in the requirements. Every
functional requirement is written to hold under either answer; only the work changes.

Q1 does **not** block starting: User Stories 1 and 2 are the urgent ones and are
independent of it. It should be answered before the notice is finalised, since the notice
must state the processing region truthfully.

**Deliberate choices, for the reviewer:**

- **Vendor and product names are absent from the requirements.** They appear only in the
  urgency section as observed fact. The requirements say "the analytics vendor" and "the
  authoritative record" so they remain true if either is replaced, which is the point of a
  spec rather than a task list.
- **Success criteria state their current failing value** (`off by roughly 3.5x`, `1 of at
  least 2 paths`, `it does not exist`, `none`). The before/after is therefore measurable
  rather than aspirational.
- **Counsel is modelled as a gate, not a task.** FR-017 and FR-018 separate what engineering
  can produce (reviewable work products) from what it cannot (the judgement that they are
  sufficient). The Assumptions section states plainly that the spec is not legal advice.
- **A consent banner is explicitly out of scope**, with the reason given, so the omission
  reads as a decision rather than an oversight, and the spec deliberately does not
  pre-judge counsel on it.
- **SC-001 uses a 10% tolerance, not equality.** Ad blockers guarantee permanent loss;
  demanding exactness would make the criterion unachievable and therefore useless.

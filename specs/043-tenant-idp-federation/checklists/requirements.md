# Specification Quality Checklist: Tenant IdP Federation

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-08-01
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

## Feature-specific gates (Constitution Principle II is the governing principle here)

- [x] **The isolation invariant is stated as a testable property**, not as an aspiration — US2 + FR-019/FR-024/FR-025/FR-030 + SC-002.
- [x] **Isolation is specified to hold without database row-level security**, because RLS is inert on the only live environment — FR-030, SC-002, Assumptions.
- [x] **Every organization-supplied URL fetch has explicit scheme, address-range, redirect, timeout, size, and caching controls** — US3, FR-031..FR-040, SC-003.
- [x] **Fail-closed behaviour is specified for every external dependency failure** — FR-039, US3 scenario 9, SC-004.
- [x] **No secret is persisted outside the secret store**, and no read path returns one — FR-003, FR-004, SC-005.
- [x] **Nobody can be locked out by this change**, at any step, including by their own misconfiguration — FR-042, FR-043, FR-053, SC-009.
- [x] **The rollout sequence never leaves an interface unauthenticated** and each step is revertible — FR-054, FR-055, SC-008.
- [x] **What is removed is removed, not left dead** — FR-051, FR-052, US6.
- [x] **Refusals are uniform to the caller and specific in the audit log** — FR-029, US2 scenario 8.

## Validation iterations

**Iteration 1 (2026-08-01)** — three issues found and fixed before this checklist was marked:

1. *Success criteria contained implementation language.* An earlier draft of SC-002 named "the token verifier". Rewritten as an outcome ("the number of cases in which a credential originating with one organization yields any access to another is zero").
2. *US2 was folded into US1 as an acceptance scenario.* Promoted to its own P1 user story, because a story that cannot be independently and adversarially tested is a story that ships untested — and this is the property whose failure is unrecoverable.
3. *The migration story asserted an empty population without saying how that was established.* Now states the evidence (`dev` deploys without Keycloak per feature 035; `prod` has never been applied) and specifies the procedure anyway so correctness does not depend on the assertion staying true.

## Notes

- Eight decisions in `## Clarifications` are **agent-made and pending human review**. They are recorded with their rationale and tradeoff rather than silently absorbed. The largest is the first: the reinterpretation of "third issuer family" as a third *credential family at the front door* (Landfall as a relying party) rather than a third *bearer-token family* on the hot path. Reversing it would change FR-015..FR-023 and most of US2's enforcement, but would not change the spec's scope or its user-visible outcomes.
- The spec deliberately does not name the OIDC library, the table names, or the endpoint paths. Those are `plan.md` / `research.md` / `data-model.md` / `contracts/` decisions.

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

## Cross-artifact analysis (2026-08-01, post-tasks)

Ran across `spec.md` / `plan.md` / `research.md` / `data-model.md` / `contracts/` / `tasks.md`. Eight
findings; **all eight fixed in place** rather than logged.

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | **HIGH** | **Task ordering would have caused a lockout.** T076 (narrow Keycloak acceptance to `isInternal` orgs) was listed before T078 (open the dual-accept window). Landing T076 first locks out exactly the organizations the window exists to protect — contradicting FR-049 and the "nobody is locked out" property the whole migration rests on. | T078 moved first in Phase 8, both tasks cross-reference the ordering, and the Dependencies block carries an explicit ⚠ hazard note. |
| 2 | **HIGH** | **FR-039 (fail closed when an IdP is unreachable) had no task**, and SC-004 therefore had no evidence — despite being the property that *justifies* the relying-party design in research Decision 1. | Added **T090**: A's provider unreachable ⇒ A's new sign-ins fail `502`, A's already-issued sessions keep working, B is entirely unaffected. |
| 3 | MEDIUM | **FR-045 ("provisioning continues to work exactly as today") had no task.** T073 covered only the SCIM *additions*, not the no-regression guarantee. Same gap for US1 scenario 8 (password path unchanged for orgs with no provider). | Added **T091**: full no-regression battery for password, reset, magic-link share and SCIM, with `TENANT_IDP_ENABLED` both on and off. |
| 4 | MEDIUM | **Contract inaccuracy.** `identity-resolution.md` §4 asserted `Principal.sub` is "ALWAYS the Landfall User.id". False for a directly-presented Keycloak access token, whose `sub` is the Keycloak subject — the one third-party token still accepted on the request path. | Comment corrected to state the rule and its single exception, and how that exception is resolved (`UserIdentity`, provider `keycloak`, `isInternal` orgs only). |
| 5 | LOW | **Count drift.** `plan.md` said "~76 tasks" and "~10 new endpoints"; the real figures are 91 and 17. | Corrected. |
| 6 | LOW | **Orphan file in the plan's source tree.** `libs/tenant-idp/src/state.ts` had no corresponding task; the sign-in state record is Redis-backed and lives in core-api (data-model §6). | Removed from the tree with a pointer to where the record actually lives. |
| 7 | LOW | **Numeric inconsistency.** SC-002 said "at least the eight cases in User Story 2"; research Decision 13, T055 and the quickstart all say twelve. | SC-002 restated as twelve, naming the two categories US2's scenarios do not cover. |
| 8 | INFO | The requirement-coverage table mapped FRs by range, which hid findings 2 and 3. | Table now breaks out FR-039, FR-040 and FR-045 individually and maps each SC to its evidencing task. |

**Constitution check**: no conflicts found. Principle II is satisfied by construction (the invariant is
stated, enforced in four independent application-layer mechanisms, and tested with RLS disabled);
Principle I's buy-over-build evidence is present for all three library decisions; the two deliberate
deviations are recorded in `plan.md` § Complexity Tracking with their rejected alternatives.

**Terminology**: consistent across artifacts — "organization" (never "tenant" in user-facing text),
"identity provider" (never "IdP" in `spec.md`), `TenantIdpStatus` values `draft|verified|active|disabled`,
`IdentityProviderKind` values `native|tenant_oidc|keycloak|scim`.

**No duplicate or contradictory requirements found.** No FR is stated twice; no acceptance scenario
contradicts an FR.

## Notes

- Eight decisions in `## Clarifications` are **agent-made and pending human review**. They are recorded with their rationale and tradeoff rather than silently absorbed. The largest is the first: the reinterpretation of "third issuer family" as a third *credential family at the front door* (Landfall as a relying party) rather than a third *bearer-token family* on the hot path. Reversing it would change FR-015..FR-023 and most of US2's enforcement, but would not change the spec's scope or its user-visible outcomes.
- The spec deliberately does not name the OIDC library, the table names, or the endpoint paths. Those are `plan.md` / `research.md` / `data-model.md` / `contracts/` decisions.

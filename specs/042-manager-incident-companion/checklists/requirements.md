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

- **Fourteen open questions were deliberately resolved rather than left as `[NEEDS CLARIFICATION]`**, per the autonomy rule under which this spec was written. All are recorded in `## Clarifications` with rationale and tradeoff, and **all are flagged pending human review**. The three that most change the shape of the feature are the authentication design, the read/write boundary, and the disposition of feature 030. Three are additionally marked **(product fork)** because a reviewer could reasonably choose differently: making Landfall its own authorization server, permitting acknowledgement as the one write, and classifying human-declared severity as a recorded fact.
- **One clarification was added by the analyze pass, not by the author**: the redirect-URI rule inherited from feature 030 refused loopback addresses, which would have made Claude desktop unusable and left the whole feature unverifiable, while simultaneously accepting `javascript:` and `data:` targets. Both directions are corrected. It is listed as a clarification rather than buried in research because it changes FR-006.
- **FR-024 (deterministic projection, no language model) is the load-bearing truthfulness requirement.** It is what makes SC-006 testable. If it were relaxed, SC-004 and SC-006 would both become unverifiable and the feature's central promise would be unenforceable.
- **The residual risk in FR-025 is stated, not claimed away.** The platform cannot force a third-party assistant to render labels faithfully; requirements are scoped to what the platform emits and instructs. A reviewer should read SC-004 as a guarantee about the payload, not about the rendering.
- **US5 is unusual as a user story** (its user is the operator, not the manager). It is written as one deliberately: the single lesson from feature 030 is that a default-off internet-facing surface that is never enabled is indistinguishable from one that was never built, and demoting enablement to a deployment note is how that happened.

---

## Analyze pass — 2026-07-31

Cross-artifact consistency check across `spec.md`, `plan.md`, `tasks.md`, `research.md`, `data-model.md`, and `contracts/`. Findings and their resolution. All were fixed in place; nothing was left open.

| ID | Category | Severity | Finding | Resolution |
|---|---|---|---|---|
| A1 | Constitution / delivery | **CRITICAL** | The redirect-URI policy inherited from feature 030 refuses **every** plain-`http` target including loopback. Claude desktop and `@modelcontextprotocol/inspector` both receive their sign-in result on `http://127.0.0.1:{port}`, so US5 (SC-002, three-client verification) and the entire verification loop would have been **unachievable**. The spec would have shipped an internally consistent, undeliverable requirement — 030's exact failure mode | FR-006 amended; research D4 rewritten with the corrected rule; D16 gains defect 5; `contracts/oauth.md` §3 gains an explicit allow/refuse table; quickstart §5/§9 corrected; T017 tests **both** halves; a new Clarifications entry records it |
| A2 | Security | **HIGH** | The same policy accepted **any** non-`http` scheme (`isAllowedRedirectUri` returns true when `scheme.length > 0`), so `javascript:`, `data:`, and `file:` redirect targets would have registered successfully | Custom schemes must now look like reverse-DNS application identifiers; dangerous schemes refused explicitly. Covered by T017 and by the live battery (contracts/oauth.md §8 case 7) |
| A3 | Coverage gap | MEDIUM | FR-007's "registrations that are never used MUST expire" had no task | New **T022a** — the sweep, with a test on the selection predicate |
| A4 | Coverage gap | MEDIUM | FR-041's per-identity rate limit had a task only for the Caddy layer (T057); the in-process layer was described in the plan as "KEPT" but never tasked | New **T030a** |
| A5 | Coverage gap | MEDIUM | FR-017 ("the manager brief and the investigation summary are distinct; neither replaces the other") had no task. Its only runtime enforcement is the advertised tool descriptions, which nothing was writing deliberately | New **T041a** — write both descriptions and assert they name their audiences |
| A6 | Coverage gap | LOW | FR-044 (statelessness) was asserted in the Constitution Check but never verified | New **T030b** — a two-instance assertion |
| A7 | Coverage gap | LOW | FR-038 (any future action must be propose-only) is a constraint on future change, not buildable behaviour, and had no home | New **T072a** — recorded at the write gate, where a reviewer adding a capability will meet it |
| A8 | Coverage gap | LOW | FR-042/SC-015 said "every capability invocation" is audited; T030 covered only connection, consent, and revocation. 030's per-invocation audit could have been silently dropped in the rewrite | T030 extended to require the per-invocation audit survives the rewrite |
| A9 | Inconsistency | LOW | `MCP_MOBILE_CLIENT_ID` still exists in config as a Keycloak client reference and had no disposition | T005 — it becomes the pre-registered client id used when DCR is disabled |
| A10 | Inconsistency | LOW | The checklist said "three items were deliberately resolved"; there are fourteen. Task total said 85; there are 84. `plan.md` said 13 clarifications; there are 14. `data-model.md` §1 still described the old redirect rule | All four corrected |
| A11 | Inconsistency | LOW | `contracts/oauth.md` §1 lists `GET/DELETE /me/assistants`, which had no file in the plan's structure | `assistants.controller.ts` added to the plan; T029 names it |

**Metrics**: 46 functional requirements, 18 success criteria, 84 tasks. Requirement coverage **46/46 (100%)**, success-criteria coverage **18/18 (100%)** after remediation — see the per-requirement traceability tables at the end of `tasks.md`. Critical issues: 1, resolved. Constitution alignment issues: 0.

**Note on A1.** It is worth recording *how* it was found, because the mechanism generalises: the failure surfaced only when the quickstart's verification steps were checked against the contract's registration policy — two documents that were each internally consistent. A spec is not self-consistent merely because every document agrees with the others; it also has to agree with the tools it plans to be verified with. Feature 030 passed its own review for the same reason it failed in reality: nothing in its artifact set was ever checked against a real client.

# Phase 0 Research: Enable the Admission Gate Safely

No `NEEDS CLARIFICATION` markers exist in this plan's Technical Context — the
spec's own "Summary of a pre-implementation finding" section already did the
research that would normally happen here (reading `libs/vetting/src/claims.ts`,
`admission-gate.service.ts`, `admission-policy.controller.ts`, and
`shadow-report.ts` to establish what is already shipped). This document
records the remaining implementation-shape decisions Phase 0 would otherwise
resolve.

## Decision 1: Where do the new brief-gate-state tests live?

**Decision**: Extend `apps/core-api/test/integration/mcp-connector.integration-spec.ts`
with new `describe` blocks for `shadow` and `on` gate states, reusing that
file's existing incident fixture and MCP client setup, rather than creating a
new spec file.

**Rationale**: The file already has the exact fixture this story needs — an
incident with a staged, not-yet-admitted claim, and the `off`-state assertion
(`'with the corroboration gate OFF (the shipped default), asserts nothing on
corroboration grounds (SC-005)'`) this spec's US1 scenario 1 is directly
parallel to. Adding sibling `describe` blocks that flip
`Organization.admissionPolicy.mode` before each block keeps all
gate-state-vs-brief assertions in one file, one fixture setup, and one
Testcontainers spin-up — cheaper in CI minutes than a second full
Testcontainers suite, and consistent with this repo's stated Actions-minutes
constraints (CLAUDE.md's Guardrails section).

**Alternatives considered**:
- A new `admission-gate-brief.integration-spec.ts`: rejected as the default
  because it would duplicate the fixture and MCP handshake setup this repo
  already pays for once per file; only justified if the existing file's
  `beforeAll` fixture turns out to be too rigid to parameterize by gate mode
  (a risk noted for whoever picks up the corresponding task to verify before
  writing the tests — if the existing file resists parameterization, falling
  back to a sibling file is an acceptable, still-in-scope deviation from this
  decision, not a blocker).

## Decision 2: How does a test set an organization's gate mode mid-suite?

**Decision**: Use the same mechanism the shipped `AdmissionPolicyController`
already exposes — a direct `withTenant` Prisma update of
`Organization.admissionPolicy` in the test's `beforeEach`/`beforeAll`
(mirroring how `admission.integration-spec.ts` already seeds gate state),
rather than driving the test through the HTTP admin endpoint.

**Rationale**: `admission.integration-spec.ts` already establishes this
pattern for the same table; reusing it keeps the new tests consistent with
the existing suite's style and avoids adding an HTTP round-trip (and its
own auth/guard setup) to a test whose subject is the brief, not the admin
API — the admin API already has its own dedicated test coverage.

**Alternatives considered**:
- Driving `PATCH /o/:slug/admission-policy` from the test: rejected as
  unnecessary indirection for a test that is about `get_manager_brief`'s
  read behavior, not about the admin write path (which is out of this
  spec's scope — FR-008).

## Decision 3: Where do the two operational documents live?

**Decision**: `specs/071-admission-gate-rollout/contracts/admission-gate-runbook.md`
and `specs/071-admission-gate-rollout/contracts/friction-measurement-method.md`
— co-located with this spec, per the "Project Structure" section of plan.md.

**Rationale**: Consistent with this repo's existing convention (see
`specs/035-secured-aws-infra`'s `deploy/aws/README.md` for the one
counter-example, made because that feature owns an entire deploy pipeline
directory this feature does not have an equivalent of). A reader who finds
this spec finds its runbook; a reader who finds `Organization.admissionPolicy`
finds this spec (and thus the runbook) via the story/spec cross-references
already established in FR-007.

**Alternatives considered**:
- A top-level `docs/admission-gate/` directory: rejected — no other
  feature-specific operational runbook lives outside its own `specs/NNN-*/`
  directory in this repo today except the one AWS-deploy exception above,
  and this feature does not have that exception's scale.

## Decision 4: Is a new event, migration, or config value needed?

**Decision**: No.

**Rationale**: `ADMISSION_GATE_ENABLED` (product kill switch) and
`Organization.admissionPolicy` (per-org three-state mode + per-kind
overrides) already carry every value this spec's scope needs, per the
research recorded in spec.md's opening section. Re-confirmed here as a Phase
0 gate: if planning had found a genuine gap requiring schema change, that
would have been a NEEDS CLARIFICATION-worthy escalation; none was found.

# Implementation Plan: Decide whether the mock provider belongs in the production registry

**Branch**: `335-mock-adapter-registry-decision` | **Date**: 2026-09-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/335-mock-adapter-registry-decision/spec.md` (GitHub issue #335, epic #331)

## Summary

`MockIntegrationAdapter` — its own file header calls it "a template/test IntegrationAdapter" — is the
first provider unconditionally registered in `IntegrationsService`'s production registry
(`integrations.service.ts:173`), making it visible and configurable to any real organization admin
browsing chat providers, and its `verify()` sends the organization's own API key as a bearer token to an
admin-supplied `baseUrl` with no scheme constraint. Research.md R1's enumeration (the issue's own
acceptance criterion) finds zero non-test consumers anywhere in the tree — three test files, no CTF, no
demo, no product surface. This plan gates its registration behind an explicit opt-in environment
variable, `LANDFALL_MOCK_PROVIDER`, moved out of the unconditional field-initializer chain into the
constructor body — the exact pattern `FakeSourceIntegrationAdapter` already established four days
earlier in the same constructor for the identical class of decision ("a development aid, never a
provider a customer should see"). This is deliberately NOT `NODE_ENV`- or `DevServiceLoginModule`-based
(research.md R2): the latter's `DEPLOY_ENV`-aware logic exists specifically to stay reachable on AWS
`dev`, which is this repo's live, customer-facing deployment — reusing it here would leave the exact gap
this story exists to close. The two Testcontainers suites that exercise `mock` through the real
controller gain the same set/restore `beforeAll`/`afterAll` block `marketplace.integration-spec.ts`
already uses for `LANDFALL_FAKE_SOURCE`; the one unit-level test that builds its own registry directly
needs no change at all.

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of `apps/core-api`.
**Primary Dependencies**: none new — `@landfall/integrations` (existing `MockIntegrationAdapter`,
unchanged), `apps/core-api/src/integrations/integrations.service.ts` (existing constructor, one new
conditional).
**Storage**: N/A — no new persisted state (see data-model.md).
**Testing**: Two Testcontainers suites updated to set the new opt-in flag (mirroring
`marketplace.integration-spec.ts`'s existing pattern for `LANDFALL_FAKE_SOURCE`); a new unit test
asserting `listProviders`/`describe()` omits `mock` when the flag is unset and includes it when set; the
existing unit-level `libs/integrations/test/integrations.spec.ts` is unmodified (it never goes through
the gated registry).
**Target Platform**: Linux server (NestJS `core-api`), same as every other backend feature.
**Project Type**: Web service (NestJS monorepo, `apps/core-api`).
**Performance Goals**: None — a one-time constructor-time conditional, zero runtime cost either way.
**Constraints**: MUST NOT change `MockIntegrationAdapter`'s own class/exports/file (FR-005). MUST default
to absent when the flag is unset/misspelled/empty (FR-002). MUST NOT reuse `NODE_ENV`/`DevServiceLoginModule`'s
pattern (FR-008, research.md R2 — a documented trap for this specific decision). MUST NOT affect
`libs/integrations/test/integrations.spec.ts` (FR-007).
**Scale/Scope**: One conditional in one constructor, two test files updated to set an env var, one new
test asserting the gate. The smallest of the four stories in this epic by code volume.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. Adopts an existing, four-days-old in-repo pattern
  (`LANDFALL_FAKE_SOURCE`) for the identical class of decision rather than inventing a new gating
  mechanism or a new module (`DynamicModule`-style like `DevServiceLoginModule`, which this story
  explicitly declines to imitate — research.md R2 — because it solves an inverted problem).
- **II. Security & Multi-Tenant Isolation First** — PASS, and this is the feature's entire point: a
  provider that puts an organization's own secret on the wire to an arbitrary admin-chosen host,
  reachable today by any real customer admin with zero legitimate use, becomes unreachable by default.
- **III. Built for Scale & Statelessness From Day One** — PASS/N/A, no change: a constructor-time
  conditional, evaluated once per process, no new state.
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A. No new persisted data, no new audit
  surface; an org that has never configured `mock` (R1 — believed to be every org) is unaffected.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. A registration-visibility change, not a new
  automation.
- **VI. Monorepo & Framework Discipline** — PASS. The change lives entirely inside one existing NestJS
  service's constructor; no new module, no new library.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. FRs/SCs are testable; research.md R1's enumeration
  is the evidence base the spec's Clarifications rely on rather than assuming; the epic's own
  "decide, don't assume" acceptance criterion is satisfied by that enumeration, not asserted.

**No Complexity Tracking entries** — no principle is violated; this is the smallest, most
directly-precedented change among the epic's four stories.

## Project Structure

### Documentation (this feature)

```text
specs/335-mock-adapter-registry-decision/
├── plan.md              # this file
├── research.md           # R1-R4: consumer enumeration, gating mechanism (and why NOT NODE_ENV/
│                          #   DevServiceLoginModule), test-suite updates, sibling-story scope
├── data-model.md         # no new entity; the one registration-conditional move; the new env var
└── quickstart.md         # manual smoke test: absent by default, present under the flag, existing
                            #   suites still pass
```

### Source Code (repository root)

```text
apps/core-api/src/integrations/
├── integrations.service.ts            # CHANGED — remove `.register(new MockIntegrationAdapter())`
│                                       #   from the field-initializer chain; add the conditional
│                                       #   registration in the constructor body, alongside the
│                                       #   existing LANDFALL_FAKE_SOURCE gate
└── integrations.service.spec.ts       # CHANGED (or new cases added) — asserts mock is absent from
                                         #   describe()/listProviders() by default and present under
                                         #   LANDFALL_MOCK_PROVIDER=1

apps/core-api/test/integration/
├── integrations.integration-spec.ts               # CHANGED — beforeAll/afterAll sets/restores the
│                                                     #   new flag, mirroring marketplace.integration-spec.ts
└── integration-config-durability.integration-spec.ts  # CHANGED — same

libs/integrations/test/integrations.spec.ts        # UNCHANGED — builds its own registry directly,
                                                     #   never goes through the gated production one
```

**Structure Decision**: No new app, no new module, no new library. The smallest-footprint story in the
epic — one existing file's constructor gains a conditional, two existing test files gain a
setup/teardown block copied from an existing sibling pattern.

## Complexity Tracking

*No entries — Constitution Check above is a clean PASS with no deviation to justify.*

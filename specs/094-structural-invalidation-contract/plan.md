# Implementation Plan: Make the invalidation contract structural

**Branch**: `094-structural-invalidation-contract` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/094-structural-invalidation-contract/spec.md`

## Summary

The original gap epic #307 describes (a cache-invalidation hook with no production caller) was
never a coding error — it was an unenforced contract. This story makes the contract enforced by
the build rather than by discipline, via two small, infrastructure-free structural (source-text)
tests, following this codebase's own established precedent
(`sc010-no-bespoke-wiring.spec.ts`/`no-env-credentials.spec.ts`) rather than a new testing
mechanism. **Research surfaced a real, verified overlap** (research.md R1): sibling story #291
already builds a widened structural guard covering almost exactly this story's second requirement
(a production path bypassing the tenant-scoped resolver) — including the same concrete violation
(`remediation.service.ts`) and the same before/after-#290 behavior this story's FR-005/FR-006
describe. Rather than duplicate that check (which #291's own FR-001 explicitly forbids), this
story's plan depends on #291 and adds one small, additive assertion to the SAME file, discharging
FR-004–FR-006 without duplicated engineering effort. This story's genuinely novel, independent
contribution is Check 1 (FR-001–FR-003): deriving which `ConfigStore` operations must invalidate
the credential cache from the interface itself, with a short, justified, in-code exclusion list
(`recordHealth`) rather than a hand-maintained inclusion list — closing the exact class of gap
that let the original defect ship unnoticed.

## Technical Context

**Language/Version**: TypeScript (Node.js), Jest — matches every existing structural test in
`apps/core-api/src/signals/`.
**Primary Dependencies**: None new. Plain `node:fs`/`node:path` source-text reads, the same as
`no-env-credentials.spec.ts` and `sc010-no-bespoke-wiring.spec.ts`.
**Storage**: N/A — no migration, no entity (data-model.md).
**Testing**: Two Jest spec files (one new, one additive block on an existing file) run in the
standard `pnpm nx test core-api` unit pass. No Testcontainers, no database, no network (FR-007).
**Target Platform**: `apps/core-api` (NestJS service) source tree — the checks read source files,
they do not run inside the service.
**Project Type**: Test-only addition to an existing backend module.
**Performance Goals**: N/A — these are CI-time checks, not runtime code.
**Constraints**: Zero production behavior change (FR-009); both checks must be provably capable of
failing, demonstrated before considering the story done (FR-010, quickstart.md); no second,
duplicate structural check may be introduced for the same concern already covered by story #291
(research.md R1).
**Scale/Scope**: One new spec file (~40 lines), one additive `describe` block (~15 lines) on an
existing spec file. No change to any production `.ts` file.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new tool, library, or infrastructure; reuses the plain
  regex-over-source-text convention every existing structural test in this codebase already uses.
  Explicitly avoids building a second structural check that duplicates story #291's already-planned
  one (research.md R1) — the single clearest application of "don't build what already exists" this
  story could make.
- **II. Security & Multi-Tenant Isolation First** — PASS, and this story is itself a direct
  strengthening of it: it is the regression guard that keeps the epic's (#307) multi-tenant
  isolation fix from silently regressing the next time someone touches this code, without
  requiring that person to have read the epic first.
- **III. Built for Scale & Statelessness From Day One** — N/A. No runtime code, no service change.
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A. No incident data, no timeline event,
  no persisted state of any kind.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. This story mutates no tenant state and
  introduces no new state-changing action; it is verification tooling.
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. Plain Jest spec files in the existing
  `apps/core-api/src/signals/` directory, matching the four structural specs already there.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS, and this story's whole existence is an
  application of this principle to the epic (#307) itself: the requirement isn't code, it's a test
  that would have caught the original defect — SC-001/SC-002 require demonstrating both checks
  fail before they pass (FR-010, quickstart.md).

No violations. No Complexity Tracking entry needed.

## Project Structure

### Documentation (this feature)

```text
specs/094-structural-invalidation-contract/
├── plan.md              # This file
├── research.md          # Phase 0 output — includes the #291 overlap finding (R1)
├── data-model.md         # Phase 1 output (no persisted entities — conceptual only)
├── quickstart.md         # Phase 1 output
└── contracts/            # Phase 1 output
    └── structural-checks.md
```

### Source Code (repository root)

```text
apps/core-api/src/signals/
├── config-store.ts (via libs/integrations)             # UNCHANGED — read, not edited
├── integrations.service.ts (via apps/core-api/src/integrations)  # UNCHANGED — read, not edited
├── credential-invalidation-contract.spec.ts             # NEW — Check 1 (FR-001–FR-003), [BLOCKED: #308]
└── no-env-credentials.spec.ts                            # EXTENDED — one additive describe block
                                                           #   for Check 2 (FR-004–FR-006), [BLOCKED: #291]
```

**Structure Decision**: Both checks live in `apps/core-api/src/signals/`, the same directory every
other structural test for this credential/telemetry-resolution surface already lives in
(`no-env-credentials.spec.ts`, `sc010-no-bespoke-wiring.spec.ts`, `tenant-isolation.spec.ts`,
`tenant-plugin-registry.spec.ts`, and story #308's own `tenant-credential-resolver.spec.ts`). No
new directory, no new `libs/` package — this is test-only, additive tooling around an existing
module boundary.

## Complexity Tracking

*No violations — table intentionally empty.*

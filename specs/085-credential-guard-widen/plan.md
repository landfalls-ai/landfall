# Implementation Plan: Widen the Structural Shared-Credential Guard

**Branch**: `085-credential-guard-widen` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/085-credential-guard-widen/spec.md` (GitHub issue #291, epic #289 story 2)

## Summary

`apps/core-api/src/signals/no-env-credentials.spec.ts`'s SC-013 block only scans four
hand-listed `TELEMETRY_DIRS` for a `process.env.AWS_*`/`DATADOG_*` credential leak — and misses
`this.config.aws`-shaped access entirely, which is the actual pattern issue #290's defect took
(`new AwsRemediationAdapter({ ...this.config.aws, ... })`, never a `process.env` read). This story
adds one new sub-check to the same file, alongside the existing SC-013 block: scan the same broad
footprint (`libs` + `apps`) the file's other three blocks already use, for both the existing
`process.env` credential pattern **and** a new `this.config.aws` / `this.config.awsClientConfig`
pattern, treating every file as in-scope **except** a short, explicitly-commented four-item
exemption list for Landfall's own legitimate infrastructure (the secrets backend, the object
store, the local simulation/CTF harness, and the config-service definition site itself). This
inverts today's allowlist-of-what's-checked into an allowlist-of-what's-exempt, so a new
integration directory is covered automatically (FR-003) instead of needing to be remembered.

## Technical Context

**Language/Version**: TypeScript (Node.js) — a Jest-style spec file, same runtime as the rest of
`apps/core-api`.
**Primary Dependencies**: `node:fs`, `node:path` only (already the entirety of
`no-env-credentials.spec.ts`'s dependency footprint) — no new package.
**Storage**: N/A — a static read of the source tree.
**Testing**: The file being modified *is itself* a test (`no-env-credentials.spec.ts`); this
story's "tests" are the new assertions added to it, verified against known pre/post-#290 states
(research.md R5).
**Target Platform**: Runs wherever the existing `apps/core-api` unit test suite runs — CI and
local dev, no infrastructure.
**Project Type**: A single-file change to an existing structural test inside the monorepo — no
new project, app, or lib.
**Performance Goals**: The existing file already walks `libs`+`apps` for three of its four blocks;
adding one more pattern to that same walk (rather than a second directory traversal) keeps the
added cost to "one more regex per already-read line," not a second file-system pass.
**Constraints**: MUST NOT introduce a second, separately-maintained structural check (FR-001).
MUST NOT flag Landfall's own infrastructure credentials (FR-004). MUST leave the file's three
other `describe` blocks byte-unchanged in behavior (FR-008).
**Scale/Scope**: One file (`no-env-credentials.spec.ts`) gains one new pattern inside its existing
SC-013 `describe` block (or a clearly-related new block immediately beside it) plus a four-item
exemption list with inline justification comments. No other file changes required by this story.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new tooling is adopted or proposed; this extends an
  already-justified, hand-rolled structural test (`no-env-credentials.spec.ts`'s own header already
  makes the buy-vs-build case for a repo-specific static assertion over adopting a generic static-
  analysis framework for one rule — that reasoning is inherited unchanged, not re-litigated).
- **II. Security & Multi-Tenant Isolation First** — PASS, and this story is direct tooling support
  for this principle: it is the regression guard that keeps the isolation property issue #290
  restores from silently regressing again in a new directory.
- **III. Built for Scale & Statelessness From Day One** — N/A. No runtime component; a build/CI-
  time check only.
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A. No event, no timeline, no audit
  surface touched.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. No state-changing action; a read-only
  static check.
- **VI. Monorepo & Framework Discipline** — PASS. Change stays inside the existing
  `apps/core-api/src/signals` test file; no new app, service, or framework surface.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS, and this story's entire subject *is* test
  infrastructure — the acceptance scenarios in spec.md (run against pre-#290 code, run against
  post-#290 code) are the test-backed proof of correctness this principle asks for.
- **Integration documentation gate** — N/A. No externally-facing integration, cloud account type,
  comms provider, or auth provider is added or materially changed; this is an internal CI/test
  change with no customer-facing surface.

No violations. Complexity Tracking table intentionally omitted.

## Project Structure

### Documentation (this feature)

```text
specs/085-credential-guard-widen/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output (the check's own "contract" — what it guarantees)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
apps/core-api/src/signals/
└── no-env-credentials.spec.ts   # ONLY file changed:
                                  # - the TELEMETRY_DIRS-scoped SC-013 process.env check's
                                  #   BEHAVIOR is preserved (FR-008); its scan footprint widens
                                  #   from TELEMETRY_DIRS to libs+apps minus the exemption set
                                  # - new: a broad libs+apps scan for `this.config.aws` /
                                  #   `this.config.awsClientConfig` access, excluding the 4-item
                                  #   exemption set (research.md R3/R4), each exemption commented
                                  #   in place with why it's legitimately process-wide
```

**Structure Decision**: Single-file change. No new project, module, or directory. This keeps the
change reviewable as a small, self-contained diff to test infrastructure — appropriate for a
story whose entire purpose is a CI-quality guarantee, not a product feature.

## Complexity Tracking

*No entries — Constitution Check reported no violations.*

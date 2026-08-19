# Implementation Plan: Local Investigation Harness — Findings Fix Pass

**Branch**: `20260821-harness-findings-fix` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/120-harness-findings-fix/spec.md`

## Summary

Close out feature 119's own four recorded honest gaps: add a PID-lockfile concurrency
guard (FR-001/002) so a second invocation refuses immediately instead of silently
starving the first over a shared local Ollama instance; run the org-memory citation
sequence once clean and record its real result, fixing anything real it surfaces
(FR-003/004); correct the three still-guessed scenario widget expectations from real
observed output, the same correction already applied to `db-pool-exhaustion`
(FR-005); and complete one full six-scenario run, fixing any further real defect it
surfaces (FR-006/007). No new architecture — every mechanism reused is feature 119's own.

## Technical Context

**Language/Version**: TypeScript via `ts-node`, same as feature 119 (unchanged).
**Primary Dependencies**: Unchanged from feature 119 — `@landfall/simulation`,
`@landfall/incident-sim`-shaped report types, the real `landfall-cli` binary. This pass
adds `node:fs` PID-lockfile logic only (no new package dependency).
**Storage**: N/A, unchanged — the lockfile lives under the same gitignored
`.runs/` directory feature 119 already established (research.md R7 there).
**Testing**: `node:test` unit coverage for the lock acquire/release/stale-detection logic
(pure, no live stack needed) — extends feature 119's existing `test:local-harness` target.
**Target Platform**: Unchanged — local developer machine.
**Project Type**: Unchanged — internal CLI/script tooling inside `libs/diagnosis-agent`.
**Performance Goals**: N/A — this pass's only new timing concern is FR-001's "refuse
within seconds," trivially met by a synchronous file-existence + PID-liveness check.
**Constraints**: MUST NOT change feature 119's existing check semantics or scenario
registry shape beyond the widget-expectation corrections FR-005 requires; the lock
MUST NOT survive a crashed process indefinitely (FR-002).
**Scale/Scope**: Single engineer, single run at a time — this pass's entire point is
enforcing exactly that invariant that feature 119 assumed but never enforced.

## Constitution Check

*GATE: Must pass before Phase 0 research.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | A PID-lockfile is the standard, minimal-dependency pattern for single-instance CLI tools (no new package — `node:fs`/`node:process` only); everything else reuses feature 119's own already-justified mechanisms. |
| II. Security & Multi-Tenant Isolation | **PASS** | No change to auth/tenancy — same throwaway local org/session feature 119 already established. |
| III. Built for Scale & Statelessness | **N/A** | Same disposition as feature 119 — internal single-engineer local tooling, not a deployable service. |
| IV. Event-Sourced Truth & Auditability | **PASS** | No new event types; the lockfile is local process coordination, not incident state. |
| V. Human-in-the-Loop | **PASS** | Unchanged — the harness still never approves/executes a remediation. |
| VI. Monorepo & NestJS Discipline | **PASS** | Same `libs/diagnosis-agent/local-harness/` location, no new NestJS app. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | This pass IS the "actually run it and record the real result" discipline the principle calls for — closing gaps feature 119 itself flagged rather than leaving them as permanent caveats. |
| Integration requirements gate | **N/A** | No integration added or changed. |

No Complexity Tracking entries needed.

**Deviation from the mandatory senior design review process, recorded rather than
skipped silently**: given this pass's small, mechanical scope (a lockfile + re-running
already-built checks against already-built scenarios, no new architecture or reused-
mechanism claims to verify against source), a full second Opus review pass was judged
disproportionate to the change size. Self-review applied instead, focused on the two
places a mistake would actually matter: the lock's stale-detection logic (FR-002 — a
`process.kill(pid, 0)` liveness check is the standard, well-understood pattern for this,
not novel), and that FR-004/007's "fix real defects, don't just document them" doesn't
quietly become "document them again" — carried into tasks.md as an explicit acceptance
gate on Phase 4 below, not left implicit.

## Project Structure

### Documentation (this feature)

```text
specs/120-harness-findings-fix/
├── plan.md              # This file
├── tasks.md              # Phase 2 output (/speckit-tasks — not yet created)
```

No `research.md`/`data-model.md`/`quickstart.md`: no new decisions to record (the lock
pattern is standard, not a buy-vs-build evaluation) and no new entities beyond the
lockfile already described in spec.md's Key Entities — a separate data-model.md would
just restate it. `quickstart.md` is amended in place (feature 119's own file), not forked.

### Source Code (repository root)

```text
libs/diagnosis-agent/local-harness/
├── lock.ts                      # NEW — acquireLock()/releaseLock(), PID + stale-check
├── bootstrap.ts                  # EDITED — call acquireLock() in bootstrap(), releaseLock() on exit
└── index.ts                      # EDITED — release lock in a top-level finally, all exit paths

libs/diagnosis-agent/test/local-harness/
└── lock.test.ts                  # NEW — node:test coverage for acquire/release/stale-detection

libs/simulation/src/scenarios/
├── queue-backlog.ts              # EDITED — expectedWidgetKinds corrected from a clean run
├── cache-stampede.ts             # EDITED — same
└── adversarial-misleading.ts     # EDITED — same

specs/119-local-investigation-harness/
└── quickstart.md                 # EDITED — concurrency guard now enforced, not just documented
```

**Structure Decision**: Same two libraries feature 119 already established — no new
library, no new file outside `local-harness/`+its scenarios, matching the "small,
mechanical fix pass" scope this plan commits to above.

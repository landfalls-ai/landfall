# Implementation Plan: Extract Landfall CLI to a Public Repo + Homebrew Tap

**Branch**: `050-extract-cli-homebrew` | **Date**: 2026-08-03 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/050-extract-cli-homebrew/spec.md`

## Summary

Move `libs/edge-bridge` (the `landfall` CLI, unchanged in behavior — including feature 049's
`install`/`uninstall` harness registration) out of this private monorepo into a new public
repository, `landfalls-ai/landfall-cli`, and add a new public `landfalls-ai/homebrew-landfall`
tap repo containing only a Homebrew Formula that installs it via Node. Both repos are created
fresh (a clean copy, history preserved only best-effort — research.md R1). A real, previously
invisible coupling — `apps/core-api`'s own feature-021 gate test spawns
`libs/edge-bridge/bin/landfall.mjs` by monorepo-relative path — is fixed by pointing that test at
`landfall-cli` as a **git-pinned npm devDependency** instead of deleting the coupling silently
(exactly the class of defect the spec's Edge Cases called out as something to fix, not defer).
`libs/edge-bridge` is then deleted from the monorepo entirely; `EDGE_AGENT_INTEGRATION.md`,
`README.md`, and `demos/CTF-GAME.md` are updated to point at the public artifact. This is a
deliberate, explicitly justified deviation from Constitution Principle VI (see Constitution Check).

## Technical Context

**Language/Version**: Node.js (ESM `.mjs`), Node ≥22 — unchanged; moves verbatim from
`libs/edge-bridge`.
**Primary Dependencies**: unchanged (`socket.io-client` only). The Homebrew Formula adds
`depends_on "node"` (Homebrew's standard pattern for a Node-based CLI — research.md R2); no new
JS dependency is introduced anywhere.
**Storage**: N/A.
**Testing**: Node's built-in test runner (`node --test`), moved as-is; `landfall-cli` gets its own
minimal CI (run the test suite on push/PR) with zero Nx/monorepo tooling.
**Target Platform**: developer machines — macOS and Linux via Homebrew (Linuxbrew); the CLI itself
remains cross-platform Node (Windows still works via the existing manual-install path, unaffected).
**Project Type**: two new standalone repositories (CLI package; Homebrew tap) plus deletions/doc
updates in this monorepo.
**Performance Goals**: N/A.
**Constraints**: both new repos MUST be genuinely public (unauthenticated `brew tap`/`brew install`
requirement — spec Assumptions); the CLI MUST have zero build-time or runtime dependency on any
other monorepo code (FR-004, verified not assumed); no change to CLI behavior (FR-011).
**Scale/Scope**: ~20 files moved verbatim into `landfall-cli`; 1 new Formula file in
`homebrew-landfall`; 1 pinned git-devDependency change in `apps/core-api/package.json` + 1 test
file path fix; `libs/edge-bridge` deleted; 3 monorepo doc files updated
(`EDGE_AGENT_INTEGRATION.md`, `README.md`, `demos/CTF-GAME.md`) — historical `specs/*` files and
`CLAUDE.md`'s already-shipped "Prior plan" entries are explicitly NOT rewritten (they are an
append-only historical record of what was true when each feature merged, per this repo's own
convention — only the "Active plan" pointer at the top of `CLAUDE.md` changes, as it does for
every feature).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment |
|---|---|
| I. Buy/Adopt Over Build | No infra-shaped capability built. The Homebrew Formula follows Homebrew's own documented Node-CLI pattern (research.md R2) rather than inventing a packaging mechanism. PASS. |
| II. Security & Multi-Tenant Isolation First | No tenant data or new authz surface. The CLI still authenticates exactly as it does today (existing browser-handoff `landfall login`); this feature relocates code, it does not touch auth. Publishing the source publicly introduces no new secret exposure — the CLI has never held a static credential (session tokens are runtime-only, cached locally, never committed). PASS. |
| III. Built for Scale & Statelessness | Not applicable — client tooling, no server component. |
| IV. Event-Sourced Truth & Immutable Auditability | Not applicable — no timeline event, no migration. |
| V. Human-in-the-Loop for State-Changing Actions | Not applicable to the relocation itself. The CLI's own propose-only behavior (never executes remediation unattended) is unchanged by moving where its source lives. |
| VI. Monorepo & Framework Discipline (NestJS) | **Violated, deliberately and explicitly** — see Complexity Tracking below for the required justification. |
| VII. Spec-Driven, Test-Backed Delivery | This plan + research/data-model/contracts/quickstart + forthcoming tasks.md satisfy the SDD lifecycle for the monorepo-side changes. `landfall-cli` itself carries forward the same test-backed discipline (its existing `node --test` suite, run in its own minimal CI) even though it will live outside this constitution's direct jurisdiction going forward — a choice recorded here, not silently dropped. |

### Complexity Tracking — required justification for the Principle VI deviation

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| The `landfall` CLI's source moves to `landfalls-ai/landfall-cli`, a separate public repository outside this monorepo — violates Principle VI's "All backend services, frontend, CLI, shared contracts, and infra config MUST live in one monorepo." | The CLI is a public, customer/non-employee-installable distribution artifact (feature 050's whole premise). Homebrew's `brew tap`/`brew install` requires unauthenticated read access to a public repo; the monorepo is, and must remain, private (it holds every tenant's backend code). There is no way to serve one artifact from a repo that is simultaneously private-by-necessity and public-by-requirement. | **(a) Keep the CLI in the monorepo, add a CI pipeline that mirrors/exports `libs/edge-bridge` to a public repo on every merge.** Rejected: this is a permanent synchronization pipeline to build and maintain for a component that this feature explicitly verifies (FR-004) has zero coupling to the rest of the monorepo — more ongoing engineering than simply moving code that was already independent, for no benefit over moving it once. **(b) Require Homebrew/npm-git users to have monorepo access.** Rejected: defeats the stated purpose outright — the entire point is reaching people who by definition do not and should not have that access. |

Principle VI's own rationale ("One repo enables atomic cross-cutting change; framework discipline
keeps services consistent, secure, and cheap to add") does not apply here: this component has no
cross-cutting change surface with the rest of the platform (verified, not assumed — FR-004/SC-002),
and NestJS framework discipline was never applicable to a plain Node CLI in the first place (an
existing precedent from features 012/021/024, not a new deviation this feature introduces).

## Project Structure

### Documentation (this feature)

```text
specs/050-extract-cli-homebrew/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output — the human-in-the-loop runbook (org/repo creation, first release)
├── contracts/
│   └── homebrew-formula.md   # Phase 1 output — the Formula's contract with landfall-cli's releases
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code

**In this monorepo (`landfall`, private) — changes only:**

```text
libs/edge-bridge/                        # DELETED entirely, once landfall-cli is live and verified
EDGE_AGENT_INTEGRATION.md                # UPDATE: point at landfall-cli / Homebrew instead of the old relative path
README.md                                # UPDATE: drop edge-bridge from the in-repo libs inventory (line ~93)
demos/CTF-GAME.md                        # UPDATE: `claude mcp add` snippet points at the installed `landfall` binary
CLAUDE.md                                # UPDATE: only the "Active plan" pointer (existing per-feature convention)
apps/core-api/package.json               # ADD: "landfall-cli": "github:landfalls-ai/landfall-cli#v<pinned>" (devDependency)
apps/core-api/test/integration/
  edge-live-investigation.integration-spec.ts   # UPDATE: LANDFALL_BIN resolves via node_modules, not a monorepo-relative path
```

**New repo — `landfalls-ai/landfall-cli` (public):**

```text
landfall-cli/
├── bin/landfall.mjs          # moved verbatim from libs/edge-bridge/bin/
├── src/                       # moved verbatim from libs/edge-bridge/src/ (incl. install/ from feature 049)
├── test/                      # moved verbatim from libs/edge-bridge/test/
├── package.json               # name "landfall-cli", bin "landfall", same deps (socket.io-client)
├── README.md                  # adapted from libs/edge-bridge/README.md — drops the
│                               # monorepo-checkout-specific "auto-registered per harness" framing,
│                               # since `landfall install` (feature 049) now IS that mechanism
├── RELEASING.md                # NEW — the manual tag/release/formula-bump runbook (research.md R3)
└── .github/workflows/test.yml  # NEW — minimal CI: `node --test` on push/PR
```

**New repo — `landfalls-ai/homebrew-landfall` (public):**

```text
homebrew-landfall/
├── Formula/landfall.rb        # NEW — Homebrew Formula (research.md R2)
└── README.md                  # NEW — `brew tap landfalls-ai/landfall && brew install landfall`
```

**Structure Decision**: two new standalone repositories (no shared build tooling with the
monorepo — each is self-contained), plus deletion + targeted doc/test updates in this monorepo.
No new app/library is added to this monorepo's Nx graph; `libs/edge-bridge` is removed from it.

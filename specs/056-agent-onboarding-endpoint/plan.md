# Implementation Plan: Agent-Led Onboarding Endpoint

**Branch**: `claude/agent-onboarding-endpoint-7e9992` | **Date**: 2026-08-08 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/056-agent-onboarding-endpoint/spec.md`

## Summary

Give Landfall a front door an agent can walk through. A public, unauthenticated
`GET /onboard` returns a short ordered procedure; the person's own coding agent reads it, installs
the CLI if absent, and from then on takes every instruction from `landfall onboard --status` — a
machine-readable checklist the CLI computes and the agent polls until `next` is `null`.

Three things make this small rather than large, and all three are **reuse, not construction**:

1. **The checklist's harness half already exists and is already non-mutating.** Every one of the
   six harness adapters in `landfall-cli` decides `already-installed` / `conflict` /
   `not-installed` by *reading* — `planInstall()` over a JSON config for four of them, a literal
   regex over the TOML text for Codex. Only the *write* goes through the harness's own CLI. That
   read is currently inlined at the top of each `install()`; extracting it as `inspect()` and
   having `install()` call it is a **pure refactor with no behavior change**, and it hands
   `--status` exactly the states it needs. FR-029's "no second detector" is satisfied by
   construction, not by discipline.
2. **The checklist's account half already exists too.** `GET /me/organizations` (feature 031/037,
   `SessionAuthGuard`-only) is precisely "which organizations does this person belong to". No new
   endpoint.
3. **The bootstrap surface reads nothing.** `/onboard` serves bytes from a checked-in manifest. No
   database, no tenant context, no Prisma client in the module at all — which is what makes
   SC-009 a structural assertion rather than a promise.

The whole server-side feature is one small `libs/onboarding-kit` (pure, no I/O) plus one
`OnboardingKitModule` in `core-api` registering one controller, gated `ONBOARDING_KIT_ENABLED`
default-OFF. Zero migrations, zero new timeline event types, zero new npm dependencies.

## Technical Context

**Language/Version**: TypeScript 5.x (monorepo, NestJS 10) for the API and lib; plain ES-module
JavaScript on Node ≥22 for the CLI (`landfall-cli` has no build step and no TypeScript)
**Primary Dependencies**: None new. API side uses `@nestjs/common` + `@nestjs/throttler` (both
already global). CLI side uses Node built-ins only — `landfall-cli` has exactly one runtime
dependency (`socket.io-client`) and this feature does not add a second.
**Storage**: None. No Prisma model, no migration, no Redis key. The manifest is a checked-in
TypeScript constant; the checklist is derived per-invocation and never persisted.
**Testing**: Jest unit tests for `libs/onboarding-kit` (pure functions — rendering and
next-action resolution); `node --test` for the CLI (`test/**/*.test.mjs`, the existing harness);
a `core-api` integration spec for the route's public/enabled/disabled behavior. No Testcontainers
requirement — nothing here touches Postgres.
**Target Platform**: `core-api` on Linux (the existing AWS `dev` deployment); the CLI on macOS,
Linux and Windows (the three `platform.mjs` already handles)
**Project Type**: Web service (additive module) + CLI (additive subcommand) + a shared pure lib
**Performance Goals**: `/onboard` is a static-bytes response; it must be cacheable and must
perform zero I/O per request beyond serialization. `landfall onboard --status` makes at most one
network call (`GET /me/organizations`) plus local filesystem reads.
**Constraints**: Response bytes byte-identical across callers (SC-005); under 100 lines (SC-005);
no tenant-scoped query on the route (SC-009); ships default-OFF (FR-034)
**Scale/Scope**: One public route + two artifact routes, one new lib (~4 files), one new CLI
subcommand, one refactor-in-place of six existing harness adapters.

## Constitution Check

*GATE: evaluated before Phase 0 and re-evaluated after Phase 1 design. Both passes recorded.*

| Principle | Verdict | Evidence |
|---|---|---|
| **I. Buy/Adopt Over Build — Core-Only** | ✅ Pass | Nothing infrastructure-shaped is built. The one place a "build" was tempting — machine-state detection for the checklist — is explicitly *not* built: the existing harness adapters are refactored to expose the read they already perform (research.md D2). Zero new dependencies on either side. |
| **II. Security & Multi-Tenant Isolation First** | ✅ Pass | The public route is org-agnostic and reads no tenant data (FR-026, asserted structurally). Everything org-scoped rides the session the CLI already holds. No credential reaches the agent or CLI by construction — the spec's note after FR-025 draws the enforced/asked-for line explicitly. Route is rate-limited via the existing global `ThrottlerGuard`. |
| **III. Scale & Statelessness** | ✅ Pass | The route is stateless by definition — it serializes a compile-time constant. No session affinity, no shared mutable state, nothing added to Redis. |
| **IV. Event-Sourced Truth & Auditability** | ✅ Pass — N/A by design | Nothing state-changing happens here, so no timeline event and no audit entry is warranted. Onboarding is a read of public bytes plus local machine configuration; inventing an event for it would put unauthenticated, unattributable traffic on the incident log. |
| **V. Human-in-the-Loop** | ✅ Pass | Strengthened, not weakened. Every irreversible or credential-bearing step is deliberately handed *back* to a human in a browser: sign-in (FR-022), organization creation (FR-028), integration configuration (FR-023). The agent's write scope is limited to this machine's own harness config. |
| **VI. Monorepo & Framework Discipline** | ⚠️ Deviation — justified below | The CLI and its harness artifacts live in the **separate public** `landfalls-ai/landfall-cli` repo. See Complexity Tracking. |
| **VII. Spec-Driven, Test-Backed** | ✅ Pass | spec → plan → tasks; every FR maps to a test in the matrix below. The contract files in `contracts/` are authoritative for both the HTTP surface and the CLI's JSON shape. |

**Post-Phase-1 re-evaluation**: unchanged. The design added no dependency, no persistence, no new
trust boundary, and no second implementation of anything. The one deviation (VI) is inherited from
feature 050 rather than introduced here.

## Project Structure

### Documentation (this feature)

```text
specs/056-agent-onboarding-endpoint/
├── spec.md              # merged in PR #626
├── plan.md              # this file
├── research.md          # Phase 0 — 7 decisions
├── data-model.md        # Phase 1 — entities (no persistence)
├── quickstart.md        # Phase 1 — how to run and verify it
├── contracts/
│   ├── onboard-http.md  # the public surface
│   └── cli-onboard.md   # `landfall onboard --status` JSON + next-action table
├── checklists/
│   └── requirements.md  # from /speckit.specify
└── tasks.md             # NOT created by /speckit.plan
```

### Source code

```text
libs/onboarding-kit/                     # NEW — pure, no I/O, no Nest dependency
├── src/
│   ├── manifest.ts                      # the single authored source: steps, harness matrix, min CLI version
│   ├── render.ts                        # manifest -> markdown | JSON | harness artifact
│   ├── types.ts
│   └── index.ts
└── test/                                # rendering + byte-stability unit tests

apps/core-api/src/onboarding-kit/        # NEW — one controller, no service, no Prisma
├── onboarding-kit.module.ts             # .register() — default-OFF, mirrors SelfMonitoringModule
├── onboarding-kit.controller.ts
└── onboarding-kit-isolation.spec.ts     # structural: no Prisma/tenant import reachable

apps/core-api/test/integration/
└── onboarding-kit.integration-spec.ts   # NEW — enabled/disabled, byte-identity, content negotiation

libs/config/src/config.schema.ts         # +1 line: ONBOARDING_KIT_ENABLED
libs/config/src/app-config.service.ts    # +1 accessor
apps/core-api/src/app.module.ts          # +1 import
```

```text
landfall-cli/                            # separate public repo, same branch name
├── src/onboard/
│   ├── status.mjs                       # NEW — build the checklist, resolve `next`
│   ├── commands.mjs                     # NEW — `landfall onboard [--status]`
│   └── report.mjs                       # NEW — human rendering of the same checklist
├── src/install/harnesses/*.mjs          # REFACTOR — extract the existing read as `inspect()`
├── src/install/harnesses.mjs            # unchanged (registry already exports the descriptors)
├── bin/landfall.mjs                     # +1 command branch
├── agents/onboarding.md                 # NEW — Claude Code artifact (P3)
└── .claude-plugin/plugin.json           # +1 entry so the plugin ships both agents
```

**Structure Decision**: Additive everywhere. The only file this feature *modifies* with behavior
consequences is the set of six harness adapters, and that change is a pure extraction — the
existing `install()`/`uninstall()` tests must pass unmodified, which is the check that it stayed
pure (research.md D2).

## Requirement → verification matrix

| Requirement | Verified by |
|---|---|
| FR-001–FR-003, FR-008 | Integration spec: route reachable unauthenticated; `.json` and artifact routes; browser vs agent rendering |
| FR-004, SC-005 | Unit: render twice with different inputs → byte-identical. Integration: two requests with differing headers/IPs → identical body |
| FR-005 | Structural: manifest module imports nothing outside itself |
| FR-006, SC-005 | Unit: rendered markdown line count < 100 |
| FR-007, SC-009 | **Structural spec**: the module's transitive imports contain no Prisma client, no `withTenant`, no tenant context |
| FR-009–FR-013 | Contract review of the rendered procedure + unit assertions on required literal steps |
| FR-014–FR-020 | CLI unit tests over `status.mjs` with injected fakes for every state combination |
| FR-021 | T017 — unit: the rendered text contains the prohibition block (the *asked-for* half) |
| FR-022, FR-024, FR-025 | **T032** — structural: no flag, argument, environment variable or prompt under `src/onboard/` accepts a credential (the *enforced* half) |
| SC-003 | **T055** — the real-run transcript is scanned for credential patterns (quickstart.md §6). This is a property of an actual agent session, not of the bootstrap text, so T017 cannot cover it; T032 backs it structurally, but only T055 observes a real run |
| FR-023 | T037 (test) / T041 (implementation): every visible integration carries a `configureUrl` into the existing browser surface, a `null` list carries no URL, and no integration ever appears in `next` |
| FR-026 | Route table review + integration spec: no `:slug` param exists on any route this feature adds |
| FR-027 | Holds **by construction**: this feature adds no organization-scoped endpoint at all, and the org-scoped reads it consumes (`GET /me/organizations`, the integrations read) are already session-guarded. Nothing new to test |
| FR-028 | T020 — unit: the `create-org` action resolves to the web app root, which already routes a signed-in caller with zero organizations straight to org creation (verified in `OnboardingFlow.resolveDestination()`) |
| FR-029, SC-007 | **Structural**: `libs/onboarding-kit` and the core-api module contain no harness detection; the CLI's `inspect()` is the only implementation |
| FR-030–FR-033, SC-008 | Unit: every artifact renders from the same manifest and contains the same prohibition set |
| FR-034 | Integration spec: with the flag off, every route 404s (no handler registered) |
| FR-035 | Release gate, not a test — see Dependencies |
| SC-001, SC-002 | Manual walkthrough recorded in quickstart.md §6 |
| SC-004 | CLI unit: second run over an already-complete state yields `next: null` and zero write calls |
| SC-006 | CLI unit: no package manager present → stop outcome, no mutation |
| SC-010 | CLI unit: a member (non-admin) whose integrations read 403s still reaches `next: null` |

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| **Principle VI** — the CLI, its harness artifacts and the onboarding skill live in the separate public `landfalls-ai/landfall-cli` repo rather than this monorepo | **Inherited from feature 050, not introduced here.** The whole point of this feature is an entry point reachable by someone with no access to a private repo; the artifact they install must therefore be publicly installable. Feature 050 already recorded and accepted this deviation for exactly this reason. | Vendoring the CLI back into the monorepo would undo 050 and make the public install impossible. Publishing to npm proper was considered and rejected in 050 in favour of git-tag installs; nothing here changes that calculus. |
| **Content duplication across two repos** — the manifest is authored in `libs/onboarding-kit` but the harness artifacts must ship inside `landfall-cli` | The endpoint needs the content at runtime in a private repo; the plugin needs it at install time in a public one. One of the two must be a copy. | A runtime dependency from `core-api` on `landfall-cli` was rejected: 050 installs it as a **devDependency** for one integration test, and promoting it to a production dependency to serve static text would put the public CLI on the API's production install path for no benefit. Instead the artifacts are **generated and committed** by the release runbook (research.md D7), the same manual-runbook posture 050 already accepted, plus a CI check that fails if the committed copy drifts from the manifest. |

## Dependencies and sequencing

- **Release gate (FR-035) — the version is now decided: `v0.3.0`.** `landfall-cli`'s newest tag is
  `v0.1.1` while `package.json` is `0.2.0`, so `brew install landfall` currently delivers a build
  without `landfall hooks` — and, once this ships, without `landfall onboard`. **One `v0.3.0`
  release carries this feature and clears that lag; there is deliberately no separate `v0.2.0`
  tag.** `minCliVersion` is therefore `0.3.0`, declared exactly once in
  `libs/onboarding-kit/src/manifest.ts`, with every other mention deriving from it.

  **Implementation may proceed in parallel; enablement may not.** `ONBOARDING_KIT_ENABLED` stays
  `false` in every environment until `v0.3.0` is tagged and `homebrew-landfall`'s formula points at
  it. `minCliVersion` makes this self-enforcing at runtime — an agent on an older CLI is told to
  upgrade rather than failing mysteriously.

  **`v0.3.0` is cut *after* `landfall onboard` exists**, not before. Tagging it earlier would
  publish a release that fails its own `minCliVersion` contract: an agent would be told to upgrade
  to a version that still lacks the subcommand it was upgrading for.
- Slice order follows the spec's priorities: **P1** (`/onboard` + `--status`, together — neither is
  useful alone) → **P2** (idempotent resume, which is mostly tests over P1's logic) → **P3**
  (harness-native artifacts).
- No dependency on any other in-flight feature. Nothing here blocks anything else.

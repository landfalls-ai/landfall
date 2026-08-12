# Implementation Plan: Trigger-to-Completion Incident Harness, Corroboration Gate, and the Divergence-Aware Edge Investigator

**Branch**: `20260812-010632-incident-harness-edge-investigator` | **Date**: 2026-08-12 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260812-010632-incident-harness-edge-investigator/spec.md`

## Summary

Incident #27's process audit found that Landfall's own investigation flow can approve a production remediation on a 50%-confidence, zero-finding hypothesis with no corroboration, that artifact upload is a total outage on live AWS, and that three UI surfaces disagree about how settled an incident is — and that nothing in CI would have caught any of it. This plan composes **entirely existing, already-proven infrastructure** — `McpProcess` (the real `landfall serve` binary driven over real stdio JSON-RPC), the real diagnosis-service path, and the real `libs/vetting` admission projections — into a new integration harness (`libs/incident-sim` + a new spec under the existing `workflow_dispatch`-only integration job) that turns the audit's 8 pitfalls into standing, committed-RED-then-flip-GREEN CI assertions. It then closes the root defect with a corroboration gate on `RemediationService.approve()` (with a mandatory, per-approval, audited human override so a solo responder is never deadlocked), fixes three honesty defects on existing surfaces (`WidgetCard.tsx`'s live badge, `WarRoomHeader.tsx`'s conclusion flag, artifact storage), and — gated on the gate's *staging* half only, not its approval-blocking half — adds a divergence-aware, interrupt-only nudge to the edge investigator's CLI experience plus a live terminal status surface. No new services, no new databases, one new pure library, and additive fields on existing events rather than new event types wherever the existing shape already carries what's needed.

## Technical Context

**Language/Version**: TypeScript (NestJS 10 / Node 20) for `apps/core-api` and all `libs/*`; React 18 (Vite) for `apps/web`; plain Node.js ESM for `external/landfall-cli` (the CLI is a git-submodule reference to the separately-versioned public `landfalls-ai/landfall-cli` repo — see Complexity Tracking).
**Primary Dependencies**: `@modelcontextprotocol/sdk` (already used by `mcp-bridge.ts`'s `McpProcess` and by the CLI's stdio server) — no new dependency; `@nestjs/testing` + Testcontainers (existing integration-test stack: Postgres, Redis, NATS, OpenFGA, LocalStack via `libs/testing/src/localstack.ts`) — no new dependency. Zero new npm packages in either repo.
**Storage**: PostgreSQL via Prisma (`libs/persistence`), row-level-security-isolated per tenant — the harness reads/asserts against real rows (incident, incident-metrics, audit-log, timeline-event tables); no new tables. One new **field**, not a new table: an optional `override` object on the existing `remediation.approved` timeline-event payload.
**Testing**: `node --test` for pure `libs/incident-sim` predicates (fast, no I/O — mirrors `libs/diagnosis-agent/eval.mjs`'s existing local-runner convention); Jest/Testcontainers for the full lifecycle integration spec, run inside the existing `apps/core-api/test/integration/` suite.
**Target Platform**: Linux containers on AWS EC2 (`dev`), CI runs on GitHub Actions Ubuntu runners — unchanged from today.
**Project Type**: Web application monorepo (NestJS backend + React frontend + a separately-repo'd CLI) — existing structure, no new app.
**Performance Goals**: A full harness run (trigger → close, all 8 assertions evaluated) MUST complete inside the existing 30-minute integration-job ceiling (`ci.yml:391`). The divergence check MUST NOT add perceptible latency to an edge investigator's normal tool-call round trip (it piggybacks on an existing response, per FR-024 — no new round trip). The status command MUST return within the existing hook-socket's 250ms bound (`socket.mjs:51`) or fall back to a cached last-known value.
**Constraints**: Zero new always-on CI minutes (FR-006) — the harness rides the existing `workflow_dispatch`-only job, never a PR/push trigger. Zero new voting/admission model (FR-020) — the gate and the divergence detector both read the existing `libs/vetting` projections, never a parallel implementation. The override MUST NOT be reachable by an LLM-autonomous tool call (see Constitution Check, Principle V) — it is a human-invoked CLI subcommand and REST endpoint, never an MCP tool an agent can call on its own initiative.
**Scale/Scope**: Same multi-tenant, RLS-isolated scale as the rest of the platform — this feature adds no new scale dimension (the harness runs one incident at a time in CI; the gate and divergence detector both operate per-incident, per-request, with no new shared/global state).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment |
|---|---|
| **I. Buy/Adopt Over Build** | PASS. Zero new infrastructure. The harness composes `McpProcess`, the real diagnosis service, and `libs/vetting` — all already-proven, already-adopted components. The terminal status surface reuses Claude Code's own `statusLine` host capability (nothing to build server-side) and the CLI's existing hook-socket transport. No new async bus, no new secret store, no new identity provider. |
| **II. Security & Multi-Tenant Isolation First** | PASS, and directly strengthened. The corroboration gate is itself an authorization-shaped check added to a state-changing action (`approve()`), moving it from "checks identity + version only" to "checks identity + version + evidentiary admission state." The override is audited (actor, unmet bar, reason) and scoped per-approval (never a standing exception), which is a *tighter*, not looser, security posture than today's unconditional approval path. No tenant-isolation boundary changes; all new reads/writes stay inside the existing `withTenant`/RLS-scoped paths the admission machinery already uses. |
| **III. Built for Scale & Statelessness From Day One** | PASS. `libs/incident-sim`'s assertions are pure functions with no I/O, no clock, no module-level state (FR-004) — trivially replica-safe. The divergence projection is computed fresh per request from existing event-sourced state (FR-023: server-side, not cached/client-invented), so it carries no new shared mutable state across replicas. The harness itself is a CI-only test client, not a runtime service. |
| **IV. Event-Sourced Truth & Immutable Auditability** | PASS. The override is captured as an **additive field on the existing `remediation.approved` event**, not a side-channel database flag — it stays inside the append-only timeline that is already the system of record, and it is by construction distinguishable and replayable. Every pitfall assertion in `libs/incident-sim` is required to cite the exact timeline seq or DB row that produced its verdict (FR-032) — assertions themselves are provenance-carrying, consistent with this principle's spirit even though they are test code, not product code. |
| **V. Human-in-the-Loop for State-Changing Actions** | PASS, and this is the feature's central thesis. `RemediationService.approve()` remains a human-invoked action; the gate makes it *harder*, never easier, for an unattended or under-evidenced write to reach production. The override is explicitly scoped to be human-invoked only — **not exposed as an MCP tool an agent could call autonomously** (see Technical Context constraint and Complexity Tracking note below); an LLM-reachable override would let an agent talk itself past the exact gate this feature exists to add, which this design treats as a hard line, not a convenience trade-off. |
| **VI. Monorepo & Framework Discipline (NestJS)** | PASS for all `apps/core-api`/`libs/*`/`apps/web` work — one new pure TS lib (`libs/incident-sim`), additive changes to existing NestJS services, no new deployable app. **One inherited, not new, deviation**: Part B/C's CLI-side work (FR-021–030) lands in `external/landfall-cli`, a git submodule pointing at the separately-versioned public `landfalls-ai/landfall-cli` repo — outside this monorepo by definition. This is **not a new deviation introduced by this feature**; it is the same, already-recorded deviation from feature 050 (`specs/050-extract-cli-homebrew/plan.md`), re-inherited here exactly as features 092/103/104 each re-recorded it rather than re-litigated it. See Complexity Tracking. |
| **VII. Spec-Driven, Test-Backed Delivery** | PASS, and this is the feature's other central thesis: User Story 1 *is* the "deterministic scenarios double as evals" apparatus this principle calls for, applied one level up — from single-agent evals (`libs/diagnosis-agent/eval.mjs`, already existing) to whole-incident-lifecycle evals. A committed RED baseline (FR-007) makes regression measurable rather than asserted. |
| **Integration documentation requirement (v1.1.0)** | N/A. This feature adds/changes no externally-facing telemetry source, cloud account type, comms/paging provider, or auth provider — it is internal process tooling. No new docs-site FR required. |

No unjustified violations. One inherited deviation re-recorded (Complexity Tracking below), matching established precedent.

## Project Structure

### Documentation (this feature)

```text
specs/20260812-010632-incident-harness-edge-investigator/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output
│   └── incident-sim-and-override.md
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

This feature is **entirely additive changes inside the existing monorepo structure**, plus one cross-repo CLI slice. No new app, no new top-level directory except one new library.

```text
libs/
├── incident-sim/                          # NEW — pure pitfall-assertion library (US1/US2 Phase 2)
│   ├── src/
│   │   ├── assertions/                    # A1..A8, one file per assertion, pure predicates
│   │   ├── types.ts                       # HarnessRun input shape (events, tool-call log, db snapshot)
│   │   └── index.ts
│   └── src/assertions/*.spec.ts           # node --test unit specs, synthetic fixtures only
│
├── vetting/                                # EXISTING — read-only reuse target
│   └── src/{admission.ts,claims.ts,kinds.ts}   # decideAdmission, projectClaims, isAdmitted, the causal bar
│
├── dual-track/                             # EXISTING — proposal-builder.ts gains the staging call (US2b)
│
└── diagnosis-agent/                        # EXISTING — eval.mjs's assertOutcomes() convention is imitated,
                                             #   not modified; runner.mjs unchanged (adaptiveness is asserted
                                             #   in libs/incident-sim, not enforced in the agent loop itself)

apps/core-api/
├── src/
│   ├── remediation/
│   │   └── remediation.service.ts          # approve() gains the admission-state gate + override path (US2)
│   ├── vetting/
│   │   ├── context-filter.ts               # EXISTING chokepoint — unchanged, now has content to filter (US2b)
│   │   └── divergence.ts                   # NEW — server-side divergence projection (US4)
│   ├── edge/
│   │   └── intent-match.ts                 # EXISTING — subject-extraction primitive, reused not rewritten (US4)
│   ├── object-store/
│   │   └── s3-object-store.ts              # ensureBucket() → HeadBucket, honest error surfacing (US3)
│   └── diagnosis/
│       └── chat-reaction.service.ts        # templated-content flag added to its output shape (US3)
│
└── test/integration/
    ├── mcp-bridge.ts                       # EXISTING — McpProcess, reused verbatim (US1)
    ├── edge-live-investigation.integration-spec.ts   # EXISTING — usage pattern this harness copies (US1)
    └── incident-lifecycle.integration-spec.ts        # NEW — the trigger-to-completion harness (US1)

apps/web/
├── src/widgets/WidgetCard.tsx              # statusBadge() gains the moduleId-aware branch (US3)
└── src/features/warroom/WarRoomHeader.tsx  # investigation-complete badge re-derives on contradiction (US3)

deploy/aws/modules/app_instance/
└── iam.tf                                  # + scoped s3:PutObject/GetObject/DeleteObject/ListBucket (US3)
                                             #   (no s3:CreateBucket — Terraform owns the bucket resource)

external/landfall-cli/                      # git submodule → landfalls-ai/landfall-cli (cross-repo, US4/US5)
├── src/attention.mjs                       # tier-0 divergence nudge alongside existing voteRequestBlock
├── src/tools.mjs                           # join_war_room returns brief inline; structural stage_claim call
├── src/hooks/socket.mjs                    # + one new read-only verb for the status snapshot
├── src/status.mjs                          # NEW — `landfall status` command (US5)
└── src/hooks/hosts/claude-code.mjs         # + statusLine registration alongside existing hook entries
```

**Structure Decision**: Single monorepo (NestJS backend + React frontend), matching every prior feature in this repo — no new deployable service. `libs/incident-sim` is the only new library. The one cross-repo slice (CLI) inherits, not introduces, the monorepo-discipline deviation already recorded for `landfall-cli` since feature 050.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| CLI-side work (FR-021–030) lives outside this monorepo, in the public `landfalls-ai/landfall-cli` repo | The CLI has been a separately-versioned, publicly-installable artifact since feature 050 (`brew install landfall`) — it cannot be moved back into a private monorepo without breaking every existing customer install, and this feature's own FR-002 depends on driving the *real, currently-shipped* binary, not a monorepo-local copy | Vendoring a second, monorepo-only copy of the CLI was rejected by feature 050 itself (recorded there) for the same reason it would be rejected again here: it produces permanent drift between the tested code and the code customers actually run — the opposite of what US1's harness exists to prevent |

## Phase 0 → research.md, Phase 1 → data-model.md / contracts/ / quickstart.md

See the generated files in this directory. Agent context (`CLAUDE.md`) plan-reference markers updated to point at this plan.

# Implementation Plan: Dynamic Dashboard Engine

**Branch**: `003-dashboard-engine` | **Date**: 2026-07-22 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/003-dashboard-engine/spec.md`

## Summary

Build the engine that safely runs **agent-generated code** to produce a **per-incident, real-time
dynamic dashboard**. The design is derived from a working reference engine the team built
(`WorkSpacePrivate/dashboard-engine/realtime-engine`) and adapts it to Landfall's stack.

The core shape is **two nested sandboxes plus a credential wall**:

1. **Build-time sandbox** (a NestJS pipeline): takes agent-generated code, compiles it to
   **WebAssembly**, validates its imports against an allowlist (rejects any network/filesystem/
   syscall import), checks the required export ABI, hashes the artifact (sha256), and **signs** a
   manifest binding `{hash, scope, exports}` with a build key held in **Vault**. The signed
   artifact + manifest go to a **signed module registry**. Malicious code cannot smuggle in
   forbidden capabilities (rejected here) and cannot forge a manifest (no signing key).
2. **Runtime sandbox** (a server-side **sandbox worker**, microVM/Kata-isolated): verifies
   `sha256(artifact) === manifest.hash`, instantiates the WASM with **zero ambient authority**
   (its only host import is a log function + a host-mediated data call), and drives it:
   `build_query` → host reads a scoped descriptor → **feature-002 credential-proxied plugin**
   fetches **raw** data → host writes the raw payload into module memory → `transform` shapes it
   to the widget's typed data contract. The worker runs a widget's code **once** and publishes the
   produced data to all viewers over feature-001's realtime bus.
3. **Credential wall** = feature-002's read-only credential-proxied plugins. The sandbox has **no
   data path** except the host-mediated call the proxy gates: the proxy derives the tenant from
   the verified session (never from code-supplied input), checks the request against the module's
   **signed manifest scope**, and only then invokes the read-only provider plugin. Generated code
   never holds provider/platform credentials. Forged tenant/source/resource → denied server-side.

Around that: a **self-debug loop** (build/validation/runtime errors are fed back to an injected
code-generation callback, bounded retries, clean give-up); a **hybrid canvas** (typed widget
library shells render host-side; WASM produces **data only**, validated against the widget type's
data contract — no markup from generated code); **real-time refresh** (re-run under the same
limits, push deltas); and a **per-incident versioned dashboard artifact** attached to the
feature-001 timeline (each version = the signed modules + layout, replayable; live data resolves
at view time).

The engine is **agent-agnostic**: it is driven by an injected `CodeGenerator` port, stubbed with a
deterministic fixture generator for tests/evals. SC-009 proves it end-to-end by building a
dashboard for the canonical CloudFront-5xx incident from feature-002's simulated data — with no
real LLM in the loop.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 LTS (NestJS 11); agent-generated widget code
compiled to **WebAssembly** (source language TBD in research — AssemblyScript vs a constrained TS→WASM
path vs hand/agent-authored WAT as in the reference).
**Primary Dependencies**: NestJS 11 (`@nestjs/cqrs`, Guards, Interceptors, `@nestjs/terminus`,
`@nestjs/throttler`, `@nestjs/swagger`); `@landfall/signals` (feature-002 raw-data plugins) as the
**only** data path; `@landfall/events` + realtime gateway (feature-001) for push; `@landfall/persistence`
(Prisma + Postgres event store, RLS) for the versioned artifact; Vault (via feature-001 config/
secrets) for the signing key; a WASM runtime + a microVM/Kata isolation layer for the worker
(selected in research); WebCrypto/`node:crypto` for sha256 + ed25519 manifest signing.
**Storage**: Postgres — dashboard artifacts + versions + widget definitions as event-sourced
records, tenant-isolated via RLS (feature-001 `landfall_app` role); the signed **module registry**
(artifacts + manifests) in object storage or a registry table (research decides); Redis/Valkey for
the realtime fan-out + a widget-result cache; pgvector not required here.
**Testing**: Jest unit tests; **Testcontainers** integration tests (LocalStack + Postgres +
Redis + NATS, matching features 001/002); an **adversarial security suite** ported from the
reference `test/e2e.test.mjs` (forged-tenant→deny, forbidden-import→build-reject, tampered-
artifact→hash-mismatch, no-session→401, cross-tenant→deny, resource-exhaustion→killed); the
CloudFront-5xx scenario as a **deterministic eval** (feature-002 `@landfall/simulation`).
**Target Platform**: Linux server (Kubernetes); the sandbox worker is a horizontally-scalable
NestJS microservice; the widget renderer is the React SPA (feature-001 `apps/web`).
**Project Type**: Monorepo web platform — new NestJS service(s) under `apps/`, new shared libs
under `libs/`, renderer widgets in `apps/web` (per constitution VI).
**Performance Goals**: a widget's data update reaches all subscribed viewers **< 2 s** after the
underlying data changes (SC-006); a single widget execution (fetch + transform) completes well
inside its per-widget CPU/time budget; the self-debug loop's total per-widget compute is bounded.
**Constraints**: **default-deny** everywhere; hard CPU/time, memory, and output-size limits per
execution enforced by the isolate + the worker; **zero cross-tenant leakage** (SC-008); zero
adversarial-escape (SC-001); no write/remediation actions (read-only, Principle V); generated code
holds **no credentials** and has **no ambient network/fs** (SC-003).
**Scale/Scope**: many concurrent incidents × several widgets each × multiple viewers; the worker
pool scales horizontally and statelessly; execution is idempotent and re-runnable (event-sourced
artifact + on-demand data resolution).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Compliance |
|---|---|
| **I. Buy/Adopt over Build (CNCF-first)** | ✅ Adopt a proven WASM runtime + a proven microVM/sandbox isolator (Kata/Firecracker/gVisor/E2B — evaluated in research.md) rather than building isolation; reuse feature-002 plugins, feature-001 realtime/persistence/audit, and Vault for signing. We build **only** the differentiated core: the engine that turns agent code into a safe, live, portable dashboard. |
| **II. Security & Multi-Tenant Isolation First** | ✅ This feature *is* a security feature. Two nested sandboxes + default-deny scope-check at the credential wall; tenant derived from the verified session, never code input; RLS-scoped artifacts; signing key in Vault; adversarial suite is a gating test. Highest-risk area (running model code) is the design center, not an afterthought. |
| **III. Scale & Statelessness** | ✅ Stateless sandbox-worker pool; async execution + realtime fan-out over the bus (no synchronous cross-service fan-out); artifact/state in external stores; survives any single worker loss; multi-tenant boundary designed in. |
| **IV. Event-Sourced Truth & Auditability** | ✅ Dashboard is a **versioned artifact**; every change appends a timeline event (feature-001); every execution is audited (actor/incident/widget/code-hash/plugin-calls/outcome/usage); every widget carries **provenance** (signed module + the plugin calls that produced its data) — no unsourced widgets. |
| **V. Human-in-the-Loop / read-only** | ✅ The engine performs **no** state-changing/remediation actions; its only external capability is read-only, proxied data access. Agents propose dashboards; no unattended writes to any external system. |
| **VI. Monorepo & NestJS discipline** | ✅ New NestJS service(s) + shared libs in the monorepo; uses Guards (authz), Interceptors (audit/trace), Pipes (data-contract validation), CQRS (artifact events), Terminus (health), throttler (rate-limit), Swagger (contracts). Inherits feature-001 foundations. |
| **VII. Spec-Driven, Test-Backed** | ✅ Full SDD chain; testable FRs/SCs; published contracts (OpenAPI + the widget data-contract schemas + the module ABI + realtime events); adversarial suite + the CloudFront-5xx **eval** gate CI. |

**No violations.** Complexity Tracking below is empty. The one notable cost — running untrusted
code server-side (the user's chosen execution locus) — is justified there.

## Project Structure

### Documentation (this feature)

```text
specs/003-dashboard-engine/
├── plan.md              # This file
├── research.md          # Phase 0: sandbox tech, isolation, WASM source lang, signing, realtime, buy-vs-build
├── data-model.md        # Phase 1: DashboardArtifact/Version, Widget, WidgetType, ModuleManifest, ExecutionResult, SelfDebugSession
├── quickstart.md        # Phase 1: build a dashboard for the CloudFront-5xx incident end-to-end (stub generator)
├── contracts/           # Phase 1: dashboard REST OpenAPI, widget data-contract schemas, module ABI, manifest schema, realtime events
└── tasks.md             # Phase 2 (/speckit-tasks) — NOT created here
```

### Source Code (repository root)

```text
apps/
├── sandbox-worker/                 # NEW NestJS service: the runtime sandbox (microVM/Kata-isolated)
│   └── src/
│       ├── host/                   # WASM host: load, hash-verify vs manifest, instantiate (zero authority), drive build_query→proxy→transform
│       ├── limits/                 # CPU/time/memory/output-size enforcement (isolate + worker cgroup/microVM)
│       ├── execution/              # ExecutionRequest→ExecutionResult; per-execution audit + provenance capture
│       └── refresh/                # cadence/data-signal driven re-run; publish deltas to the realtime bus
├── core-api/                       # EXTEND (feature 001/002): dashboard REST + orchestration
│   └── src/dashboards/             # build/modify/get/replay endpoints; drives build-pipeline + self-debug loop; artifact versioning + timeline events
└── web/                            # EXTEND (feature 001): the renderer
    └── src/dashboard/              # typed widget library (chart/table/logview/stat/timeline shells) + grid + realtime subscription + stale/error states

libs/
├── dashboard-engine/               # NEW @landfall/dashboard-engine — the differentiated core, framework-agnostic
│   └── src/
│       ├── build-pipeline/         # compile→validate-imports(allowlist)→check-exports→hash→sign-manifest→publish   (ports reference build-pipeline.js)
│       ├── registry/               # signed module store: put/get artifact+manifest; refuse unsigned/tampered      (ports reference registry.js)
│       ├── signing/                # sha256 + manifest sign/verify via Vault-held key                                (ports reference keys.js)
│       ├── manifest/               # ModuleManifest schema + scope model (source/operation/resource + tenant)
│       ├── abi/                    # the module export ABI + host-import allowlist (the data-only contract)
│       ├── self-debug/             # bounded regenerate-on-error loop over the injected CodeGenerator port
│       ├── contracts/              # typed widget data-contract schemas + validators (zod/JSON-Schema)
│       └── ports/                  # CodeGenerator port (stubbed for tests) + DataProxy port (→ @landfall/signals)
└── contracts/                      # EXTEND: shared TS types + OpenAPI + realtime event schemas for dashboards

tests/  (colocated per Nx project + integration projects)
├── dashboard-engine adversarial suite   # ported from reference test/e2e.test.mjs
└── cloudfront-5xx dashboard eval          # build a dashboard from feature-002 simulated data (SC-009)
```

**Structure Decision**: Monorepo web-platform layout (constitution VI). The differentiated engine
lives in a framework-agnostic **`libs/dashboard-engine`** (so build-pipeline/registry/signing/
self-debug are unit-testable in isolation, exactly as the reference is). The **runtime sandbox is
its own `apps/sandbox-worker` service** because it needs microVM/Kata process isolation and an
independent, horizontally-scalable lifecycle — it must not share a process with credential-holding
or tenant-routing code. `core-api` owns orchestration (REST, versioning, timeline, the self-debug
loop) and calls into the engine lib + the worker + feature-002's proxy. The renderer's typed
widget library extends `apps/web`.

## Phasing (implementation strategy, for /speckit-tasks)

Delivered in spec-priority order, each an independently testable increment:

- **P1 — US1 Secure sandbox execution**: build-pipeline (validate+sign) + registry + the sandbox
  worker host (hash-verify, instantiate zero-authority, drive via the feature-002 proxy) + limits.
  Ships with the **adversarial suite** as its acceptance gate. This is the MVP and the risk core.
- **P1 — US2 Self-debug loop**: bounded regenerate-on-error over the `CodeGenerator` port; clean
  give-up; per-attempt provenance; total-compute budget.
- **P1 — US3 Hybrid canvas**: typed widget library shells + data-contract validation; reject-and-
  repair on contract violation; no-markup guarantee.
- **P2 — US4 Real-time refresh**: cadence/signal re-run + realtime-bus publish to all viewers;
  stale-with-error state.
- **P2 — US5 Versioned artifact**: event-sourced DashboardArtifact + versions on the timeline;
  replay of any past version; per-widget provenance.
- **Polish**: the CloudFront-5xx **eval** (SC-009), OpenAPI/contract sync, observability
  (health/metrics/traces on the worker), docs.

## Complexity Tracking

| Violation / Cost | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Running untrusted code **server-side** (a dedicated microVM/Kata-isolated worker) | Chosen execution locus: one audited execution fanned out to all viewers via the realtime bus, centralized provenance/audit, and headless eval (CI). | Browser-side execution (the reference's model) keeps untrusted code off our infra, but duplicates execution per viewer, complicates centralized audit/provenance, and can't be driven headlessly in CI without a separate Node host anyway. Server-side + strong isolation was the explicit decision. |
| A separate `sandbox-worker` service (not a module in core-api) | The worker must be process-isolated from credential-holding/tenant-routing code and scale independently. | Co-locating the isolate in core-api would put untrusted execution in the same process as the credential/tenant boundary — unacceptable for Principle II. |

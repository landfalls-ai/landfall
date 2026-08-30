# Implementation Plan: Real-Account Investigation Fidelity (Canonical Keys + Coralogix Query Example)

**Branch**: `20260830-170527-real-account-canonical-keys` | **Date**: 2026-08-30 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260830-170527-real-account-canonical-keys/spec.md`

## Summary

Two independent, small fixes found live during spec 079/081's real-account verification
(issue #1208): (1) gate the CloudFront-5xx demo scenario's hardcoded canonical resource
keys (`LIVE_RESOURCES` in `live-data.ts`, and the parallel map in
`live-resource-catalog.ts`) so they only resolve for the platform-seeded LocalStack starter
sandbox connection, never a real customer AWS account — plus one system-prompt sentence
telling the diagnosis agent to discover rather than repeat a not-found read; (2) add one
known-good DataPrime example query to the Coralogix `query` capability descriptor so it
renders into the investigation agent's opening prompt, converting real HTTP 400s into data.
The diagnosis agent's own tool-call path (`query_metric`/`discover_log_groups` etc.) is
**already** protected by `guards.mjs`'s scope check (fixed by
`specs/20260822-beacon-core-loop-hardening`, R1) — this plan closes the three remaining
paths that bypass that guard by construction: claim verification, chat-reaction
re-verification, and the dashboard `add_widget` live-data proxy.

## Technical Context

**Language/Version**: TypeScript (NestJS `apps/core-api`, `libs/integrations`,
`libs/dashboard-engine`, `libs/signals`), JavaScript ESM (`libs/diagnosis-agent`'s `.mjs`
system prompt). Unchanged from the modules this feature edits.
**Primary Dependencies**: No new package. Reuses the existing `@landfall/integrations`
`StoredIntegration.nonSecrets` shape (already read by `connection-inference.ts`'s
`nonSecretString(c, 'endpoint')` for an unrelated purpose — same non-secret field, new
reader) and the existing `SignalsService`/`ConfigStore` plumbing already used by `offers()`
in `live-data.ts` and by `tenant-credential-resolver.ts`.
**Storage**: No schema change. Reads the already-persisted, already-non-secret
`endpoint` field of an org's `cloudwatch` integration connection (feature 041's
`integration_configs` table, via the existing `ConfigStore`/ `SignalsService` path) —
empty/absent means real AWS, set means the LocalStack sandbox override
(`libs/integrations/src/aws-adapter.ts:54-56`).
**Testing**: `apps/core-api`'s existing Jest suites for `live-data.spec.ts`,
`verification.service.spec.ts`(if present)/equivalent, `chat-reaction.service` specs,
`dashboards.engine`/`live-resource-catalog` specs, extended with new sandbox-vs-real-account
cases; `libs/signals`'s `coralogix.plugin.spec.ts`-equivalent for the descriptor change;
`libs/diagnosis-agent`'s existing system-prompt / tools tests. The local investigation
harness (feature 119/120) and, where feasible, a real-account smoke check (per the source
issue's own live-verification pattern) are the way SC-001/SC-002/SC-003 get confirmed
end-to-end, matching how this defect was originally found.
**Target Platform**: Unchanged — `core-api` (NestJS service) for the resource-key gating;
`libs/signals`'s Coralogix plugin (loaded by `core-api` and by the local harness) for the
query-example fix; `libs/diagnosis-agent` for the system-prompt sentence.
**Project Type**: Web application (existing NestJS backend monorepo). No frontend change.
**Performance Goals**: The new sandbox-detection check MUST NOT add a new external
network call per resource read — it reads already-cached, already-fetched non-secret
connection config (the same 60-second per-organization cache `offers()`/credential
resolution already use, per `live-data.ts:224-226`'s existing FR-010 note), not a fresh STS
or provider round-trip.
**Constraints**: MUST NOT read or require any secret credential value to make the
sandbox/real-account determination (spec FR-010) — `endpoint` is classified `nonSecrets` in
the config store, never `type: 'secret'` in `aws-adapter.ts`'s `configSchema`. MUST NOT
change `buildLiveDataPorts`'s signature (`live-data.ts:228`) — its own docblock explains why
(duplicated at `verification.service.ts` and `chat-reaction.service.ts`, so a new required
parameter would force edits at both call sites, exactly the "duplication not actually
removed" shape this repo's prior features have deliberately avoided). MUST NOT change
sandbox/demo-scenario (022) behavior (FR-003/FR-009).
**Scale/Scope**: Same single-organization-at-a-time read path this whole lineage operates
on; no multi-tenant or throughput redesign implied.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | Reuses the existing non-secret `endpoint` field and `ConfigStore`/`SignalsService` plumbing already used for an analogous purpose (`connection-inference.ts`). No new mechanism, no new dependency. |
| II. Security & Multi-Tenant Isolation | **PASS** | The fix is a pure narrowing (removes a case where sandbox-shaped defaults could be reached for a real account), never a widening. The detection signal is explicitly non-secret (FR-010) and fails closed per spec's Edge Cases (unknown/unavailable signal → treat as real account, never assume sandbox-safe). No change to authz, tenancy, or credential handling. |
| III. Built for Scale & Statelessness | **PASS** | No new cross-instance state; reads flow through the existing per-organization cache. |
| IV. Event-Sourced Truth & Auditability | **PASS** | No new claim/finding type. Verification/claim reads already produce their existing audit trail via `SignalsService.invoke`'s existing audit entry (`signals.service.ts`); this feature changes what resource key a read targets, not whether it's audited. |
| V. Human-in-the-Loop | **PASS** | Read-only throughout; no new write/execute capability. |
| VI. Monorepo & NestJS Discipline | **PASS** | All backend changes stay inside existing `apps/core-api` modules (`diagnosis`, `vetting`, `dashboards`, `signals`) and existing libraries (`libs/integrations`, `libs/dashboard-engine`, `libs/signals`, `libs/diagnosis-agent`). No new app or library. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | Every FR in spec.md has a corresponding acceptance scenario and success criterion; this plan's Phase 1 tests-first tasks cover each of the three consumer sites plus the Coralogix descriptor and system-prompt change independently. |
| Integration requirements gate (v1.2.0/v1.4.0) | **N/A** | This feature adds no new externally-facing integration and does not materially change an existing one's capability surface — AWS/CloudWatch and Coralogix are both already fully connected, documented, and agent-discoverable (specs 046/079/074-coralogix-source-plugin). It corrects which data an already-exposed capability resolves to (AWS) and improves an already-exposed capability's usability (Coralogix's example), neither of which is a new setup flow, a new trigger path, or a new architecture page's worth of content. The Coralogix docs page's own missing example (`apps/docs/src/pages/integrations/Coralogix.tsx`) is optionally updated alongside the plugin fix as good hygiene (T0xx, non-blocking), not because the gate requires it. |

No Complexity Tracking entries needed — every mechanism is additive to an existing,
already-established pattern (a non-secret connection-config read, a descriptor string edit,
a system-prompt sentence); no new architectural layer is introduced.

**Mandatory senior design review (constitution v1.3.0+)**: PENDING — required before
`/speckit-tasks` proceeds. This plan's most load-bearing claim to verify against live source
is the `ResourceResolver`/`SignalsDataProxy` widening described in Project Structure below
(Story 1c) — the interface change is real (confirmed by direct read of
`libs/dashboard-engine/src/proxy/signals-data-proxy.ts`) but is the single largest-blast-radius
edit in this plan and is exactly the kind of "plan reads consistent but check the actual
call sites" claim the review exists to catch.

## Project Structure

### Documentation (this feature)

```text
specs/20260830-170527-real-account-canonical-keys/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by /speckit-plan)
```

### Source Code (repository root)

```text
apps/core-api/src/
├── diagnosis/
│   ├── live-data.ts               # Story 1a: gate LIVE_RESOURCES lookup on sandbox detection
│   └── live-data.spec.ts          # + new sandbox-vs-real-account test cases
├── vetting/
│   └── verification.service.ts    # unchanged call site — fix lives inside buildLiveDataPorts
├── diagnosis/
│   └── chat-reaction.service.ts   # unchanged call site — same reason
├── dashboards/
│   ├── live-resource-catalog.ts   # Story 1c: buildLiveResourceResolver becomes ctx-aware + async
│   └── dashboards.engine.ts       # Story 1c: pass ctx through to the (now async) resolver
└── signals/
    └── signals.service.ts         # Story 1: new small read-only capability (see research.md R1)

libs/
├── integrations/src/
│   └── connection-inference.ts    # reference pattern only — not edited (already reads endpoint)
├── dashboard-engine/src/proxy/
│   └── signals-data-proxy.ts      # Story 1c: widen ResourceResolver to (ctx, invocation) => ... | Promise<...>
├── signals/src/plugins/coralogix/
│   └── coralogix.plugin.ts        # Story 2: add DataPrime example to the `query` OperationDescriptor
└── diagnosis-agent/src/
    └── system-prompt.mjs          # Story 1d: one sentence — discover after a not-found read

apps/docs/src/pages/integrations/
└── Coralogix.tsx                  # Story 2 (optional, non-blocking): add example to Reference table
```

**Structure Decision**: Existing NestJS monorepo layout, no new app/library/directory. All
five edits land inside modules the feature already owns end-to-end (diagnosis, vetting,
dashboards, signals — `apps/core-api`; the `dashboard-engine` and `signals` libraries;
`diagnosis-agent`'s prompt).

## Complexity Tracking

*(none — see Constitution Check)*

# Implementation Plan: Real-Account Investigation Fidelity (Canonical Keys + Coralogix Query Example)

**Branch**: `20260830-170527-real-account-canonical-keys` | **Date**: 2026-08-30 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260830-170527-real-account-canonical-keys/spec.md`

**Revision (2026-08-30, senior design review)**: the mandatory design review found 7
MUST-FIX errors in the original draft — a wrong integration-id lookup key that would have
disabled the sandbox demo too; a misclassified/fabricated `chat-reaction.service.ts`
consumer (it is actually already guarded); a parameter collision in the proposed
`buildLiveResourceResolver` signature; a proposed capability with no real DI path to its
data; an unfounded "already cached" performance claim; undefined multi-connection
semantics; and two additional real-account-facing consumers
(`live-metrics.service.ts`, `watcher.types.ts`) the original draft missed entirely. All
seven are corrected in this revision — see `research.md`'s own revision history for the
full trace. The scope grew from three consumers to four genuinely-unguarded ones plus a
corrected understanding of which paths were already safe.

## Summary

Two independent, small fixes found live during spec 079/081's real-account verification
(issue #1208): (1) gate the CloudFront-5xx demo scenario's hardcoded canonical resource
keys — `LIVE_RESOURCES` in `live-data.ts`, the parallel map in `live-resource-catalog.ts`,
and the further two copies found during design review in `live-metrics.service.ts` and
`watcher.types.ts` — so they only resolve for the platform-seeded LocalStack starter
sandbox connection, never a real customer AWS account — plus one system-prompt sentence
telling the diagnosis agent to discover rather than repeat a not-found read; (2) add one
known-good DataPrime example query to the Coralogix `query` capability descriptor so it
renders into the investigation agent's opening prompt, converting real HTTP 400s into data.
The diagnosis agent's own tool-call path (`query_metric`/`discover_log_groups` etc.) and
`chat-reaction.service.ts`'s live-data port are **already** protected by `guards.mjs`'s
scope check (fixed by `specs/20260822-beacon-core-loop-hardening`, R1) — confirmed by design
review, corrected from the original draft's mistaken inclusion of `chat-reaction.service.ts`
as unguarded. This plan closes the four consumers that genuinely bypass that guard by
construction: claim verification, the dashboard `add_widget` live-data proxy, the
live-metrics canvas-polling endpoint, and the incident watcher's deploy-change correlation.

## Technical Context

**Language/Version**: TypeScript (NestJS `apps/core-api`, `libs/integrations`,
`libs/dashboard-engine`, `libs/signals`), JavaScript ESM (`libs/diagnosis-agent`'s `.mjs`
system prompt). Unchanged from the modules this feature edits.
**Primary Dependencies**: No new package. Reuses the existing `@landfall/integrations`
`StoredIntegration.nonSecrets` shape (already read by `connection-inference.ts`'s
`nonSecretString(c, 'endpoint')` for an unrelated purpose — same non-secret field, new
reader) and `TenantCredentialResolver`'s existing `connectionsFor`/cache pattern
(`apps/core-api/src/signals/tenant-credential-resolver.ts`), which the new
`isSandboxConnection` method is added to directly — the single place `ConfigStore` access
and the existing 60s-TTL cache convention already live (research.md R1).
**Storage**: No schema change. Reads the already-persisted, already-non-secret
`endpoint` field of an org's `aws` integration connection — NOT `'cloudwatch'`, which is
the signals-layer SOURCE name; `SOURCE_TO_INTEGRATION` maps `cloudwatch → aws`
(`tenant-credential-resolver.ts:47-50`) — via `TenantCredentialResolver` (feature 041's
`integration_configs` table underneath it). Empty/absent means real AWS, set means the
LocalStack sandbox override (`libs/integrations/src/aws-adapter.ts:54-56`).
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
network call per resource read (no STS or provider round-trip — it only ever reads
already-persisted non-secret config). **Correction (senior review MUST-FIX 6)**: the
original draft claimed this reuses an "already-cached" lookup; verified against live source,
`TenantCredentialResolver.connectionsFor` (`:250-254`, the method `isSandboxConnection`
was originally going to call directly) is in fact UNCACHED today — only
`configuredSources`/`configuredConnections` use the existing `sourceCache`/
`connectionsCache` (`CREDENTIAL_CACHE_TTL_MS = 60_000`). `isSandboxConnection` MUST add its
own cache entry following that exact same pattern (same TTL, same per-tenant-per-source key
shape) rather than calling the uncached `connectionsFor` on every resource read — this is a
required part of the implementation, not an incidental reuse.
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

**Mandatory senior design review (constitution v1.3.0+)**: COMPLETE (2026-08-30, run on a
more capable model than this plan's author, against live source). Found 7 MUST-FIX items:
(1) R1's integration-id lookup key was wrong (`'cloudwatch'` instead of `'aws'`) and would
have disabled the sandbox demo too — corrected; (2) `chat-reaction.service.ts` was
misclassified as unguarded (it is already guarded by `guards.mjs`; a fabricated second
`buildLiveDataPorts` construction at a nonexistent line was also removed) — corrected;
(3)/(4) two additional real-account-facing consumers found
(`live-metrics.service.ts`, `watcher.types.ts`) — brought into scope (research.md R7/R8);
(5) `buildLiveResourceResolver`'s proposed new parameter collided with its existing `now`
parameter — corrected to a distinct parameter; (6) the proposed capability's home
(`SignalsService`/`DashboardsEngine`) had no real DI path to `ConfigStore` — corrected to
live on `TenantCredentialResolver`, which both already have zero-new-import access to via
`TenantSignalsModule`; (7) the "already cached" performance claim was false (the underlying
lookup is uncached) and multi-connection semantics were undefined — both corrected. All
seven fixed in this revision (research.md's own revision history has the full trace);
none deferred.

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
├── signals/
│   ├── tenant-credential-resolver.ts  # Story 1a: new isSandboxConnection(tenantId, source, connectionId?)
│   │                                  #   method — the ONE place the sandbox-detection logic lives;
│   │                                  #   own cache entry mirroring sourceCache/connectionsCache
│   ├── tenant-credential-resolver.spec.ts  # + new cases
│   └── signals.service.ts             # Story 1a: thin pass-through isSandboxConnection(), backed by
│                                       #   a newly-injected TenantCredentialResolver (no new module
│                                       #   import — SignalsModule already imports TenantSignalsModule)
├── diagnosis/
│   ├── live-data.ts               # Story 1b: gate LIVE_RESOURCES lookup on sandbox detection
│   └── live-data.spec.ts          # + new sandbox-vs-real-account test cases (incl. regression
│                                   #   cases for diagnosis.service.ts:406 / chat-reaction.service.ts:324,
│                                   #   both already-guarded callers of the same `query` port)
├── vetting/
│   └── verification.service.ts    # unchanged call site — fix lives inside buildLiveDataPorts
├── dashboards/
│   ├── live-resource-catalog.ts   # Story 1c: buildLiveResourceResolver gains a sandboxCheck
│   │                               #   parameter (distinct from the existing `now` parameter —
│   │                               #   NOT positionally reusing it) and becomes async
│   └── dashboards.engine.ts       # Story 1c: inject TenantCredentialResolver (no new module
│                                   #   import — DashboardsModule already imports TenantSignalsModule),
│                                   #   pass ctx through to the (now async) resolver
├── live-metrics/
│   ├── live-metrics.service.ts    # Story 1d (new, found in design review): gate getWidgets on
│   │                               #   sandbox detection — empty/not-available result on a real account
│   └── live-metrics.service.spec.ts
└── incidents/watcher/
    ├── watcher.service.ts         # Story 1e (new, found in design review): clear changeSources
    │                               #   from monitoredForEntity's result on a real account
    │                               #   (watcher.types.ts itself stays pure — no I/O added there)
    └── watcher.service.spec.ts

libs/
├── integrations/src/
│   └── connection-inference.ts    # reference pattern only — not edited (already reads endpoint)
├── dashboard-engine/src/proxy/
│   └── signals-data-proxy.ts      # Story 1c: widen ResourceResolver to (ctx, invocation) => ... | Promise<...>
├── signals/src/plugins/coralogix/
│   └── coralogix.plugin.ts        # Story 2: add DataPrime example to the `query` OperationDescriptor's
│                                   #   description (not a new `params.example` key — see research.md R6)
└── diagnosis-agent/src/
    └── system-prompt.mjs          # Story 1f: one sentence — discover after a not-found read

apps/docs/src/pages/integrations/
└── Coralogix.tsx                  # Story 2 (optional, non-blocking): add example to Reference table
```

**Structure Decision**: Existing NestJS monorepo layout, no new app/library/directory. All
edits land inside modules the feature already owns end-to-end (signals, diagnosis, vetting,
dashboards, live-metrics, incidents/watcher — `apps/core-api`; the `dashboard-engine` and
`signals` libraries; `diagnosis-agent`'s prompt). The two new consumers found during design
review (`live-metrics.service.ts`, `watcher.service.ts`) reuse the exact same
`isSandboxConnection` capability as Story 1b — no new mechanism, just two more call sites.

## Complexity Tracking

*(none — see Constitution Check)*

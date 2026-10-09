# Implementation Plan: Automatic architecture mapping from connected integrations

**Branch**: `20260825-architecture-auto-mapping` | **Date**: 2026-09-10 | **Spec**:
`specs/20260825-architecture-auto-mapping/spec.md`
**Input**: Feature specification from `specs/20260825-architecture-auto-mapping/spec.md`
(GitHub epic #2028)

**Note**: This plan was authored non-interactively (no human available to answer questions in
real time, per the operator's standing autonomous-pipeline pattern — see CLAUDE.md's Agentic
SDLC section). Every reuse/mechanism claim below was checked against this worktree's live
source (branch `20260825-architecture-auto-mapping`, based on `origin/dev` at `13ea71bf`) via
two research passes recorded in full in `research.md` — not asserted from the spec's own prose.

## Summary

Derive Architecture Map content — services, dependencies, external/managed dependencies — from
an organization's already-connected **AWS** and **GitHub** integrations (Clarifications,
2026-09-10), without requiring any document upload, and keep that content current as the real
infrastructure changes. Mechanism: a `MappingPassSweepJob` (`'sweeps'`-role `ScheduledJob`,
daily default) enumerates mappable tenants via a `SECURITY DEFINER` migration function and runs
one pass per org; an `IntegrationConnectedListener` (`'reactors'`-role, ephemeral event
subscription — never a direct cross-module call) triggers a pass when an AWS/GitHub connection
changes; a new `POST /o/:slug/architecture/mapping-passes` admin endpoint enqueues an on-demand
pass via the existing transactional-outbox + durable-JetStream-consumer mechanism
(`DiagnosisLauncher`'s own pattern) rather than running inline in core-api. Every pass reads AWS
(via three new read-only inventory operations added to the existing `CloudWatchPlugin`, kind
`'changes'` — the closed `SourceKind` vocabulary's existing bucket for infra-state reads) and
GitHub (via existing `searchCode`/`getFileContents`/`listInstallationRepositories` operations, no
changes needed) through the **existing** `SignalsService.invoke()` door, addressing every
connection and AWS member account an org has configured explicitly (never assuming exactly one),
scores each candidate element/relationship with a simple match-quality heuristic (≥0.9 to write,
reusing the one shipped precedent's cutoff value — see Constitution Check for the honest
precision-vs-threshold distinction), and writes accepted candidates through a new
`ArchitectureMapWritePort` interface into the sibling `20260825-architecture-map` feature's
still-unbuilt persistence — a hard, acknowledged dependency this plan defines an interface
against rather than duplicates. This feature owns two new tables of its own (`MappingPass`,
`Observation`, the latter with a 90-day retention sweep), a per-connection request budget built
on the existing `SharedRateWindow` primitive (generalized with an additive parameter, not
duplicated), a per-organization `DistributedLock` sized for a whole pass's duration (distinct
from `ScheduledJobRegistry`'s own shorter job-level lock), and direct `AuditService` calls at
exactly two points per pass (start, finish — the global HTTP audit interceptor does not cover
background jobs, and per-call audit coverage already comes free from `SignalsService.invoke()`).

**Revision 2026-09-10 (post senior design review)**: the paragraph above reflects the corrected
design. The mandatory senior design review (Opus, adversarial) found 6 must-fix and 7 should-fix
issues against the first draft — a `pg_advisory_xact_lock` design that doesn't fit an
externally-called, multi-commit pass; a direct cross-module service call that would create a DI
cycle IntegrationsModule doesn't otherwise need; two of three triggers executing the heavy
provider-scraping work inline in core-api instead of the background-worker process that owns it;
a single-connection assumption that collides two AWS accounts' identically-named services into
one; an invented `SourceKind` value outside its closed vocabulary; and a cross-tenant RLS
enumeration gap in the scheduled sweep. Every must-fix and should-fix is resolved below and in
`research.md` R13–R19, `data-model.md`, and `contracts/*.md` — see each section's "Revision
2026-09-10" note for the specific before/after.

## Technical Context

**Language/Version**: TypeScript, NestJS (monorepo convention; no new language)
**Primary Dependencies**: `@landfall/signals` (`SourcePlugin`/`SignalsService`, existing),
`@aws-sdk/client-ecs` + `@aws-sdk/client-elastic-load-balancing-v2` (new imports in
`cloudwatch.plugin.ts` only — same client-construction pattern already used there for
`CloudWatchClient`/`ECSClient`(already imported)/`ElasticLoadBalancingV2Client`(already
imported) — no new SDK *packages*, both clients are already dependencies of that plugin per
research R1), `@landfall/observability` (`ScheduledJob`, `AuditService`), `@landfall/kv`
(`DISTRIBUTED_LOCK`, reused directly — research R13), `@landfall/events` (`EVENT_BUS`,
`OutboxService`, reused directly — research R16), `apps/core-api/src/diagnosis/
shared-rate-window.ts`'s `SharedRateWindow` (generalized with an additive `windowMs` parameter,
not duplicated — research R15), Prisma (two new models plus one `SECURITY DEFINER` migration
function)
**Storage**: PostgreSQL via Prisma (`MappingPass`, `Observation` — this feature's own tables;
no new database, no new storage technology)
**Testing**: Jest unit tests (match-scoring logic, budget enforcement, per-connection fan-out
isolation, lock/enumeration behavior) + Testcontainers integration tests (RLS enforcement via
the real Postgres role, an in-memory fake `ArchitectureMapWritePort` per
`contracts/architecture-map-write-port.md`) — same tooling as every other backend feature,
`pnpm nx run-many -t test:integration`. AWS reads are tested against a **stubbed SDK client**
(the existing `cloudwatch.conformance.spec.ts` pattern), not a real LocalStack container —
research R19 corrects the original claim that ECS/ELBv2 data operations are LocalStack-seedable;
they are Pro-gated and unemulated on LocalStack Community, exactly like the two existing
operations this feature extends.
**Target Platform**: split by trigger (research R16) — `core-api` hosts only the read-only
`GET`/enqueue-only `POST` surface of the on-demand endpoint (never the heavy pass itself);
`background-worker` (the `'sweeps'`/`'reactors'`-role process,
`BACKGROUND_ROLES=diagnosis,relay,sweeps,reactors`) is the only process that ever executes
`MappingPassService.runOne()` — via the daily `ScheduledJob`, the `connection-changed` reactor
listener, or the on-demand durable consumer. No new deployable app.
**Project Type**: Backend feature inside the existing NestJS monorepo (`apps/core-api`,
`libs/signals`, `libs/persistence`)
**Performance Goals**: A mapping pass for a reference-sized inventory (SC-005) completes within
its 500-calls-per-connection-per-provider budget (Clarifications, 2026-09-10, revised
2026-09-10 to per-connection — research R17); no p95 latency target — this is background work,
never on an investigation's critical path (User Story 3, Acceptance Scenario 4)
**Constraints**: Read-only against every provider (FR-002, SC-007); never blocks an
investigation (User Story 3 AS4); precision ≥90% **target**, validated against a hand-verified
fixture, not asserted from a borrowed threshold value (SC-002, Clarifications 2026-09-10,
revised 2026-09-10 — research R9's correction, S4)
**Scale/Scope**: Per organization **and per connection**, one pass at a time per
`(tenantId, provider, connectionId)` — a dedicated `DistributedLock` sized for a whole pass's
duration, not a Postgres advisory lock (`mapping-pass-lifecycle.md`, research R13); v1 provider
scope is exactly AWS + GitHub (Clarifications, 2026-09-10) — no other provider's plugin is
touched; an org may have multiple AWS connections and AWS member accounts, each addressed and
budgeted independently (research R17)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No infra plumbing is adopted or built. The per-connection request budget (FR-017) generalizes the existing `SharedRateWindow` (Redis-backed sliding-window admission counter, `apps/core-api/src/diagnosis/shared-rate-window.ts`) with one additive `windowMs` parameter, rather than building a second, bespoke counter — research R6/R15 (senior design review S1) name this correction explicitly: a narrow counter was defensible as "not infrastructure," but building one when a fit-for-purpose primitive already exists in the codebase is exactly the avoidable build Principle I gates. The per-organization lock (FR-014/Principle III below) reuses `@landfall/kv`'s `DistributedLock` the same way. |
| II. Security & tenant isolation | PASS | `MappingPass`/`Observation` follow `IntegrationConfig`'s exact tenant-scoping convention (`tenantId @db.Uuid` FK, RLS, `tenantId`-leading indexes — data-model.md §1–2). All reads are read-only (FR-002); credentials are resolved by the existing `TenantCredentialResolver`, never touched by this feature's own code (research R4). The scheduled sweep's cross-tenant enumeration goes through a new `SECURITY DEFINER` migration function (`landfall_list_mappable_tenant_ids`, mirroring `landfall_list_open_incident_tenant_ids`) that exposes only tenant ids, never row data, followed by `withTenant` re-entry per tenant for every actual read/write (research R14, senior design review M3 — the original draft never named a cross-tenant discovery mechanism, which under enforced RLS as `landfall_app` would have silently returned zero rows). `ArchitectureMapWritePort`'s human-correction-wins requirement (FR-011/FR-014) is the mechanism that stops a derived write from silently clobbering a human's authoritative correction — the single failure mode the spec itself calls "the most damaging" (contracts/architecture-map-write-port.md). |
| III. Stateless & N-up safe | PASS | Registered as a `'sweeps'`-role `ScheduledJob` (`ScheduledJobRegistry`'s own `DistributedLock` is a convenience for "one replica runs the sweep tick," not the correctness boundary — research R5's correction: its precedent, `EscalationSweepService`, does not use a Postgres advisory lock and relies on idempotent, at-most-once-effect writes instead). The actual mutual-exclusion boundary is a **dedicated, per-`(tenantId, provider, connectionId)`** `DistributedLock` (`@landfall/kv`, `mapping-pass:<tenantId>`, a 30-minute TTL sized for a whole pass's duration — research R13, senior design review M2/S2, replacing an earlier, wrong `pg_advisory_xact_lock` design that doesn't fit externally-called, multi-commit work). No in-process state survives between calls; all counters live on the `MappingPass` row itself, keyed per connection (research R17). |
| IV. Event-sourced truth & provenance | PASS | Every derived claim carries provenance to the exact provider read that produced it (`Observation`, FR-005) — `MappingPass`/`Observation` rows are themselves append-only per run, never mutated after completion (data-model.md §1–2), with a 90-day retention sweep on `Observation` (research R18, senior design review S6). The mutable "current state" projection (the Architecture Map's own elements/relationships) is owned by the sibling feature, which the auto-mapping spec requires to follow the same log-then-projection precedent as `OrgMemoryEvent`/`OrgMemoryEntry` (research R7) — this plan does not itself introduce a second, competing current-state store. The `connection-changed` trigger is a real domain event on the existing `EventBus`/outbox mechanism (research R16, senior design review M4), not a direct cross-module call — consistent with this principle's event-sourced-by-default posture. |
| V. Suggest only, one approval | PASS | No write of any kind reaches a customer's AWS/GitHub account (FR-002, verified structurally per SC-007 — the new operations added in `aws-inventory-read-operations.md` are exclusively `List*`/`Describe*` read calls). This feature has no remediation surface and does not touch `propose_action` or the comms gate. |
| VI. Monorepo & NestJS | PASS | All new code lands in `apps/core-api` (a new `architecture` module, split into a core-api-safe read/enqueue surface and a background-worker-only executor — research R16) and `libs/signals` (three new operations on an existing plugin file) and `libs/persistence` (schema plus one `SECURITY DEFINER` migration function). No new deployable app, no distribution-exception code, no new `BackgroundRole` value (the on-demand durable consumer reuses the existing `'reactors'` role, research R16). |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/` (5 files). SC-002's ≥90% precision bar is a **target** validated against a hand-verified fixture inventory fed through a stubbed AWS SDK client (research R19, senior design review S7 — ECS/ELBv2 data operations are Pro-gated and unemulated on LocalStack Community, so this is not a literal LocalStack-seeded integration test, contra the original draft) exactly like the local-investigation-harness pattern CLAUDE.md documents for other agentic/inference behavior — a deterministic scenario doubling as an eval, not a one-off manual check, and not asserted true merely because a threshold value was reused (research R9's correction, S4). |

**Integration Definition of Done** — this feature is **not itself a new externally-facing
integration** (AWS and GitHub are already connected, already-documented providers; this feature
only reads more from them and writes somewhere new), mirroring the sibling
`20260825-architecture-map` spec's own reasoning for why it, too, marks this gate mostly N/A.
Filled per-item rather than blanket-skipped, since two new AWS read operations materially widen
what one already-connected integration's plugin can do.

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PLANNED (adapted) | Not a *setup* guide (AWS/GitHub setup is already documented) — the spec's own narrower "Definition of Done additions" instead requires a **transparency** page: what auto-mapping reads, infers, what permissions improve it, how to review/correct. New page `apps/docs/src/pages/architecture/AutoMapping.tsx`, registered in `nav.ts`, mirroring the existing `architecture/OrgMemory.tsx` page's shape (the closest analog: explaining how derived content is produced and surfaced, not a connection wizard). |
| 2. Dynamic agent access via the signal catalog | N/A, with a note | This feature's *output* (the Architecture Map) reaches investigations via the sibling feature's own retrieval integration (research R8), not via `query_signals` — out of this feature's scope per spec.md's "Context and scope boundary." The three new AWS *read* operations this feature adds to `CloudWatchPlugin` (`aws-inventory-read-operations.md`) automatically become agent-discoverable via the existing catalog with zero extra wiring (research R12) — a side effect of extending an already-catalog-registered plugin, not a new discovery mechanism needed. |
| 3. Can open an incident from its own signal | N/A | This feature has no signal of its own to trigger from — it is a derivation pass over already-connected providers' existing read surface, not a new alerting/webhook source. (The sibling `20260825-vendor-status-watch` feature is the one that opens incidents from external signals, per its own spec's scope boundary.) |
| 4. Shared "Integrations Architecture" page updated | N/A | No new integration/provider/connector is added; `apps/docs/src/pages/architecture/Integrations.tsx` describes the connector/plugin/agent-access model, which is unchanged by this feature (only the *operation set* on one already-described plugin grows). |
| 5. Locally runnable with no real credentials | PLANNED (corrected 2026-09-10) | **Revised per research R19 (senior design review S7)**: the four new AWS operations do NOT get real LocalStack ECS/ELB emulation — that's Pro-gated and unavailable on LocalStack Community, a pre-existing limitation of this plugin's whole ECS/ELB surface (the two existing operations this feature extends are already marked "Pro-gated on LocalStack" in their own `description` strings and are, in practice, only ever tested against a fully stubbed SDK client, never a real LocalStack container). This feature's tests use that same stubbed-client conformance pattern (`cloudwatch.conformance.spec.ts`) for the four new operations — item 5's actual requirement ("no real credentials") is still met by a stub, just not via literal cloud emulation. GitHub-side inference needs no new operations (research R2), so it inherits whatever mock/replay path the existing `github` plugin already has. |

**Post-design re-check (after Phase 1)**: updated 2026-09-10 after the senior design review —
Phase 1 artifacts (`data-model.md`, `contracts/`) were revised to fix all 6 must-fix and all 7
should-fix findings (see each artifact's own "Revision 2026-09-10" notes); no Constitution Check
row moved off PASS as a result, but the *evidence* column for II, III, IV, and VII above changed
materially (a wrong lock primitive, a wrong cross-tenant enumeration story, and an unearned
precision-bar justification were each replaced with a corrected mechanism, not merely
re-worded).

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-10 (Opus, adversarial,
verified reuse/mechanism claims against live source per the constitution's own requirement — not
a self-review). Findings: 6 must-fix, 7 should-fix, 4 nits. All 6 must-fix and all 7 should-fix
are resolved in this revision of `plan.md`/`research.md`/`data-model.md`/`contracts/*.md`/
`spec.md`; the review's validated-as-correct findings (R1-R4, R7, R10-R12, the Q1
provider-scope narrowing) are preserved unchanged. The review's own nit-level findings were not
transcribed into this plan's own artifacts verbatim (only the must-fix/should-fix findings were
provided in full to the implementer); none of the corrections above depend on nit-level text, so
none were silently dropped as a matter of substance — see the PR description for the explicit
accounting.

## Project Structure

### Documentation (this feature)

```text
specs/20260825-architecture-auto-mapping/
├── spec.md               # Existing (PR #2014); Clarifications section added 2026-09-10
├── plan.md               # This file
├── research.md           # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   ├── mapping-pass-lifecycle.md
│   ├── architecture-map-write-port.md
│   ├── aws-inventory-read-operations.md
│   ├── github-inference-read-operations.md
│   └── on-demand-rescrape-api.md
└── tasks.md               # Phase 2 output (/speckit-tasks — not yet run)
```

### Source Code (repository root)

```text
apps/core-api/src/architecture/                      # NEW module — this feature's own home
├── architecture.module.ts                            # Imports SignalsModule, EventsModule (EVENT_BUS/OutboxService), KvModule (DISTRIBUTED_LOCK), ObservabilityModule (ScheduledJob/Audit), PersistenceModule. Dual-imported into apps/core-api/src/app.module.ts AND apps/core-api/src/worker/worker-app.module.ts (VoiceModule/OrgMemoryModule's own precedent, verified during /speckit.analyze) — holds everything EXCEPT mapping-pass.consumer.ts
├── mapping-pass-read.service.ts                       # core-api-SAFE: getView()/listRecent() — read-only Prisma via withTenant, no provider calls
├── mapping-pass-trigger.service.ts                    # core-api-SAFE: trigger() — creates the MappingPass row + outbox-enqueues 'architecture.mapping-pass.requested' in one withTenant tx (research R16); never calls runOne()
├── mapping-pass.service.ts                            # BACKGROUND-WORKER-ONLY: MappingPassService.runOne(tenantId, trigger, mappingPassId?) — the actual pass: per-connection DistributedLock (R13), SECURITY DEFINER tenant enumeration for the sweep (R14), SharedRateWindow budget checks (R15), per-connection/account fan-out (R17), markNotObserved prior-subject-set query (R18) — contracts/mapping-pass-lifecycle.md
├── mapping-pass-sweep.job.ts                          # @ScheduledJobProvider(), ownedBy: 'sweeps', cron daily — enumerates tenants, calls runOne() per tenant in-process
├── integration-connected.listener.ts                  # ownedBy 'reactors' gate in onModuleInit, ephemeral bus.subscribe('landfall.events.*.integration.*'), calls runOne() in-process (research R16) — NEW file, replaces the direct-call design M4 rejected
├── mapping-pass.consumer.ts                            # durable bus.subscribeDurable on the 'architecture.mapping-pass.requested' subject, idempotent dequeue → runOne() (research R16, modeled on DiagnosisConsumerService) — NEW file. Registered as a root `provider` of worker-app.module.ts ONLY (never dual-imported, never part of architecture.module.ts) — mirrors DiagnosisConsumerService's own placement exactly (verified during /speckit.analyze)
├── mapping-passes.controller.ts                       # contracts/on-demand-rescrape-api.md — delegates to mapping-pass-read.service.ts / mapping-pass-trigger.service.ts ONLY, never mapping-pass.service.ts directly
├── observation-retention.service.ts                    # @ScheduledJobProvider(), ownedBy: 'sweeps', 90-day retention sweep on Observation (research R18) — NEW file, modeled on VoiceRetentionService
├── aws-inference.service.ts                            # Calls SignalsService.invoke('cloudwatch', 'listEcsClusters'|...) with explicit connectionId/accountId per research R17 — contracts/aws-inventory-read-operations.md
├── github-inference.service.ts                         # Calls SignalsService.invoke('github', 'searchCode'|...) with explicit connectionId — contracts/github-inference-read-operations.md
├── match-scoring.ts                                    # The 0–1 score heuristic (research R3/R9), shared by both inference services
├── subject-key.ts                                      # NEW — deterministic subjectKey computation carrying provider/connectionId/accountId (research R17), shared by both inference services and the write-port calls
├── architecture-map-write.port.ts                      # ArchitectureMapWritePort interface + injection token (contracts/architecture-map-write-port.md) — IMPLEMENTATION provided by the sibling feature
└── *.spec.ts                                            # Unit tests per service, using FakeArchitectureMapWritePort

apps/core-api/src/integrations/integrations.service.ts    # MODIFIED — configureForTenant() publishes an 'integration.connected' domain event via EVENT_BUS after a successful aws/github save (research R16); IntegrationsModule gains NO new dependency on ArchitectureModule

apps/core-api/src/diagnosis/shared-rate-window.ts     # MODIFIED — tryAcquire() gains an additive, defaulted windowMs parameter (research R15); ChatReactionService's existing call site is untouched (default preserves its 60s behavior)

libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts  # MODIFIED — 4 new OperationDescriptor entries (kind: 'changes', research M1/R-events) + dispatch cases (contracts/aws-inventory-read-operations.md); no new file, no new plugin
libs/signals/src/plugins/cloudwatch/cloudwatch.conformance.spec.ts  # MODIFIED — stubbed-client conformance cases for the 4 new operations (research R19)

libs/persistence/prisma/schema.prisma                 # MODIFIED — MappingPass, Observation models (data-model.md; mapSubjectRef nullable, providerBudgets/skipped keyed per-connection)
libs/persistence/prisma/migrations/0058_architecture_mapping_pass/migration.sql  # NEW — MappingPass/Observation tables, RLS policies, landfall_list_mappable_tenant_ids() SECURITY DEFINER function (research R14)

apps/docs/src/pages/architecture/AutoMapping.tsx      # NEW — Integration DoD item 1 (adapted)
apps/docs/src/nav.ts                                  # MODIFIED — registers the new docs page
```

**Structure Decision**: everything lands inside the existing monorepo (Principle VI), in a new,
narrowly-scoped `apps/core-api/src/architecture` module rather than inside
`IntegrationsModule` (research R4 explains why: `GithubRepoMappingService`'s own DI-cycle
workaround was specific to living *inside* `IntegrationsModule`; a sibling module depending on
`SignalsModule` normally does not recreate that cycle) or inside whatever module the sibling
`20260825-architecture-map` feature creates for its own map CRUD surface (this feature only
needs that module's write port, not its internals — data-model.md §3). **Revised 2026-09-10
(senior design review M4/M6, research R16)**: within that one module, files are further split by
*which process is allowed to run them* — a core-api-safe surface (`mapping-pass-read.service.ts`,
`mapping-pass-trigger.service.ts`, the controller) that only ever does Prisma reads/writes and
outbox enqueues, versus a background-worker-only surface (`mapping-pass.service.ts`'s
`runOne()`, the sweep job, the reactor listener, the durable consumer) that is the only code
path making provider calls. This split is what makes M6's fix structural rather than a
convention someone has to remember: nothing in the core-api-safe files imports
`SignalsService`, `SharedRateWindow`, or `DISTRIBUTED_LOCK` at all.

## Corrections to the spec applied by this plan

These are this plan's own findings from grounding every reuse claim against live source
(research.md), not a senior-review outcome (that review has not run yet — see Constitution
Check above). Recorded here per this repo's own established convention (e.g.
`specs/20260905-104436-buzz-acp-integration/plan.md`'s "Corrections to the spec applied by this
plan" section) so a later reader does not have to re-discover them.

- **Spec Assumptions: "This is a mapper over existing read capability, not new provider
  integration work"** — false as written for AWS (research R1). `aws-adapter.ts` has no
  resource-read capability at all (verification/credentials only); the CloudWatch signals
  plugin's existing `describeServices`/`describeTargetHealth` operations need an
  already-known service name/ARN, so neither is a *discovery* operation. This plan adds three
  narrow, read-only, additive `OperationDescriptor`s to the same already-shipped plugin file
  (`aws-inventory-read-operations.md`) rather than treating the spec's assumption as ground
  truth. FR-003's actual requirement — reuse the platform's existing provider read *mechanism*
  (`SourcePlugin`/`TenantPluginRegistry`/`SignalsService.invoke`) — is still fully honored; only
  the *operation set*, not the mechanism, needed to grow. The GitHub half of the same
  assumption is confirmed true (research R2) — no correction needed there.
- **Spec FR-004/Assumptions naming "the existing provider read surface already exposes the
  operations needed to ... enumerate running services, inspect load-balancer target health"**
  — same correction as above, restated at the FR level: those two named capabilities exist only
  as *detail lookups*, not enumeration. Fixed by the same contract.
- **Spec's implicit framing that architecture content already flows to investigations "through
  the same retrieval path institutional memory already uses"** (this framing lives in the
  sibling `20260825-architecture-map` spec, which this feature's spec explicitly inherits by
  reference) — `OrgMemoryReadService.findRelevant` is real and shipped, but research R8
  confirms nothing today passes architecture-shaped content through it; that plumbing is itself
  unbuilt. This plan does not depend on it or attempt to build it — it is entirely the sibling
  feature's responsibility, and this plan's own scope ends at the `ArchitectureMapWritePort`
  boundary (data-model.md §3).
- **Spec Key Entities says this feature "Reuses the Architecture Map feature's entities"** for
  everything except `MappingPass`/`Observation` — technically accurate but only because those
  entities do not exist yet either (research R7). This plan does not treat "reuse" as "these
  tables already exist to join against"; it defines an interface (`ArchitectureMapWritePort`)
  instead of a schema dependency, specifically so this feature's own tasks are not blocked on
  reading a schema that hasn't been designed by the time this plan was written.

## Corrections applied by the mandatory senior design review (2026-09-10)

The review (Opus, adversarial, verified every reuse/mechanism claim against live source per
constitution v1.3.0) found 6 must-fix and 7 should-fix issues in the plan's first draft — a
different, later category of correction than the section above (which records this plan's own
findings against the *spec's* assumptions before that review ran). Each is resolved by a
specific mechanism change, not a prose patch:

| # | Finding | Resolution |
|---|---|---|
| M1 | `SourceKind: 'inventory'` was an invented value outside the closed `metrics\|logs\|changes\|chat` union (`libs/signals/src/model/raw.ts`) | The four new AWS operations use `kind: 'changes'` — the existing bucket CloudTrail's `lookupEvents` already uses for infra-state reads (`contracts/aws-inventory-read-operations.md`) |
| M2 | `pg_advisory_xact_lock` doesn't fit a pass made of many externally-called, separately-committed steps, and its cited precedent (`EscalationSweepService`) doesn't actually use it (research R5's correction) | A dedicated `DistributedLock` (`@landfall/kv`), keyed `mapping-pass:<tenantId>`, TTL sized for a whole pass (30 min) — distinct from `ScheduledJobRegistry`'s own shorter job-level lock (research R13) |
| M3 | No cross-tenant enumeration mechanism was named for the scheduled sweep; under enforced RLS a bare cross-tenant query returns zero rows, not all rows | A new `SECURITY DEFINER` migration function (`landfall_list_mappable_tenant_ids`), mirroring `landfall_list_open_incident_tenant_ids`, followed by `withTenant` re-entry per tenant (research R14) |
| M4 | A direct `IntegrationsService` → `MappingPassService` call would force a DI dependency `IntegrationsModule` doesn't otherwise need, and had no AWS equivalent to model itself on | `IntegrationsService.configureForTenant` publishes a real `integration.connected` domain event on the existing `EventBus`; `ArchitectureModule` owns its own `'reactors'`-gated listener (research R16) |
| M5 | Silently assumed one connection per provider; `IntegrationConfig` explicitly supports several (e.g. two AWS accounts), and `subjectKey` collision was unaddressed | Every connection/AWS-member-account is enumerated via `TenantPluginRegistry.listFor()` and addressed explicitly on `TenantContext`; `subjectKey` carries `connectionId`/`accountId`; budgets are per-connection (research R17, spec FR-017 revised) |
| M6 | `connection-changed` and `on-demand` were designed to run the heavy pass inline, with no guarantee of executing in the `'sweeps'`/`'reactors'`-role process | `connection-changed` is a `'reactors'`-gated ephemeral event subscriber (runs only in background-worker by construction); `on-demand` uses the transactional-outbox + durable-JetStream-consumer pattern already shipped for `DiagnosisLauncher`/`DiagnosisConsumerService` (research R16) |
| S1 | A new in-process budget counter was proposed when `SharedRateWindow` already exists and does the same job, cross-replica | `SharedRateWindow.tryAcquire` gains an additive `windowMs` parameter; this feature is a new caller, not a new primitive (research R6/R15) |
| S2 | The lock TTL question (how long is "a whole pass") was left unanswered | Resolved together with M2 — 30 minutes, sized against the 1,000-call worst case (research R13) |
| S3 | Audit design assumed `outcome`/`actorType` values that don't exist in the real `AuditOutcome`/`ActorType` enums, and risked one audit entry per provider call | `outcome` is always `'allowed'` (status goes in `metadata`); exactly 2 audit entries per pass (start, finish) — per-call coverage already comes free from `SignalsService.invoke()`'s own audit hook (research R10's correction) |
| S4 | SC-002's ≥90% precision bar was justified by citing a decision threshold as if it were a measured precision rate | ≥90% kept as a **target**, validated only against the hand-verified reference-environment test; the threshold-vs-precision conflation is called out explicitly in `spec.md`'s Clarifications (research R9's correction) |
| S5 | `markNotObserved`'s "prior subject set" was never defined | Computed from this feature's own `Observation` history (the prior completed/partial pass's distinct `mapSubjectRef`s), keeping `ArchitectureMapWritePort` write-only (research R18) |
| S6 | No retention policy for `Observation`; `mapSubjectRef` was non-nullable despite low-confidence skips having no subject to reference | A 90-day retention sweep (`ObservationRetentionService`, modeled on `VoiceRetentionService`); `mapSubjectRef` is now `String?` (research R18, data-model.md §2) |
| S7 | Claimed AWS local-runnability via LocalStack ECS/ELB emulation that doesn't exist on LocalStack Community | Corrected to the stubbed-SDK-client conformance pattern already used for this plugin's two existing Pro-gated operations (research R19) |

**Nits**: the review's nit-level findings were not included in the text handed to this
revision (only the must-fix and should-fix substance was); none of the corrections above turned
out to depend on nit-level detail, so nothing was silently skipped as a matter of design
substance — see the implementing PR's description for how this is reported to the reviewer.

## Additional findings from this implementer's own `/speckit.analyze` pass (2026-09-10)

Running `/speckit.analyze` against the revised `spec.md`/`plan.md`/`tasks.md` surfaced three more
real gaps, none from the original review but caught the same way (checking a mechanism claim
against live source rather than trusting the prose):

1. **FR-006/Edge Case cross-provider attestation merging was structurally impossible** under the
   M5-corrected, provider-namespaced `subjectKey` scheme — two calls for the same real service
   (one AWS-derived, one GitHub-derived) would never produce equal keys, silently defeating "one
   element, two attestations." Fixed with an in-pass, in-memory correlation index
   (`data-model.md` §2a): AWS inference runs first and hands GitHub inference a bare-name→
   subjectKey map to consult for its own name-correlation step.
2. **SC-003's "without contacting Landfall"** had no way for a human (or the sibling's future
   viewer) to actually resolve an `attestations[].observationId` back to that observation's
   content — `Observation` is this feature's own table, and nothing exposed it. Fixed with a new
   `GET /o/:slug/architecture/mapping-passes/observations/:id` endpoint
   (`contracts/on-demand-rescrape-api.md`).
3. **The "process boundary" claim ("nothing in core-api's module graph imports it") was
   overstated** when checked against `apps/core-api/src/app.module.ts`/`worker/
   worker-app.module.ts`: most background services in this codebase (including the closest
   precedents, `VoiceRetentionService`/`OrgMemoryExtractionService`) are dual-imported into both
   root modules and rely on the runtime `runsBackgroundRole()` gate — an established, adequate
   pattern, not a weaker one. Only a genuine durable-queue consumer
   (`DiagnosisConsumerService`, this feature's `MappingPassConsumerService`) gets the stronger
   module-exclusion treatment. `mapping-pass-lifecycle.md`'s "Process boundary" section and this
   plan's Project Structure are corrected to state this precisely.

## Complexity Tracking

No Constitution Check row above is below PASS, and no principle-violating complexity is
introduced. Nothing to record.

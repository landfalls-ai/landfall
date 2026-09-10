# Implementation Plan: Vendor Status Watch

**Branch**: `20260825-vendor-status-watch` | **Date**: 2026-09-10 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/20260825-vendor-status-watch/spec.md` (epic #2029)

## Summary

Watch a small, fixed set of third-party status pages (v1: Cloudflare, Datadog, GitHub, Stripe —
all hosted on the Atlassian Statuspage.io common schema), deterministically match each published
disruption against an organization's own Architecture Map `external_dependency` elements, and turn
a genuine match into either an in-app "declare incident" prompt or an automatically opened
incident — reusing the existing trigger open/attach/recover core as a new internal trigger source
rather than a bespoke path, gating the whole capability behind a new `FlagsService` flag, and
exposing current vendor status to any investigating agent through the existing signal-catalog
mechanism with zero agent-side special-casing. Both hard-dependency sibling epics (#2027 map,
#2028 auto-mapping) are confirmed shipped and merged on `origin/dev` (research.md R1) — this
feature is a pure consumer, adding no write path to the map.

## Technical Context

**Language/Version**: TypeScript 5 / Node 22 (monorepo), NestJS (core-api), React 18 (web, docs).
**Primary Dependencies**: `@landfall/signals` (new plugin + factory), `@landfall/contracts`
(widened trigger vocabulary + one new timeline event type), `@landfall/architecture-map` (read
only, new filtered query method), `@landfall/observability` (`ScheduledJob`), existing
`apps/core-api/src/triggers` (`TriggersService`, `resolve.ts`), existing
`apps/core-api/src/flags` (`FlagsService`); no new npm dependency — `fetch()` for the outbound
Statuspage.io reads, matching the codebase's existing convention (research.md R6).
**Storage**: PostgreSQL via Prisma; two new global (non-tenant, no RLS) tables
(`vendor_advisories`, `vendor_provider_health`) and two new tenant-scoped (RLS) tables
(`vendor_watch_subscriptions`, `vendor_status_matches`); migration `0061_vendor_status_watch`.
**Testing**: Jest unit specs per lib/service; a Testcontainers integration suite in core-api for
the watch-subscription API, the poll-to-match-to-trigger pipeline, and RLS on the two tenant
tables; a conformance spec for `VendorStatusSourcePlugin` (mirrors the SDK's existing per-plugin
conformance suite); fixture-driven replay tests satisfying SC-001/SC-002 against a curated,
versioned set of real historical Statuspage.io advisories (assembled before implementation, per
SC-001's own requirement) run against a fixed reference Architecture Map fixture.
**Target Platform**: the existing core-api image, four processes (`BACKGROUND_ROLES=sweeps` role
runs `VendorStatusPollJob`; no new container).
**Project Type**: monorepo libs + NestJS app + one web panel (the in-app "notified matches" list)
+ docs pages.
**Performance Goals**: poll cycle (4 providers, one `fetch()` each) completes well within the
5-minute cadence; per-tenant matching is a bounded scan (typically single-digit
`external_dependency` elements per org) triggered only when a provider's advisory set actually
changed (`provider_updated_at` diff, data-model.md §1) — no per-tenant work on an unchanged poll.
**Constraints**: SC-005 (~10 min worst-case alert latency), SC-007 (~15 min dead-watch detection),
FR-021 (one provider's failure isolated from the others — each provider's `fetch()` wrapped in its
own try/catch inside the job's loop), deterministic/explainable matching only (no LLM/embedding
inference in v1, research.md R8).
**Scale/Scope**: 4 providers, ~6 new DB tables/columns worth of schema, 1 new signal plugin, 1 new
internal trigger source, 1 new scheduled job, 4 new HTTP routes, 1 docs page, 1 architecture-page
update.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new infrastructure component proposed. Statuspage.io's public JSON API needs no client library beyond `fetch()`, already the codebase's own convention for external reads with no existing wrapper (research.md R6, confirmed no generic HTTP client exists to adopt instead of writing). A status-aggregator feed was evaluated and rejected for v1 (S7, research.md R10) — 4 vendors on one shared schema means direct polling, not an aggregator subscription, is the actual buy-vs-build answer here. The only "build" here is Landfall's own differentiated matching logic against its own Architecture Map — squarely inside Principle I's "core-only" carve-out, not infra plumbing. |
| II. Security & tenant isolation | PASS | New tenant tables (`vendor_watch_subscriptions`, `vendor_status_matches`) get the identical `tenant_isolation` RLS policy copied verbatim from `0056_buzz_integration`/`0057_source_installs` (data-model.md §3/§4). The two GLOBAL tables (`vendor_advisories`, `vendor_provider_health`) carry no tenant column and no tenant data at all — every field is the vendor's own public advisory content, identical for every reader, so RLS is N/A by construction rather than omitted by oversight (data-model.md §1, explicitly justified). All new HTTP routes sit behind `SessionAuthGuard`+`PoliciesGuard` with `RequirePermission` (contracts/http-api.md), the same chain the Architecture Map controller uses. No credential of any kind is stored for this feature (public status feeds) — nothing new for the secret store. |
| III. Stateless & N-up safe | PASS | `VendorStatusPollJob` is a `ScheduledJob` (`ownedBy: 'sweeps'`), discovered by the existing `ScheduledJobRegistry` and wrapped in the existing `DistributedLock` (research.md R6) — no in-process state, any `background-worker` replica may run a cycle. All durable state (advisory cache, health, subscriptions, matches) lives in Postgres. |
| IV. Event-sourced truth & provenance | PASS | The only incident-timeline writes v1 makes are the existing `incident.triggered`/`trigger.repeated`/`trigger.recovered` events, reused verbatim via `TriggersService.ingestVendorStatus` → `ingestIdentityBearing` (research.md R2, M2 fix) — no new event type ships with v1 (the `vendor_status.enriched` FR-008 heuristic is deferred to v2, S4). `vendor_advisories` and `vendor_status_matches` are rebuildable caches/decision logs (re-derivable by re-polling and re-matching), never the incident's own source of truth once opened. Every match carries `match_reasoning` (FR-009) — an explicit provenance string, not an opaque score. |
| V. Suggest only, one approval | PASS | No new approve/execute surface. An `auto-incident` subscription is a standing instruction the org itself configured in advance (the same shape every other trigger source's "open automatically" already is — not a new kind of unattended write); a `notify`-level match requires an explicit human click (`POST .../matches/:id/declare`, contracts/http-api.md) before anything opens, mirroring the suggest-then-human-applies shape Principle V already establishes for remediations. No outbound message is sent by this feature at all — the "notification" is an in-app list item, not a new comms channel, so the comms gate is untouched (research.md R7). |
| VI. Monorepo & NestJS | PASS | All new code in `libs/signals`, `libs/contracts`, `apps/core-api/src/{vendor-status,triggers,flags}`, `apps/web`, `apps/docs`. No new service, no distribution-exception claim. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/` (this feature); `data-model.md` fully specified; SC-001/SC-002's replay-evaluation set is an explicit deliverable (assembled before implementation, tracked as its own task); conformance suite for the new plugin mirrors the SDK's existing per-plugin pattern. |

**Integration Definition of Done** — this feature adds a new externally-facing integration
(vendor status feeds) and a new trigger source, so all five apply:

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PLANNED | `apps/docs/src/pages/integrations/VendorStatusWatch.tsx`, route + `nav.ts` entry + `DocsIndex` card, screenshots of the watch-configuration flow (`PUT .../providers/:provider` form) captured in the deployed walkthrough. |
| 2. Dynamic agent access via the signal catalog | PLANNED | `VendorStatusSourceFactory` registered in `defaultSourceFactories()`; zero changes to `get_signal_catalog`/`query_signals`/`libs/mcp-gateway` needed (contracts/signals-and-triggers.md) — the definition of "no agent-side special casing." |
| 3. Can open an incident from its own signal | PLANNED | `TriggersService.ingestVendorStatus`, `INTERNAL_TRIGGER_SOURCES` widened, own "Triggering Integrations" docs subsection explicitly noting this is poller-originated rather than webhook-originated (contracts/http-api.md's "Not exposed over HTTP" section) — a first for this docs area, called out rather than silently deviating. |
| 4. Shared "Integrations Architecture" page updated | PLANNED | `apps/docs/src/pages/architecture/Integrations.tsx` gains the vendor-status source and its internal-trigger shape; not forked into a parallel page. |
| 5. Locally runnable with no real credentials | PLANNED | `VENDOR_STATUS_FIXTURE_MODE=1` + committed fixture JSON captured from real, unauthenticated Statuspage.io `summary.json`/`incidents.json` reads (quickstart.md §1) — the easiest case this Definition-of-Done item has, since the real provider API needs no credential either. |

**Post-design re-check (after Phase 1)**: unchanged — no new violation surfaced by data-model.md
or the contracts; the two global, RLS-less tables were the one design point that needed an
explicit justification rather than a silent PASS, and that justification is recorded above and in
data-model.md §1.

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-10 (Opus, adversarial). Found
4 must-fix (2 feature-blocking), 7 should-fix, 5 nits — see the resolutions section below. All
fixed before `/speckit.tasks` proceeded, per the workflow.

## Design review resolutions (2026-09-10)

**M1 (RLS blocks tenant enumeration for the poller)**: `VendorStatusPollJob` runs as
`background-worker` (`landfall_app`, RLS enforced, no `app.tenant_id` set) and needs to enumerate
every tenant with an enabled `vendor_watch_subscriptions` row before it can `withTenant`-scan each
one. Fixed the same way `ArchitectureIngestRecoverySweep` does (direct sibling precedent,
`architecture-ingest-recovery-sweep.ts:44-48`): migration `0060` adds a narrow SECURITY DEFINER
function, `landfall_list_vendor_status_watch_tenant_ids()`, `GRANT EXECUTE` to `landfall_app`,
returning only distinct `tenant_id`s with an enabled subscription — never row data. The job calls
it via `$queryRaw`, then re-enters RLS via `withTenant` per tenant for the real read/match/ingest
work. Mirrors that sweep's own tolerance for the function being absent under `prisma db push`
(integration tests): a raw-query failure is caught and logged at debug, the cycle no-ops rather than
throwing (data-model.md §1a).

**M2 (poller must route through the real dedup/recovery core)**: the plan's original
`ingestVendorStatus` called the wrong internal method — `ingest()` unconditionally opens, and
`decideForExternalRef`'s open/attach/repeat/recovery decision lives only inside the private
`ingestIdentityBearing`. Fixed: `ingestVendorStatus(normalized, org)` is a one-line wrapper —
`return this.ingestIdentityBearing(normalized, org, 'internal')` — the SAME method every
identity-bearing source (`ingestAutomated`, `ingestBuzz`, `ingestGrafana`) already funnels through,
so a still-open advisory's re-poll attaches/replays instead of reopening, and a `resolved` status
update (`normalized.kind = 'recovery'`) appends `trigger.recovered` via the existing path — no new
decision logic written, none needed. `ExternalTriggerRef`/`deliveryId` fixed accordingly (M3).
`ingestIdentityBearing` is a private method of `TriggersService`; `ingestVendorStatus` is a new
method on the SAME class, so no visibility change is needed — TypeScript privacy is class-scoped.
Regression coverage: `apps/core-api/src/triggers/triggers.service.vendor-status.spec.ts` (mirrors
`triggers.service.dedup.spec.ts`'s decision-stubbed pattern) plus an integration-level
poll-to-match-to-trigger test.

**M3 (`ExternalTriggerRef.deliveryId` was omitted; schema requires it)**: `deliveryId =
'<provider>:<providerAdvisoryId>:<providerUpdatedAtIso>'`, `deliveryIdSource: 'provider'` — an
unchanged re-poll (same `provider_updated_at`) now hashes to the same delivery id, so
`decideForExternalRef`'s replay check is a true no-op on an unchanged advisory, and a genuine vendor
update (new `provider_updated_at`) is a new delivery id, correctly recorded as a repeat/recovery
rather than silently swallowed.

**M4 (closed-vocabulary widening was incomplete + the credential-path semantics were undecided)**:
`IngestPath` (`triggers.service.ts`) and `IncidentTriggeredPayloadSchema.ingest`
(`trigger-events.ts`) both gain **`'internal'`**, not `'vendor-status'` — decided in favor of the
reusable name because `ingest` documents *which credential path* admitted the trigger, and a
background poller inside Landfall has no credential path at all (unlike `manual`/`edge-investigation`,
which borrow `'session'` because a human's own session admitted them). `'internal'` is available to
any future poller-originated internal source without inventing a new member each time; `source`
itself (already `'vendor-status'` via `INTERNAL_TRIGGER_SOURCES`) still names WHERE the trigger came
from — the two fields answer different questions and should not collapse into one. Both closed-vocab
registry tests widen accordingly.

**S1 (no `FactoryDeps.vendorStatusStore` port exists)**: added a narrow read port,
`VendorStatusStorePort` (`libs/signals/src/plugins/vendor-status/store-port.ts` —
`listWatchedProviders(tenantId)`, `listOpenAdvisories(tenantId, provider?)`), as a new optional
`FactoryDeps.vendorStatusStore` field (`libs/signals/src/plugins/factory.ts`). This is the first
`SourcePlugin` reading Postgres directly rather than a vendor API — the port stays lib-side (no
Prisma import), and core-api's `VendorStatusReadStoreService` (`apps/core-api/src/vendor-status/`,
depends only on `PrismaService`/`withTenant`, no dependency on `TriggersModule` — avoids a module
cycle with the full `VendorStatusModule`) implements it and is wired into
`TenantCredentialResolver.deps()` alongside `aws`/`githubAppAuth`/`relayUrl`. Both
`libs/signals/src/plugins/factory.ts` and `apps/core-api/src/signals/` (tenant-credential-resolver +
tenant-signals.module) are now explicit in the Source Code tree below.

**S2 (marketplace `IntegrationAdapter` was unaddressed)**: added
`VendorStatusIntegrationAdapter` (`apps/core-api/src/integrations/vendor-status-adapter.ts`,
capability `'telemetry'`, empty `configSchema` — no field is ever entered, `docsPath:
'integrations/vendor-status'`, `verify()` returns `{ok:true, status:'connected'}` unconditionally
since there is no credential to check), registered in `IntegrationsService`'s registry — without it
`SourceInstallService`'s `assertSource('vendor-status')` 404s and the source never appears in the
marketplace catalog. data-model.md §3 now states explicitly that the first-subscription side effect
provisions the `integration_configs` row with `configured: true`.

**S3 (entitlement gate belongs at `resolve()`, not `listFor`/`buildFrom`)**: the flag check moved
to `TenantCredentialResolver.resolve()`, checked immediately before the credential build — the same
position the existing `not-installed` check already occupies — so an agent naming `vendor-status`
directly is refused the same way an uninstalled source is, not just omitted from `listFor`'s
catalog enumeration. **Implemented generically, never as a `source === 'vendor-status'` branch**:
this codebase enforces, with a real test (`source-factories.spec.ts`'s "the resolver names no
source" check), that `TenantCredentialResolver` stays a pure registry lookup with zero per-source
special-casing — a first pass at this fix violated that invariant and the test caught it
immediately. The actual fix adds an optional `SourcePluginFactory.entitlementFlag` field;
`resolve()` reads `factory.entitlementFlag` generically (via
`VendorStatusEntitlementService.isEntitled(tenantId, flagKey)`, generalized to take the flag key
rather than hardcoding this feature's own), and `VendorStatusSourceFactory` is simply the first
factory to declare one — a future flag-gated source needs only the same field, never a new branch
here. `buildFrom` still cannot gate (no tenant id in its signature) and does not try to.

**S4 (FR-008 enrichment heuristic under-specified)**: deferred to v2 per the review's own suggested
resolution — v1 always opens/attaches by `externalRef` only (R2's mechanism), never attempts
cross-entity enrichment. `spec.md`'s FR-008 and the `vendor_status.enriched` event/contract are
marked `(v2, deferred)`; the conservative "two incidents over one wrongly-merged incident" default
SC-002 already prefers is exactly what NOT building this yields for v1.

**S5 (blind-watch state hidden from the customer-facing response)**: `GET
.../vendor-status/providers` now includes `health: {lastSuccessAt, blindSince,
consecutiveFailures}` per provider (contracts/http-api.md updated), sourced from
`vendor_provider_health` — visible, not hidden; the internal self-mon alerting path is unchanged and
additional.

**S6 (FK delete-rule mismatch; missing status filter)**: `vendor_watch_subscriptions.tenant_id`,
`vendor_status_matches.tenant_id` and `vendor_status_matches.architecture_element_id` all use `ON
DELETE CASCADE`, matching `0059_architecture_map`'s own convention for exactly these two
relations (an org or architecture element deleting must not be blocked by this feature's tables).
`vendor_status_matches.advisory_id → vendor_advisories` stays `ON DELETE RESTRICT` (a global,
never-tenant-deleted table with no cascade convention to match). The matcher now explicitly filters
`architecture_elements.status = 'active'` (data-model.md §0/§6, research.md R8) — a soft-deleted
element is never matched.

**S7 (buy-vs-build not evaluated for feed acquisition)**: research.md gains R10, evaluating a
status-aggregator feed (StatusGator/Statuspage's own cross-vendor API) against direct per-vendor
polling; direct build stays the v1 call for 4 vendors sharing one schema, with the reasoning
recorded so the deferred AWS decision inherits it.

**Nits**: N1 fixed (severity resolution reads `NormalizedTrigger.severityHints.priority`, never a
nonexistent `.payload.impact`); N2 fixed (data-model.md now says `confidence` throughout, matching
the real column); N3 fixed (research.md R5 states the poller fetches/caches each tenant's `plan`
once per cycle via the same org lookup the tenant loop already does, not per-check); N4 fixed
(dropped the "organizations table's own root status" analogy; the real justification — no tenant
column, genuinely public data — stands alone); N5 fixed (research.md R6 states the per-provider
`fetch()` timeout, 20s, well under the 5-minute cadence).

## Project Structure

### Documentation (this feature)

```text
specs/20260825-vendor-status-watch/
├── spec.md              # existing, updated with Clarifications (this session)
├── plan.md              # this file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/
│   ├── http-api.md
│   └── signals-and-triggers.md
└── tasks.md              # /speckit-tasks output (not yet created)
```

### Source Code (repository root)

```text
libs/contracts/src/
├── trigger-sources.ts               # INTERNAL_TRIGGER_SOURCES +'vendor-status'
├── trigger-events.ts                # + VENDOR_STATUS_ENRICHED event type
├── vendor-status-providers.ts       # NEW — closed VENDOR_STATUS_PROVIDERS registry (data-model.md §0)
└── test/trigger-events.spec.ts      # widened closed-vocabulary assertion

libs/signals/src/
├── plugins/vendor-status/
│   ├── vendor-status.plugin.ts      # NEW — SourcePlugin, kind: 'changes', 3 operations
│   ├── factory.ts                   # NEW — VendorStatusSourceFactory, no credential
│   ├── store-port.ts                # NEW — VendorStatusStorePort (S1), lib-side, no Prisma import
│   ├── fixtures/                    # NEW — captured real Statuspage.io payloads (DoD item 5)
│   └── vendor-status.conformance.spec.ts
├── plugins/factory.ts               # + FactoryDeps.vendorStatusStore?: VendorStatusStorePort (S1)
├── registry/default-factories.ts    # + VendorStatusSourceFactory in the list

libs/architecture-map/src/
└── ports.ts                         # unchanged (read stays in the consuming service layer, R1)

apps/core-api/src/architecture-map/
└── architecture-map.service.ts      # + listExternalDependencies(tenantId): elementType='external_dependency' AND status='active' (S6)

libs/persistence/prisma/
├── schema.prisma                    # + VendorAdvisory, VendorProviderHealth, VendorWatchSubscription, VendorStatusMatch
└── migrations/0061_vendor_status_watch/migration.sql   # + landfall_list_vendor_status_watch_tenant_ids() SECURITY DEFINER fn (M1)

apps/core-api/src/
├── vendor-status/                   # NEW module
│   ├── vendor-status.module.ts
│   ├── vendor-status.controller.ts  # contracts/http-api.md
│   ├── vendor-status.service.ts     # subscription CRUD, match list/declare
│   ├── vendor-status-read-store.service.ts  # NEW (S1) — implements VendorStatusStorePort, Prisma-only deps
│   ├── vendor-status-poll.job.ts    # ScheduledJob, ownedBy: 'sweeps'
│   ├── vendor-status-matcher.ts     # deterministic alias/keyword matching (research.md R8)
│   └── *.spec.ts
├── triggers/
│   ├── triggers.service.ts          # + ingestVendorStatus (M2: one-line wrapper over ingestIdentityBearing) + IngestPath 'internal' (M4)
│   ├── resolve.ts                   # + vendor-status severity/entity branch (reads severityHints, not payload — N1)
│   └── triggers.types.ts            # NormalizedTrigger construction for this source
├── integrations/
│   └── vendor-status-adapter.ts     # NEW (S2) — VendorStatusIntegrationAdapter, registered in IntegrationsService
├── signals/
│   ├── tenant-credential-resolver.ts  # + vendorStatusStore in deps() (S1); entitlement check in resolve() (S3)
│   └── tenant-signals.module.ts       # + VendorStatusSourceFactory registration + VendorStatusReadStoreService wiring
├── flags/                           # unchanged — new key 'vendor-status-watch' used, no code change to FlagsService itself
└── mcp-gateway/                     # unchanged — catalog picks the new plugin up automatically

apps/web/src/features/vendor-status/  # NEW — provider list/config panel, "notified matches" inbox
apps/docs/src/pages/
├── integrations/VendorStatusWatch.tsx   # NEW
├── triggering/VendorStatusWatch.tsx     # NEW
└── architecture/Integrations.tsx        # updated, not forked
```

**Structure Decision**: follows the SDK's own structure decision
(`specs/20260906-204144-data-source-sdk/plan.md`) — this feature is a new plugin *inside*
`libs/signals` (not a new package), a new NestJS feature module under `apps/core-api/src/`
alongside `triggers`/`architecture-map`/`marketplace`, and the usual `apps/web`/`apps/docs`
additions. No new deployable service; no new container role beyond using the existing `sweeps`
role already run by `background-worker`.

## Complexity Tracking

No constitution violations requiring justification beyond the one already justified inline above
(the two global, non-RLS tables — a deliberate design choice for genuinely non-tenant public data,
not a violation of Principle II, which governs tenant data isolation and has nothing to isolate
here).

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|---------------------------------------|
| None | — | — |

## Open items carried from Clarifications (not blocking, tracked on issue #2029)

- Final v1 vendor list and any AWS fast-follow adapter — needs-human (product).
- Which commercial plan tier(s) carry the `vendor-status-watch` flag — needs-human (pricing).

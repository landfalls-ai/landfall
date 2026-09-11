# Implementation Plan: Invalidate the resolved-credential cache on save and on remove

**Branch**: `091-credential-cache-invalidation` (spec directory; implemented on epic branch
`307-credential-invalidation`, tracking `origin/dev`) | **Date**: 2026-08-10, **refreshed**
2026-09-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/091-credential-cache-invalidation/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See
`.specify/templates/plan-template.md` for the execution workflow.

**2026-09-11 refresh note**: This plan was first written 2026-08-10 against an earlier snapshot of
the code and was never implemented (spec-only branch, no PR). Reviving it for epic #307/story #308
required re-verifying every claim against the live tree rather than trusting the original prose —
two load-bearing corrections came out of that pass and are folded into this revision (see research.md
R2/R3/R4, both rewritten, not merely amended):

1. The original R2/data-model.md assumed `TenantCredentialResolver`'s cache key format was
   `` `${tenantId}|${integrationId}|${connectionId}|${accountId}` ``. It is not — the key is `` `${tenantId}|${source}|${connectionId}|${accountId}` `` (`tenant-credential-resolver.ts:283`),
   keyed by **source**, not integration id, a change made under 627-aws-security-signals specifically
   because several sources share one integration (`aws` → `cloudwatch`/`guardduty`/`securityhub`/
   `wafv2`). Implemented as originally drafted, `invalidate(tenantId, integrationId)` would have
   silently invalidated nothing for any multi-source integration — the exact class of bug this
   feature exists to prevent, reintroduced by the fix itself.
2. The original plan wired the invalidation call into `IntegrationsService.configure()`/
   `.removeConnection()` only. Reading the current tree turned up direct `ConfigStore.save()`/
   `.remove()` callers that bypass `IntegrationsService` entirely: `apps/core-api/src/buzz/
   buzz-connection.service.ts` (shipped 2026-09-05, after this spec was drafted — connect/rotate/
   disconnect of a live, resolvable `'buzz'` source, injecting `CONFIG_STORE` directly) and
   `apps/core-api/src/vendor-status/vendor-status.service.ts`; and, inside `IntegrationsService`
   itself, `patchConfig()` and the `healthCheck()` success-refresh branch call `store.save()`
   directly, not through `configure()`. The revised design (below) hooks invalidation into
   `PrismaConfigStore.save()`/`.remove()` themselves, so every current and future `ConfigStore`
   write — regardless of which service issues it — is covered structurally, with no per-call-site
   list to keep in sync.

`spec.md` itself needed no change — every FR/SC/edge case was re-verified against the live tree and
still holds; both corrections are design/implementation decisions, not new user-facing requirements.

## Summary

`TenantCredentialResolver` (`apps/core-api/src/signals/tenant-credential-resolver.ts`) holds three
in-process, per-tenant caches — `cache` (individual `(tenantId, source, connectionId, accountId)`
resolutions, `:207`), `sourceCache` (per-tenant "which sources resolve" listings, `:211`), and
`connectionsCache` (per-tenant "which connections are configured" listings, `:216-219`, added by
feature 079 after this story's issue was filed — verified live, not assumed) — each bounded by a
60-second TTL (`CREDENTIAL_CACHE_TTL_MS`, `:74`) with **no production invalidation path**.
`clearCache()` (`:287`) exists and has exactly one caller, a test
(`apps/core-api/src/widget-data/widget-data.controller.spec.ts:153`).

`PrismaConfigStore.save()`/`.remove()` (`apps/core-api/src/integrations/prisma-config-store.ts:77`/
`:202`) write durably and return with no signal to the resolver that anything changed. Nor is
`PrismaConfigStore` the only thing that writes through the `ConfigStore` port: `IntegrationsService`
(`configureForTenant`, `patchConfig`, the `healthCheck()` success-refresh branch, `setRealEgress`),
`BuzzConnectionService` (`connect`/`rotate`/`disconnect`), `VendorStatusService`, and
`AwsRoleDraftService` (writes a reserved, never-resolved connection id — harmless either way) all
call `store.save()`/`store.remove()` independently, each with its own `CONFIG_STORE` injection.

The fix adds a small, targeted `invalidate(tenantId, integrationId)` method to
`TenantCredentialResolver` and calls it from inside `PrismaConfigStore.save()`/`.remove()` — the ONE
place every one of those write paths already funnels through — rather than from any individual
service. `invalidate()` maps the given `integrationId` to every source it serves (via this
resolver instance's own `sourceMap()`, not the static default registry, since a resolver may be
constructed with a custom `SourcePluginFactoryRegistry` — pluggable-core US4) and, for each such
source, drops every `cache` entry whose key has the `${tenantId}|${source}|` prefix (covering the
unnamed `''` request key and every named connection/`accountId` variant in one pass), then
unconditionally drops the tenant's single `sourceCache`/`connectionsCache` entries.

**2026-09-11 senior design review rewrite (M1, empirically verified against this repo's real
`@nestjs/core@11.1.28`)**: an earlier revision of this plan wired the call in via a `@Global()`
module binding `CREDENTIAL_CACHE_INVALIDATOR` to the existing `TenantCredentialResolver` through
`useExisting`, with `PrismaConfigStore` receiving it via `@Optional()`. **This design deadlocks Nest
bootstrap with no exception and no log line** — `@Global()` removes the module-import edge but does
nothing about the provider-graph instantiation order, and it closes a real cycle:
`PrismaConfigStore → CREDENTIAL_CACHE_INVALIDATOR → TenantCredentialResolver → CONFIG_STORE →
PrismaConfigStore`. The reviewer reproduced the hang against this repo's own installed Nest and
verified a fix. The load-bearing design decision is now a **dependency-free hub**: a small
`CredentialInvalidationHub` class (`apps/core-api/src/integrations/`) with **zero constructor
parameters**, exposing `register(callback)`/`invalidate(tenantId, integrationId)`. Because it depends
on nothing, it cannot sit on a construction-order cycle no matter what injects it. `PrismaConfigStore`
receives it via the same `@Optional()` shape as before (unaffected isolated-testability guarantee).
`TenantCredentialResolver` is never injected with the hub and never depends on it — instead,
`TenantSignalsModule`'s existing `useFactory` provider takes the hub as one more optional dependency
and calls `hub.register(...)` imperatively, once, right after building the resolver — a plain method
call, not a DI edge, so it creates no new graph edge for Nest to order. Two more per-tenant caches
(`SlackWebhookSecrets`/`PagerDutyWebhookSecrets`, senior design review M2 — see research.md R7)
register with the same hub the same way. See research.md R3 (rewritten) for the full mechanism and
the empirical verification; contracts/invalidation-port.md is the authoritative, fully-rewritten
contract. Every `ConfigStore.save()`/`.remove()` caller (`BuzzConnectionService`, `VendorStatusService`,
`IntegrationsService`'s several entry points, `AwsRoleDraftService`) still needs **zero changes** —
they all go through the same `PrismaConfigStore` instance, which now carries the (fixed) hook.

## Technical Context

**Language/Version**: TypeScript 5.x, Node.js (NestJS 10) — matches the rest of `apps/core-api`
**Primary Dependencies**: `@nestjs/common` (`@Global()`, `@Optional()`, `@Inject` — all already used elsewhere in this codebase) — no new package
**Storage**: N/A — this feature touches only in-process cache state; the underlying Postgres/secrets-backend write paths (`PrismaConfigStore.save()`/`.remove()`) are unmodified in ordering, only augmented with a post-write invalidation call
**Testing**: Jest (unit, for the pure per-tenant prefix-invalidation logic and the store-level wiring) + the existing Testcontainers integration suites (`apps/core-api/test/integration/integrations.integration-spec.ts` and the feature-046/079 suite(s), both extended, asserted to pass with existing assertions unmodified)
**Target Platform**: Linux server — `apps/core-api` (existing deployable), no new service, single-replica scope (multi-replica is sibling story #309, deliberately not built this cycle — see below)
**Project Type**: web-service (backend-only; no `apps/web` change — this is a pure server-side cache-correctness fix with no new or changed API response shape)
**Performance Goals**: Invalidation is O(entries in one tenant's cache slice, across at most a handful of sources per integration) per save/remove — bounded by how many connections one organization has configured, not the platform's total tenant count; no new Postgres or secrets-backend read is introduced
**Constraints**: MUST NOT introduce a module import cycle (FR-008); MUST NOT change `CREDENTIAL_CACHE_TTL_MS` (FR-007); an invalidation failure MUST NOT fail or roll back the triggering write (FR-006); MUST NOT globally flush across tenants (FR-003); MUST NOT reorder `PrismaConfigStore`'s existing secret-before-row (save) / secret-delete-before-row-delete (remove) write ordering
**Scale/Scope**: One new resolver method, one new small `@Global()` module + port file, one constructor addition + two call sites in `PrismaConfigStore`, zero new endpoints, zero changes required in any of the five services that already call `ConfigStore.save()`/`.remove()`

### Topology finding driving scope (#308 only vs. #308+#309)

Checked before scoping: `deploy/aws/modules/app_instance/main.tf:247` declares a single
`resource "aws_instance" "app"` with no `count`/`for_each`; `deploy/aws/envs/dev/main.tf:608-613`
and `deploy/aws/envs/prod/main.tf` each invoke `module "app_instance"` exactly once (no loop, no
autoscaling group, no ECS/K8s service definition anywhere under `deploy/aws/`).
`deploy/aws/README.md:38` states the compute row plainly: `1× EC2 t4g.small` (dev), `1× EC2
t4g.medium` (prod), and line 831 records the operator's own accepted framing: *"this EC2-single-
instance shape was never meant to be [highly available/horizontally scaled]."* Redis/ElastiCache is
present (`realtime-io.adapter.ts`'s Socket.IO fan-out) but backs a single core-api process per
environment, not multiple concurrent replicas. **This repo runs single-instance `core-api` in every
environment today, with no imminent multi-replica plan.** Story #309 (Redis pub/sub cross-replica
fan-out) therefore has no current production need — building it now would be infrastructure ahead
of the problem it solves, which Constitution Principle I explicitly asks plans to justify before
adding rather than after. **Decision: build #308 only this cycle.** #309 stays a correctly-sequenced
future story, picked up if/when `core-api` is actually scaled horizontally; its own spec
(`specs/093-credential-invalidation-fanout/`) is untouched and still spec-only, ready to resume
against whatever shape `#308`'s final `CredentialCacheInvalidator`/`invalidate()` method takes (the
port signature here — `invalidate(tenantId, integrationId): void`, no credential material, callable
from a Redis-subscription handler exactly as easily as from `PrismaConfigStore` — was kept
deliberately transport-agnostic so #309 can add a second caller of the same method without
reshaping it).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No infrastructure introduced. The dependency-free hub is a plain NestJS `@Injectable()`; `@Global()` and `@Optional()` injection are native NestJS building blocks already adopted and precedented multiple times in this exact codebase (`flags/flags.module.ts`, `kv/kv.module.ts`, `mail/mail.module.ts`, `analytics/analytics.module.ts`, `worker/worker-realtime.module.ts`, `libs/config`, `libs/auth`, `libs/persistence`, `libs/events`; `forwardRef()` precedent at `edge.module.ts`/`triggers.module.ts` — corrected 2026-09-11: `realtime.module.ts` is NOT `@Global()`, see research.md's nit) — no new pattern, no new dependency. An `@nestjs/event-emitter`-based alternative was considered and rejected (research.md R3) precisely because it would be a new dependency for a problem Nest's own DI already solves. Topology check above also means story #309's Redis-based fan-out is correctly deferred rather than built ahead of need. |
| II. Security & tenant isolation | PASS — this story is itself a direct strengthening. It closes a window in which a revoked credential remains usable regardless of which service revoked it. Tenant isolation of the invalidation itself is explicit (FR-003/SC-003): a dedicated test proves tenant B's cache is untouched by tenant A's revocation, not merely that tenant B's answer happens to still be correct (which a global flush would also produce). No new route, no new RLS surface — the underlying `withTenant`-scoped reads/writes in `PrismaConfigStore` are unchanged. |
| III. Stateless & N-up safe | PASS with a recorded, deliberate scope boundary — same as the original 046 acceptance: the in-process cache itself (FR-010/FR-012 of feature 046) is a considered exception to full statelessness, already accepted by the operator, and this story does not change that boundary — it only makes the existing per-instance cache correct within one instance, which is what every current deployment (see topology finding above) actually runs. Multi-replica propagation is explicitly out of scope (FR-009) and is sibling story #309's job, staged for when it is actually needed. |
| IV. Event-sourced truth & provenance | PASS — no new timeline event type; this is in-process cache bookkeeping, not incident or tenant durable state, and is explicitly excluded from the event-sourced timeline by the same reasoning story #309's own spec records for its cross-replica signal. FR-006's "recorded somewhere an operator can find it" is satisfied by structured application logging (the existing `Logger` pattern already used throughout `apps/core-api`), not a new audit surface. |
| V. Suggest only, one approval | N/A — invalidation is a side effect of an administrator's own already-gated save/remove action (feature 041/046's existing admin guard, plus Buzz/vendor-status's own equivalents); it introduces no new state-changing action, no remediation, and no outbound message. |
| VI. Monorepo & NestJS | PASS — uses Nest's own DI primitives (`@Global()`, `@Optional()`, `@Inject`, an `@Injectable()` hub) exactly as the framework intends for this class of problem, rather than a bespoke event bus or singleton workaround. All new code lands in `apps/core-api/src/integrations/`, `apps/core-api/src/signals/`, and `apps/core-api/src/triggers/` (M2's two extra registrants) — no new app, no new lib. |
| VII. Spec-driven, test-backed | PASS — every FR/SC traces to a task in the next phase (tasks.md, to be regenerated — see note below); the existing `widget-data.controller.spec.ts` test that manually calls `clearCache()` as a workaround (confirmed by reading it) becomes a live demonstration that the workaround is no longer necessary, though removing it is optional polish, not required by this story. |

**Integration Definition of Done** — N/A. No new externally-facing integration, provider, or
credential type is introduced; this changes the promptness of an existing internal cache-correctness
guarantee for integrations that are all already fully onboarded (docs, agent access, incident
triggering, architecture page all pre-exist and are unaffected).

**Post-design re-check (after Phase 1)**: Superseded by the 2026-09-11 senior design review below —
the Phase 1 design's `@Global()`/`useExisting` mechanism this note originally re-blessed is the
mechanism M1 found deadlocks bootstrap. The review's dependency-free hub replacement is still Nest's
own DI primitives (Principle I/VI both re-checked above, still PASS) — no new Constitution question,
but the specific mechanism named in this paragraph no longer exists in the design.

**Mandatory senior design review** (constitution v1.3.0): **RUN 2026-09-11.** Found 3 must-fix + 3
should-fix + 1 nit. M1 (CRITICAL) empirically reproduced a bootstrap deadlock in the `useExisting`/
`@Optional()` design against this repo's real `@nestjs/core@11.1.28` install — see the rewritten
"load-bearing design decision" paragraph above and research.md R3 for the fix (a dependency-free
hub). M2 found two more, identically-shaped caches (`SlackWebhookSecrets`/`PagerDutyWebhookSecrets`)
on the same write funnel with zero production callers on their own unused `invalidate()` methods —
folded into scope as FR-011 (research.md R7). M3 required a test that resolves the real, compiled
`AppModule` graph rather than a hand-constructed class, since `@Optional()` makes "wired" and
"silently absent" indistinguishable in every unit test (research.md R8). S1 moved the invalidation
call into a `finally` block (the secrets backend is mutated before the row write, so a row-write
failure must still trigger invalidation). S2 corrected an overclaiming line in
`apps/docs/src/pages/integrations/Datadog.tsx` ("resolved per request" was never true — the resolver
caches for up to 60 seconds; the other three named docs pages' claims are all about provider-side
revocation and were already accurate). S3 moved the port file from `apps/core-api/src/signals/` to
`apps/core-api/src/integrations/`, next to `config-store.token.ts`, to avoid a forbidden import
direction. The nit corrected a wrong `@Global()` precedent citation (`realtime.module.ts` is not
`@Global()`). All resolved — see research.md R3/R7/R8 and contracts/invalidation-port.md (fully
rewritten) for the details of each.

**Note on tasks.md**: The task list checked into this spec directory (from the original 2026-08-10
draft) was stale twice over — first against the pre-refresh design (service-layer call sites, wrong
key-prefix format), then again against the pre-review design (the deadlocking `useExisting` wiring).
Regenerated fresh by `/speckit.tasks` after this review's fixes, not patched in place.

## Project Structure

### Documentation (this feature)

```text
specs/091-credential-cache-invalidation/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── invalidation-port.md
└── tasks.md             # Phase 2 output (/speckit-tasks command) — STALE, see note above; regenerate, do not patch
```

### Source Code (repository root)

**2026-09-11 senior design review rewrite**: file locations below reflect the post-review design
(dependency-free hub, port moved per S3, M2's two extra registrants). Superseded relative to the
pre-review draft cited elsewhere in this file's own history.

```text
apps/core-api/src/integrations/
├── credential-cache-invalidator.token.ts  # NEW (S3 — moved from signals/): port interface + CREDENTIAL_CACHE_INVALIDATOR token, zero imports
├── credential-invalidation-hub.ts         # NEW (M1 fix): CredentialInvalidationHub, zero constructor deps
├── credential-invalidation.module.ts      # NEW: @Global() module binding the token to the hub, no imports of its own
├── prisma-config-store.ts                 # MODIFIED: @Optional() injects the hub; Logger added; invalidate() called in finally (S1) around save()/remove()
├── prisma-config-store.spec.ts            # MODIFIED/NEW: unit coverage — invalidator called on save()/remove() success AND on a mid-write throw (S1), a throwing registrant doesn't fail the write (FR-006)
└── integrations.controller.ts             # docstring near removeConnection reviewed against the now-true "fail closed" claim — MODIFIED (comment-only, if needed)

apps/core-api/src/signals/
├── tenant-credential-resolver.ts          # invalidate(tenantId, integrationId) method, fans out over sourceMap() — MODIFIED
├── tenant-signals.module.ts               # resolver factory takes the hub as one more optional inject, calls hub.register(...) after building the resolver — MODIFIED
└── tenant-plugin-registry.spec.ts         # unit coverage for invalidate() + US1/US2/US3 scenarios — MODIFIED

apps/core-api/src/triggers/
├── slack-secrets.ts                       # MODIFIED (M2): optional hub param, registers a callback filtered to 'slack'
├── pagerduty-secrets.ts                   # MODIFIED (M2): optional hub param, registers a callback filtered to 'pagerduty'
└── pagerduty-webhook.spec.ts / slack-signature.guard.spec.ts — reviewed for regressions (unaffected: single-arg construction still works)

apps/core-api/src/
└── credential-invalidation-wiring.spec.ts # NEW (M3): resolves CREDENTIAL_CACHE_INVALIDATOR from the REAL compiled AppModule graph, next to app-module-graph.spec.ts

apps/core-api/src/app.module.ts            # imports the new @Global() invalidation module — MODIFIED

apps/docs/src/pages/integrations/
└── Datadog.tsx                            # MODIFIED (S2): "resolved per request" overclaim corrected

apps/core-api/test/integration/
├── integrations.integration-spec.ts       # extended with invalidation-immediacy assertions — MODIFIED
└── (feature-046/079 integration suite)    # extended with sourceCache/connectionsCache immediacy assertions — MODIFIED

apps/core-api/src/buzz/
└── buzz-connection.service.spec.ts        # NEW/extended assertion that connect/rotate/disconnect trigger the same invalidation, with zero changes to buzz-connection.service.ts itself — MODIFIED

apps/core-api/src/widget-data/
└── widget-data.controller.spec.ts         # the existing manual clearCache() workaround — left passing as-is — UNMODIFIED
```

**Structure Decision**: Single project (backend-only, NestJS monorepo mode — Option 1). The change
is centered on one existing module (`apps/core-api/src/integrations/`, specifically
`PrismaConfigStore`) plus one new small module in `apps/core-api/src/signals/` gluing it to the
resolver without a cycle; no new `apps/` or `libs/` package, no `apps/web` change (no response shape
changes), and — unlike the original draft — no change required in `apps/core-api/src/integrations/
integrations.service.ts`, `apps/core-api/src/buzz/buzz-connection.service.ts`, or `apps/core-api/src/
vendor-status/vendor-status.service.ts`, since all three already write through the one store that
now carries the hook.

## Complexity Tracking

*No entries — Constitution Check has no unjustified violations.*

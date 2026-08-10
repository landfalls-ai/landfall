# Implementation Plan: Invalidate the resolved-credential cache on save and on remove

**Branch**: `091-credential-cache-invalidation` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/091-credential-cache-invalidation/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

`TenantCredentialResolver` (`apps/core-api/src/signals/tenant-credential-resolver.ts`) holds three
in-process, per-tenant caches — `cache` (individual `(tenantId, integrationId, connectionId,
accountId)` resolutions), `sourceCache` (per-tenant "which sources resolve" listings), and
`connectionsCache` (per-tenant "which connections are configured" listings, added by feature 079
after this story's issue was filed — verified live, not assumed) — each bounded by a 60-second TTL
with **no production invalidation path**. `clearCache()` exists and has exactly one caller, a test.
`PrismaConfigStore.save()`/`remove()` (`apps/core-api/src/integrations/prisma-config-store.ts`)
write durably and return with no signal to the resolver that anything changed.

The fix adds a small, targeted `invalidate(tenantId, integrationId)` method to
`TenantCredentialResolver` that drops every `cache` entry whose key has the
`${tenantId}|${integrationId}|` prefix (covering both the unnamed `''` request key and every named
connection/account variant in one pass) plus the tenant's single `sourceCache`/`connectionsCache`
entries, and wires it as a production caller from `IntegrationsService.configure()`/
`.removeConnection()` — **not** from `PrismaConfigStore` itself, which stays free of the dependency
per the story's own preferred alternative ("emit the invalidation from the service layer above
both").

The load-bearing design decision is how the call reaches `IntegrationsService` without a module
cycle: `TenantSignalsModule` (`apps/core-api/src/signals/`) already imports `IntegrationsModule`
(`apps/core-api/src/integrations/`) for `CONFIG_STORE`/`AwsIntegrationAdapter`, so the reverse
import is forbidden. Rather than introduce a new pattern, this plan reuses two idioms **already
established in this codebase** (verified: `forwardRef()` in `edge.module.ts`/`triggers.module.ts`;
`@Global()` modules in `realtime.module.ts`, `libs/config`, `libs/auth`, `libs/persistence`,
`libs/events`): a new, small `@Global()` module provides a `CREDENTIAL_CACHE_INVALIDATOR` injection
token bound to the existing `TenantCredentialResolver` via `useExisting`, loaded once in
`AppModule` (which already imports both `IntegrationsModule` and `SignalsModule` directly — no
change to either of those two module's own `imports` array is needed). `IntegrationsService`
receives the token via `@Optional()` injection, so `IntegrationsModule` remains fully self-
sufficient (a no-op invalidator) when instantiated in isolation — e.g. by an existing unit/
integration test that never loads the global module.

## Technical Context

**Language/Version**: TypeScript 5.x, Node.js (NestJS 10) — matches the rest of `apps/core-api`
**Primary Dependencies**: `@nestjs/common` (`@Global()`, `@Optional()`, `@Inject` — all already used elsewhere in this codebase) — no new package
**Storage**: N/A — this feature touches only in-process cache state; the underlying Postgres/secrets-backend write paths (`PrismaConfigStore.save()`/`.remove()`) are unmodified in ordering, only augmented with a post-write invalidation call
**Testing**: Jest (unit, for the pure per-tenant prefix-invalidation logic) + the existing Testcontainers integration suites (`apps/core-api/test/integration/integrations.integration-spec.ts` and the feature-046 suite, both extended, asserted to pass with existing assertions unmodified)
**Target Platform**: Linux server — `apps/core-api` (existing deployable), no new service, single-replica scope (multi-replica is sibling story #309)
**Project Type**: web-service (backend-only; no `apps/web` change — this is a pure server-side cache-correctness fix with no new or changed API response shape)
**Performance Goals**: Invalidation is O(entries in one tenant's cache slice) per save/remove — bounded by how many connections one organization has configured, not the platform's total tenant count; no new Postgres or secrets-backend read is introduced
**Constraints**: MUST NOT introduce a module import cycle (FR-008); MUST NOT change `CREDENTIAL_CACHE_TTL_MS` (FR-007); an invalidation failure MUST NOT fail or roll back the triggering write (FR-006); MUST NOT globally flush across tenants (FR-003)
**Scale/Scope**: One new resolver method, one new small `@Global()` module, two call sites added to `IntegrationsService`, zero new endpoints, zero new files beyond the module/port and tests

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No infrastructure introduced. The two idioms used to resolve
  the module-cycle problem (`@Global()` module, `@Optional()` injection) are both native NestJS
  building blocks already adopted and precedented multiple times in this exact codebase — no new
  pattern, no new dependency.
- **II. Security & Multi-Tenant Isolation First** — PASS, and this story is itself a direct
  strengthening of this principle: it closes a window in which a revoked credential remains usable.
  Tenant isolation of the invalidation itself is explicit (FR-003/SC-003) — a dedicated test proves
  tenant B's cache is untouched by tenant A's revocation, not merely that tenant B's answer happens
  to still be correct (which a global flush would also produce).
- **III. Built for Scale & Statelessness From Day One** — PASS with a recorded, deliberate scope
  boundary: the in-process cache itself (FR-010/FR-012 of feature 046) is a considered exception to
  full statelessness, already accepted by the operator, and this story does not change that
  boundary — it only makes the existing per-instance cache correct within one instance. Multi-
  replica propagation is explicitly out of scope (FR-009) and is sibling story #309's job.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. No new timeline event type; this is
  in-process cache bookkeeping, not incident or tenant durable state. FR-006's "recorded somewhere
  an operator can find it" is satisfied by structured application logging (the existing `Logger`
  pattern already used throughout `apps/core-api`), not a new audit surface.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. Invalidation is a side effect of an
  administrator's own already-gated save/remove action (feature 041/046's existing admin guard); it
  introduces no new state-changing action of its own.
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. Uses Nest's own DI primitives
  (`@Global()`, `@Optional()`, `@Inject`, `useExisting`) exactly as the framework intends for this
  class of problem, rather than a bespoke event bus or singleton workaround.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. Every FR/SC traces to a task in the next phase;
  the existing `widget-data.controller.spec.ts` test that manually calls `clearCache()` as a
  workaround (confirmed by reading it) becomes a live demonstration that the workaround is no
  longer necessary, though removing it is optional polish, not required by this story.
- **Integration documentation gate** (constitution v1.1.0) — N/A. No new externally-facing
  integration, provider, or credential type; this changes the promptness of an existing internal
  cache-correctness guarantee.

No violations. No Complexity Tracking entries needed.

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
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
apps/core-api/src/signals/
├── tenant-credential-resolver.ts          # new invalidate(tenantId, integrationId) method — MODIFIED
├── credential-cache-invalidator.port.ts   # new: CREDENTIAL_CACHE_INVALIDATOR token + interface — NEW
├── credential-invalidation.module.ts      # new: @Global() module binding the token to the resolver — NEW
└── tenant-credential-resolver.spec.ts     # unit coverage for the new method — MODIFIED (create if absent)

apps/core-api/src/integrations/
├── integrations.service.ts                # @Optional() injects the port; calls it after save()/removeConnection() succeed — MODIFIED
└── integrations.controller.ts             # docstring near removeConnection corrected to match reality — MODIFIED (comment-only)

apps/core-api/src/app.module.ts            # imports the new @Global() invalidation module — MODIFIED

apps/core-api/test/integration/
├── integrations.integration-spec.ts       # extended with invalidation-immediacy assertions — MODIFIED
└── (feature-046 integration suite)        # extended with sourceCache/connectionsCache immediacy assertions — MODIFIED

apps/core-api/src/widget-data/
└── widget-data.controller.spec.ts         # the existing manual clearCache() workaround — reviewed, optionally simplified — MODIFIED (optional)
```

**Structure Decision**: Single project (backend-only, NestJS monorepo mode — Option 1). The change
spans two existing modules (`apps/core-api/src/signals/`, `apps/core-api/src/integrations/`) plus
one new small module gluing them together without a cycle; no new `apps/` or `libs/` package, no
`apps/web` change (no response shape changes).

## Complexity Tracking

*No entries — Constitution Check has no unjustified violations.*

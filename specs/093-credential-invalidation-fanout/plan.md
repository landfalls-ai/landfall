# Implementation Plan: Propagate credential invalidation to every replica

**Branch**: `093-credential-invalidation-fanout` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/093-credential-invalidation-fanout/spec.md`

## Summary

Story #308 (`specs/091-credential-cache-invalidation/`) gives the per-organization credential
cache a **local** invalidation call on save/remove — correct on one replica, insufficient on more
than one, since `TenantCredentialResolver`'s cache is deliberately in-process only (FR-010 of
feature 046). This story closes that gap by fanning the same invalidation out to every other
running replica over the Redis pub/sub connection already adopted for Socket.IO cross-replica
realtime (`RedisIoAdapter`), using a small, credential-free, best-effort signal —
`{tenantId, integrationId}` — that instructs a receiving replica to re-run the exact same local
`TenantCredentialResolver.invalidate()` method #308 already built. Delivery is at-most-once by
design; the pre-existing 60-second `CREDENTIAL_CACHE_TTL_MS` remains the correctness backstop for
whatever the signal does not reach. Implemented as a decorator (`FanoutCredentialCacheInvalidator`)
over #308's own `CredentialCacheInvalidator` port, so every existing and future caller of that port
(including sibling story #310's structural "every ConfigStore mutation invalidates" test, and
story #290's remediation credential path) inherits cross-replica correctness with zero bespoke
wiring — the load-bearing property #307 (the epic) names explicitly.

## Technical Context

**Language/Version**: TypeScript (Node.js), NestJS — matches the rest of `apps/core-api`.
**Primary Dependencies**: `ioredis` (`^5.4.0`, already a dependency of `apps/core-api` for
`RedisIoAdapter`), `@nestjs/common` lifecycle hooks (`OnModuleInit`/`OnModuleDestroy`). No new
package.
**Storage**: N/A — no migration, no Prisma model, no persisted entity (see `data-model.md`).
**Testing**: `node --test` / Jest-style unit tests for the publisher/subscriber/decorator in
isolation (mocked `ioredis`); a new Testcontainers integration spec,
`apps/core-api/test/integration/credential-invalidation-fanout.integration-spec.ts`, reusing
`startRealtimeStack()` for a real two-replica-one-Redis proof (`quickstart.md`).
**Target Platform**: `apps/core-api` (NestJS service), Linux container — same as every other
backend module in this repo.
**Project Type**: Backend module addition inside the existing monorepo (`apps/core-api/src/signals/`).
**Performance Goals**: Publish/receive must add no synchronous latency to the triggering
save/remove HTTP call (FR-005) — fire-and-forget, not awaited by the caller.
**Constraints**: No credential material may ever cross the wire (FR-003/FR-004); no new
infrastructure component (FR-011); the existing 60s TTL is unchanged (FR-009); zero circular
module dependency (mirrors #308's own `@Global()` wiring approach).
**Scale/Scope**: One new Redis pub/sub channel, three new small provider classes, one new
`@Global()` module replacing #308's binding, one new integration spec. No change to any HTTP route,
request, or response shape.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. Reuses the already-adopted `ioredis` client and the same
  Redis instance already deployed for Socket.IO cross-replica fan-out; NATS (also already adopted
  in this codebase) was evaluated and rejected in the epic (#307) and reaffirmed in `research.md`
  R1. No new infrastructure component introduced.
- **II. Security & Multi-Tenant Isolation First** — PASS, and this story is a direct strengthening
  of it: it closes the window where a revoked credential keeps working on a replica other than the
  one that served the revocation. The payload is structurally incapable of carrying credential
  material (FR-003/FR-004, `data-model.md`), and invalidation is strictly scoped per
  `(tenantId, integrationId)` — never a global flush (FR-007/FR-008, SC-004).
- **III. Built for Scale & Statelessness From Day One** — PASS, and this is the story that makes
  #308's fix actually true under Principle III's own "system MUST run as multiple replicas"
  requirement: without this story, #308 alone only holds on a single instance.
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A by design. An invalidation signal is
  cache-coherence plumbing, not incident state or a tenant-visible fact, and is explicitly never
  persisted or appended to any timeline (spec Assumptions, `data-model.md`). The underlying
  administrative act (removing/saving a connection) is already audited by existing, unrelated
  code paths, unchanged by this story.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. This story mutates no tenant state; it
  only makes an already-human-triggered state change (a save/remove a human already performed)
  take effect promptly everywhere. No new state-changing action is introduced.
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. Plain NestJS providers using standard
  `OnModuleInit`/`OnModuleDestroy` lifecycle hooks and a `@Global()` module, `apps/core-api/src/signals/`
  — the same directory and DI patterns story #308 and feature 046 already established there.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. Reuses the existing `startRealtimeStack()`
  two-replica-one-Redis Testcontainers harness (feature 048's precedent) rather than inventing a
  new one; every acceptance scenario and success criterion in `spec.md` maps to a specific planned
  test in `quickstart.md`.

No violations. No Complexity Tracking entry needed.

## Project Structure

### Documentation (this feature)

```text
specs/093-credential-invalidation-fanout/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output
│   └── invalidation-fanout.md
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

```text
apps/core-api/src/signals/
├── tenant-credential-resolver.ts               # UNCHANGED (story #308's invalidate() reused as-is)
├── credential-cache-invalidator.port.ts        # UNCHANGED (story #308's port, reused as-is)
├── credential-invalidation.module.ts           # story #308's module — REPLACED in app.module.ts
│                                                #   by credential-invalidation-fanout.module.ts
├── credential-invalidation-fanout.module.ts    # NEW — @Global(), binds CREDENTIAL_CACHE_INVALIDATOR
│                                                #   to FanoutCredentialCacheInvalidator
├── fanout-credential-cache-invalidator.ts      # NEW — decorator: local invalidate() + best-effort publish
├── credential-invalidation-publisher.ts        # NEW — owns the publish-side ioredis connection
├── credential-invalidation-subscriber.ts       # NEW — owns the subscribe-side ioredis connection
├── credential-invalidation-publisher.spec.ts   # NEW — unit tests
├── credential-invalidation-subscriber.spec.ts  # NEW — unit tests (payload validation, drop-on-malformed)
└── fanout-credential-cache-invalidator.spec.ts # NEW — unit tests (local-first, best-effort publish)

apps/core-api/src/app.module.ts                 # swap CredentialInvalidationModule import for
                                                 #   CredentialInvalidationFanoutModule

apps/core-api/test/integration/
└── credential-invalidation-fanout.integration-spec.ts   # NEW — two-replica proof (quickstart.md)
```

**Structure Decision**: Everything lives inside the existing `apps/core-api/src/signals/` directory
alongside story #308's port and resolver — this is additive plumbing around an existing module
boundary, not a new module surface, and mirrors how `RedisIoAdapter` lives inside
`apps/core-api/src/realtime/` next to the module it serves. No new top-level directory, no new
`libs/` package: the fan-out is specific to `core-api`'s own replica topology and has no reason to
be a shared library.

## Complexity Tracking

*No violations — table intentionally empty.*
